const fs = require('fs');
const path = require('path');
const os = require('os');
const { execFile } = require('child_process');

const HOSTS_PATH = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'drivers', 'etc', 'hosts');
const HOSTS_START = '# >>> SOSPC-PARENTAL-START';
const HOSTS_END = '# <<< SOSPC-PARENTAL-END';
const FW_WAN_RULE = 'SOSPC_PARENTAL_WAN_PAUSE';

// Non-LAN public IPv4 ranges so blocking WAN Internet NEVER disconnects LAN Remote Control!
const PUBLIC_IPV4_RANGES =
  '1.0.0.0-9.255.255.255,11.0.0.0-126.255.255.255,128.0.0.0-169.253.255.255,' +
  '169.255.0.0-172.15.255.255,172.32.0.0-192.167.255.255,192.169.0.0-223.255.255.255';

const CATEGORY_DOMAINS = {
  adults: [
    'pornhub.com', 'www.pornhub.com', 'xvideos.com', 'www.xvideos.com',
    'xnxx.com', 'www.xnxx.com', 'xhamster.com', 'www.xhamster.com',
    'onlyfans.com', 'www.onlyfans.com', 'redtube.com', 'www.redtube.com',
    '1xbet.com', 'www.1xbet.com', 'stake.com', 'www.stake.com', 'betano.com', 'www.betano.com'
  ],
  social: [
    'tiktok.com', 'www.tiktok.com', 'instagram.com', 'www.instagram.com',
    'facebook.com', 'www.facebook.com', 'x.com', 'twitter.com', 'www.twitter.com',
    'twitch.tv', 'www.twitch.tv'
  ],
  gamesWeb: [
    'roblox.com', 'www.roblox.com', 'web.roblox.com',
    'poki.com', 'www.poki.com', 'crazygames.com', 'www.crazygames.com',
    'friv.com', 'www.friv.com', 'krunker.io'
  ]
};

const DEFAULT_POLICY = {
  enabled: false,
  internetPaused: false,
  blockedApps: [], // e.g. ["RobloxPlayerBeta.exe", "LeagueClient.exe"]
  blockedCategories: {
    adults: false,
    social: false,
    gamesWeb: false
  },
  customBlockedDomains: [], // e.g. ["youtube.com"]
  bedtime: {
    enabled: false,
    start: '22:30',
    end: '07:00',
    action: 'pause_net' // 'pause_net' | 'lock' | 'shutdown'
  }
};

function runCmd(bin, args, timeout = 8000) {
  return new Promise((resolve) => {
    execFile(bin, args, { windowsHide: true, timeout }, (err, stdout, stderr) => {
      resolve({ ok: !err, stdout: stdout || '', stderr: stderr || '', err });
    });
  });
}

function isNowInWindow(startHHMM, endHHMM) {
  const [sh, sm] = String(startHHMM || '22:30').split(':').map(Number);
  const [eh, em] = String(endHHMM || '07:00').split(':').map(Number);
  if (Number.isNaN(sh) || Number.isNaN(eh)) return false;

  const now = new Date();
  const curMin = now.getHours() * 60 + now.getMinutes();
  const startMin = sh * 60 + (sm || 0);
  const endMin = eh * 60 + (em || 0);

  if (startMin <= endMin) {
    return curMin >= startMin && curMin < endMin;
  }
  // Crosses midnight (e.g. 22:30 -> 07:00)
  return curMin >= startMin || curMin < endMin;
}

class ParentalControlEngine {
  constructor(userDataDir, callbacks = {}) {
    this.configPath = path.join(userDataDir, 'sospc-parental-policy.json');
    this.callbacks = callbacks;
    this.policy = this.loadPolicy();
    this.watchdogTimer = null;
    this.bedtimeTriggeredActive = false;
  }

  loadPolicy() {
    try {
      if (fs.existsSync(this.configPath)) {
        const raw = JSON.parse(fs.readFileSync(this.configPath, 'utf8'));
        return {
          ...DEFAULT_POLICY,
          ...raw,
          blockedCategories: { ...DEFAULT_POLICY.blockedCategories, ...(raw.blockedCategories || {}) },
          bedtime: { ...DEFAULT_POLICY.bedtime, ...(raw.bedtime || {}) }
        };
      }
    } catch {}
    return JSON.parse(JSON.stringify(DEFAULT_POLICY));
  }

  savePolicy() {
    try {
      fs.mkdirSync(path.dirname(this.configPath), { recursive: true });
      fs.writeFileSync(this.configPath, JSON.stringify(this.policy, null, 2), 'utf8');
    } catch {}
  }

  startWatchdog() {
    if (this.watchdogTimer) clearInterval(this.watchdogTimer);
    // Sync persisted firewall/hosts state on startup if enabled
    if (this.policy.internetPaused) {
      this._applyFirewallInternetPause(true).catch(() => {});
    }
    this.watchdogTimer = setInterval(() => this._tickWatchdog(), 4500);
  }

  stopWatchdog() {
    if (this.watchdogTimer) {
      clearInterval(this.watchdogTimer);
      this.watchdogTimer = null;
    }
  }

  async _tickWatchdog() {
    if (!this.policy.enabled && !this.policy.blockedApps.length && !this.policy.bedtime?.enabled) {
      return;
    }

    // 1. Enforce blocked executables
    if (this.policy.enabled && this.policy.blockedApps.length > 0) {
      for (const appName of this.policy.blockedApps) {
        const clean = String(appName || '').trim();
        if (!clean) continue;
        const exe = clean.toLowerCase().endsWith('.exe') ? clean : `${clean}.exe`;
        const res = await runCmd('taskkill.exe', ['/F', '/IM', exe], 3500);
        if (res.ok && /SUCCESS|CORRECTO|termin/i.test(res.stdout)) {
          this.callbacks.onShowOverlayNotice?.({
            title: '🛡️ Control Parental SOSPC',
            message: `La aplicación "${exe}" está restringida en este horario.`,
            durationSec: 5
          });
        }
      }
    }

    // 2. Enforce Bedtime Schedule
    if (this.policy.enabled && this.policy.bedtime?.enabled) {
      const inBedtime = isNowInWindow(this.policy.bedtime.start, this.policy.bedtime.end);
      if (inBedtime && !this.bedtimeTriggeredActive) {
        this.bedtimeTriggeredActive = true;
        const act = this.policy.bedtime.action;
        if (act === 'pause_net') {
          await this.setInternetPaused(true);
          this.callbacks.onShowOverlayNotice?.({
            title: '🌙 Horario Nocturno Activo',
            message: `Internet pausado por horario familiar (${this.policy.bedtime.start} – ${this.policy.bedtime.end}).`,
            durationSec: 8
          });
        } else if (act === 'lock') {
          await this.executePowerAction('lock');
        } else if (act === 'shutdown') {
          await this.executePowerAction('shutdown_5m');
        }
      } else if (!inBedtime && this.bedtimeTriggeredActive) {
        this.bedtimeTriggeredActive = false;
        if (this.policy.bedtime.action === 'pause_net') {
          await this.setInternetPaused(false);
        }
      }
    }
  }

  async _applyFirewallInternetPause(paused) {
    await runCmd('netsh.exe', ['advfirewall', 'firewall', 'delete', 'rule', `name=${FW_WAN_RULE}`]);
    if (paused) {
      const addRes = await runCmd('netsh.exe', [
        'advfirewall',
        'firewall',
        'add',
        'rule',
        `name=${FW_WAN_RULE}`,
        'dir=out',
        'action=block',
        `remoteip=${PUBLIC_IPV4_RANGES}`,
        'profile=any'
      ]);
      if (!addRes.ok) {
        throw new Error('Se requieren permisos de Administrador en este PC para pausar Internet.');
      }
    }
  }

  async setInternetPaused(paused) {
    const flag = Boolean(paused);
    await this._applyFirewallInternetPause(flag);
    this.policy.internetPaused = flag;
    this.savePolicy();
    return { internetPaused: this.policy.internetPaused };
  }

  async _applyHostsDomainBlock() {
    let content = '';
    try {
      content = fs.readFileSync(HOSTS_PATH, 'utf8');
    } catch {
      throw new Error('No se pudo leer el archivo hosts (ejecuta SOSPC como Administrador en el notebook).');
    }

    // Remove previous SOSPC-PARENTAL block
    const rx = new RegExp(`${HOSTS_START}[\\s\\S]*?${HOSTS_END}\\r?\\n?`, 'g');
    content = content.replace(rx, '').trimEnd();

    const domains = new Set();
    if (this.policy.enabled) {
      for (const [cat, active] of Object.entries(this.policy.blockedCategories || {})) {
        if (active && CATEGORY_DOMAINS[cat]) {
          CATEGORY_DOMAINS[cat].forEach((d) => domains.add(d.toLowerCase()));
        }
      }
      for (const custom of this.policy.customBlockedDomains || []) {
        const clean = String(custom || '')
          .trim()
          .toLowerCase()
          .replace(/^https?:\/\//, '')
          .split('/')[0]
          .replace(/[^a-z0-9.-]/g, '');
        if (clean && clean.includes('.')) {
          domains.add(clean);
          if (!clean.startsWith('www.')) domains.add(`www.${clean}`);
        }
      }
    }

    if (domains.size > 0) {
      const lines = ['', HOSTS_START];
      for (const d of domains) {
        lines.push(`0.0.0.0 ${d}`);
      }
      lines.push(HOSTS_END, '');
      content += '\r\n' + lines.join('\r\n');
    } else {
      content += '\r\n';
    }

    try {
      fs.writeFileSync(HOSTS_PATH, content, 'utf8');
    } catch {
      throw new Error('Se requieren permisos de Administrador en el notebook para bloquear sitios web.');
    }

    await runCmd('ipconfig.exe', ['/flushdns']);
  }

  async updatePolicy(patch) {
    const prevDomainsJson = JSON.stringify({
      en: this.policy.enabled,
      cat: this.policy.blockedCategories,
      cust: this.policy.customBlockedDomains
    });

    if (typeof patch.enabled === 'boolean') this.policy.enabled = patch.enabled;
    if (Array.isArray(patch.blockedApps)) {
      this.policy.blockedApps = [
        ...new Set(
          patch.blockedApps
            .map((x) => String(x || '').trim())
            .filter(Boolean)
        )
      ];
    }
    if (patch.blockedCategories) {
      this.policy.blockedCategories = {
        ...this.policy.blockedCategories,
        ...patch.blockedCategories
      };
    }
    if (Array.isArray(patch.customBlockedDomains)) {
      this.policy.customBlockedDomains = [
        ...new Set(
          patch.customBlockedDomains
            .map((x) => String(x || '').trim().toLowerCase())
            .filter(Boolean)
        )
      ];
    }
    if (patch.bedtime) {
      this.policy.bedtime = { ...this.policy.bedtime, ...patch.bedtime };
    }

    this.savePolicy();

    const nextDomainsJson = JSON.stringify({
      en: this.policy.enabled,
      cat: this.policy.blockedCategories,
      cust: this.policy.customBlockedDomains
    });

    let hostsWarning = null;
    if (prevDomainsJson !== nextDomainsJson) {
      try {
        await this._applyHostsDomainBlock();
      } catch (err) {
        hostsWarning = err.message;
      }
    }

    this._tickWatchdog().catch(() => {});
    return { policy: this.policy, hostsWarning };
  }

  async getLiveActivitySnapshot() {
    // Get visible windowed apps + foreground window title in ~120ms
    const ps = `
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$code = @'
using System;
using System.Text;
using System.Runtime.InteropServices;
public class SospcFg {
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetWindowText(IntPtr hWnd, StringBuilder text, int count);
  public static string ActiveTitle() {
    IntPtr h = GetForegroundWindow();
    StringBuilder sb = new StringBuilder(512);
    if (GetWindowText(h, sb, 512) > 0) return sb.ToString();
    return "";
  }
}
'@
try { Add-Type -TypeDefinition $code -ErrorAction SilentlyContinue } catch {}
$fg = ""
try { $fg = [SospcFg]::ActiveTitle() } catch {}
$sysIgnore = @('svchost','System','Idle','Registry','smss','csrss','wininit','services','lsass','winlogon','dwm','fontdrvhost','Memory Compression','spoolsv','WmiPrvSE','RuntimeBroker','sihost','taskhostw','conhost','SearchHost','SearchIndexer','AggregatorHost','ctfmon','dllhost','audiodg','MsMpEng','NisSrv','SecurityHealthService','powershell')
$apps = @(Get-Process | Where-Object { $_.MainWindowTitle -ne "" } | Sort-Object WorkingSet64 -Descending | Select-Object -First 25 Id, ProcessName, MainWindowTitle, @{N='MemMB';E={[math]::Round($_.WorkingSet64/1MB,1)}})
if ($apps.Count -eq 0) {
  $apps = @(Get-Process | Where-Object { $sysIgnore -notcontains $_.ProcessName -and $_.WorkingSet64 -gt 25MB } | Sort-Object WorkingSet64 -Descending | Select-Object -First 20 Id, ProcessName, @{N='MainWindowTitle';E={'En ejecución (minimizado / 2do plano)'}}, @{N='MemMB';E={[math]::Round($_.WorkingSet64/1MB,1)}})
}
@{ activeWindow = $fg; apps = $apps } | ConvertTo-Json -Depth 3 -Compress
`;
    const res = await runCmd('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', ps], 6000);
    let activeWindow = '';
    let apps = [];
    if (res.ok && res.stdout) {
      try {
        const parsed = JSON.parse(res.stdout.trim());
        activeWindow = parsed.activeWindow || '';
        apps = Array.isArray(parsed.apps) ? parsed.apps : parsed.apps ? [parsed.apps] : [];
      } catch {}
    }

    return {
      hostname: os.hostname(),
      username: os.userInfo().username,
      uptimeMinutes: Math.round(os.uptime() / 60),
      activeWindow,
      apps,
      policy: this.policy
    };
  }

  async killAndOptionallyBlockApp({ pid, processName, blockPermanently = false }) {
    if (pid) {
      await runCmd('taskkill.exe', ['/F', '/PID', String(pid)]);
    } else if (processName) {
      const exe = processName.toLowerCase().endsWith('.exe') ? processName : `${processName}.exe`;
      await runCmd('taskkill.exe', ['/F', '/IM', exe]);
    }

    if (blockPermanently && processName) {
      const exe = processName.toLowerCase().endsWith('.exe') ? processName : `${processName}.exe`;
      const nextList = [...new Set([...this.policy.blockedApps, exe])];
      this.policy.enabled = true;
      this.policy.blockedApps = nextList;
      this.savePolicy();
    }

    return { ok: true, policy: this.policy };
  }

  async executePowerAction(action) {
    if (action === 'lock') {
      await runCmd('rundll32.exe', ['user32.dll,LockWorkStation']);
      return { ok: true, message: 'Sesión de Windows bloqueada.' };
    }
    if (action === 'shutdown_5m') {
      await runCmd('shutdown.exe', ['/s', '/t', '300', '/c', 'Control Parental SOSPC: El equipo se apagará en 5 minutos. Guarda tus actividades.']);
      return { ok: true, message: 'Apagado programado en 5 minutos.' };
    }
    if (action === 'cancel_shutdown') {
      await runCmd('shutdown.exe', ['/a']);
      return { ok: true, message: 'Apagado programado cancelado.' };
    }
    if (action === 'shutdown_now') {
      await runCmd('shutdown.exe', ['/s', '/t', '5']);
      return { ok: true, message: 'Apagando equipo remoto en 5 segundos.' };
    }
    if (action === 'restart_now') {
      await runCmd('shutdown.exe', ['/r', '/t', '5']);
      return { ok: true, message: 'Reiniciando equipo remoto en 5 segundos.' };
    }
    return { ok: false, message: 'Acción desconocida.' };
  }
}

module.exports = { ParentalControlEngine };
