const fs = require('fs');
const os = require('os');
const path = require('path');

const DEFAULT_ACCOUNT_CONFIG = {
  apiUrl: 'https://sospc.cl/api/toolkit-account.php'
};

function parseJsonBomSafe(rawText) {
  if (!rawText) return null;
  const clean = String(rawText).replace(/^\uFEFF/, '').trim();
  const idx = clean.indexOf('{');
  if (idx === -1) return null;
  try {
    return JSON.parse(clean.slice(idx));
  } catch {
    return null;
  }
}

class AccountClient {
  constructor(userDataDir, getAdminTokenFn) {
    this.userDataDir = userDataDir;
    this.getAdminTokenFn = getAdminTokenFn;
    this.sessionPath = path.join(userDataDir, 'sospc-client-session.json');
    this.state = this._loadSession();
  }

  _loadSession() {
    try {
      if (fs.existsSync(this.sessionPath)) {
        const parsed = parseJsonBomSafe(fs.readFileSync(this.sessionPath, 'utf8'));
        if (parsed && typeof parsed === 'object') {
          return {
            apiUrl: parsed.apiUrl || DEFAULT_ACCOUNT_CONFIG.apiUrl,
            sessionToken: parsed.sessionToken || '',
            cachedClient: parsed.cachedClient || null
          };
        }
      }
    } catch {}
    return {
      apiUrl: DEFAULT_ACCOUNT_CONFIG.apiUrl,
      sessionToken: '',
      cachedClient: null
    };
  }

  _saveSession() {
    try {
      fs.mkdirSync(path.dirname(this.sessionPath), { recursive: true });
      fs.writeFileSync(this.sessionPath, JSON.stringify(this.state, null, 2), 'utf8');
    } catch {}
  }

  getLocalSessionStatus() {
    return {
      loggedIn: Boolean(this.state.sessionToken),
      client: this.state.cachedClient || null
    };
  }

  async _api(action, { method = 'GET', query = '', body = null, admin = false, clientAuth = false } = {}) {
    const base = (this.state.apiUrl || DEFAULT_ACCOUNT_CONFIG.apiUrl).trim();
    const url = `${base}?action=${encodeURIComponent(action)}${query ? '&' + query : ''}`;
    const headers = { 'Content-Type': 'application/json' };

    if (admin) {
      const tok = this.getAdminTokenFn ? this.getAdminTokenFn() : '';
      if (tok) headers['X-Admin-Token'] = tok;
    }
    if (clientAuth && this.state.sessionToken) {
      headers['X-Client-Session'] = this.state.sessionToken;
    }

    const res = await fetch(url, {
      method,
      headers,
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(9000)
    });

    if (res.status === 404) {
      throw new Error('Aún falta subir server-api/toolkit-account.php a sospc.cl/api/toolkit-account.php.');
    }

    const raw = await res.text().catch(() => '');
    const data = parseJsonBomSafe(raw);
    if (!res.ok || !data?.ok) {
      throw new Error(data?.error || `Error HTTP ${res.status} al conectar con sospc.cl`);
    }
    return data;
  }

  // ===== CUSTOMER OPTIONAL LOGIN & PORTAL =====
  async loginClient({ identifier, password }) {
    const data = await this._api('client_login', {
      method: 'POST',
      body: {
        identifier,
        password,
        hostname: os.hostname()
      }
    });
    this.state.sessionToken = data.sessionToken || '';
    this.state.cachedClient = data.portal?.client || null;
    this._saveSession();
    return data.portal;
  }

  async fetchClientPortal() {
    if (!this.state.sessionToken) return null;
    try {
      const data = await this._api('client_portal', { clientAuth: true });
      this.state.cachedClient = data.portal?.client || null;
      this._saveSession();
      return data.portal;
    } catch (err) {
      if (/expirada|no iniciada|401/i.test(String(err?.message || ''))) {
        this.logoutClient();
        return null;
      }
      throw err;
    }
  }

  logoutClient() {
    this.state.sessionToken = '';
    this.state.cachedClient = null;
    this._saveSession();
    return { loggedOut: true };
  }

  // ===== TECHNICIAN MASTER ADMIN OPERATIONS =====
  async adminListClients() {
    return this._api('admin_list_clients', { admin: true });
  }

  async adminSaveClient(payload) {
    return this._api('admin_save_client', { method: 'POST', admin: true, body: payload });
  }

  async adminGetClientDetail(clientId) {
    return this._api('admin_client_detail', {
      admin: true,
      query: `clientId=${encodeURIComponent(clientId)}`
    });
  }

  async adminAddRecord(payload) {
    return this._api('admin_add_record', { method: 'POST', admin: true, body: payload });
  }

  async adminDeleteRecord(recordId) {
    return this._api('admin_delete_record', {
      method: 'POST',
      admin: true,
      body: { recordId }
    });
  }
}

module.exports = { AccountClient };
