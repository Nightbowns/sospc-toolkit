const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('sospc', {
  // Window controls
  minimize: () => ipcRenderer.send('window:minimize'),
  maximize: () => ipcRenderer.send('window:maximize'),
  close: () => ipcRenderer.send('window:close'),

  // System, Edition & Drives
  getEdition: () => ipcRenderer.invoke('app:getEdition'),
  getDrives: () => ipcRenderer.invoke('system:getDrives'),
  getSystemSummary: () => ipcRenderer.invoke('system:getSummary'),
  getLiveTelemetry: () => ipcRenderer.invoke('monitor:live'),
  getSmartHealth: () => ipcRenderer.invoke('monitor:smart'),
  getDeepSmartHealth: () => ipcRenderer.invoke('monitor:deepSmart'),
  pickFolder: () => ipcRenderer.invoke('dialog:pickFolder'),

  // Windows 11 Styler / Personalization
  stylerGetPresets: () => ipcRenderer.invoke('styler:getPresets'),
  stylerGetState: () => ipcRenderer.invoke('styler:getState'),
  stylerApplyPreset: (presetId) => ipcRenderer.invoke('styler:applyPreset', presetId),
  stylerSaveCustomTheme: (themeData) => ipcRenderer.invoke('styler:saveCustomTheme', themeData),
  stylerDeleteCustomTheme: (themeId) => ipcRenderer.invoke('styler:deleteCustomTheme', themeId),
  stylerApplySettings: (settings, restartExplorer = false) =>
    ipcRenderer.invoke('styler:applySettings', { settings, restartExplorer }),
  stylerRestoreBackup: () => ipcRenderer.invoke('styler:restoreBackup'),
  stylerGetLockScreen: () => ipcRenderer.invoke('styler:getLockScreen'),
  stylerApplyLockScreen: (opts) => ipcRenderer.invoke('styler:applyLockScreen', opts),
  stylerPickWallpaper: () => ipcRenderer.invoke('styler:pickWallpaper'),

  // Windows Repair Center
  repairGetCatalog: () => ipcRenderer.invoke('repair:getCatalog'),
  repairRun: (opts) => ipcRenderer.invoke('repair:run', opts),
  repairStop: () => ipcRenderer.invoke('repair:stop'),
  repairOpenWindowsUpdate: () => ipcRenderer.invoke('repair:openWindowsUpdate'),
  repairRestartWindows: () => ipcRenderer.invoke('repair:restartWindows'),
  relaunchAsAdmin: () => ipcRenderer.invoke('app:relaunchAdmin'),

  // Quick Cleaner (Temp & Caches + Hibernation)
  cleanerScan: () => ipcRenderer.invoke('cleaner:scan'),
  cleanerClean: (selectedIds) => ipcRenderer.invoke('cleaner:clean', selectedIds),
  cleanerGetHibernation: () => ipcRenderer.invoke('cleaner:getHibernation'),
  cleanerSetHibernation: (enabled) => ipcRenderer.invoke('cleaner:setHibernation', enabled),
  onCleanerProgress: (cb) => {
    const h = (_, prog) => cb(prog);
    ipcRenderer.on('cleaner:progress', h);
    return () => ipcRenderer.removeListener('cleaner:progress', h);
  },

  // Floating Desktop Widget
  widgetToggle: () => ipcRenderer.invoke('widget:toggle'),
  onWidgetState: (cb) => {
    const h = (_, state) => cb(state);
    ipcRenderer.on('widget:state', h);
    return () => ipcRenderer.removeListener('widget:state', h);
  },
  onRepairOutput: (cb) => {
    const h = (_, chunk) => cb(chunk);
    ipcRenderer.on('repair:output', h);
    return () => ipcRenderer.removeListener('repair:output', h);
  },
  onRepairDone: (cb) => {
    const h = (_, info) => cb(info);
    ipcRenderer.on('repair:done', h);
    return () => ipcRenderer.removeListener('repair:done', h);
  },

  // Disk Scanner
  startScan: (rootPath) => ipcRenderer.invoke('scan:start', rootPath),
  cancelScan: () => ipcRenderer.invoke('scan:cancel'),
  getFolderChildren: (folderPath) => ipcRenderer.invoke('scan:getChildren', folderPath),
  inspectFolder: (folderPath) => ipcRenderer.invoke('scan:inspectFolder', folderPath),
  searchFiles: (opts) => ipcRenderer.invoke('scan:search', opts),

  // File actions (safe)
  revealInExplorer: (targetPath) => ipcRenderer.invoke('file:reveal', targetPath),
  trashItem: (targetPath) => ipcRenderer.invoke('file:trash', targetPath),
  checkPathSafety: (targetPath) => ipcRenderer.invoke('file:checkSafety', targetPath),
  exportHtmlReport: (reportPayload) => ipcRenderer.invoke('report:exportHtml', reportPayload),

  // Processes (Task Manager)
  getProcesses: () => ipcRenderer.invoke('processes:list'),
  killProcess: (pid, name) => ipcRenderer.invoke('processes:kill', { pid, name }),

  // Installed Apps & Startup Manager
  getInstalledApps: () => ipcRenderer.invoke('apps:list'),
  uninstallApp: (uninstallString) => ipcRenderer.invoke('apps:uninstall', uninstallString),
  getStartupItems: () => ipcRenderer.invoke('startup:list'),
  toggleStartupItem: (opts) => ipcRenderer.invoke('startup:toggle', opts),

  // Free AI Analyzer
  getAiConfig: () => ipcRenderer.invoke('ai:getConfig'),
  saveAiConfig: (cfg) => ipcRenderer.invoke('ai:saveConfig', cfg),
  analyzeProcessWithAI: (procInfo) => ipcRenderer.invoke('ai:analyzeProcess', procInfo),
  analyzeAppWithAI: (appInfo) => ipcRenderer.invoke('ai:analyzeApp', appInfo),
  analyzeFolderWithAI: (folderInfo) => ipcRenderer.invoke('ai:analyzeFolder', folderInfo),

  // Remote Support (Admin & Client)
  getNetworkInfo: () => ipcRenderer.invoke('remote:getNetworkInfo'),
  remoteStartServer: (opts) => ipcRenderer.invoke('remote:startServer', opts),
  remoteStopServer: () => ipcRenderer.invoke('remote:stopServer'),
  remoteDisconnectClient: () => ipcRenderer.invoke('remote:disconnectClient'),
  remoteUpdateSettings: (settings) => ipcRenderer.invoke('remote:updateSettings', settings),
  remoteSendInput: (cmd) => ipcRenderer.send('remote:sendInput', cmd),
  remotePing: () => ipcRenderer.send('remote:ping'),
  remoteSendChat: (text) => ipcRenderer.invoke('remote:sendChat', text),
  onRemoteChatMessage: (cb) => {
    const h = (_, msg) => cb(msg);
    ipcRenderer.on('remote:chatMessage', h);
    return () => ipcRenderer.removeListener('remote:chatMessage', h);
  },

  // Cloud Online Presence & Direct Chat (sospc.cl)
  cloudChatGetConfig: () => ipcRenderer.invoke('cloudChat:getConfig'),
  cloudChatSaveConfig: (cfg) => ipcRenderer.invoke('cloudChat:saveConfig', cfg),
  cloudChatStatus: () => ipcRenderer.invoke('cloudChat:status'),
  cloudChatSetAdminOnline: (online, adminName) => ipcRenderer.invoke('cloudChat:setAdminOnline', { online, adminName }),
  cloudChatSessions: () => ipcRenderer.invoke('cloudChat:sessions'),
  cloudChatSend: (payload) => ipcRenderer.invoke('cloudChat:send', payload),
  cloudChatPoll: (sessionId, afterTs) => ipcRenderer.invoke('cloudChat:poll', { sessionId, afterTs }),
  openExternalUrl: (url) => ipcRenderer.invoke('cloudChat:openExternal', url),
  remoteGetScreenSources: () => ipcRenderer.invoke('remote:getScreenSources'),
  remoteStartInputHelper: () => ipcRenderer.invoke('remote:startInputHelper'),
  remoteStopInputHelper: () => ipcRenderer.invoke('remote:stopInputHelper'),
  remoteInjectInput: (cmd) => ipcRenderer.send('remote:injectInput', cmd),
  remoteStartAdminRadar: () => ipcRenderer.invoke('remote:startAdminRadar'),
  remoteStopAdminRadar: () => ipcRenderer.invoke('remote:stopAdminRadar'),
  remoteSendLanInvite: (opts) => ipcRenderer.invoke('remote:sendLanInvite', opts),
  remoteStartClientPresence: () => ipcRenderer.invoke('remote:startClientPresence'),
  remoteStopClientPresence: () => ipcRenderer.invoke('remote:stopClientPresence'),
  remoteConfigureFirewall: (port) => ipcRenderer.invoke('remote:configureFirewall', port),
  remoteCheckFirewall: () => ipcRenderer.invoke('remote:checkFirewall'),
  remoteAdminHasPassword: () => ipcRenderer.invoke('remote:adminHasPassword'),
  remoteAdminLogin: (password) => ipcRenderer.invoke('remote:adminLogin', password),
  remoteAdminChangePassword: (payload) => ipcRenderer.invoke('remote:adminChangePassword', payload),

  // Internet Tunnel, 6-Digit Waiting Room & Pro Remote Tools
  remoteStartTunnel: (port) => ipcRenderer.invoke('remote:startTunnel', port),
  remoteStopTunnel: () => ipcRenderer.invoke('remote:stopTunnel'),
  remoteGetTunnelInfo: () => ipcRenderer.invoke('remote:getTunnelInfo'),
  remoteBuildDirectCode: (opts) => ipcRenderer.invoke('remote:buildDirectCode', opts),
  onRemoteTunnelStatus: (cb) => {
    const h = (_, st) => cb(st);
    ipcRenderer.on('remote:tunnelStatus', h);
    return () => ipcRenderer.removeListener('remote:tunnelStatus', h);
  },

  remoteWanGetConfig: () => ipcRenderer.invoke('remote:wanGetConfig'),
  remoteWanSaveConfig: (cfg) => ipcRenderer.invoke('remote:wanSaveConfig', cfg),
  remoteWanRegisterClient: (payload, baseUrl = '') =>
    ipcRenderer.invoke('remote:wanRegisterClient', { payload, baseUrl }),
  remoteWanListWaiting: (baseUrl = '') => ipcRenderer.invoke('remote:wanListWaiting', baseUrl),
  remoteWanClaimRoom: (payload, baseUrl = '') =>
    ipcRenderer.invoke('remote:wanClaimRoom', { payload, baseUrl }),
  remoteWanSendSignal: (arg1, baseUrl = '') => {
    if (arg1 && typeof arg1 === 'object' && arg1.payload && 'code' in arg1.payload && !('code' in arg1)) {
      return ipcRenderer.invoke('remote:wanSendSignal', { payload: arg1.payload, baseUrl: arg1.baseUrl || baseUrl });
    }
    return ipcRenderer.invoke('remote:wanSendSignal', { payload: arg1, baseUrl });
  },
  remoteWanPollSignal: (arg1, baseUrl = '') => {
    if (arg1 && typeof arg1 === 'object' && arg1.payload && 'code' in arg1.payload && !('code' in arg1)) {
      return ipcRenderer.invoke('remote:wanPollSignal', { payload: arg1.payload, baseUrl: arg1.baseUrl || baseUrl });
    }
    return ipcRenderer.invoke('remote:wanPollSignal', { payload: arg1, baseUrl });
  },
  remoteWanPublishTunnel: (payload) => ipcRenderer.invoke('remote:wanPublishTunnel', payload),

  remoteSendControl: (payload) => ipcRenderer.invoke('remote:sendControl', payload),
  onRemoteControlMessage: (cb) => {
    const h = (_, msg) => cb(msg);
    ipcRenderer.on('remote:controlMessage', h);
    return () => ipcRenderer.removeListener('remote:controlMessage', h);
  },
  onRemoteLocalWaitingClients: (cb) => {
    const h = (_, list) => cb(list);
    ipcRenderer.on('remote:localWaitingClients', h);
    return () => ipcRenderer.removeListener('remote:localWaitingClients', h);
  },

  remoteReadClipboard: () => ipcRenderer.invoke('remote:readClipboard'),
  remoteWriteClipboard: (text) => ipcRenderer.invoke('remote:writeClipboard', text),
  remotePickFileToSend: () => ipcRenderer.invoke('remote:pickFileToSend'),
  remoteReadFileChunk: (filePath, offset, length) =>
    ipcRenderer.invoke('remote:readFileChunk', { filePath, offset, length }),
  remoteSaveIncomingChunk: (opts) => ipcRenderer.invoke('remote:saveIncomingChunk', opts),
  remoteRunQuickTool: (toolId) => ipcRenderer.invoke('remote:runQuickTool', toolId),
  remoteGetPrivilegeStatus: () => ipcRenderer.invoke('remote:getPrivilegeStatus'),
  remoteElevateAndReconnect: (payload) => ipcRenderer.invoke('remote:elevateAndReconnect', payload),
  remoteConsumeAutoReconnect: () => ipcRenderer.invoke('remote:consumeAutoReconnect'),

  // Permanent Device Agent (AnyDesk-style 9-digit ID, Unattended Access, Resident Tray & Full Rust LAN Scan)
  agentGetStatus: () => ipcRenderer.invoke('agent:getStatus'),
  agentConfigure: (opts) => ipcRenderer.invoke('agent:configure', opts),
  agentGetPeers: () => ipcRenderer.invoke('agent:getPeers'),
  agentSavePeer: (peer) => ipcRenderer.invoke('agent:savePeer', peer),
  agentRemovePeer: (deviceId) => ipcRenderer.invoke('agent:removePeer', deviceId),
  agentBuildProof: (opts) => ipcRenderer.invoke('agent:buildProof', opts),
  agentResolveInteractive: (opts) => ipcRenderer.invoke('agent:resolveInteractive', opts),
  agentSendFrame: (buf) => ipcRenderer.send('agent:sendFrame', buf),
  agentSendPacket: (pkt) => ipcRenderer.invoke('agent:sendPacket', pkt),
  agentInstallResident: () => ipcRenderer.invoke('agent:installResident'),
  agentUninstallResident: (password) => ipcRenderer.invoke('agent:uninstallResident', password),
  agentConfirmProtectedExit: (password) => ipcRenderer.invoke('agent:confirmProtectedExit', password),
  lanScanFullNetwork: (optionalIp) => ipcRenderer.invoke('lan:scanFullNetwork', optionalIp),

  parentalGetLocalPolicy: () => ipcRenderer.invoke('parental:getLocalPolicy'),
  parentalUpdateLocalPolicy: (patch) => ipcRenderer.invoke('parental:updateLocalPolicy', patch),
  parentalRemoteRpc: (opts) => ipcRenderer.invoke('parental:remoteRpc', opts),

  // Optional Client Account & Service Reports (sospc.cl)
  accountGetSession: () => ipcRenderer.invoke('account:getSession'),
  accountLogin: (creds) => ipcRenderer.invoke('account:login', creds),
  accountGetPortal: () => ipcRenderer.invoke('account:getPortal'),
  accountLogout: () => ipcRenderer.invoke('account:logout'),
  accountAdminListClients: () => ipcRenderer.invoke('account:adminListClients'),
  accountAdminSaveClient: (payload) => ipcRenderer.invoke('account:adminSaveClient', payload),
  accountAdminGetClientDetail: (clientId) => ipcRenderer.invoke('account:adminGetClientDetail', clientId),
  accountAdminAddRecord: (payload) => ipcRenderer.invoke('account:adminAddRecord', payload),
  accountAdminDeleteRecord: (recordId) => ipcRenderer.invoke('account:adminDeleteRecord', recordId),

  // 1-Click Auto-Updater (GitHub Releases)
  updaterCheck: () => ipcRenderer.invoke('updater:check'),
  updaterDownloadAndApply: (opts) => ipcRenderer.invoke('updater:downloadAndApply', opts),
  onUpdaterProgress: (cb) => {
    const h = (_, prog) => cb(prog);
    ipcRenderer.on('updater:progress', h);
    return () => ipcRenderer.removeListener('updater:progress', h);
  },

  onAgentPeersChanged: (cb) => {
    const h = (_, peers) => cb(peers);
    ipcRenderer.on('agent:peersChanged', h);
    return () => ipcRenderer.removeListener('agent:peersChanged', h);
  },
  onAgentStateChanged: (cb) => {
    const h = (_, st) => cb(st);
    ipcRenderer.on('agent:stateChanged', h);
    return () => ipcRenderer.removeListener('agent:stateChanged', h);
  },
  onAgentStartStreaming: (cb) => {
    const h = (_, opts) => cb(opts);
    ipcRenderer.on('agent:startStreaming', h);
    return () => ipcRenderer.removeListener('agent:startStreaming', h);
  },
  onAgentStopStreaming: (cb) => {
    const h = () => cb();
    ipcRenderer.on('agent:stopStreaming', h);
    return () => ipcRenderer.removeListener('agent:stopStreaming', h);
  },
  onAgentControllerPacket: (cb) => {
    const h = (_, msg) => cb(msg);
    ipcRenderer.on('agent:controllerPacket', h);
    return () => ipcRenderer.removeListener('agent:controllerPacket', h);
  },
  onAgentInteractiveRequest: (cb) => {
    const h = (_, req) => cb(req);
    ipcRenderer.on('agent:interactiveRequest', h);
    return () => ipcRenderer.removeListener('agent:interactiveRequest', h);
  },
  onAgentRequestProtectedExit: (cb) => {
    const h = () => cb();
    ipcRenderer.on('agent:requestProtectedExit', h);
    return () => ipcRenderer.removeListener('agent:requestProtectedExit', h);
  },
  onNavigateView: (cb) => {
    const h = (_, viewName) => cb(viewName);
    ipcRenderer.on('app:navigateView', h);
    return () => ipcRenderer.removeListener('app:navigateView', h);
  },

  onRemoteAdminLanPeers: (cb) => {
    const h = (_, peers) => cb(peers);
    ipcRenderer.on('remote:adminLanPeers', h);
    return () => ipcRenderer.removeListener('remote:adminLanPeers', h);
  },
  onRemoteAdminInvite: (cb) => {
    const h = (_, invite) => cb(invite);
    ipcRenderer.on('remote:adminInvite', h);
    return () => ipcRenderer.removeListener('remote:adminInvite', h);
  },

  onRemoteClientConnected: (cb) => {
    const h = (_, data) => cb(data);
    ipcRenderer.on('remote:clientConnected', h);
    return () => ipcRenderer.removeListener('remote:clientConnected', h);
  },
  onRemoteClientDisconnected: (cb) => {
    const h = () => cb();
    ipcRenderer.on('remote:clientDisconnected', h);
    return () => ipcRenderer.removeListener('remote:clientDisconnected', h);
  },
  onRemoteFrame: (cb) => {
    const h = (_, buf) => cb(buf);
    ipcRenderer.on('remote:frame', h);
    return () => ipcRenderer.removeListener('remote:frame', h);
  },
  onRemoteLatency: (cb) => {
    const h = (_, ms) => cb(ms);
    ipcRenderer.on('remote:latency', h);
    return () => ipcRenderer.removeListener('remote:latency', h);
  },
  onRemoteScreenInfo: (cb) => {
    const h = (_, info) => cb(info);
    ipcRenderer.on('remote:screenInfo', h);
    return () => ipcRenderer.removeListener('remote:screenInfo', h);
  },

  // Events from main
  onScanProgress: (callback) => {
    const handler = (_, data) => callback(data);
    ipcRenderer.on('scan:progress', handler);
    return () => ipcRenderer.removeListener('scan:progress', handler);
  },
  onScanComplete: (callback) => {
    const handler = (_, data) => callback(data);
    ipcRenderer.on('scan:complete', handler);
    return () => ipcRenderer.removeListener('scan:complete', handler);
  },
  onScanError: (callback) => {
    const handler = (_, data) => callback(data);
    ipcRenderer.on('scan:error', handler);
    return () => ipcRenderer.removeListener('scan:error', handler);
  }
});
