const fs = require('fs');
const path = require('path');
const https = require('https');
const dns = require('dns');
const { spawn } = require('child_process');

function parseJsonBomSafe(rawText) {
  if (!rawText) return null;
  const clean = String(rawText).replace(/^\uFEFF/, '').trim();
  const objIdx = clean.indexOf('{');
  const arrIdx = clean.indexOf('[');
  let start = -1;
  if (objIdx >= 0 && arrIdx >= 0) start = Math.min(objIdx, arrIdx);
  else start = Math.max(objIdx, arrIdx);
  if (start === -1) return null;
  try {
    return JSON.parse(clean.slice(start));
  } catch {
    return null;
  }
}

const DEFAULT_REMOTE_CLOUD_CONFIG = {
  signalApiUrl: 'https://sospc.cl/api/toolkit-remote.php',
  adminToken: process.env.SOSPC_ADMIN_TOKEN || '',
  customTurnUrl: '',
  customTurnUser: '',
  customTurnCredential: ''
};

const CLOUDFLARED_DOWNLOAD_URL =
  'https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-windows-amd64.exe';

function downloadFileWithRedirects(url, destPath, onProgress) {
  return new Promise((resolve, reject) => {
    const request = (currentUrl, redirectsLeft) => {
      if (redirectsLeft <= 0) {
        reject(new Error('Demasiadas redirecciones al descargar el motor de túnel.'));
        return;
      }
      https
        .get(currentUrl, { headers: { 'User-Agent': 'SOSPC-Toolkit/2.9' } }, (res) => {
          if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
            res.resume();
            const nextUrl = new URL(res.headers.location, currentUrl).toString();
            request(nextUrl, redirectsLeft - 1);
            return;
          }
          if (res.statusCode !== 200) {
            res.resume();
            reject(new Error(`Descarga falló con HTTP ${res.statusCode}`));
            return;
          }

          const total = Number(res.headers['content-length']) || 0;
          let received = 0;
          let lastPct = -1;
          const tmpPath = `${destPath}.part`;
          fs.mkdirSync(path.dirname(destPath), { recursive: true });
          const out = fs.createWriteStream(tmpPath);

          res.on('data', (chunk) => {
            received += chunk.length;
            if (total > 0 && onProgress) {
              const pct = Math.min(99, Math.round((received / total) * 100));
              if (pct !== lastPct) {
                lastPct = pct;
                onProgress(pct);
              }
            }
          });

          res.pipe(out);

          out.on('finish', () => {
            out.close(() => {
              try {
                fs.renameSync(tmpPath, destPath);
                onProgress?.(100);
                resolve(destPath);
              } catch (err) {
                reject(err);
              }
            });
          });

          out.on('error', (err) => {
            try { fs.unlinkSync(tmpPath); } catch {}
            reject(err);
          });
        })
        .on('error', reject);
    };

    request(url, 6);
  });
}

/**
 * Self-hosted Internet Tunnel pointing straight to Technician's local port (127.0.0.1:47820).
 * Bypasses ISP CGNAT / closed router ports using Technician's own PC & Internet with $0 cost.
 */
class SelfHostedTunnelManager {
  constructor(userDataDir, onStatus) {
    this.userDataDir = userDataDir;
    this.onStatus = onStatus;
    this.proc = null;
    this.publicHttpsUrl = null;
    this.publicWssUrl = null;
    this.slug = null;
    this.starting = false;
  }

  resolveBinaryPath() {
    const candidates = [];
    if (process.resourcesPath) {
      candidates.push(path.join(process.resourcesPath, 'app.asar.unpacked', 'assets', 'bin', 'cloudflared.exe'));
    }
    candidates.push(path.join(__dirname, '..', '..', 'assets', 'bin', 'cloudflared.exe'));
    candidates.push(path.join(this.userDataDir, 'bin', 'cloudflared.exe'));

    for (const c of candidates) {
      try {
        if (fs.existsSync(c) && fs.statSync(c).size > 1024 * 1024) return c;
      } catch {}
    }
    return null;
  }

  async ensureBinary() {
    const existing = this.resolveBinaryPath();
    if (existing) return existing;

    const target = path.join(this.userDataDir, 'bin', 'cloudflared.exe');
    this.onStatus?.({
      state: 'downloading',
      progress: 0,
      message: 'Descargando conector de túnel seguro por única vez...'
    });

    await downloadFileWithRedirects(CLOUDFLARED_DOWNLOAD_URL, target, (pct) => {
      this.onStatus?.({
        state: 'downloading',
        progress: pct,
        message: `Instalando conector de túnel directo (${pct}%)...`
      });
    });

    return target;
  }

  async start(localPort = 47820) {
    if (this.publicWssUrl && this.proc) {
      return this.getInfo();
    }
    if (this.starting) {
      throw new Error('El túnel ya se está iniciando, espera unos segundos...');
    }

    this.starting = true;
    this.stop();
    this.starting = true;

    try {
      const binPath = await this.ensureBinary();
      this.onStatus?.({
        state: 'connecting',
        message: 'Abriendo túnel directo hacia tu PC (saltando CGNAT/router)...'
      });

      return await new Promise((resolve, reject) => {
        let settled = false;
        let detectedSlug = null;
        let edgeRegistered = false;
        let finalizing = false;

        const proc = spawn(
          binPath,
          [
            'tunnel',
            '--url',
            `http://127.0.0.1:${Number(localPort) || 47820}`,
            '--no-autoupdate',
            '--metrics',
            '127.0.0.1:0'
          ],
          { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] }
        );
        this.proc = proc;

        const timer = setTimeout(() => {
          if (!settled) {
            settled = true;
            this.starting = false;
            this.stop();
            reject(new Error('Tiempo agotado al abrir túnel a Internet. Verifica tu conexión.'));
          }
        }, 28000);

        const maybeFinalize = async () => {
          if (settled || finalizing || !detectedSlug || !edgeRegistered) return;
          finalizing = true;
          const hostname = `${detectedSlug}.trycloudflare.com`;

          // Poll authoritative public DNS (1.1.1.1 / 8.8.8.8) first so Windows OS getaddrinfo
          // never caches a premature NXDOMAIN response while the subdomain propagates (~2s).
          const resolver = new dns.promises.Resolver();
          try {
            resolver.setServers(['1.1.1.1', '1.0.0.1', '8.8.8.8']);
          } catch {}

          for (let i = 0; i < 15; i++) {
            await new Promise((r) => setTimeout(r, 750));
            try {
              const ips = await resolver.resolve4(hostname);
              if (ips && ips.length > 0) break;
            } catch {}
          }

          if (!settled && this.proc === proc) {
            settled = true;
            clearTimeout(timer);
            this.starting = false;
            this.slug = detectedSlug;
            this.publicHttpsUrl = `https://${hostname}`;
            this.publicWssUrl = `wss://${hostname}`;
            const info = this.getInfo();
            this.onStatus?.({ state: 'online', ...info });
            resolve(info);
          }
        };

        const handleOutput = (chunk) => {
          const text = chunk.toString('utf8');
          const match = text.match(/https:\/\/([a-z0-9-]+)\.trycloudflare\.com/i);
          if (match && !detectedSlug) {
            detectedSlug = match[1].toLowerCase();
          }
          if (/Registered tunnel connection/i.test(text)) {
            edgeRegistered = true;
          }
          if (detectedSlug && edgeRegistered) {
            maybeFinalize();
          }
        };

        proc.stdout.on('data', handleOutput);
        proc.stderr.on('data', handleOutput);

        proc.on('error', (err) => {
          if (!settled) {
            settled = true;
            clearTimeout(timer);
            this.starting = false;
            reject(err);
          }
          this.onStatus?.({ state: 'offline', message: err.message });
        });

        proc.on('exit', () => {
          this.proc = null;
          this.publicHttpsUrl = null;
          this.publicWssUrl = null;
          this.slug = null;
          this.starting = false;
          if (!settled) {
            settled = true;
            clearTimeout(timer);
            reject(new Error('El proceso de túnel se cerró inesperadamente.'));
          }
          this.onStatus?.({ state: 'offline' });
        });
      });
    } catch (err) {
      this.starting = false;
      this.onStatus?.({ state: 'offline', message: err.message });
      throw err;
    }
  }

  getInfo() {
    return {
      active: Boolean(this.proc && this.publicWssUrl),
      httpsUrl: this.publicHttpsUrl,
      wssUrl: this.publicWssUrl,
      slug: this.slug
    };
  }

  stop() {
    if (this.proc) {
      try {
        this.proc.kill();
      } catch {}
      this.proc = null;
    }
    this.publicHttpsUrl = null;
    this.publicWssUrl = null;
    this.slug = null;
    this.starting = false;
    this.onStatus?.({ state: 'offline' });
  }
}

/**
 * Cloud & Self-Hosted Signaling Client for 6-digit PIN Waiting Room + WebRTC Offer/Answer/ICE.
 */
class RemoteSignalClient {
  constructor(userDataDir) {
    this.configPath = path.join(userDataDir, 'sospc-remote-wan.json');
    this.config = this.loadConfig();
  }

  loadConfig() {
    try {
      if (fs.existsSync(this.configPath)) {
        const parsed = parseJsonBomSafe(fs.readFileSync(this.configPath, 'utf8'));
        if (parsed && typeof parsed === 'object') {
          return {
            ...DEFAULT_REMOTE_CLOUD_CONFIG,
            ...parsed
          };
        }
      }
    } catch {}
    return { ...DEFAULT_REMOTE_CLOUD_CONFIG };
  }

  saveConfig(next) {
    this.config = { ...this.config, ...next };
    try {
      fs.mkdirSync(path.dirname(this.configPath), { recursive: true });
      fs.writeFileSync(this.configPath, JSON.stringify(this.config, null, 2), 'utf8');
    } catch {}
    return this.getPublicConfig();
  }

  getPublicConfig() {
    const iceServers = [
      { urls: ['stun:stun.cloudflare.com:3478', 'stun:stun.l.google.com:19302', 'stun:stun1.l.google.com:19302'] }
    ];
    if (this.config.customTurnUrl) {
      const turnEntry = { urls: this.config.customTurnUrl };
      if (this.config.customTurnUser) turnEntry.username = this.config.customTurnUser;
      if (this.config.customTurnCredential) turnEntry.credential = this.config.customTurnCredential;
      iceServers.push(turnEntry);
    }
    return {
      signalApiUrl: this.config.signalApiUrl,
      hasAdminToken: Boolean(this.config.adminToken),
      hasCustomTurn: Boolean(this.config.customTurnUrl),
      customTurnUrl: this.config.customTurnUrl || '',
      customTurnUser: this.config.customTurnUser || '',
      iceServers
    };
  }

  async apiCall(action, { method = 'GET', query = '', body = null, admin = false, baseUrlOverride = '' } = {}) {
    const base = (baseUrlOverride || this.config.signalApiUrl || DEFAULT_REMOTE_CLOUD_CONFIG.signalApiUrl).trim();
    const sep = base.includes('?') ? '&' : '?';
    const url = `${base}${sep}action=${encodeURIComponent(action)}${query ? '&' + query : ''}`;
    const headers = { 'Content-Type': 'application/json' };
    if (admin && this.config.adminToken) {
      headers['X-Admin-Token'] = this.config.adminToken;
    }

    let lastErr = null;
    for (let attempt = 0; attempt < 4; attempt++) {
      try {
        const res = await fetch(url, {
          method,
          headers,
          body: body ? JSON.stringify(body) : undefined,
          signal: AbortSignal.timeout(8000)
        });

        const rawText = await res.text().catch(() => '');
        const data = parseJsonBomSafe(rawText);
        if (!res.ok) {
          throw new Error(data?.error || `HTTP ${res.status}`);
        }
        return data;
      } catch (err) {
        lastErr = err;
        const msg = String(err?.cause?.code || err?.message || '');
        if (attempt < 3 && /ENOTFOUND|EAI_AGAIN|fetch failed/i.test(msg)) {
          await new Promise((r) => setTimeout(r, 1200));
          continue;
        }
        throw err;
      }
    }
    throw lastErr;
  }

  registerClient(payload, baseUrlOverride = '') {
    return this.apiCall('register_client', { method: 'POST', body: payload, baseUrlOverride });
  }

  listWaitingClients(baseUrlOverride = '') {
    return this.apiCall('list_waiting', { admin: true, baseUrlOverride });
  }

  claimRoom(payload, baseUrlOverride = '') {
    return this.apiCall('claim_room', { method: 'POST', admin: true, body: payload, baseUrlOverride });
  }

  sendSignal(payload, baseUrlOverride = '') {
    const isAdmin = payload?.role === 'admin';
    return this.apiCall('signal_send', { method: 'POST', admin: isAdmin, body: payload, baseUrlOverride });
  }

  pollSignal({ code, role, after = 0, secret = '' }, baseUrlOverride = '') {
    const q = `code=${encodeURIComponent(code)}&role=${encodeURIComponent(role)}&after=${encodeURIComponent(after)}${
      secret ? `&secret=${encodeURIComponent(secret)}` : ''
    }`;
    return this.apiCall('signal_poll', { admin: role === 'admin', query: q, baseUrlOverride });
  }

  publishTunnel(payload) {
    return this.apiCall('publish_tunnel', { method: 'POST', admin: true, body: payload });
  }
}

/**
 * Encodes / Decodes compact SOSPC Direct Internet Code:
 * Format: "SOSPC-<slug>-<pin>" or "LAN-<ip>:<port>-<pin>" or plain 6-digit code "482913"
 */
function buildDirectConnectCode({ slug, host, port, pin }) {
  const cleanPin = String(pin || '').trim();
  if (slug) {
    return `SOSPC:${slug}:${cleanPin}`;
  }
  if (host) {
    return `SOSPC:${host}:${port || 47820}:${cleanPin}`;
  }
  return cleanPin;
}

module.exports = {
  SelfHostedTunnelManager,
  RemoteSignalClient,
  buildDirectConnectCode
};
