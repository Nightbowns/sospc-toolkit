const os = require('os');
const http = require('http');
const crypto = require('crypto');
const dgram = require('dgram');
const { execFile } = require('child_process');
const { WebSocketServer } = require('ws');

const CLIENT_PRESENCE_PORT = 47821; // Clients broadcast presence here; Admin listens
const CLIENT_INVITE_PORT = 47822;   // Admin sends direct connect invite here; Client listens

function calcBroadcast(ip, netmask) {
  try {
    const ipParts = ip.split('.').map(Number);
    const maskParts = netmask.split('.').map(Number);
    if (ipParts.length !== 4 || maskParts.length !== 4) return '255.255.255.255';
    return ipParts.map((p, i) => (p | (~maskParts[i] & 255))).join('.');
  } catch {
    return '255.255.255.255';
  }
}

function getActiveLanInterfaces() {
  const ifaces = os.networkInterfaces();
  const list = [];
  for (const [name, entries] of Object.entries(ifaces)) {
    for (const item of entries || []) {
      if (item.family === 'IPv4' && !item.internal && !item.address.startsWith('169.254.')) {
        list.push({
          interface: name,
          address: item.address,
          netmask: item.netmask || '255.255.255.0',
          broadcast: calcBroadcast(item.address, item.netmask || '255.255.255.0')
        });
      }
    }
  }
  return list;
}

function getNetworkProfileCategory() {
  return new Promise((resolve) => {
    const ps = "[Console]::OutputEncoding = [System.Text.Encoding]::UTF8; (Get-NetConnectionProfile | Select-Object -First 1).NetworkCategory.ToString()";
    execFile(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', ps],
      { windowsHide: true, timeout: 6000 },
      (err, stdout) => {
        if (err || !stdout) {
          resolve('Unknown');
          return;
        }
        resolve(stdout.trim() || 'Unknown');
      }
    );
  });
}

function checkWindowsFirewallRules() {
  return new Promise((resolve) => {
    execFile(
      'netsh.exe',
      ['advfirewall', 'firewall', 'show', 'rule', 'name=SOSPC Toolkit Agent TCP'],
      { windowsHide: true, timeout: 5000 },
      (err, stdout) => {
        if (err || !stdout) {
          resolve({ configured: false });
          return;
        }
        resolve({ configured: /47819/.test(String(stdout)) });
      }
    );
  });
}

function ensureWindowsFirewallSilent(port = 47820) {
  return new Promise((resolve) => {
    const p = Number(port) || 47820;
    const tcpPorts = p === 47819 ? '47819,47820' : `47819,${p}`;
    const cmds = [
      `netsh advfirewall firewall delete rule name="SOSPC Toolkit Agent TCP" >nul 2>&1`,
      `netsh advfirewall firewall delete rule name="SOSPC Toolkit Agent UDP" >nul 2>&1`,
      `netsh advfirewall firewall add rule name="SOSPC Toolkit Agent TCP" dir=in action=allow protocol=TCP localport=${tcpPorts} profile=any >nul 2>&1`,
      `netsh advfirewall firewall add rule name="SOSPC Toolkit Agent UDP" dir=in action=allow protocol=UDP localport=${CLIENT_PRESENCE_PORT},${CLIENT_INVITE_PORT} profile=any >nul 2>&1`
    ].join(' & ');

    execFile('cmd.exe', ['/c', cmds], { windowsHide: true, timeout: 12000 }, (err) => {
      resolve({ configured: !err });
    });
  });
}

function configureWindowsFirewall(port = 47820) {
  return new Promise((resolve, reject) => {
    const p = Number(port) || 47820;
    const tcpPorts = p === 47819 ? '47819,47820' : `47819,${p}`;
    const cmds = [
      `netsh advfirewall firewall delete rule name="SOSPC Toolkit Remote TCP" >nul 2>&1`,
      `netsh advfirewall firewall delete rule name="SOSPC Toolkit Remote UDP" >nul 2>&1`,
      `netsh advfirewall firewall delete rule name="SOSPC Toolkit Agent TCP" >nul 2>&1`,
      `netsh advfirewall firewall delete rule name="SOSPC Toolkit Agent UDP" >nul 2>&1`,
      `netsh advfirewall firewall add rule name="SOSPC Toolkit Agent TCP" dir=in action=allow protocol=TCP localport=${tcpPorts} profile=any`,
      `netsh advfirewall firewall add rule name="SOSPC Toolkit Agent UDP" dir=in action=allow protocol=UDP localport=${CLIENT_PRESENCE_PORT},${CLIENT_INVITE_PORT} profile=any`
    ].join(' & ');

    // Run elevated via Start-Process -Verb RunAs so Windows shows 1 clean UAC prompt
    const ps = `Start-Process cmd.exe -ArgumentList '/c ${cmds}' -Verb RunAs -Wait -WindowStyle Hidden`;
    execFile(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', ps],
      { windowsHide: true, timeout: 30000 },
      (err) => {
        if (err) {
          reject(new Error('No se completó la regla de Firewall (cancelado o sin permisos de Administrador).'));
          return;
        }
        resolve({ configured: true, port: p });
      }
    );
  });
}

async function getNetworkInfo() {
  const lanIps = getActiveLanInterfaces();
  const isVirtual = (name) => /vethernet|wsl|docker|vmware|virtualbox|hyper-v|loopback|tailscale|zerotier/i.test(name);
  const physical = lanIps.filter((x) => !isVirtual(x.interface));
  const pool = physical.length ? physical : lanIps;

  const primary =
    pool.find((x) => /^192\.168\./.test(x.address)) ||
    pool.find((x) => /^10\./.test(x.address)) ||
    pool.find((x) => /^172\.(1[6-9]|2\d|3[0-1])\./.test(x.address)) ||
    pool[0] ||
    null;

  const [networkCategory, publicIp] = await Promise.all([
    getNetworkProfileCategory(),
    (async () => {
      try {
        const res = await fetch('https://api.ipify.org?format=json', {
          signal: AbortSignal.timeout(3500)
        });
        if (res.ok) {
          const data = await res.json();
          return data.ip || null;
        }
      } catch {}
      return null;
    })()
  ]);

  return {
    hostname: os.hostname(),
    lanIps,
    primaryLanIp: primary ? primary.address : null,
    publicIp,
    networkCategory
  };
}

/**
 * ADMIN SIDE: WebSocket server + exclusive LAN Radar listening for Client PCs.
 */
class RemoteAdminServer {
  constructor(callbacks = {}) {
    this.httpServer = null;
    this.wss = null;
    this.client = null;
    this.pin = '';
    this.port = 47820;
    this.advertisedIp = '';
    this.settings = { fps: 15, quality: 0.68, maxWidth: 1366 };
    this.callbacks = callbacks;

    // Built-in self-hosted WebRTC signaling rooms (runs directly on Technician's PC!)
    this.localRooms = new Map();

    // Exclusive Admin LAN Radar state
    this.radarSocket = null;
    this.radarPeers = new Map();
    this.radarPruneTimer = null;
  }

  _handleHttpRequest(req, res) {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, X-Admin-Token');

    if (req.method === 'OPTIONS') {
      res.writeHead(204);
      res.end();
      return;
    }

    const parsedUrl = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
    if (!parsedUrl.pathname.startsWith('/api/toolkit-remote')) {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(
        `<!DOCTYPE html><html lang="es"><head><meta charset="utf-8"><title>SOSPC.cl Soporte Remoto</title>` +
          `<style>body{background:#070B14;color:#F8FAFC;font-family:system-ui,sans-serif;display:flex;align-items:center;justify-content:center;height:100vh;margin:0}` +
          `.card{background:#0C1220;border:1px solid rgba(16,185,129,.35);border-radius:16px;padding:28px 34px;text-align:center;max-width:440px}` +
          `h1{margin:0 0 8px;font-size:22px}h1 span{color:#10B981}p{color:#94A3B8;font-size:14px;line-height:1.5}</style></head>` +
          `<body><div class="card"><h1>SOSPC<span>.cl</span> Remoto Activo</h1>` +
          `<p>Nodo privado de asistencia remota en línea (${os.hostname()}). Ingresa el código entregado por tu técnico en <strong>SOSPC Toolkit</strong>.</p></div></body></html>`
      );
      return;
    }

    const sendJson = (obj, code = 200) => {
      res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify(obj));
    };

    const action = parsedUrl.searchParams.get('action') || '';
    let rawBody = '';
    req.on('data', (chunk) => {
      if (rawBody.length < 512 * 1024) rawBody += chunk.toString('utf8');
    });
    req.on('end', () => {
      let body = {};
      if (rawBody) {
        try { body = JSON.parse(rawBody); } catch {}
      }

      // Prune stale rooms older than 3 minutes
      const now = Date.now();
      for (const [k, r] of this.localRooms) {
        if (now - r.updatedAt > 180000) this.localRooms.delete(k);
      }

      if (action === 'register_client') {
        let code = String(body.code || '').replace(/\D/g, '');
        if (code.length !== 6) {
          code = String(Math.floor(100000 + Math.random() * 900000));
        }
        let room = this.localRooms.get(code);
        if (!room) {
          room = {
            code,
            clientSecret: body.clientSecret || crypto.randomBytes(8).toString('hex'),
            status: 'waiting',
            toClient: [],
            toAdmin: [],
            seqClient: 0,
            seqAdmin: 0
          };
        }
        room.hostname = String(body.hostname || 'PC Cliente').slice(0, 80);
        room.username = String(body.username || 'Usuario').slice(0, 80);
        room.platform = String(body.platform || 'Windows').slice(0, 80);
        room.isAdmin = Boolean(body.isAdmin);
        room.updatedAt = now;
        room.lastClientSeen = now;
        this.localRooms.set(code, room);

        this.callbacks.onWaitingClientsChanged?.(this.getLocalWaitingClients());
        sendJson({ ok: true, code, clientSecret: room.clientSecret, status: room.status });
        return;
      }

      if (action === 'list_waiting') {
        sendJson({ ok: true, clients: this.getLocalWaitingClients() });
        return;
      }

      if (action === 'claim_room') {
        const code = String(body.code || '').replace(/\D/g, '');
        const room = this.localRooms.get(code);
        if (!room) {
          sendJson({ ok: false, error: 'Código no encontrado en este nodo.' }, 404);
          return;
        }
        const sessionId = 'sess_' + crypto.randomBytes(6).toString('hex');
        room.status = 'connecting';
        room.sessionId = sessionId;
        room.seqClient = 1;
        room.seqAdmin = 0;
        room.toClient = [{
          seq: 1,
          ts: now,
          payload: {
            type: 'admin_connect',
            sessionId,
            adminName: body.adminName || 'Técnico SOSPC.cl',
            fallbackWsUrl: body.fallbackWsUrl || '',
            fallbackPin: body.fallbackPin || this.pin
          }
        }];
        room.toAdmin = [];
        room.updatedAt = now;
        sendJson({
          ok: true,
          code,
          sessionId,
          client: {
            hostname: room.hostname,
            username: room.username,
            platform: room.platform,
            isAdmin: room.isAdmin
          }
        });
        return;
      }

      if (action === 'signal_send') {
        const code = String(body.code || '').replace(/\D/g, '');
        const room = this.localRooms.get(code);
        if (!room) {
          sendJson({ ok: false, error: 'Sala expirada' }, 404);
          return;
        }
        room.updatedAt = now;
        if (body.role === 'admin') {
          room.seqClient += 1;
          room.toClient.push({ seq: room.seqClient, ts: now, payload: body.payload });
        } else {
          room.lastClientSeen = now;
          room.seqAdmin += 1;
          room.toAdmin.push({ seq: room.seqAdmin, ts: now, payload: body.payload });
        }
        sendJson({ ok: true });
        return;
      }

      if (action === 'signal_poll') {
        const code = String(parsedUrl.searchParams.get('code') || '').replace(/\D/g, '');
        const role = parsedUrl.searchParams.get('role') === 'admin' ? 'admin' : 'client';
        const after = Number(parsedUrl.searchParams.get('after')) || 0;
        const room = this.localRooms.get(code);
        if (!room) {
          sendJson({ ok: false, expired: true, messages: [] });
          return;
        }
        if (role === 'client') room.lastClientSeen = now;
        const queue = role === 'client' ? room.toClient : room.toAdmin;
        sendJson({
          ok: true,
          status: room.status,
          sessionId: room.sessionId || null,
          messages: queue.filter((m) => m.seq > after)
        });
        return;
      }

      sendJson({ ok: true, service: 'SOSPC Self-Hosted Node' });
    });
  }

  getLocalWaitingClients() {
    const now = Date.now();
    const list = [];
    for (const r of this.localRooms.values()) {
      if (now - (r.lastClientSeen || 0) <= 45000) {
        list.push({
          code: r.code,
          hostname: r.hostname,
          username: r.username,
          platform: r.platform,
          isAdmin: r.isAdmin,
          status: r.status,
          lastSeenAgoSec: Math.max(0, Math.round((now - r.lastClientSeen) / 1000))
        });
      }
    }
    return list;
  }

  startAdminLanRadar(onPeersUpdate) {
    if (this.radarSocket) return this.getRadarPeers();
    try {
      const sock = dgram.createSocket({ type: 'udp4', reuseAddr: true });
      sock.on('error', () => {});
      sock.on('message', (msg, rinfo) => {
        try {
          const data = JSON.parse(msg.toString('utf8'));
          if (data.app !== 'SOSPC_CLIENT_READY') return;
          const ip = rinfo.address || data.ip;
          if (!ip) return;
          const key = `${ip}|${data.hostname || ''}`;
          this.radarPeers.set(key, {
            hostname: data.hostname || 'PC Cliente',
            username: data.username || '',
            ip,
            invitePort: Number(data.invitePort) || CLIENT_INVITE_PORT,
            lastSeen: Date.now()
          });
          onPeersUpdate?.(this.getRadarPeers());
        } catch {}
      });
      sock.bind(CLIENT_PRESENCE_PORT, () => {
        try { sock.setBroadcast(true); } catch {}
      });
      this.radarSocket = sock;

      this.radarPruneTimer = setInterval(() => {
        const now = Date.now();
        let changed = false;
        for (const [k, v] of this.radarPeers) {
          if (now - v.lastSeen > 7000) {
            this.radarPeers.delete(k);
            changed = true;
          }
        }
        if (changed) onPeersUpdate?.(this.getRadarPeers());
      }, 2500);
    } catch {}
    return this.getRadarPeers();
  }

  getRadarPeers() {
    return Array.from(this.radarPeers.values());
  }

  stopAdminLanRadar() {
    if (this.radarPruneTimer) {
      clearInterval(this.radarPruneTimer);
      this.radarPruneTimer = null;
    }
    if (this.radarSocket) {
      try { this.radarSocket.close(); } catch {}
      this.radarSocket = null;
    }
    this.radarPeers.clear();
  }

  /**
   * Sends a direct LAN connection request to a discovered Client PC.
   */
  sendLanInvite({ targetIp, invitePort = CLIENT_INVITE_PORT, adminIp }) {
    return new Promise((resolve, reject) => {
      if (!this.wss) {
        reject(new Error('Primero inicia el servidor en Modo Admin antes de solicitar conexión.'));
        return;
      }
      const sock = dgram.createSocket('udp4');
      const payload = Buffer.from(JSON.stringify({
        app: 'SOSPC_ADMIN_INVITE',
        adminHostname: os.hostname(),
        adminIp: adminIp || this.advertisedIp,
        adminPort: this.port,
        pin: this.pin
      }));
      sock.send(payload, 0, payload.length, Number(invitePort) || CLIENT_INVITE_PORT, targetIp, (err) => {
        try { sock.close(); } catch {}
        if (err) reject(err);
        else resolve({ sent: true, targetIp });
      });
    });
  }

  start({ port = 47820, pin, advertisedIp = '' }) {
    this.stopServerOnly();
    const requestedPort = Number(port) || 47820;
    this.port = requestedPort;
    this.pin = String(pin || '').trim();
    this.advertisedIp = advertisedIp || '';

    const tryListen = (candidatePort, retriesLeft) =>
      new Promise((resolve, reject) => {
        const httpServer = http.createServer((req, res) => this._handleHttpRequest(req, res));
        const wss = new WebSocketServer({ server: httpServer, maxPayload: 32 * 1024 * 1024 });
        wss.on('error', () => {});

        httpServer.once('listening', () => {
          const addr = httpServer.address();
          this.port = typeof addr === 'object' && addr?.port ? addr.port : candidatePort;
          this.httpServer = httpServer;
          this.wss = wss;
          this._attachWssHandlers(wss);
          resolve({ listening: true, port: this.port, pin: this.pin });
        });

        httpServer.once('error', (err) => {
          try { wss.close(); } catch {}
          try { httpServer.close(); } catch {}
          if (err.code === 'EADDRINUSE' && retriesLeft > 0) {
            const nextPort = retriesLeft === 1 ? 0 : candidatePort + 3;
            resolve(tryListen(nextPort, retriesLeft - 1));
            return;
          }
          reject(
            new Error(
              err.code === 'EADDRINUSE'
                ? `El puerto ${candidatePort} ya está en uso por otra instancia.`
                : err.message
            )
          );
        });

        httpServer.listen(candidatePort, '0.0.0.0');
      });

    return tryListen(requestedPort, 3);
  }

  _attachWssHandlers(wss) {
    wss.on('connection', (ws, req) => {
      let authenticated = false;
      const forwarded = req.headers['x-forwarded-for'];
      const remoteAddr = (forwarded ? String(forwarded).split(',')[0].trim() : req.socket?.remoteAddress) || 'desconocida';

      const authTimer = setTimeout(() => {
        if (!authenticated) {
          try { ws.close(4002, 'Tiempo de autenticación agotado'); } catch {}
        }
      }, 8000);

      ws.on('message', (data, isBinary) => {
        if (!authenticated) {
          if (isBinary) return;
          try {
            const msg = JSON.parse(data.toString('utf8'));
            if (msg.type === 'auth' && String(msg.pin).trim() === this.pin) {
              authenticated = true;
              clearTimeout(authTimer);

              if (this.client && this.client !== ws) {
                try { this.client.close(4003, 'Reemplazado por nueva conexión'); } catch {}
              }
              this.client = ws;

              ws.send(JSON.stringify({
                type: 'auth_ok',
                settings: this.settings
              }));

              this.callbacks.onClientConnected?.({
                remoteAddr,
                transport: forwarded ? 'internet-tunnel' : 'lan-ws',
                hostInfo: msg.hostInfo || {}
              });
            } else {
              ws.send(JSON.stringify({ type: 'auth_fail', reason: 'PIN incorrecto' }));
              ws.close(4001, 'PIN incorrecto');
            }
          } catch {
            ws.close(4000, 'Mensaje inválido');
          }
          return;
        }

        if (isBinary) {
          this.callbacks.onFrame?.(data);
        } else {
          try {
            const msg = JSON.parse(data.toString('utf8'));
            if (msg.type === 'pong' && msg.ts) {
              this.callbacks.onLatency?.(Math.max(1, Date.now() - msg.ts));
            } else if (msg.type === 'chat' && msg.text) {
              this.callbacks.onChatMessage?.({
                sender: 'client',
                text: String(msg.text).slice(0, 800),
                ts: msg.ts || Date.now()
              });
            } else if (msg.type === 'control') {
              this.callbacks.onControlMessage?.(msg);
            }
          } catch {}
        }
      });

      ws.on('close', () => {
        clearTimeout(authTimer);
        if (this.client === ws) {
          this.client = null;
          this.callbacks.onClientDisconnected?.();
        }
      });

      ws.on('error', () => {});
    });
  }

  sendToClient(obj) {
    if (!this.client || this.client.readyState !== 1) return false;
    try {
      this.client.send(JSON.stringify(obj));
      return true;
    } catch {
      return false;
    }
  }

  updateSettings(next) {
    this.settings = { ...this.settings, ...next };
    this.sendToClient({ type: 'settings', settings: this.settings });
    return this.settings;
  }

  disconnectClient() {
    if (this.client) {
      try { this.client.close(1000, 'Desconectado por el técnico'); } catch {}
      this.client = null;
    }
  }

  stopServerOnly() {
    this.disconnectClient();
    if (this.wss) {
      try { this.wss.close(); } catch {}
      this.wss = null;
    }
    if (this.httpServer) {
      try { this.httpServer.close(); } catch {}
      this.httpServer = null;
    }
  }

  stop() {
    this.stopServerOnly();
    this.stopAdminLanRadar();
  }
}

/**
 * CLIENT SIDE (Modo Usuario):
 * Does NOT scan the network. Only announces its own availability on active LAN subnets
 * and listens for direct connection requests from an Admin technician.
 */
class ClientLanPresence {
  constructor(onAdminInvite) {
    this.beaconSocket = null;
    this.beaconTimer = null;
    this.inviteSocket = null;
    this.onAdminInvite = onAdminInvite;
  }

  start() {
    if (this.beaconSocket || this.inviteSocket) return;

    // 1. Listen for Admin invite on UDP CLIENT_INVITE_PORT
    try {
      const invSock = dgram.createSocket({ type: 'udp4', reuseAddr: true });
      invSock.on('error', () => {});
      invSock.on('message', (msg, rinfo) => {
        try {
          const data = JSON.parse(msg.toString('utf8'));
          if (data.app !== 'SOSPC_ADMIN_INVITE') return;
          this.onAdminInvite?.({
            adminHostname: data.adminHostname || 'Técnico SOSPC',
            adminIp: rinfo.address || data.adminIp,
            adminPort: Number(data.adminPort) || 47820,
            pin: String(data.pin || '')
          });
        } catch {}
      });
      invSock.bind(CLIENT_INVITE_PORT);
      this.inviteSocket = invSock;
    } catch {}

    // 2. Broadcast presence on each active LAN subnet broadcast + 255.255.255.255
    try {
      const sock = dgram.createSocket({ type: 'udp4', reuseAddr: true });
      sock.on('error', () => {});
      sock.bind(() => {
        try { sock.setBroadcast(true); } catch {}

        const sendPulse = () => {
          const ifaces = getActiveLanInterfaces();
          const targets = new Set(['255.255.255.255']);
          for (const iface of ifaces) {
            if (iface.broadcast) targets.add(iface.broadcast);
          }

          let username = '';
          try { username = os.userInfo().username; } catch {}

          const payload = Buffer.from(JSON.stringify({
            app: 'SOSPC_CLIENT_READY',
            hostname: os.hostname(),
            username,
            ip: ifaces[0]?.address || '',
            invitePort: CLIENT_INVITE_PORT
          }));

          for (const addr of targets) {
            try {
              sock.send(payload, 0, payload.length, CLIENT_PRESENCE_PORT, addr);
            } catch {}
          }
        };

        sendPulse();
        this.beaconTimer = setInterval(sendPulse, 2000);
      });
      this.beaconSocket = sock;
    } catch {}
  }

  stop() {
    if (this.beaconTimer) {
      clearInterval(this.beaconTimer);
      this.beaconTimer = null;
    }
    if (this.beaconSocket) {
      try { this.beaconSocket.close(); } catch {}
      this.beaconSocket = null;
    }
    if (this.inviteSocket) {
      try { this.inviteSocket.close(); } catch {}
      this.inviteSocket = null;
    }
  }
}

module.exports = {
  getActiveLanInterfaces,
  getNetworkInfo,
  checkWindowsFirewallRules,
  ensureWindowsFirewallSilent,
  configureWindowsFirewall,
  RemoteAdminServer,
  ClientLanPresence
};
