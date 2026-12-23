const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const dgram = require('dgram');
const crypto = require('crypto');
const { execFile } = require('child_process');
const { WebSocketServer } = require('ws');
const { getActiveLanInterfaces } = require('./remote-server');

const AGENT_PORT = 47819;
const DISCOVERY_PORT = 47821;
const MULTICAST_ADDR = '239.255.77.88';
const SCHEDULED_TASK_NAME = 'SOSPC_Toolkit_Resident';

function computeVerifierKey(deviceId, plainPassword) {
  const cleanId = String(deviceId || '').replace(/\D/g, '');
  return crypto
    .createHash('sha256')
    .update(`sospc_unattended_v1::${cleanId}::${String(plainPassword || '')}`)
    .digest('hex');
}

function computeChallengeHmac(verifierKeyHex, nonceHex) {
  return crypto
    .createHmac('sha256', Buffer.from(verifierKeyHex, 'hex'))
    .update(String(nonceHex || ''))
    .digest('hex');
}

function generateDeterministic9DigitId(seedStr) {
  const hash = crypto.createHash('sha256').update(seedStr).digest();
  const num = (hash.readUInt32BE(0) % 900000000) + 100000000;
  return String(num);
}

/**
 * Permanent SOSPC Agent running on EVERY PC (TCP/WS :47819 + UDP Multicast/Broadcast :47821).
 * Enables:
 * - Permanent 9-digit AnyDesk-style Device ID
 * - Zero-prompt Unattended Access with HMAC-SHA256 Challenge-Response password
 * - Live LAN & Multicast Auto-Discovery ("Descubierto en tu Red")
 * - Authenticated Remote Parental Control & Device Management API
 * - Permanent Windows Background Resident Install (Scheduled Task ONLOGON HIGHEST + Tray)
 */
class PermanentDeviceAgent {
  constructor({ userDataDir, appVersion, parentalEngine, checkIsAdminFn, callbacks = {} }) {
    this.userDataDir = userDataDir;
    this.appVersion = appVersion || '3.0.0';
    this.parentalEngine = parentalEngine;
    this.checkIsAdminFn = checkIsAdminFn;
    this.callbacks = callbacks;

    this.configPath = path.join(userDataDir, 'sospc-device-agent.json');
    this.savedPeersPath = path.join(userDataDir, 'sospc-saved-peers.json');

    this.state = this._loadOrCreateIdentity();
    this.savedPeers = this._loadSavedPeers();

    this.httpServer = null;
    this.wss = null;
    this.activeControllerWs = null;
    this.pendingInteractiveApprovals = new Map();

    // Nonce store for stateless HTTP Parental API calls (expires in 30s)
    this.httpNonces = new Map();
    // Brute-force lockout map: ip -> { fails, lockedUntil }
    this.authFailures = new Map();

    // Discovery UDP socket + discovered live peers map
    this.discoverySocket = null;
    this.beaconTimer = null;
    this.pruneTimer = null;
    this.livePeers = new Map(); // deviceId -> peer object
    this.isAdminCached = false;
  }

  _loadOrCreateIdentity() {
    try {
      if (fs.existsSync(this.configPath)) {
        const data = JSON.parse(fs.readFileSync(this.configPath, 'utf8'));
        if (data && /^\d{9}$/.test(String(data.deviceId || ''))) {
          return {
            deviceId: data.deviceId,
            alias: data.alias || os.hostname(),
            unattendedEnabled: Boolean(data.unattendedEnabled && data.verifierKey),
            verifierKey: data.verifierKey || '',
            residentTrayEnabled: Boolean(data.residentTrayEnabled),
            protectExitWithPassword: Boolean(data.protectExitWithPassword),
            autoStartInstalled: Boolean(data.autoStartInstalled)
          };
        }
      }
    } catch {}

    const seed = `${os.hostname()}::${os.platform()}::${os.arch()}::${crypto.randomBytes(6).toString('hex')}`;
    const initial = {
      deviceId: generateDeterministic9DigitId(seed),
      alias: os.hostname(),
      unattendedEnabled: false,
      verifierKey: '',
      residentTrayEnabled: false,
      protectExitWithPassword: false,
      autoStartInstalled: false
    };
    this._saveState(initial);
    return initial;
  }

  _saveState(nextState = this.state) {
    this.state = nextState;
    try {
      fs.mkdirSync(path.dirname(this.configPath), { recursive: true });
      fs.writeFileSync(this.configPath, JSON.stringify(this.state, null, 2), 'utf8');
    } catch {}
  }

  _loadSavedPeers() {
    try {
      if (fs.existsSync(this.savedPeersPath)) {
        const arr = JSON.parse(fs.readFileSync(this.savedPeersPath, 'utf8'));
        if (Array.isArray(arr)) return arr;
      }
    } catch {}
    return [];
  }

  _persistSavedPeers() {
    try {
      fs.mkdirSync(path.dirname(this.savedPeersPath), { recursive: true });
      fs.writeFileSync(this.savedPeersPath, JSON.stringify(this.savedPeers, null, 2), 'utf8');
    } catch {}
  }

  getPublicStatus() {
    return {
      deviceId: this.state.deviceId,
      alias: this.state.alias || os.hostname(),
      hostname: os.hostname(),
      username: os.userInfo().username,
      port: AGENT_PORT,
      isAdmin: this.isAdminCached,
      unattendedEnabled: Boolean(this.state.unattendedEnabled && this.state.verifierKey),
      residentTrayEnabled: Boolean(this.state.residentTrayEnabled),
      protectExitWithPassword: Boolean(this.state.protectExitWithPassword),
      autoStartInstalled: Boolean(this.state.autoStartInstalled),
      parentalEnabled: Boolean(this.parentalEngine?.policy?.enabled)
    };
  }

  verifyLocalUnattendedPassword(plainPassword) {
    if (!this.state.verifierKey) return false;
    const candidate = computeVerifierKey(this.state.deviceId, plainPassword);
    return candidate === this.state.verifierKey;
  }

  configureUnattendedAccess({ enabled, password, alias, residentTrayEnabled, protectExitWithPassword }) {
    if (alias && String(alias).trim()) {
      this.state.alias = String(alias).trim().slice(0, 48);
    }

    if (enabled) {
      if (password && String(password).trim().length >= 4) {
        this.state.verifierKey = computeVerifierKey(this.state.deviceId, String(password).trim());
      }
      if (!this.state.verifierKey) {
        throw new Error('Define una contraseña de al menos 4 caracteres para activar el Acceso Permanente.');
      }
      this.state.unattendedEnabled = true;
    } else if (enabled === false) {
      this.state.unattendedEnabled = false;
    }

    if (typeof residentTrayEnabled === 'boolean') {
      this.state.residentTrayEnabled = residentTrayEnabled;
    }
    if (typeof protectExitWithPassword === 'boolean') {
      this.state.protectExitWithPassword = protectExitWithPassword;
    }

    this._saveState();
    this._broadcastPresencePulse();
    this.callbacks.onAgentStateChanged?.(this.getPublicStatus());
    return this.getPublicStatus();
  }

  // Saved / Favorite Devices on the Controller PC (stores derived verifierKey so plain password is never stored!)
  getSavedPeersWithLiveStatus() {
    const out = [];
    const seenIds = new Set();

    for (const saved of this.savedPeers) {
      seenIds.add(saved.deviceId);
      const live = this.livePeers.get(saved.deviceId);
      out.push({
        ...saved,
        hasSavedKey: Boolean(saved.verifierKey),
        verifierKey: undefined,
        online: Boolean(live),
        ip: live?.ip || saved.lastIp || '',
        port: live?.port || saved.port || AGENT_PORT,
        hostname: live?.hostname || saved.hostname || 'Equipo Guardado',
        username: live?.username || saved.username || '',
        isAdmin: live ? live.isAdmin : Boolean(saved.isAdmin),
        unattendedEnabled: live ? live.unattendedEnabled : Boolean(saved.unattendedEnabled),
        parentalEnabled: live ? live.parentalEnabled : Boolean(saved.parentalEnabled),
        cloudCode: live?.cloudCode || '',
        viaCloud: Boolean(live?.viaCloud)
      });
    }

    // Append live discovered peers on LAN / Cloud that aren't saved as favorites yet
    for (const live of this.livePeers.values()) {
      if (seenIds.has(live.deviceId) || live.deviceId === this.state.deviceId) continue;
      out.push({
        deviceId: live.deviceId,
        label: live.hostname,
        favorite: false,
        hasSavedKey: false,
        online: true,
        ip: live.ip,
        port: live.port || AGENT_PORT,
        hostname: live.hostname,
        username: live.username || '',
        isAdmin: Boolean(live.isAdmin),
        unattendedEnabled: Boolean(live.unattendedEnabled),
        parentalEnabled: Boolean(live.parentalEnabled),
        cloudCode: live.cloudCode || '',
        viaCloud: Boolean(live.viaCloud)
      });
    }

    return out;
  }

  saveOrUpdatePeer({ deviceId, label, hostname, lastIp, port, password, favorite = true }) {
    const cleanId = String(deviceId || '').replace(/\D/g, '');
    if (!cleanId) throw new Error('ID de equipo inválido');

    let idx = this.savedPeers.findIndex((p) => p.deviceId === cleanId);
    const existing = idx >= 0 ? this.savedPeers[idx] : {};

    const next = {
      deviceId: cleanId,
      label: String(label || existing.label || hostname || cleanId).slice(0, 50),
      hostname: hostname || existing.hostname || '',
      lastIp: lastIp || existing.lastIp || '',
      port: Number(port) || existing.port || AGENT_PORT,
      favorite: typeof favorite === 'boolean' ? favorite : true,
      verifierKey:
        password && String(password).length > 0
          ? computeVerifierKey(cleanId, password)
          : existing.verifierKey || ''
    };

    if (idx >= 0) this.savedPeers[idx] = next;
    else this.savedPeers.unshift(next);

    this._persistSavedPeers();
    return this.getSavedPeersWithLiveStatus();
  }

  removeSavedPeer(deviceId) {
    const cleanId = String(deviceId || '').replace(/\D/g, '');
    this.savedPeers = this.savedPeers.filter((p) => p.deviceId !== cleanId);
    this._persistSavedPeers();
    return this.getSavedPeersWithLiveStatus();
  }

  getVerifierForPeer(deviceId, optionalPassword) {
    const cleanId = String(deviceId || '').replace(/\D/g, '');
    if (optionalPassword && String(optionalPassword).length > 0) {
      return computeVerifierKey(cleanId, optionalPassword);
    }
    const found = this.savedPeers.find((p) => p.deviceId === cleanId);
    return found?.verifierKey || '';
  }

  ingestDiscoveredAgent(agentInfo, ip) {
    if (!agentInfo || !agentInfo.deviceId || agentInfo.deviceId === this.state.deviceId) return;
    const key = String(agentInfo.deviceId);
    const prev = this.livePeers.get(key);
    const resolvedIp = ip || agentInfo.ip || prev?.ip || '';
    const resolvedCloudCode = agentInfo.cloudCode || prev?.cloudCode || '';
    this.livePeers.set(key, {
      deviceId: key,
      hostname: agentInfo.hostname || prev?.hostname || 'Equipo SOSPC',
      username: agentInfo.username || prev?.username || '',
      platform: agentInfo.platform || prev?.platform || 'Windows',
      isAdmin: typeof agentInfo.isAdmin === 'boolean' ? agentInfo.isAdmin : Boolean(prev?.isAdmin),
      unattendedEnabled:
        typeof agentInfo.unattendedEnabled === 'boolean'
          ? agentInfo.unattendedEnabled
          : Boolean(prev?.unattendedEnabled),
      parentalEnabled:
        typeof agentInfo.parentalEnabled === 'boolean'
          ? agentInfo.parentalEnabled
          : Boolean(prev?.parentalEnabled),
      ip: resolvedIp,
      port: Number(agentInfo.port) || prev?.port || AGENT_PORT,
      cloudCode: resolvedCloudCode,
      viaCloud: Boolean(agentInfo.viaCloud || (resolvedCloudCode && !ip)),
      lastSeen: Date.now()
    });

    // Update last known IP on saved favorite automatically!
    const saved = this.savedPeers.find((p) => p.deviceId === key);
    if (saved && resolvedIp && saved.lastIp !== resolvedIp) {
      saved.lastIp = resolvedIp;
      if (agentInfo.hostname) saved.hostname = agentInfo.hostname;
      this._persistSavedPeers();
    }
  }

  _isIpLockedOut(ip) {
    const rec = this.authFailures.get(ip);
    if (!rec) return false;
    if (Date.now() > rec.lockedUntil) {
      this.authFailures.delete(ip);
      return false;
    }
    return rec.fails >= 5;
  }

  _recordAuthFailure(ip) {
    const rec = this.authFailures.get(ip) || { fails: 0, lockedUntil: 0 };
    rec.fails += 1;
    if (rec.fails >= 5) {
      rec.lockedUntil = Date.now() + 60000;
    }
    this.authFailures.set(ip, rec);
  }

  _verifyProof(nonceHex, candidateProofHex, remoteIp) {
    if (this._isIpLockedOut(remoteIp)) {
      throw new Error('Demasiados intentos fallidos. Espera 60 segundos.');
    }
    if (!this.state.unattendedEnabled || !this.state.verifierKey) {
      throw new Error('Este equipo no tiene habilitado el Acceso Permanente con contraseña.');
    }
    const expected = computeChallengeHmac(this.state.verifierKey, nonceHex);
    const a = Buffer.from(expected, 'hex');
    const b = Buffer.from(String(candidateProofHex || ''), 'hex');
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
      this._recordAuthFailure(remoteIp);
      return false;
    }
    this.authFailures.delete(remoteIp);
    return true;
  }

  async start() {
    try {
      if (this.checkIsAdminFn) {
        this.isAdminCached = await this.checkIsAdminFn();
      }
    } catch {}

    await this._startTcpAgentServer();
    this._startUdpMulticastDiscovery();
  }

  _startTcpAgentServer() {
    if (this.httpServer) return Promise.resolve();

    return new Promise((resolve) => {
      const srv = http.createServer((req, res) => this._handleAgentHttp(req, res));
      const wss = new WebSocketServer({ server: srv, maxPayload: 32 * 1024 * 1024 });
      wss.on('error', () => {});

      srv.on('error', () => {
        try { wss.close(); } catch {}
        resolve();
      });

      srv.listen(AGENT_PORT, '0.0.0.0', () => {
        this.httpServer = srv;
        this.wss = wss;
        resolve();
      });

      wss.on('connection', (ws, req) => this._handleIncomingControllerWs(ws, req));
    });
  }

  _handleAgentHttp(req, res) {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');

    if (req.method === 'OPTIONS') {
      res.writeHead(204);
      res.end();
      return;
    }

    const sendJson = (obj, status = 200) => {
      const payload = JSON.stringify(obj);
      res.writeHead(status, {
        'Content-Type': 'application/json; charset=utf-8',
        'Content-Length': Buffer.byteLength(payload, 'utf8'),
        Connection: 'close'
      });
      res.end(payload);
    };

    const urlObj = new URL(req.url || '/', 'http://localhost');
    const remoteIp = req.socket?.remoteAddress || 'unknown';

    // 1. Public discovery handshake (used by Rust LAN Scanner & peer checks)
    if (urlObj.pathname === '/sospc-hello') {
      sendJson({
        app: 'SOSPC_AGENT',
        deviceId: this.state.deviceId,
        hostname: this.state.alias || os.hostname(),
        username: os.userInfo().username,
        platform: `Windows (${os.release()})`,
        isAdmin: this.isAdminCached,
        unattendedEnabled: Boolean(this.state.unattendedEnabled && this.state.verifierKey),
        parentalEnabled: Boolean(this.parentalEngine?.policy?.enabled),
        version: this.appVersion,
        port: AGENT_PORT
      });
      return;
    }

    // 2. Single-use Challenge Nonce for Remote Parental Control API
    if (urlObj.pathname === '/sospc-nonce') {
      const now = Date.now();
      for (const [n, exp] of this.httpNonces) {
        if (now > exp) this.httpNonces.delete(n);
      }
      const nonce = crypto.randomBytes(24).toString('hex');
      this.httpNonces.set(nonce, now + 30000);
      sendJson({
        ok: true,
        nonce,
        deviceId: this.state.deviceId,
        hostname: this.state.alias || os.hostname(),
        unattendedEnabled: Boolean(this.state.unattendedEnabled && this.state.verifierKey)
      });
      return;
    }

    // 3. Authenticated Parental Control & Remote Device Management RPC
    if (urlObj.pathname === '/sospc-parental' && req.method === 'POST') {
      let raw = '';
      req.on('data', (c) => {
        if (raw.length < 256 * 1024) raw += c.toString('utf8');
      });
      req.on('end', async () => {
        try {
          const body = JSON.parse(raw || '{}');
          const { nonce, proof, command, params = {} } = body;
          const exp = this.httpNonces.get(nonce);
          this.httpNonces.delete(nonce);
          if (!exp || Date.now() > exp) {
            sendJson({ ok: false, error: 'Desafío de seguridad expirado. Reintenta.' }, 401);
            return;
          }
          if (!this._verifyProof(nonce, proof, remoteIp)) {
            sendJson({ ok: false, error: 'Contraseña de Acceso Permanente incorrecta.' }, 403);
            return;
          }

          const result = await this._executeParentalCommand(command, params);
          sendJson({ ok: true, result });
        } catch (err) {
          sendJson({ ok: false, error: err.message || 'Error en comando parental' }, 400);
        }
      });
      return;
    }

    sendJson({ app: 'SOSPC_AGENT', status: 'online' });
  }

  async _executeParentalCommand(command, params) {
    if (!this.parentalEngine) throw new Error('Motor parental no disponible');

    switch (command) {
      case 'get_snapshot': {
        const snap = await this.parentalEngine.getLiveActivitySnapshot();
        return { ...snap, isAdmin: this.isAdminCached, agent: this.getPublicStatus() };
      }
      case 'set_internet_paused':
        return this.parentalEngine.setInternetPaused(Boolean(params.paused));
      case 'update_policy':
        return this.parentalEngine.updatePolicy(params.policy || {});
      case 'kill_app':
        return this.parentalEngine.killAndOptionallyBlockApp(params);
      case 'power_action':
        return this.parentalEngine.executePowerAction(params.action);
      case 'screen_message':
        this.callbacks.onShowOverlayNotice?.({
          title: params.title || '💬 Mensaje Familiar SOSPC',
          message: params.message || '',
          durationSec: Number(params.durationSec) || 12
        });
        return { shown: true };
      default:
        throw new Error(`Comando desconocido: ${command}`);
    }
  }

  // Direct Controller -> Agent WebSocket Session (Controller connects directly to notebook's :47819!)
  _handleIncomingControllerWs(ws, req) {
    const remoteIp = req.socket?.remoteAddress || 'unknown';
    const nonce = crypto.randomBytes(24).toString('hex');
    let authenticated = false;

    const authTimer = setTimeout(() => {
      if (!authenticated) {
        try { ws.close(4002, 'Tiempo de autenticación agotado'); } catch {}
      }
    }, 35000);

    // Send Challenge immediately
    ws.send(
      JSON.stringify({
        type: 'agent_challenge',
        nonce,
        deviceId: this.state.deviceId,
        hostname: this.state.alias || os.hostname(),
        username: os.userInfo().username,
        isAdmin: this.isAdminCached,
        unattendedEnabled: Boolean(this.state.unattendedEnabled && this.state.verifierKey)
      })
    );

    const grantSessionAccess = (viewOnly = false, controllerName = 'Equipo Remoto') => {
      authenticated = true;
      clearTimeout(authTimer);

      if (this.activeControllerWs && this.activeControllerWs !== ws) {
        try { this.activeControllerWs.close(4003, 'Sesión tomada por nueva conexión'); } catch {}
      }
      this.activeControllerWs = ws;

      ws.send(
        JSON.stringify({
          type: 'auth_ok',
          viewOnly: Boolean(viewOnly),
          hostInfo: {
            deviceId: this.state.deviceId,
            hostname: this.state.alias || os.hostname(),
            username: os.userInfo().username,
            platform: `Windows (${os.release()})`,
            isAdmin: this.isAdminCached
          }
        })
      );

      // Instruct local renderer to start streaming desktop tracks/frames to this activeControllerWs!
      this.callbacks.onStartAgentStreaming?.({
        controllerName,
        viewOnly: Boolean(viewOnly)
      });
    };

    ws.on('message', (data, isBinary) => {
      if (isBinary) return;
      let msg;
      try {
        msg = JSON.parse(data.toString('utf8'));
      } catch {
        return;
      }

      if (!authenticated) {
        if (msg.type === 'agent_auth' && msg.mode === 'unattended') {
          try {
            if (this._verifyProof(nonce, msg.proof, remoteIp)) {
              grantSessionAccess(Boolean(msg.viewOnly), msg.controllerName || 'Administrador SOSPC');
            } else {
              ws.send(JSON.stringify({ type: 'auth_fail', reason: 'Contraseña de acceso permanente incorrecta.' }));
              ws.close(4001, 'Contraseña incorrecta');
            }
          } catch (err) {
            ws.send(JSON.stringify({ type: 'auth_fail', reason: err.message }));
            ws.close(4001, err.message);
          }
        } else if (msg.type === 'agent_auth' && msg.mode === 'interactive') {
          const reqId = crypto.randomBytes(6).toString('hex');
          this.pendingInteractiveApprovals.set(reqId, {
            approve: () => grantSessionAccess(Boolean(msg.viewOnly), msg.controllerName || 'Técnico SOSPC'),
            reject: () => {
              try {
                ws.send(JSON.stringify({ type: 'auth_fail', reason: 'El usuario rechazó la solicitud.' }));
                ws.close(4004, 'Rechazado');
              } catch {}
            }
          });
          this.callbacks.onInteractiveApprovalRequest?.({
            reqId,
            controllerName: msg.controllerName || 'Técnico SOSPC',
            remoteIp
          });
        }
        return;
      }

      // Forward authenticated controller packets (mouse/keyboard input, WebRTC signaling, chat, file transfer)
      this.callbacks.onControllerPacket?.(msg);
    });

    ws.on('close', () => {
      clearTimeout(authTimer);
      if (this.activeControllerWs === ws) {
        this.activeControllerWs = null;
        this.callbacks.onStopAgentStreaming?.();
      }
    });

    ws.on('error', () => {});
  }

  sendToActiveController(payload, isBinary = false) {
    if (!this.activeControllerWs || this.activeControllerWs.readyState !== 1) return false;
    try {
      if (isBinary) {
        this.activeControllerWs.send(payload, { binary: true });
      } else {
        this.activeControllerWs.send(JSON.stringify(payload));
      }
      return true;
    } catch {
      return false;
    }
  }

  resolveInteractiveApproval(reqId, accepted) {
    const entry = this.pendingInteractiveApprovals.get(reqId);
    if (!entry) return false;
    this.pendingInteractiveApprovals.delete(reqId);
    if (accepted) entry.approve();
    else entry.reject();
    return true;
  }

  // Controller-side helper to call a Remote Notebook's Parental RPC over LAN HTTP
  async callRemoteParentalRpc({ host, port = AGENT_PORT, deviceId, password, command, params = {} }) {
    const baseUrl = `http://${host}:${Number(port) || AGENT_PORT}`;
    const nonceRes = await fetch(`${baseUrl}/sospc-nonce`, {
      signal: AbortSignal.timeout(5000)
    });
    if (!nonceRes.ok) throw new Error('No se pudo contactar con el equipo remoto en la red.');
    const nonceData = await nonceRes.json();
    if (!nonceData.unattendedEnabled) {
      throw new Error('TARGET_HAS_NO_PASSWORD');
    }

    const targetId = deviceId || nonceData.deviceId;
    const verifierKey = this.getVerifierForPeer(targetId, password);
    if (!verifierKey) {
      throw new Error('NEED_PASSWORD');
    }

    const proof = computeChallengeHmac(verifierKey, nonceData.nonce);
    const rpcRes = await fetch(`${baseUrl}/sospc-parental`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        nonce: nonceData.nonce,
        proof,
        command,
        params
      }),
      signal: AbortSignal.timeout(9000)
    });

    const rpcData = await rpcRes.json().catch(() => ({}));
    if (!rpcRes.ok || !rpcData.ok) {
      throw new Error(rpcData.error || `Error HTTP ${rpcRes.status}`);
    }
    return rpcData.result;
  }

  // Controller-side helper to compute HMAC proof for WebSocket agent_challenge
  buildWsChallengeProof(deviceId, nonce, optionalPassword) {
    const verifierKey = this.getVerifierForPeer(deviceId, optionalPassword);
    if (!verifierKey) return null;
    return computeChallengeHmac(verifierKey, nonce);
  }

  // UDP Multicast + Subnet Broadcast Auto-Discovery (Peers appear in <2s automatically!)
  _startUdpMulticastDiscovery() {
    if (this.discoverySocket) return;
    try {
      const sock = dgram.createSocket({ type: 'udp4', reuseAddr: true });
      sock.on('error', () => {});

      sock.on('message', (msg, rinfo) => {
        try {
          const data = JSON.parse(msg.toString('utf8'));
          if (data.app !== 'SOSPC_PEER_V3') return;
          if (!data.deviceId || data.deviceId === this.state.deviceId) return;
          const ip = rinfo.address || data.ip;
          if (!ip) return;

          const existed = this.livePeers.has(data.deviceId);
          this.ingestDiscoveredAgent(data, ip);
          if (!existed) {
            this.callbacks.onPeersChanged?.(this.getSavedPeersWithLiveStatus());
          }
        } catch {}
      });

      sock.bind(DISCOVERY_PORT, () => {
        try { sock.setBroadcast(true); } catch {}
        try { sock.setMulticastTTL(2); } catch {}
        const ifaces = getActiveLanInterfaces();
        for (const iface of ifaces) {
          try { sock.addMembership(MULTICAST_ADDR, iface.address); } catch {}
        }
        try { sock.addMembership(MULTICAST_ADDR); } catch {}

        this._broadcastPresencePulse();
        this.beaconTimer = setInterval(() => this._broadcastPresencePulse(), 3000);
      });

      this.discoverySocket = sock;

      this.pruneTimer = setInterval(() => {
        const now = Date.now();
        let changed = false;
        for (const [id, p] of this.livePeers) {
          const ttl = p.cloudCode ? 45000 : 15000;
          if (now - p.lastSeen > ttl) {
            this.livePeers.delete(id);
            changed = true;
          }
        }
        if (changed) {
          this.callbacks.onPeersChanged?.(this.getSavedPeersWithLiveStatus());
        }
      }, 4000);
    } catch {}
  }

  _broadcastPresencePulse() {
    if (!this.discoverySocket) return;
    const ifaces = getActiveLanInterfaces();
    const targets = new Set([MULTICAST_ADDR, '255.255.255.255']);
    for (const iface of ifaces) {
      if (iface.broadcast) targets.add(iface.broadcast);
    }

    const payload = Buffer.from(
      JSON.stringify({
        app: 'SOSPC_PEER_V3',
        deviceId: this.state.deviceId,
        hostname: this.state.alias || os.hostname(),
        username: os.userInfo().username,
        isAdmin: this.isAdminCached,
        unattendedEnabled: Boolean(this.state.unattendedEnabled && this.state.verifierKey),
        parentalEnabled: Boolean(this.parentalEngine?.policy?.enabled),
        ip: ifaces[0]?.address || '',
        port: AGENT_PORT
      })
    );

    for (const addr of targets) {
      try {
        this.discoverySocket.send(payload, 0, payload.length, DISCOVERY_PORT, addr);
      } catch {}
    }
  }

  // Install / Uninstall Permanent Background Windows Service (Scheduled Task ONLOGON HIGHEST + Registry Fallback + Firewall)
  installPermanentResident({ appIsPackaged, currentExePath, unpackedAppDir, isPortableRun, appArgs = [] }) {
    return new Promise((resolve, reject) => {
      let targetExe = currentExePath;
      let copyCmd = '';

      if (appIsPackaged) {
        if (isPortableRun && unpackedAppDir) {
          // Copy the FULL unpacked Electron+Rust folder so Windows starts it in <1s without %TEMP% extraction!
          const permanentDir = 'C:\\ProgramData\\SOSPC-Toolkit\\app';
          const exeName = path.basename(unpackedAppDir ? process.execPath : currentExePath);
          const permanentExe = `${permanentDir}\\${exeName}`;
          if (path.resolve(unpackedAppDir).toLowerCase() !== permanentDir.toLowerCase()) {
            copyCmd =
              `New-Item -ItemType Directory -Force -Path '${permanentDir}' | Out-Null; ` +
              `robocopy '${unpackedAppDir.replace(/'/g, "''")}' '${permanentDir}' /MIR /NFL /NDL /NJH /NJS /NP | Out-Null; `;
          }
          targetExe = permanentExe;
        } else {
          // Already installed via Setup.exe into Program Files / LocalAppData\Programs!
          targetExe = process.execPath;
        }
      }

      const taskRunCmd = !appIsPackaged && appArgs.length
        ? `\\"${targetExe}\\" \\"${appArgs[0]}\\" --tray`
        : `\\"${targetExe}\\" --tray`;

      const regRunVal = !appIsPackaged && appArgs.length
        ? `"${targetExe}" "${appArgs[0]}" --tray`
        : `"${targetExe}" --tray`;

      const psInner = [
        copyCmd,
        `netsh advfirewall firewall delete rule name="SOSPC Toolkit Agent TCP" | Out-Null; `,
        `netsh advfirewall firewall delete rule name="SOSPC Toolkit Agent UDP" | Out-Null; `,
        `netsh advfirewall firewall add rule name="SOSPC Toolkit Agent TCP" dir=in action=allow protocol=TCP localport=47819,47820 profile=any | Out-Null; `,
        `netsh advfirewall firewall add rule name="SOSPC Toolkit Agent UDP" dir=in action=allow protocol=UDP localport=47821,47822 profile=any | Out-Null; `,
        `schtasks /Create /F /TN "${SCHEDULED_TASK_NAME}" /TR "${taskRunCmd}" /SC ONLOGON /RL HIGHEST | Out-Null; `,
        `Set-ItemProperty -Path 'HKLM:\\Software\\Microsoft\\Windows\\CurrentVersion\\Run' -Name '${SCHEDULED_TASK_NAME}' -Value '${regRunVal.replace(/'/g, "''")}' -ErrorAction SilentlyContinue`
      ].join('');

      const encoded = Buffer.from(psInner, 'utf16le').toString('base64');
      const elevatePs = `Start-Process powershell.exe -ArgumentList '-NoProfile -NonInteractive -ExecutionPolicy Bypass -EncodedCommand ${encoded}' -Verb RunAs -Wait -WindowStyle Hidden`;

      execFile(
        'powershell.exe',
        ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', elevatePs],
        { windowsHide: true, timeout: 60000 },
        (err) => {
          if (err) {
            reject(new Error('Instalación cancelada o sin confirmación de Administrador (UAC).'));
            return;
          }
          this.state.autoStartInstalled = true;
          this.state.residentTrayEnabled = true;
          this._saveState();
          this.callbacks.onAgentStateChanged?.(this.getPublicStatus());
          resolve(this.getPublicStatus());
        }
      );
    });
  }

  uninstallPermanentResident(passwordIfProtected) {
    if (this.state.protectExitWithPassword && this.state.verifierKey) {
      if (!this.verifyLocalUnattendedPassword(passwordIfProtected)) {
        return Promise.reject(new Error('Contraseña requerida para desactivar el modo residente / control parental.'));
      }
    }

    return new Promise((resolve, reject) => {
      const psInner =
        `schtasks /Delete /F /TN "${SCHEDULED_TASK_NAME}" | Out-Null; ` +
        `Remove-ItemProperty -Path 'HKLM:\\Software\\Microsoft\\Windows\\CurrentVersion\\Run' -Name '${SCHEDULED_TASK_NAME}' -ErrorAction SilentlyContinue`;
      const encoded = Buffer.from(psInner, 'utf16le').toString('base64');
      const elevatePs = `Start-Process powershell.exe -ArgumentList '-NoProfile -NonInteractive -ExecutionPolicy Bypass -EncodedCommand ${encoded}' -Verb RunAs -Wait -WindowStyle Hidden`;

      execFile(
        'powershell.exe',
        ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', elevatePs],
        { windowsHide: true, timeout: 30000 },
        (err) => {
          if (err) {
            reject(new Error('No se pudo quitar la tarea programada (requiere permiso UAC).'));
            return;
          }
          this.state.autoStartInstalled = false;
          this._saveState();
          this.callbacks.onAgentStateChanged?.(this.getPublicStatus());
          resolve(this.getPublicStatus());
        }
      );
    });
  }

  stop() {
    if (this.beaconTimer) clearInterval(this.beaconTimer);
    if (this.pruneTimer) clearInterval(this.pruneTimer);
    if (this.discoverySocket) {
      try { this.discoverySocket.close(); } catch {}
      this.discoverySocket = null;
    }
    if (this.activeControllerWs) {
      try { this.activeControllerWs.close(); } catch {}
      this.activeControllerWs = null;
    }
    if (this.wss) {
      try { this.wss.close(); } catch {}
      this.wss = null;
    }
    if (this.httpServer) {
      try { this.httpServer.close(); } catch {}
      this.httpServer = null;
    }
  }
}

module.exports = {
  PermanentDeviceAgent,
  AGENT_PORT
};
