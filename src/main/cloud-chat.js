const fs = require('fs');
const path = require('path');

const DEFAULT_CLOUD_CONFIG = {
  apiUrl: 'https://sospc.cl/api/toolkit-chat.php',
  adminToken: process.env.SOSPC_ADMIN_TOKEN || '',
  whatsappUrl: 'https://sospc.cl/soporte-online.php'
};

class CloudChatClient {
  constructor(userDataDir) {
    this.configPath = path.join(userDataDir, 'sospc-cloud-chat.json');
    this.config = this.loadConfig();
    this.heartbeatTimer = null;
    this.isAdminOnline = false;
  }

  loadConfig() {
    try {
      if (fs.existsSync(this.configPath)) {
        const raw = fs.readFileSync(this.configPath, 'utf8').replace(/^\uFEFF/, '').trim();
        return { ...DEFAULT_CLOUD_CONFIG, ...JSON.parse(raw) };
      }
    } catch {}
    return { ...DEFAULT_CLOUD_CONFIG };
  }

  saveConfig(next) {
    this.config = { ...this.config, ...next };
    try {
      fs.mkdirSync(path.dirname(this.configPath), { recursive: true });
      fs.writeFileSync(this.configPath, JSON.stringify(this.config, null, 2), 'utf8');
    } catch {}
    return this.getConfig();
  }

  getConfig() {
    return {
      apiUrl: this.config.apiUrl,
      whatsappUrl: this.config.whatsappUrl,
      hasToken: Boolean(this.config.adminToken),
      isAdminOnline: this.isAdminOnline
    };
  }

  async request(action, { method = 'GET', query = '', body = null, admin = false } = {}) {
    const base = (this.config.apiUrl || DEFAULT_CLOUD_CONFIG.apiUrl).trim();
    const url = `${base}?action=${encodeURIComponent(action)}${query ? '&' + query : ''}`;
    const headers = { 'Content-Type': 'application/json' };
    if (admin && this.config.adminToken) {
      headers['X-Admin-Token'] = this.config.adminToken;
    }

    const res = await fetch(url, {
      method,
      headers,
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(8000)
    });
    const rawText = await res.text().catch(() => '');
    const clean = String(rawText).replace(/^\uFEFF/, '').trim();
    const idx = clean.indexOf('{');
    let parsed = null;
    if (idx >= 0) {
      try {
        parsed = JSON.parse(clean.slice(idx));
      } catch {}
    }
    if (!res.ok) {
      throw new Error(parsed?.error || `HTTP ${res.status}`);
    }
    return parsed;
  }

  async getStatus() {
    try {
      return await this.request('status');
    } catch {
      return { online: false, unreachable: true, adminName: 'Técnico SOSPC.cl' };
    }
  }

  async setAdminOnline(online, adminName = 'Técnico SOSPC.cl') {
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }

    this.isAdminOnline = Boolean(online);
    const sendBeat = async () => {
      return this.request('heartbeat', {
        method: 'POST',
        admin: true,
        body: { online: this.isAdminOnline, adminName }
      });
    };

    const res = await sendBeat();
    if (this.isAdminOnline) {
      this.heartbeatTimer = setInterval(() => {
        sendBeat().catch(() => {});
      }, 25000);
    }
    return res;
  }

  async listSessions() {
    return this.request('sessions', { admin: true });
  }

  async sendMessage({ sessionId, sender, text, clientName, hostname }) {
    return this.request('send', {
      method: 'POST',
      admin: sender === 'admin',
      body: { sessionId, sender, text, clientName, hostname }
    });
  }

  async pollMessages(sessionId, afterTs = 0) {
    return this.request('poll', {
      query: `sessionId=${encodeURIComponent(sessionId)}&after=${encodeURIComponent(afterTs)}`
    });
  }

  stop() {
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
    if (this.isAdminOnline) {
      this.isAdminOnline = false;
      this.request('heartbeat', { method: 'POST', admin: true, body: { online: false } }).catch(() => {});
    }
  }
}

module.exports = { CloudChatClient };
