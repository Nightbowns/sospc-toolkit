const { app, BrowserWindow, ipcMain, dialog, shell, desktopCapturer, screen, globalShortcut, clipboard, Tray, Menu, nativeImage } = require('electron');
const path = require('path');
const fs = require('fs');
const os = require('os');
const crypto = require('crypto');
const { createDiskScanner, runRustLanScan } = require('./native-bin');
const { getWindowsDrives, getSystemSummary } = require('./drives');
const { getRunningProcesses, killProcess } = require('./processes');
const { getInstalledApps, launchUninstaller } = require('./apps');
const { getStartupItems, toggleStartupItem } = require('./startup');
const { AIAnalyzer } = require('./ai-analyzer');
const {
  getActiveLanInterfaces,
  getNetworkInfo,
  checkWindowsFirewallRules,
  ensureWindowsFirewallSilent,
  configureWindowsFirewall,
  RemoteAdminServer,
  ClientLanPresence
} = require('./remote-server');
const { SelfHostedTunnelManager, RemoteSignalClient, buildDirectConnectCode } = require('./remote-wan');
const { PermanentDeviceAgent } = require('./remote-agent');
const { ParentalControlEngine } = require('./parental');
const { RemoteInputInjector } = require('./remote-input');
const { getLiveTelemetry, getSmartDisksAndSensors, getDeepSmartReport } = require('./monitor');
const { Win11Styler } = require('./styler');
const { RepairRunner, checkIsAdmin, checkPendingReboot, restartWindowsNow } = require('./repair');
const { scanTempCategories, cleanSelectedCategories, getHibernationStatus, setHibernationEnabled } = require('./cleaner');
const { CloudChatClient } = require('./cloud-chat');
const { AccountClient } = require('./account-client');
const { AppUpdater } = require('./updater');

function getAppEdition() {
  if (process.env.SOSPC_EDITION === 'client' || process.env.SOSPC_EDITION === 'master') {
    return process.env.SOSPC_EDITION;
  }
  try {
    const ed = JSON.parse(fs.readFileSync(path.join(__dirname, 'edition.json'), 'utf8'));
    if (ed?.edition === 'client') return 'client';
  } catch {}
  return 'master';
}

function assertMasterEdition() {
  if (getAppEdition() !== 'master') {
    throw new Error('Función exclusiva de SOSPC Master (Técnico).');
  }
}

let mainWindow = null;
let widgetWindow = null;
let noticeOverlayWindow = null;
let appTray = null;
let isQuittingApp = false;
let widgetClickThrough = false;
let activeWorker = null;
let aiAnalyzer = null;
let winStyler = null;
let repairRunner = null;
let remoteServer = null;
let tunnelManager = null;
let remoteSignal = null;
let deviceAgent = null;
let parentalEngine = null;
let clientPresence = null;
let cloudChat = null;
let accountClient = null;
let appUpdater = null;
let cloudPeerSyncTimer = null;
let remoteInput = new RemoteInputInjector();
let pendingRequests = new Map();
const incomingFileStreams = new Map();

const startHiddenInTray = process.argv.includes('--tray');

if (process.env.SOSPC_ALLOW_MULTI_INSTANCE !== '1') {
  const gotLock = app.requestSingleInstanceLock();
  if (!gotLock) {
    app.quit();
  } else {
    app.on('second-instance', () => {
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.show();
        if (mainWindow.isMinimized()) mainWindow.restore();
        mainWindow.focus();
      }
    });
  }
}

function hashPassword(pwd) {
  return crypto.createHash('sha256').update(`sospc_salt::${pwd}`).digest('hex');
}

function getAdminAuthPath() {
  return path.join(app.getPath('userData'), 'sospc-admin-auth.json');
}

function hasAdminPasswordConfigured() {
  const authPath = getAdminAuthPath();
  try {
    if (fs.existsSync(authPath)) {
      const data = JSON.parse(fs.readFileSync(authPath, 'utf8'));
      return Boolean(data && data.hash);
    }
  } catch {}
  return false;
}

function verifyAdminPassword(candidate) {
  const authPath = getAdminAuthPath();
  try {
    if (fs.existsSync(authPath)) {
      const data = JSON.parse(fs.readFileSync(authPath, 'utf8'));
      if (data && data.hash) {
        return hashPassword(String(candidate || '')) === data.hash;
      }
    }
  } catch {}
  return false;
}

function setAdminPassword(newPassword) {
  const clean = String(newPassword || '').trim();
  if (clean.length < 4) {
    throw new Error('La contraseña debe tener al menos 4 caracteres.');
  }
  const authPath = getAdminAuthPath();
  fs.mkdirSync(path.dirname(authPath), { recursive: true });
  fs.writeFileSync(authPath, JSON.stringify({ hash: hashPassword(clean) }, null, 2), 'utf8');
  return { updated: true };
}
let requestCounter = 0;

// Paths that should NEVER be deleted from a client's PC by accident
const PROTECTED_PATTERNS = [
  /^[a-z]:\\?$/i,
  /^[a-z]:\\windows(\\|$)/i,
  /^[a-z]:\\program files(\\|$)/i,
  /^[a-z]:\\program files \(x86\)(\\|$)/i,
  /^[a-z]:\\programdata\\microsoft(\\|$)/i,
  /^[a-z]:\\\$recycle\.bin(\\|$)/i,
  /^[a-z]:\\system volume information(\\|$)/i,
  /^[a-z]:\\boot(\\|$)/i,
  /^[a-z]:\\recovery(\\|$)/i,
  /^[a-z]:\\users\\?$/i
];

function checkPathSafety(targetPath) {
  const norm = path.resolve(targetPath);
  for (const rx of PROTECTED_PATTERNS) {
    if (rx.test(norm)) {
      return {
        safe: false,
        reason: 'Ruta crítica del sistema Windows protegida por seguridad de SOSPC Toolkit.'
      };
    }
  }
  return { safe: true, reason: '' };
}

function terminateWorker() {
  if (activeWorker) {
    try {
      activeWorker.terminate();
    } catch {}
    activeWorker = null;
  }
  for (const [, pending] of pendingRequests) {
    pending.reject(new Error('Escaneo reiniciado'));
  }
  pendingRequests.clear();
}

function sendWorkerRequest(payload) {
  return new Promise((resolve, reject) => {
    if (!activeWorker) {
      reject(new Error('No hay un escaneo activo'));
      return;
    }
    const requestId = ++requestCounter;
    pendingRequests.set(requestId, { resolve, reject });
    activeWorker.postMessage({ ...payload, requestId });
  });
}

function showParentalOverlayNotice({ title, message, durationSec = 10 }) {
  try {
    if (noticeOverlayWindow && !noticeOverlayWindow.isDestroyed()) {
      noticeOverlayWindow.close();
      noticeOverlayWindow = null;
    }
    const display = screen.getPrimaryDisplay();
    const { width: workW } = display.workAreaSize;
    const winW = 460;
    const winH = 170;

    noticeOverlayWindow = new BrowserWindow({
      width: winW,
      height: winH,
      x: Math.round((workW - winW) / 2),
      y: 36,
      frame: false,
      transparent: false,
      backgroundColor: '#070B14',
      alwaysOnTop: true,
      resizable: false,
      skipTaskbar: true,
      focusable: true
    });
    noticeOverlayWindow.setAlwaysOnTop(true, 'screen-saver');

    const safeTitle = String(title || 'Aviso SOSPC').replace(/[<>&"]/g, '');
    const safeMsg = String(message || '').replace(/[<>&"]/g, '');
    const html =
      `<!DOCTYPE html><html lang="es"><head><meta charset="utf-8"><style>` +
      `body{margin:0;padding:18px 22px;background:#070B14;color:#F8FAFC;font-family:'Segoe UI',system-ui,sans-serif;border:2px solid #10B981;border-radius:12px;box-sizing:border-box;height:100vh;display:flex;flex-direction:column;justify-content:space-between}` +
      `.t{font-size:16px;font-weight:800;color:#10B981;display:flex;justify-content:space-between;align-items:center}` +
      `.m{font-size:14px;color:#E2E8F0;line-height:1.45;margin:8px 0}` +
      `button{align-self:flex-end;background:#10B981;color:#04130E;border:0;border-radius:7px;padding:6px 16px;font-weight:700;cursor:pointer}` +
      `</style></head><body>` +
      `<div class="t"><span>${safeTitle}</span><small style="color:#64748B;font-weight:600">SOSPC.cl</small></div>` +
      `<div class="m">${safeMsg}</div>` +
      `<button onclick="window.close()">Entendido</button>` +
      `</body></html>`;

    noticeOverlayWindow.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`);
    setTimeout(() => {
      if (noticeOverlayWindow && !noticeOverlayWindow.isDestroyed()) {
        noticeOverlayWindow.close();
        noticeOverlayWindow = null;
      }
    }, Math.max(3, Math.min(60, Number(durationSec) || 10)) * 1000);
  } catch {}
}

function ensureSystemTray() {
  if (appTray) {
    refreshTrayMenu();
    return;
  }
  try {
    const iconPath = path.join(__dirname, '..', '..', 'assets', 'icon.png');
    const img = nativeImage.createFromPath(iconPath).resize({ width: 16, height: 16 });
    appTray = new Tray(img);
    appTray.setToolTip('SOSPC.cl Toolkit — Agente de Red y Protección Activo');
    appTray.on('double-click', () => {
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.show();
        mainWindow.focus();
      }
    });
    refreshTrayMenu();
  } catch {}
}

function refreshTrayMenu() {
  if (!appTray || !deviceAgent) return;
  const st = deviceAgent.getPublicStatus();
  const formattedId = String(st.deviceId).replace(/(\d{3})(\d{3})(\d{3})/, '$1 $2 $3');
  const menu = Menu.buildFromTemplate([
    {
      label: `SOSPC.cl — ID: ${formattedId}`,
      enabled: false
    },
    {
      label: st.unattendedEnabled ? '🟢 Acceso Permanente: Activo' : '⚪ Acceso Permanente: Desactivado',
      enabled: false
    },
    { type: 'separator' },
    {
      label: 'Abrir Panel SOSPC Toolkit',
      click: () => {
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.show();
          if (mainWindow.isMinimized()) mainWindow.restore();
          mainWindow.focus();
        }
      }
    },
    {
      label: 'Ir a Conexión Remota y Red LAN',
      click: () => {
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.show();
          mainWindow.focus();
          mainWindow.webContents.send('app:navigateView', 'remote');
        }
      }
    },
    { type: 'separator' },
    {
      label: 'Salir por completo',
      click: () => {
        const cur = deviceAgent.getPublicStatus();
        if (cur.protectExitWithPassword && cur.unattendedEnabled) {
          if (mainWindow && !mainWindow.isDestroyed()) {
            mainWindow.show();
            mainWindow.focus();
            mainWindow.webContents.send('agent:requestProtectedExit');
          }
          return;
        }
        isQuittingApp = true;
        app.quit();
      }
    }
  ]);
  appTray.setContextMenu(menu);
}

function createWindow() {
  const workArea = screen.getPrimaryDisplay().workAreaSize || { width: 1280, height: 820 };
  const initW = Math.min(1280, Math.max(760, workArea.width - 12));
  const initH = Math.min(820, Math.max(540, workArea.height - 12));

  mainWindow = new BrowserWindow({
    width: initW,
    height: initH,
    minWidth: 760,
    minHeight: 540,
    show: !startHiddenInTray,
    backgroundColor: '#070B14',
    frame: false,
    icon: path.join(__dirname, '..', '..', 'assets', 'icon.png'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      backgroundThrottling: false
    }
  });

  if (!startHiddenInTray && (workArea.width <= 1120 || workArea.height <= 760)) {
    mainWindow.maximize();
  }

  mainWindow.loadFile(path.join(__dirname, '..', 'renderer', 'index.html'));

  mainWindow.on('close', (e) => {
    if (!isQuittingApp && deviceAgent && deviceAgent.getPublicStatus().residentTrayEnabled) {
      e.preventDefault();
      ensureSystemTray();
      mainWindow.hide();
      // Trim Chromium cache on low-RAM Celeron PCs whenever minimized to Tray
      mainWindow.webContents.session.clearCache().catch(() => {});
    }
  });

  mainWindow.on('closed', () => {
    terminateWorker();
    if (remoteServer) remoteServer.stop();
    if (tunnelManager) tunnelManager.stop();
    if (deviceAgent) deviceAgent.stop();
    if (cloudPeerSyncTimer) {
      clearInterval(cloudPeerSyncTimer);
      cloudPeerSyncTimer = null;
    }
    if (parentalEngine) parentalEngine.stopWatchdog();
    if (clientPresence) clientPresence.stop();
    if (repairRunner) repairRunner.stop();
    if (cloudChat) cloudChat.stop();
    remoteInput.stop();
    if (widgetWindow && !widgetWindow.isDestroyed()) {
      widgetWindow.close();
      widgetWindow = null;
    }
    mainWindow = null;
  });
}

function setWidgetGameMode(enabled) {
  widgetClickThrough = Boolean(enabled);
  if (widgetWindow && !widgetWindow.isDestroyed()) {
    widgetWindow.setIgnoreMouseEvents(widgetClickThrough, { forward: true });
    widgetWindow.setAlwaysOnTop(true, 'screen-saver');
    widgetWindow.webContents.send('widget:gameMode', { enabled: widgetClickThrough });
  }
  return { enabled: widgetClickThrough };
}

function toggleFloatingWidget() {
  if (widgetWindow && !widgetWindow.isDestroyed()) {
    widgetWindow.close();
    widgetWindow = null;
    widgetClickThrough = false;
    return { open: false };
  }

  const display = screen.getPrimaryDisplay();
  const { width: workW } = display.workAreaSize;
  const winW = 324;
  const winH = 212;

  widgetClickThrough = false;
  widgetWindow = new BrowserWindow({
    width: winW,
    height: winH,
    x: Math.max(16, workW - winW - 20),
    y: 20,
    frame: false,
    transparent: true,
    alwaysOnTop: true,
    resizable: false,
    skipTaskbar: true,
    hasShadow: false,
    icon: path.join(__dirname, '..', '..', 'assets', 'icon.png'),
    webPreferences: {
      preload: path.join(__dirname, 'widget-preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false
    }
  });

  // Highest Windows overlay level so it stays on top of Borderless games (LoL, etc.)
  widgetWindow.setAlwaysOnTop(true, 'screen-saver');
  widgetWindow.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });

  widgetWindow.loadFile(path.join(__dirname, '..', 'renderer', 'widget.html'));
  widgetWindow.on('closed', () => {
    widgetWindow = null;
    widgetClickThrough = false;
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('widget:state', { open: false });
    }
  });

  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('widget:state', { open: true });
  }
  return { open: true };
}

function cleanupOrphanedOldPortableInstances() {
  return new Promise((resolve) => {
    const { execFile } = require('child_process');
    const myDir = path.dirname(process.execPath).toLowerCase().replace(/'/g, "''");
    const ps =
      `Get-Process -Name 'SOSPC Toolkit','SOSPC Master','SOSPC Asistencia' -ErrorAction SilentlyContinue | ` +
      `Where-Object { $_.Id -ne ${process.pid} -and $_.Path -and ([System.IO.Path]::GetDirectoryName($_.Path).ToLower() -ne '${myDir}') } | ` +
      `Stop-Process -Force -ErrorAction SilentlyContinue`;
    execFile(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', ps],
      { windowsHide: true, timeout: 5000 },
      () => resolve()
    );
  });
}

app.whenReady().then(async () => {
  await cleanupOrphanedOldPortableInstances();
  aiAnalyzer = new AIAnalyzer(app.getPath('userData'));
  winStyler = new Win11Styler(app.getPath('userData'));
  cloudChat = new CloudChatClient(app.getPath('userData'));
  remoteSignal = new RemoteSignalClient(app.getPath('userData'));
  accountClient = new AccountClient(app.getPath('userData'), () => remoteSignal?.config?.adminToken || '');
  appUpdater = new AppUpdater({
    currentVersion: app.getVersion(),
    edition: getAppEdition(),
    isPortable: Boolean(process.env.PORTABLE_EXECUTABLE_FILE),
    portableExePath: process.env.PORTABLE_EXECUTABLE_FILE || ''
  });
  parentalEngine = new ParentalControlEngine(app.getPath('userData'), {
    onShowOverlayNotice: (notice) => showParentalOverlayNotice(notice)
  });
  parentalEngine.startWatchdog();

  deviceAgent = new PermanentDeviceAgent({
    userDataDir: app.getPath('userData'),
    appVersion: app.getVersion(),
    parentalEngine,
    checkIsAdminFn: checkIsAdmin,
    callbacks: {
      onPeersChanged: (peers) => {
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send('agent:peersChanged', peers);
        }
      },
      onAgentStateChanged: (st) => {
        refreshTrayMenu();
        if (st.residentTrayEnabled) ensureSystemTray();
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send('agent:stateChanged', st);
        }
      },
      onStartAgentStreaming: (opts) => {
        remoteInput.start();
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send('agent:startStreaming', opts);
        }
      },
      onStopAgentStreaming: () => {
        remoteInput.stop();
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send('agent:stopStreaming');
        }
      },
      onControllerPacket: (msg) => {
        if (msg?.type === 'input' && msg.cmd) {
          remoteInput.send(msg.cmd);
          return;
        }
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send('agent:controllerPacket', msg);
        }
      },
      onInteractiveApprovalRequest: (reqInfo) => {
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.show();
          mainWindow.focus();
          mainWindow.webContents.send('agent:interactiveRequest', reqInfo);
        }
      },
      onShowOverlayNotice: (notice) => showParentalOverlayNotice(notice)
    }
  });
  deviceAgent.start().then(async () => {
    ensureSystemTray();
    // Automatically open Windows Firewall ports silently whenever running as Administrator!
    try {
      const fw = await checkWindowsFirewallRules();
      if (!fw.configured && deviceAgent.getPublicStatus().isAdmin) {
        await ensureWindowsFirewallSilent(47820);
      }
    } catch {}
    // Start hybrid cloud-assisted LAN/Mesh peer discovery (only in SOSPC Master)
    if (getAppEdition() === 'master') {
      syncCloudPeersIntoDeviceAgent().catch(() => {});
      cloudPeerSyncTimer = setInterval(() => {
        syncCloudPeersIntoDeviceAgent().catch(() => {});
      }, 8000);
    }
  });
  tunnelManager = new SelfHostedTunnelManager(app.getPath('userData'), (status) => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('remote:tunnelStatus', status);
    }
  });
  repairRunner = new RepairRunner({
    onOutput: (chunk) => {
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('repair:output', chunk);
      }
    },
    onDone: (info) => {
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('repair:done', info);
      }
    }
  });
  clientPresence = new ClientLanPresence((invite) => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('remote:adminInvite', invite);
    }
  });
  remoteServer = new RemoteAdminServer({
    onClientConnected: (info) => {
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('remote:clientConnected', info);
      }
    },
    onClientDisconnected: () => {
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('remote:clientDisconnected');
      }
    },
    onFrame: (buffer) => {
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('remote:frame', buffer);
      }
    },
    onLatency: (ms) => {
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('remote:latency', ms);
      }
    },
    onScreenInfo: (info) => {
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('remote:screenInfo', info);
      }
    },
    onChatMessage: (msg) => {
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('remote:chatMessage', msg);
      }
    },
    onControlMessage: (msg) => {
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('remote:controlMessage', msg);
      }
    },
    onWaitingClientsChanged: (clients) => {
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('remote:localWaitingClients', clients);
      }
    }
  });
  createWindow();

  // Global hotkey Ctrl+Shift+H toggles Gaming Click-Through Mode even inside games
  try {
    globalShortcut.register('CommandOrControl+Shift+H', () => {
      if (widgetWindow && !widgetWindow.isDestroyed()) {
        setWidgetGameMode(!widgetClickThrough);
      } else {
        toggleFloatingWidget();
      }
    });
  } catch {}

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('will-quit', () => {
  try { globalShortcut.unregisterAll(); } catch {}
});

app.on('window-all-closed', () => {
  terminateWorker();
  if (process.platform !== 'darwin') app.quit();
});

// Window controls
ipcMain.on('window:minimize', () => mainWindow && mainWindow.minimize());
ipcMain.on('window:maximize', () => {
  if (!mainWindow) return;
  if (mainWindow.isMaximized()) mainWindow.unmaximize();
  else mainWindow.maximize();
});
ipcMain.on('window:close', () => {
  if (!mainWindow) return;
  if (deviceAgent && deviceAgent.getPublicStatus().residentTrayEnabled) {
    ensureSystemTray();
    mainWindow.hide();
  } else {
    isQuittingApp = true;
    mainWindow.close();
  }
});

// System, Edition & Drives
ipcMain.handle('app:getEdition', async () => ({
  edition: getAppEdition(),
  version: app.getVersion(),
  isPortable: Boolean(process.env.PORTABLE_EXECUTABLE_FILE)
}));
ipcMain.handle('system:getDrives', async () => getWindowsDrives());
ipcMain.handle('system:getSummary', async () => getSystemSummary());

ipcMain.handle('dialog:pickFolder', async () => {
  const result = await dialog.showOpenDialog(mainWindow, {
    title: 'Seleccionar carpeta para analizar — SOSPC Toolkit',
    properties: ['openDirectory']
  });
  if (result.canceled || !result.filePaths.length) return null;
  return result.filePaths[0];
});

// Disk Scanner IPC
ipcMain.handle('scan:start', async (_, rootPath) => {
  if (!rootPath || !fs.existsSync(rootPath)) {
    throw new Error('La ruta seleccionada no existe o no es accesible.');
  }

  terminateWorker();

  const attachWorkerHandlers = (workerInstance, allowFallback) => {
    activeWorker = workerInstance;

    workerInstance.on('message', (msg) => {
      if (!msg || activeWorker !== workerInstance) return;

      if (msg.type === 'response' && pendingRequests.has(msg.requestId)) {
        const pending = pendingRequests.get(msg.requestId);
        pendingRequests.delete(msg.requestId);
        pending.resolve(msg.data);
        return;
      }

      if (msg.type === 'progress' && mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('scan:progress', msg);
      } else if (msg.type === 'complete' && mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('scan:complete', msg.summary);
      } else if (msg.type === 'error' && mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('scan:error', msg.message);
      }
    });

    workerInstance.on('error', (err) => {
      if (activeWorker !== workerInstance) return;
      if (allowFallback && workerInstance.engine === 'rust') {
        try {
          workerInstance.terminate();
        } catch {}
        const { Worker } = require('worker_threads');
        const jsWorker = new Worker(path.join(__dirname, 'scanner-worker.js'), {
          workerData: { rootPath }
        });
        jsWorker.engine = 'js';
        attachWorkerHandlers(jsWorker, false);
        return;
      }
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('scan:error', err.message || String(err));
      }
    });
  };

  const scanner = createDiskScanner(rootPath);
  attachWorkerHandlers(scanner, true);

  return { started: true, rootPath, engine: activeWorker.engine || 'js' };
});

ipcMain.handle('scan:cancel', async () => {
  if (activeWorker) {
    activeWorker.postMessage({ type: 'cancel' });
  }
  return { cancelled: true };
});

ipcMain.handle('scan:getChildren', async (_, folderPath) => {
  return sendWorkerRequest({ type: 'getChildren', path: folderPath });
});

ipcMain.handle('scan:inspectFolder', async (_, folderPath) => {
  return sendWorkerRequest({ type: 'inspectFolder', path: folderPath });
});

ipcMain.handle('scan:search', async (_, opts) => {
  return sendWorkerRequest({
    type: 'search',
    query: opts?.query || '',
    minSizeBytes: opts?.minSizeBytes || 0,
    categoryFilter: opts?.categoryFilter || 'all'
  });
});

// Safe file operations
ipcMain.handle('file:checkSafety', async (_, targetPath) => checkPathSafety(targetPath));

ipcMain.handle('file:reveal', async (_, targetPath) => {
  if (!targetPath) return false;
  shell.showItemInFolder(path.resolve(targetPath));
  return true;
});

ipcMain.handle('file:trash', async (_, targetPath) => {
  const safety = checkPathSafety(targetPath);
  if (!safety.safe) {
    throw new Error(safety.reason);
  }
  const resolved = path.resolve(targetPath);
  await shell.trashItem(resolved);

  let updated = null;
  if (activeWorker) {
    try {
      updated = await sendWorkerRequest({ type: 'removeNode', path: resolved });
    } catch {}
  }
  return { trashed: true, path: resolved, updated };
});

// HTML Report Export (branded for SOSPC.cl clients)
function formatBytesServer(bytes) {
  if (!bytes || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const i = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  return `${(bytes / Math.pow(1024, i)).toFixed(i >= 2 ? 2 : 1)} ${units[i]}`;
}

function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

ipcMain.handle('report:exportHtml', async (_, payload) => {
  const safeHost = (os.hostname() || 'equipo').replace(/[^a-zA-Z0-9_-]/g, '_');
  const dateStr = new Date().toISOString().slice(0, 10);
  const defaultFile = path.join(os.homedir(), 'Desktop', `Reporte-Disco-SOSPC-${safeHost}-${dateStr}.html`);

  const { canceled, filePath } = await dialog.showSaveDialog(mainWindow, {
    title: 'Exportar Reporte de Espacio en Disco — SOSPC.cl',
    defaultPath: defaultFile,
    filters: [{ name: 'Reporte HTML', extensions: ['html'] }]
  });

  if (canceled || !filePath) return { saved: false };

  const catLabels = {
    videos: 'Videos',
    images: 'Imágenes',
    audio: 'Audio',
    archives: 'Comprimidos / ISO',
    installers: 'Instaladores / Apps',
    documents: 'Documentos',
    system: 'Sistema / Logs / Temp',
    other: 'Otros'
  };

  const catRows = Object.entries(payload.categories || {})
    .sort((a, b) => b[1].size - a[1].size)
    .map(([key, val]) => {
      const pct = payload.totalBytes > 0 ? ((val.size / payload.totalBytes) * 100).toFixed(1) : '0.0';
      return `<tr><td>${catLabels[key] || key}</td><td>${val.count.toLocaleString('es-CL')}</td><td>${formatBytesServer(val.size)}</td><td>${pct}%</td></tr>`;
    })
    .join('');

  const folderRows = (payload.topFolders || [])
    .slice(0, 20)
    .map((item) => `<tr><td>${escapeHtml(item.name)}</td><td class="mono">${escapeHtml(item.path)}</td><td>${formatBytesServer(item.size)}</td><td>${item.percentOfRoot}%</td></tr>`)
    .join('');

  const fileRows = (payload.topFiles || [])
    .slice(0, 30)
    .map((f) => `<tr><td>${escapeHtml(f.name)}</td><td class="mono">${escapeHtml(f.path)}</td><td>${formatBytesServer(f.size)}</td></tr>`)
    .join('');

  const html = `<!DOCTYPE html>
<html lang="es">
<head>
<meta charset="UTF-8">
<title>Reporte de Espacio en Disco — SOSPC.cl</title>
<style>
  body { font-family: 'Segoe UI', system-ui, sans-serif; background: #070B14; color: #F8FAFC; margin: 0; padding: 32px; }
  .wrap { max-width: 1060px; margin: 0 auto; }
  .header { display: flex; justify-content: space-between; align-items: center; border-bottom: 1px solid rgba(255,255,255,0.1); padding-bottom: 20px; margin-bottom: 24px; }
  .brand { font-size: 24px; font-weight: 800; letter-spacing: 0.5px; }
  .brand span { color: #10B981; }
  .tag { color: #00E5FF; font-size: 12px; letter-spacing: 2px; text-transform: uppercase; }
  .meta { color: #94A3B8; font-size: 13px; text-align: right; }
  .kpis { display: grid; grid-template-columns: repeat(4, 1fr); gap: 14px; margin-bottom: 28px; }
  .kpi { background: #0C1220; border: 1px solid rgba(255,255,255,0.08); border-radius: 12px; padding: 16px; }
  .kpi-label { color: #94A3B8; font-size: 12px; margin-bottom: 6px; }
  .kpi-val { font-size: 22px; font-weight: 700; color: #10B981; }
  h2 { font-size: 16px; color: #00E5FF; margin: 28px 0 12px; }
  table { width: 100%; border-collapse: collapse; background: #0C1220; border-radius: 12px; overflow: hidden; font-size: 13px; }
  th, td { padding: 10px 14px; text-align: left; border-bottom: 1px solid rgba(255,255,255,0.06); }
  th { background: #111A2E; color: #94A3B8; font-weight: 600; }
  .mono { font-family: Consolas, monospace; font-size: 12px; color: #94A3B8; word-break: break-all; }
  .footer { margin-top: 32px; color: #64748B; font-size: 12px; text-align: center; }
  @media print { body { background: #fff; color: #111; } .kpi, table { background: #fff; border: 1px solid #ddd; } th { background: #f3f4f6; color: #111; } .kpi-val { color: #059669; } h2 { color: #0369a1; } }
</style>
</head>
<body>
  <div class="wrap">
    <div class="header">
      <div>
        <div class="brand">SOSPC<span>.cl</span></div>
        <div class="tag">Reporte Técnico de Uso de Disco</div>
      </div>
      <div class="meta">
        <div><strong>Equipo:</strong> ${escapeHtml(os.hostname())}</div>
        <div><strong>Ruta analizada:</strong> ${escapeHtml(payload.rootPath)}</div>
        <div><strong>Fecha:</strong> ${new Date().toLocaleString('es-CL')}</div>
      </div>
    </div>
    <div class="kpis">
      <div class="kpi"><div class="kpi-label">Espacio Analizado</div><div class="kpi-val">${formatBytesServer(payload.totalBytes)}</div></div>
      <div class="kpi"><div class="kpi-label">Archivos</div><div class="kpi-val">${(payload.filesScanned || 0).toLocaleString('es-CL')}</div></div>
      <div class="kpi"><div class="kpi-label">Carpetas</div><div class="kpi-val">${(payload.dirsScanned || 0).toLocaleString('es-CL')}</div></div>
      <div class="kpi"><div class="kpi-label">Duración</div><div class="kpi-val">${((payload.elapsedMs || 0) / 1000).toFixed(1)} s</div></div>
    </div>
    <h2>Distribución por Categorías</h2>
    <table><thead><tr><th>Categoría</th><th>Archivos</th><th>Tamaño</th><th>%</th></tr></thead><tbody>${catRows}</tbody></table>
    <h2>Carpetas Más Pesadas (Nivel Raíz)</h2>
    <table><thead><tr><th>Carpeta</th><th>Ruta</th><th>Tamaño</th><th>% del Total</th></tr></thead><tbody>${folderRows}</tbody></table>
    <h2>Top 30 Archivos Más Pesados</h2>
    <table><thead><tr><th>Archivo</th><th>Ruta Completa</th><th>Tamaño</th></tr></thead><tbody>${fileRows}</tbody></table>
    <div class="footer">Generado con SOSPC Toolkit Portable • soporte@sospc.cl • https://sospc.cl</div>
  </div>
</body>
</html>`;

  fs.writeFileSync(filePath, html, 'utf8');
  shell.showItemInFolder(filePath);
  return { saved: true, filePath };
});

// Task Manager (Processes)
ipcMain.handle('processes:list', async () => getRunningProcesses());
ipcMain.handle('processes:kill', async (_, { pid, name }) => killProcess(pid, name));

// Installed Applications & Windows Startup Manager
ipcMain.handle('apps:list', async () => getInstalledApps());
ipcMain.handle('apps:uninstall', async (_, uninstallString) => launchUninstaller(uninstallString));
ipcMain.handle('startup:list', async () => getStartupItems());
ipcMain.handle('startup:toggle', async (_, opts) => toggleStartupItem(opts || {}));

// Free AI Analyzer
ipcMain.handle('ai:getConfig', async () => aiAnalyzer.getPublicConfig());
ipcMain.handle('ai:saveConfig', async (_, cfg) => aiAnalyzer.saveConfig(cfg));
ipcMain.handle('ai:analyzeProcess', async (_, procInfo) => aiAnalyzer.analyzeProcess(procInfo));
ipcMain.handle('ai:analyzeApp', async (_, appInfo) => aiAnalyzer.analyzeApp(appInfo));
ipcMain.handle('ai:analyzeFolder', async (_, folderInfo) => aiAnalyzer.analyzeFolder(folderInfo));

// Remote Support (Admin Server + Client Screen/Input)
ipcMain.handle('remote:getNetworkInfo', async () => getNetworkInfo());
ipcMain.handle('remote:startServer', async (_, opts) => {
  assertMasterEdition();
  return remoteServer.start(opts);
});
ipcMain.handle('remote:stopServer', async () => {
  remoteServer.stop();
  return { stopped: true };
});
ipcMain.handle('remote:disconnectClient', async () => {
  remoteServer.disconnectClient();
  return { disconnected: true };
});
ipcMain.handle('remote:updateSettings', async (_, settings) => remoteServer.updateSettings(settings));
ipcMain.on('remote:sendInput', (_, cmd) => {
  remoteServer.sendToClient({ type: 'input', cmd });
});
ipcMain.on('remote:ping', () => {
  remoteServer.sendToClient({ type: 'ping', ts: Date.now() });
});
ipcMain.handle('remote:sendChat', async (_, text) => {
  const clean = String(text || '').trim().slice(0, 800);
  if (!clean) return { sent: false };
  const ok = remoteServer.sendToClient({ type: 'chat', sender: 'admin', text: clean, ts: Date.now() });
  return { sent: ok };
});

// Cloud Online Presence & Pre-Session Chat (sospc.cl/api/toolkit-chat.php)
ipcMain.handle('cloudChat:getConfig', async () => cloudChat.getConfig());
ipcMain.handle('cloudChat:saveConfig', async (_, cfg) => cloudChat.saveConfig(cfg));
ipcMain.handle('cloudChat:status', async () => cloudChat.getStatus());
ipcMain.handle('cloudChat:setAdminOnline', async (_, { online, adminName }) =>
  cloudChat.setAdminOnline(online, adminName)
);
ipcMain.handle('cloudChat:sessions', async () => cloudChat.listSessions());
ipcMain.handle('cloudChat:send', async (_, payload) => cloudChat.sendMessage(payload));
ipcMain.handle('cloudChat:poll', async (_, { sessionId, afterTs }) => cloudChat.pollMessages(sessionId, afterTs));
ipcMain.handle('cloudChat:openExternal', async (_, url) => {
  if (/^https?:\/\//i.test(String(url || ''))) {
    await shell.openExternal(url);
  }
  return { opened: true };
});

// Client-side screen capture (with Multi-Monitor physical bounds) & Win32 input injection
ipcMain.handle('remote:getScreenSources', async () => {
  const displays = screen.getAllDisplays();
  const sources = await desktopCapturer.getSources({
    types: ['screen'],
    thumbnailSize: { width: 1, height: 1 }
  });
  return sources.map((s, idx) => {
    const matched =
      displays.find((d) => String(d.id) === String(s.display_id)) ||
      displays[idx] ||
      displays[0];
    const scale = matched?.scaleFactor || 1;
    const b = matched?.bounds || { x: 0, y: 0, width: 1920, height: 1080 };
    const physW = Math.round(b.width * scale);
    const physH = Math.round(b.height * scale);
    return {
      id: s.id,
      name: s.name,
      index: idx,
      label: `Pantalla ${idx + 1} (${physW}×${physH})`,
      rect: {
        x: Math.round(b.x * scale),
        y: Math.round(b.y * scale),
        w: physW,
        h: physH
      }
    };
  });
});
ipcMain.handle('remote:startInputHelper', async () => {
  remoteInput.start();
  return { started: true, engine: remoteInput.engine };
});
ipcMain.handle('remote:stopInputHelper', async () => {
  remoteInput.stop();
  return { stopped: true };
});
ipcMain.on('remote:injectInput', (_, cmd) => {
  remoteInput.send(cmd);
});

// Professional Remote Support: Self-Hosted Internet Tunnel + Cloud/P2P Signaling + File Transfer + Clipboard + UAC Auto-Reconnect
ipcMain.handle('remote:startTunnel', async (_, port) => {
  assertMasterEdition();
  return tunnelManager.start(port || 47820);
});
ipcMain.handle('remote:stopTunnel', async () => {
  tunnelManager.stop();
  return { stopped: true };
});
ipcMain.handle('remote:getTunnelInfo', async () => {
  return tunnelManager.getInfo();
});
ipcMain.handle('remote:buildDirectCode', async (_, opts) => {
  return buildDirectConnectCode(opts || {});
});

ipcMain.handle('remote:wanGetConfig', async () => remoteSignal.getPublicConfig());
ipcMain.handle('remote:wanSaveConfig', async (_, cfg) => remoteSignal.saveConfig(cfg));
ipcMain.handle('remote:wanRegisterClient', async (_, { payload, baseUrl }) =>
  remoteSignal.registerClient(payload, baseUrl || '')
);
ipcMain.handle('remote:wanListWaiting', async (_, baseUrl) => {
  assertMasterEdition();
  const localClients = remoteServer ? remoteServer.getLocalWaitingClients() : [];
  let cloudClients = [];
  let cloudReachable = false;
  let authError = false;
  try {
    const res = await remoteSignal.listWaitingClients(baseUrl || '');
    cloudClients = res?.clients || [];
    cloudReachable = true;
  } catch (err) {
    if (/No autorizado|401/i.test(String(err?.message || ''))) {
      authError = true;
    }
  }

  const mySt = deviceAgent ? deviceAgent.getPublicStatus() : null;
  const myLocalIps = new Set(getActiveLanInterfaces().map((i) => i.address));
  const isSelfClient = (c) => {
    if (!mySt || !c) return false;
    const meta = parseCloudPlatformMeta(c.platform);
    if (meta.deviceId && meta.deviceId === mySt.deviceId) return true;
    if (
      !meta.deviceId &&
      String(c.hostname || '').toUpperCase() === String(mySt.hostname || '').toUpperCase() &&
      (!meta.ip || myLocalIps.has(meta.ip))
    ) {
      return true;
    }
    return false;
  };

  const merged = new Map();
  for (const c of localClients) {
    if (!isSelfClient(c)) merged.set(c.code, { ...c, source: 'local' });
  }
  for (const c of cloudClients) {
    if (!merged.has(c.code) && !isSelfClient(c)) {
      merged.set(c.code, { ...c, source: 'cloud' });
    }
  }
  return { ok: true, cloudReachable, authError, clients: Array.from(merged.values()) };
});
ipcMain.handle('remote:wanClaimRoom', async (_, { payload, baseUrl }) => {
  assertMasterEdition();
  return remoteSignal.claimRoom(payload, baseUrl || '');
});
ipcMain.handle('remote:wanSendSignal', async (_, { payload, baseUrl }) =>
  remoteSignal.sendSignal(payload, baseUrl || '')
);
ipcMain.handle('remote:wanPollSignal', async (_, { payload, baseUrl }) =>
  remoteSignal.pollSignal(payload, baseUrl || '')
);
ipcMain.handle('remote:wanPublishTunnel', async (_, payload) =>
  remoteSignal.publishTunnel(payload)
);

ipcMain.handle('remote:sendControl', async (_, payload) => {
  const ok = remoteServer.sendToClient({ type: 'control', ...payload });
  return { sent: ok };
});

ipcMain.handle('remote:readClipboard', async () => {
  return clipboard.readText() || '';
});
ipcMain.handle('remote:writeClipboard', async (_, text) => {
  clipboard.writeText(String(text || ''));
  return { ok: true };
});

ipcMain.handle('remote:pickFileToSend', async () => {
  const result = await dialog.showOpenDialog(mainWindow, {
    title: 'Seleccionar archivo o herramienta para enviar al cliente — SOSPC.cl',
    properties: ['openFile']
  });
  if (result.canceled || !result.filePaths.length) return null;
  const fp = result.filePaths[0];
  const stat = fs.statSync(fp);
  return {
    filePath: fp,
    name: path.basename(fp),
    size: stat.size
  };
});

ipcMain.handle('remote:readFileChunk', async (_, { filePath, offset, length }) => {
  const fd = fs.openSync(filePath, 'r');
  try {
    const buf = Buffer.alloc(length);
    const bytesRead = fs.readSync(fd, buf, 0, length, offset);
    return {
      bytesRead,
      base64: buf.subarray(0, bytesRead).toString('base64')
    };
  } finally {
    fs.closeSync(fd);
  }
});

ipcMain.handle('remote:saveIncomingChunk', async (_, { transferId, fileName, chunkBase64, isFirst, isLast }) => {
  const safeName = path.basename(String(fileName || 'archivo_sospc.bin')).replace(/[<>:"/\\|?*\x00-\x1F]/g, '_');
  const destDir = path.join(app.getPath('downloads'), 'SOSPC-Soporte');
  fs.mkdirSync(destDir, { recursive: true });

  let entry = incomingFileStreams.get(transferId);
  if (isFirst || !entry) {
    if (entry?.fd != null) {
      try { fs.closeSync(entry.fd); } catch {}
    }
    let finalPath = path.join(destDir, safeName);
    if (fs.existsSync(finalPath)) {
      const ext = path.extname(safeName);
      const base = path.basename(safeName, ext);
      finalPath = path.join(destDir, `${base}_${Date.now()}${ext}`);
    }
    const fd = fs.openSync(finalPath, 'w');
    entry = { fd, finalPath, bytesWritten: 0 };
    incomingFileStreams.set(transferId, entry);
  }

  if (chunkBase64) {
    const buf = Buffer.from(chunkBase64, 'base64');
    fs.writeSync(entry.fd, buf);
    entry.bytesWritten += buf.length;
  }

  if (isLast) {
    try { fs.closeSync(entry.fd); } catch {}
    incomingFileStreams.delete(transferId);
    return { completed: true, savedPath: entry.finalPath, bytesWritten: entry.bytesWritten };
  }
  return { completed: false, bytesWritten: entry.bytesWritten };
});

ipcMain.handle('remote:runQuickTool', async (_, toolId) => {
  const { spawn } = require('child_process');
  const ALLOWED = {
    taskmgr: ['cmd.exe', ['/c', 'start', 'taskmgr.exe']],
    cmd: ['cmd.exe', ['/c', 'start', 'cmd.exe']],
    devmgmt: ['cmd.exe', ['/c', 'start', 'devmgmt.msc']],
    appwiz: ['cmd.exe', ['/c', 'start', 'appwiz.cpl']],
    ncpa: ['cmd.exe', ['/c', 'start', 'ncpa.cpl']],
    winupdate: ['cmd.exe', ['/c', 'start', 'ms-settings:windowsupdate']]
  };
  const spec = ALLOWED[toolId];
  if (!spec) return { launched: false };
  const child = spawn(spec[0], spec[1], { detached: true, windowsHide: true, stdio: 'ignore' });
  child.unref();
  return { launched: true, toolId };
});

ipcMain.handle('remote:getPrivilegeStatus', async () => {
  const isAdmin = await checkIsAdmin();
  return { isAdmin };
});

function getAutoReconnectPath() {
  return path.join(app.getPath('userData'), 'sospc-remote-autoreconnect.json');
}

ipcMain.handle('remote:elevateAndReconnect', async (_, reconnectPayload) => {
  const { execFile } = require('child_process');
  const reconPath = getAutoReconnectPath();
  fs.mkdirSync(path.dirname(reconPath), { recursive: true });
  fs.writeFileSync(
    reconPath,
    JSON.stringify({ ...reconnectPayload, savedAt: Date.now() }, null, 2),
    'utf8'
  );

  const portableExe = process.env.PORTABLE_EXECUTABLE_FILE;
  const targetExe = portableExe || process.execPath;
  const isPackaged = app.isPackaged;
  const extraArgs = !isPackaged
    ? process.argv.slice(1).map((a) => `"${a.replace(/"/g, '\\"')}"`).join(' ')
    : '';
  const ps = extraArgs
    ? `Start-Process -FilePath '${targetExe.replace(/'/g, "''")}' -ArgumentList '${extraArgs.replace(/'/g, "''")}' -Verb RunAs`
    : `Start-Process -FilePath '${targetExe.replace(/'/g, "''")}' -Verb RunAs`;

  return new Promise((resolve, reject) => {
    execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps], { windowsHide: true }, (err) => {
      if (err) {
        try { fs.unlinkSync(reconPath); } catch {}
        reject(new Error('El usuario canceló la ventana de permisos de Administrador (UAC).'));
        return;
      }
      resolve({ relaunching: true });
      setTimeout(() => app.quit(), 400);
    });
  });
});

ipcMain.handle('remote:consumeAutoReconnect', async () => {
  const reconPath = getAutoReconnectPath();
  try {
    if (!fs.existsSync(reconPath)) return null;
    const raw = JSON.parse(fs.readFileSync(reconPath, 'utf8'));
    fs.unlinkSync(reconPath);
    if (Date.now() - (raw.savedAt || 0) > 120000) return null;
    return raw;
  } catch {
    return null;
  }
});

// Exclusive Admin LAN Radar, Client Presence, Firewall & Admin Login
ipcMain.handle('remote:startAdminRadar', async () => {
  return remoteServer.startAdminLanRadar((peers) => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('remote:adminLanPeers', peers);
    }
  });
});
ipcMain.handle('remote:stopAdminRadar', async () => {
  remoteServer.stopAdminLanRadar();
  return { stopped: true };
});
ipcMain.handle('remote:sendLanInvite', async (_, opts) => remoteServer.sendLanInvite(opts));
ipcMain.handle('remote:startClientPresence', async () => {
  clientPresence.start();
  return { started: true };
});
ipcMain.handle('remote:stopClientPresence', async () => {
  clientPresence.stop();
  return { stopped: true };
});
ipcMain.handle('remote:configureFirewall', async (_, port) => configureWindowsFirewall(port));
ipcMain.handle('remote:checkFirewall', async () => checkWindowsFirewallRules());
ipcMain.handle('remote:adminHasPassword', async () => {
  return { configured: hasAdminPasswordConfigured() };
});
ipcMain.handle('remote:adminLogin', async (_, password) => {
  if (!hasAdminPasswordConfigured()) {
    setAdminPassword(password);
    return { ok: true, createdFirstTime: true };
  }
  return { ok: verifyAdminPassword(password) };
});
ipcMain.handle('remote:adminChangePassword', async (_, { currentPassword, newPassword, cloudAdminToken }) => {
  if (hasAdminPasswordConfigured() && !verifyAdminPassword(currentPassword)) {
    throw new Error('La contraseña actual es incorrecta.');
  }
  if (newPassword && String(newPassword).trim().length > 0) {
    setAdminPassword(newPassword);
  }
  if (typeof cloudAdminToken === 'string' && cloudAdminToken.trim().length > 0) {
    const tok = cloudAdminToken.trim();
    cloudChat.saveConfig({ adminToken: tok });
    remoteSignal.saveConfig({ adminToken: tok });
  }
  return { updated: true };
});

// Live Hardware Monitor & SMART Disk Health
ipcMain.handle('monitor:live', async () => getLiveTelemetry());
ipcMain.handle('monitor:smart', async () => getSmartDisksAndSensors());
ipcMain.handle('monitor:deepSmart', async () => getDeepSmartReport());

// Windows 11 Personalization (SOSPC Styler)
ipcMain.handle('styler:getPresets', async () => winStyler.getPresets());
ipcMain.handle('styler:getState', async () => winStyler.getCurrentState());
ipcMain.handle('styler:applyPreset', async (_, presetId) => winStyler.applyPreset(presetId));
ipcMain.handle('styler:saveCustomTheme', async (_, themeData) => winStyler.saveCustomTheme(themeData));
ipcMain.handle('styler:deleteCustomTheme', async (_, themeId) => winStyler.deleteCustomTheme(themeId));
ipcMain.handle('styler:applySettings', async (_, { settings, restartExplorer }) =>
  winStyler.applySettings(settings, Boolean(restartExplorer))
);
ipcMain.handle('styler:restoreBackup', async () => winStyler.restoreBackup());
ipcMain.handle('styler:getLockScreen', async () => winStyler.getLockScreenState());
ipcMain.handle('styler:applyLockScreen', async (_, opts) => winStyler.applyLockScreenSettings(opts || {}));
ipcMain.handle('styler:pickWallpaper', async () => {
  const result = await dialog.showOpenDialog(mainWindow, {
    title: 'Elegir fondo de pantalla — SOSPC Styler',
    properties: ['openFile'],
    filters: [{ name: 'Imágenes', extensions: ['png', 'jpg', 'jpeg', 'bmp', 'webp'] }]
  });
  if (result.canceled || !result.filePaths.length) return null;
  return result.filePaths[0];
});

// Windows Repair Center (SFC, DISM, CHKDSK, Network)
ipcMain.handle('repair:getCatalog', async () => {
  const [isAdmin, pendingReboot] = await Promise.all([checkIsAdmin(), checkPendingReboot()]);
  return {
    isAdmin,
    pendingReboot,
    tools: repairRunner.getCatalog()
  };
});
ipcMain.handle('repair:run', async (_, opts) => repairRunner.runTool(opts));
ipcMain.handle('repair:stop', async () => {
  repairRunner.stop();
  return { stopped: true };
});
ipcMain.handle('repair:openWindowsUpdate', async () => {
  await shell.openExternal('ms-settings:windowsupdate');
  return { opened: true };
});
ipcMain.handle('repair:restartWindows', async () => restartWindowsNow());

// Quick Cleaner (Temp & Cache Analyzer)
ipcMain.handle('cleaner:scan', async () => scanTempCategories());
ipcMain.handle('cleaner:getHibernation', async () => getHibernationStatus());
ipcMain.handle('cleaner:setHibernation', async (_, enabled) => setHibernationEnabled(Boolean(enabled)));
ipcMain.handle('cleaner:clean', async (_, selectedIds) =>
  cleanSelectedCategories(selectedIds, (prog) => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('cleaner:progress', prog);
    }
  })
);

// Floating Desktop Widget (SOSPC Pro HUD — screen-saver + Click-Through Game Mode)
ipcMain.handle('widget:toggle', async () => toggleFloatingWidget());
ipcMain.handle('widget:setAlwaysOnTop', async (_, flag) => {
  if (widgetWindow && !widgetWindow.isDestroyed()) {
    if (flag) widgetWindow.setAlwaysOnTop(true, 'screen-saver');
    else widgetWindow.setAlwaysOnTop(false);
  }
  return { alwaysOnTop: Boolean(flag) };
});
ipcMain.handle('widget:setGameMode', async (_, enabled) => setWidgetGameMode(enabled));
ipcMain.on('widget:resize', (_, { width, height }) => {
  if (widgetWindow && !widgetWindow.isDestroyed()) {
    widgetWindow.setSize(Number(width) || 324, Number(height) || 212, true);
  }
});
ipcMain.on('widget:close', () => {
  if (widgetWindow && !widgetWindow.isDestroyed()) {
    widgetWindow.close();
  }
});
ipcMain.on('widget:focusMain', () => {
  if (mainWindow && !mainWindow.isDestroyed()) {
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.focus();
  }
});
ipcMain.handle('app:relaunchAdmin', async () => {
  const { execFile } = require('child_process');
  const portableExe = process.env.PORTABLE_EXECUTABLE_FILE;
  const targetExe = portableExe || process.execPath;
  const isPackaged = app.isPackaged;
  const extraArgs = !isPackaged
    ? process.argv.slice(1).map((a) => `"${a.replace(/"/g, '\\"')}"`).join(' ')
    : '';
  const ps = extraArgs
    ? `Start-Process -FilePath '${targetExe.replace(/'/g, "''")}' -ArgumentList '${extraArgs.replace(/'/g, "''")}' -Verb RunAs`
    : `Start-Process -FilePath '${targetExe.replace(/'/g, "''")}' -Verb RunAs`;
  return new Promise((resolve, reject) => {
    execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps], { windowsHide: true }, (err) => {
      if (err) {
        reject(new Error('Relanzamiento cancelado o sin permisos de Administrador (UAC).'));
        return;
      }
      resolve({ relaunching: true });
      setTimeout(() => {
        isQuittingApp = true;
        app.quit();
      }, 450);
    });
  });
});

function parseCloudPlatformMeta(platformStr) {
  const raw = String(platformStr || '');
  const meta = { ip: '', deviceId: '', unattended: null, parental: null };
  for (const part of raw.split('|')) {
    const [k, v] = part.split('=');
    if (k === 'ip' && v) meta.ip = v.trim();
    else if (k === 'id' && /^\d{9}$/.test((v || '').trim())) meta.deviceId = v.trim();
    else if (k === 'u' && (v === '0' || v === '1')) meta.unattended = v === '1';
    else if (k === 'p' && (v === '0' || v === '1')) meta.parental = v === '1';
  }
  return meta;
}

function synthetic9DigitIdFromHost(hostname) {
  const hash = crypto.createHash('sha256').update(`sospc_host::${String(hostname || '').toUpperCase()}`).digest();
  return String((hash.readUInt32BE(0) % 900000000) + 100000000);
}

async function syncCloudPeersIntoDeviceAgent() {
  if (!deviceAgent || !remoteSignal) return;
  if (!remoteSignal.getPublicConfig().hasAdminToken) return;

  const res = await remoteSignal.listWaitingClients();
  const clients = res?.clients || [];
  if (!clients.length) return;

  const mySt = deviceAgent.getPublicStatus();
  const myLocalIps = new Set(getActiveLanInterfaces().map((i) => i.address));
  let addedOrUpdated = false;

  for (const c of clients) {
    const meta = parseCloudPlatformMeta(c.platform);
    if (meta.deviceId && meta.deviceId === mySt.deviceId) continue;
    if (
      !meta.deviceId &&
      String(c.hostname || '').toUpperCase() === String(mySt.hostname || '').toUpperCase() &&
      (!meta.ip || myLocalIps.has(meta.ip))
    ) {
      continue;
    }

    const peerId = meta.deviceId || synthetic9DigitIdFromHost(c.hostname || c.code);
    deviceAgent.ingestDiscoveredAgent(
      {
        deviceId: peerId,
        hostname: c.hostname || 'Equipo SOSPC',
        username: c.username || '',
        platform: 'Windows',
        isAdmin: Boolean(c.isAdmin),
        unattendedEnabled: meta.unattended !== null ? meta.unattended : undefined,
        parentalEnabled: meta.parental !== null ? meta.parental : undefined,
        ip: meta.ip || '',
        port: 47819,
        cloudCode: c.code || '',
        viaCloud: true
      },
      meta.ip || ''
    );
    addedOrUpdated = true;
  }

  if (addedOrUpdated && mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('agent:peersChanged', deviceAgent.getSavedPeersWithLiveStatus());
  }
}

// ===== PERMANENT DEVICE AGENT, FULL LAN SCANNER, UNATTENDED ACCESS & PARENTAL CONTROL =====
ipcMain.handle('agent:getStatus', async () => deviceAgent.getPublicStatus());
ipcMain.handle('agent:configure', async (_, opts) => deviceAgent.configureUnattendedAccess(opts || {}));
ipcMain.handle('agent:getPeers', async () => {
  await syncCloudPeersIntoDeviceAgent().catch(() => {});
  return deviceAgent.getSavedPeersWithLiveStatus();
});
ipcMain.handle('agent:savePeer', async (_, peer) => deviceAgent.saveOrUpdatePeer(peer || {}));
ipcMain.handle('agent:removePeer', async (_, deviceId) => deviceAgent.removeSavedPeer(deviceId));
ipcMain.handle('agent:buildProof', async (_, { deviceId, nonce, password }) => {
  return { proof: deviceAgent.buildWsChallengeProof(deviceId, nonce, password) };
});
ipcMain.handle('agent:resolveInteractive', async (_, { reqId, accepted }) => {
  return { ok: deviceAgent.resolveInteractiveApproval(reqId, Boolean(accepted)) };
});
ipcMain.on('agent:sendFrame', (_, buf) => {
  deviceAgent.sendToActiveController(buf, true);
});
ipcMain.handle('agent:sendPacket', async (_, pkt) => {
  return { sent: deviceAgent.sendToActiveController(pkt, false) };
});

ipcMain.handle('agent:installResident', async () => {
  const portableExe = process.env.PORTABLE_EXECUTABLE_FILE;
  const currentExePath = portableExe || process.execPath;
  return deviceAgent.installPermanentResident({
    appIsPackaged: app.isPackaged,
    currentExePath,
    unpackedAppDir: path.dirname(process.execPath),
    isPortableRun: Boolean(portableExe),
    appArgs: !app.isPackaged ? process.argv.slice(1) : []
  });
});

ipcMain.handle('agent:uninstallResident', async (_, password) => {
  return deviceAgent.uninstallPermanentResident(password);
});

ipcMain.handle('agent:confirmProtectedExit', async (_, password) => {
  if (!deviceAgent.verifyLocalUnattendedPassword(password)) {
    throw new Error('Contraseña incorrecta.');
  }
  isQuittingApp = true;
  setTimeout(() => app.quit(), 150);
  return { exiting: true };
});

ipcMain.handle('lan:scanFullNetwork', async (_, optionalIp) => {
  assertMasterEdition();
  let targetIp = optionalIp;
  if (!targetIp) {
    const net = await getNetworkInfo();
    targetIp = net.primaryLanIp;
  }
  if (!targetIp) {
    throw new Error('No se detectó una conexión activa a red local (Wi-Fi o Cable Ethernet).');
  }
  const [report] = await Promise.all([
    runRustLanScan(targetIp),
    syncCloudPeersIntoDeviceAgent().catch(() => {})
  ]);
  for (const dev of report.devices || []) {
    if (dev.hasSospc && !dev.isLocal && dev.sospcAgent) {
      deviceAgent.ingestDiscoveredAgent(dev.sospcAgent, dev.ip);
    }
  }
  return {
    report,
    peers: deviceAgent.getSavedPeersWithLiveStatus()
  };
});

// Local & Remote Parental Control RPC
ipcMain.handle('parental:getLocalPolicy', async () => parentalEngine.policy);
ipcMain.handle('parental:updateLocalPolicy', async (_, patch) => parentalEngine.updatePolicy(patch || {}));
ipcMain.handle('parental:remoteRpc', async (_, opts) => {
  assertMasterEdition();
  return deviceAgent.callRemoteParentalRpc(opts || {});
});

// ===== OPTIONAL CLIENT LOGIN & MAINTENANCE HISTORY + MASTER CLIENT REPORTS (sospc.cl) =====
ipcMain.handle('account:getSession', async () => accountClient.getLocalSessionStatus());
ipcMain.handle('account:login', async (_, creds) => accountClient.loginClient(creds || {}));
ipcMain.handle('account:getPortal', async () => accountClient.fetchClientPortal());
ipcMain.handle('account:logout', async () => accountClient.logoutClient());

ipcMain.handle('account:adminListClients', async () => {
  assertMasterEdition();
  return accountClient.adminListClients();
});
ipcMain.handle('account:adminSaveClient', async (_, payload) => {
  assertMasterEdition();
  return accountClient.adminSaveClient(payload || {});
});
ipcMain.handle('account:adminGetClientDetail', async (_, clientId) => {
  assertMasterEdition();
  return accountClient.adminGetClientDetail(clientId);
});
ipcMain.handle('account:adminAddRecord', async (_, payload) => {
  assertMasterEdition();
  return accountClient.adminAddRecord(payload || {});
});
ipcMain.handle('account:adminDeleteRecord', async (_, recordId) => {
  assertMasterEdition();
  return accountClient.adminDeleteRecord(recordId);
});

// ===== 1-CLICK AUTO-UPDATER VIA GITHUB RELEASES =====
ipcMain.handle('updater:check', async () => appUpdater.checkForUpdates());
ipcMain.handle('updater:downloadAndApply', async (_, opts) => {
  return appUpdater.downloadAndApplyUpdate(
    opts || {},
    (prog) => {
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('updater:progress', prog);
      }
    },
    () => {
      isQuittingApp = true;
      app.quit();
    }
  );
});


