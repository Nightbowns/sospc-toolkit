(() => {
  const $ = (id) => document.getElementById(id);

  function toast(msg, type = 'success') {
    const el = document.createElement('div');
    el.className = `toast ${type}`;
    el.textContent = msg;
    const container = $('toastContainer');
    if (container) {
      container.appendChild(el);
      setTimeout(() => el.remove(), 4200);
    }
  }

  function randomPin() {
    return String(Math.floor(100000 + Math.random() * 900000));
  }

  function formatPinPretty(code) {
    const c = String(code || '').replace(/\D/g, '');
    if (c.length === 6) return `${c.slice(0, 3)} ${c.slice(3)}`;
    return c || '--- ---';
  }

  function formatBytesShort(bytes) {
    if (!bytes || bytes <= 0) return '0 B';
    const units = ['B', 'KB', 'MB', 'GB'];
    const i = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
    return `${(bytes / Math.pow(1024, i)).toFixed(i >= 2 ? 1 : 0)} ${units[i]}`;
  }

  function escapeHtml(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  // ===== SHARED PRIVILEGE & CONFIG STATE =====
  let localIsAdmin = false;
  let wanIceServers = [
    { urls: ['stun:stun.cloudflare.com:3478', 'stun:stun.l.google.com:19302', 'stun:stun1.l.google.com:19302'] }
  ];

  async function refreshLocalPrivilegeBadge() {
    try {
      const st = await window.sospc.remoteGetPrivilegeStatus();
      localIsAdmin = Boolean(st?.isAdmin);
      const badge = $('clientPrivBadge');
      if (badge) {
        badge.textContent = localIsAdmin ? '🛡️ Modo Administrador' : '👤 Modo Estándar';
        badge.classList.toggle('admin', localIsAdmin);
      }
      $('btnClientElevateNow')?.classList.toggle('hidden', localIsAdmin);
      $('btnClientElevateInSession')?.classList.toggle('hidden', localIsAdmin);
    } catch {}
  }

  async function loadWanConfig() {
    try {
      const cfg = await window.sospc.remoteWanGetConfig();
      if (cfg?.iceServers?.length) {
        wanIceServers = cfg.iceServers;
      }
    } catch {}
  }

  // ===== MODE SWITCH (USER DEFAULT vs ADMIN PROTECTED) =====
  let adminUnlocked = false;
  let clientPresenceActive = false;

  async function ensureClientPresence() {
    if (clientPresenceActive) return;
    clientPresenceActive = true;
    try { await window.sospc.remoteStartClientPresence(); } catch {}
  }

  async function stopClientPresenceIfActive() {
    if (!clientPresenceActive) return;
    clientPresenceActive = false;
    try { await window.sospc.remoteStopClientPresence(); } catch {}
  }

  document.querySelectorAll('[data-remote-mode]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      document.querySelectorAll('[data-remote-mode]').forEach((b) => b.classList.remove('active'));
      document.querySelectorAll('.remote-pane').forEach((p) => p.classList.remove('active'));
      btn.classList.add('active');
      const mode = btn.dataset.remoteMode;
      $(`remote-${mode}-pane`).classList.add('active');

      if (mode === 'client') {
        await ensureClientPresence();
        startClientWaitingRoomLoop();
      } else if (mode === 'admin') {
        await stopClientPresenceIfActive();
        stopClientWaitingRoomLoop();
        await syncAdminGateFirstTimeUI();
        if (adminUnlocked && !netInfo) refreshNetwork();
      }
    });
  });

  // ===== ADMIN LOGIN GATE (ZERO HARDCODED CREDENTIALS FOR PUBLIC REPO) =====
  let waitingRoomPollTimer = null;

  async function syncAdminGateFirstTimeUI() {
    try {
      const st = await window.sospc.remoteAdminHasPassword();
      const configured = Boolean(st?.configured);
      $('adminGateTitle').textContent = configured
        ? 'Acceso Técnico SOSPC (Modo Admin)'
        : 'Crear Clave Local de Técnico (Primer uso)';
      $('adminGateSubtitle').textContent = configured
        ? 'Ingresa tu contraseña local de técnico para recibir y controlar equipos remotos en este PC.'
        : 'Define una contraseña local (mín. 4 caracteres) para proteger el Modo Admin en este equipo.';
      $('adminGateInputLabel').textContent = configured
        ? 'Contraseña Local de Técnico'
        : 'Define tu Nueva Contraseña Local';
      $('adminLoginPassInput').placeholder = configured
        ? 'Ingresa tu contraseña local'
        : 'Escribe al menos 4 caracteres...';
      $('btnAdminLogin').textContent = configured
        ? 'Ingresar a Modo Admin'
        : 'Crear Clave e Ingresar';
    } catch {}
  }

  async function attemptAdminLogin() {
    const pwd = $('adminLoginPassInput').value;
    try {
      const res = await window.sospc.remoteAdminLogin(pwd);
      if (res && res.ok) {
        adminUnlocked = true;
        $('adminLoginPassInput').value = '';
        $('adminLoginGate').classList.add('hidden');
        $('adminUnlockedArea').classList.remove('hidden');
        toast(
          res.createdFirstTime
            ? 'Clave local creada y Modo Técnico activado'
            : 'Modo Técnico desbloqueado',
          'success'
        );
        await stopClientPresenceIfActive();
        stopClientWaitingRoomLoop();
        refreshNetwork();
        startAdminLanRadar();
        refreshAdminWaitingRoom();
        clearInterval(waitingRoomPollTimer);
        waitingRoomPollTimer = setInterval(refreshAdminWaitingRoom, 4000);
      } else {
        toast('Contraseña de técnico incorrecta', 'error');
      }
    } catch (err) {
      toast(err.message || 'La contraseña debe tener al menos 4 caracteres', 'error');
    }
  }

  $('btnAdminLogin').addEventListener('click', attemptAdminLogin);
  $('adminLoginPassInput').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') attemptAdminLogin();
  });

  $('btnLockAdmin').addEventListener('click', async () => {
    clearInterval(waitingRoomPollTimer);
    if (tunnelActive) await stopInternetTunnel();
    if (serverRunning) await stopAdminServer();
    closeAdminWebRtc();
    await window.sospc.remoteStopAdminRadar();
    adminUnlocked = false;
    $('adminUnlockedArea').classList.add('hidden');
    $('adminLoginGate').classList.remove('hidden');
    toast('Modo Admin bloqueado', 'info');
  });

  $('btnOpenChangePass').addEventListener('click', async () => {
    $('currPassInput').value = '';
    $('newPassInput').value = '';
    $('cloudAdminTokenInput').value = '';
    try {
      const cfg = await window.sospc.remoteWanGetConfig();
      $('cloudAdminTokenInput').placeholder = cfg?.hasAdminToken
        ? 'Token configurado (escribe otro para reemplazarlo)'
        : 'Deja vacío si solo usas Túnel / Red Local';
    } catch {}
    $('changePassModal').classList.remove('hidden');
  });
  $('btnCloseChangePass').addEventListener('click', () => $('changePassModal').classList.add('hidden'));
  $('btnSaveChangePass').addEventListener('click', async () => {
    try {
      await window.sospc.remoteAdminChangePassword({
        currentPassword: $('currPassInput').value,
        newPassword: $('newPassInput').value,
        cloudAdminToken: $('cloudAdminTokenInput').value
      });
      $('changePassModal').classList.add('hidden');
      toast('Configuración de seguridad actualizada localmente', 'success');
    } catch (err) {
      toast(err.message || 'No se pudo actualizar la configuración', 'error');
    }
  });

  // ===== FIREWALL HELPER (ADMIN LAN) =====
  async function runFirewallHelper() {
    const port = Number($('adminPortInput').value) || 47820;
    try {
      toast('Acepta el aviso de Administrador (UAC) para abrir los puertos LAN en Windows Firewall...', 'info');
      await window.sospc.remoteConfigureFirewall(port);
      $('firewallWarnBanner').classList.add('hidden');
      toast(`Windows Firewall configurado para red local (TCP ${port}).`, 'success');
    } catch (err) {
      toast(err.message || 'No se pudo configurar el Firewall.', 'error');
    }
  }
  $('btnConfigFirewall').addEventListener('click', runFirewallHelper);
  $('btnFixFirewallInline').addEventListener('click', runFirewallHelper);

  // ===== EXCLUSIVE ADMIN LAN RADAR =====
  function renderAdminLanPeers(peers) {
    const listEl = $('adminLanPeersList');
    if (!peers || !peers.length) {
      listEl.innerHTML = '<span class="lan-empty">Buscando PCs en Modo Usuario dentro de tu red Wi-Fi/LAN...</span>';
      return;
    }
    listEl.innerHTML = peers
      .map((p) => `
        <button class="lan-peer-btn" data-peer-ip="${escapeHtml(p.ip)}" data-peer-port="${p.invitePort}" data-peer-host="${escapeHtml(p.hostname)}">
          <span><strong>${escapeHtml(p.hostname)}</strong> ${p.username ? `(${escapeHtml(p.username)})` : ''} — <span class="mono">${escapeHtml(p.ip)}</span></span>
          <small>⚡ Solicitar Conexión</small>
        </button>
      `)
      .join('');

    listEl.querySelectorAll('.lan-peer-btn').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const targetIp = btn.dataset.peerIp;
        const invitePort = Number(btn.dataset.peerPort) || 47822;
        const targetHost = btn.dataset.peerHost;

        if (!serverRunning) {
          const ok = await startAdminServer();
          if (!ok) return;
        }
        try {
          await window.sospc.remoteSendLanInvite({
            targetIp,
            invitePort,
            adminIp: getSelectedLanIp()
          });
          toast(`Solicitud enviada a ${targetHost} (${targetIp}). Esperando que acepte...`, 'success');
        } catch (err) {
          toast(err.message || 'No se pudo enviar la solicitud al equipo.', 'error');
        }
      });
    });
  }

  async function startAdminLanRadar() {
    try {
      const initial = await window.sospc.remoteStartAdminRadar();
      renderAdminLanPeers(initial);
    } catch {}
  }

  window.sospc.onRemoteAdminLanPeers((peers) => {
    if (adminUnlocked) renderAdminLanPeers(peers);
  });

  // ===== ADMIN MODE STATE (DUAL ENGINE: WEBRTC H.264 P2P + TUNNEL/LAN WS) =====
  let netInfo = null;
  let serverRunning = false;
  let tunnelActive = false;
  let activeTunnelInfo = null;
  let currentDirectCode = '';
  let clientConnected = false;
  let activeTransportMode = 'none'; // 'webrtc' | 'ws' | 'none'

  let adminPc = null;
  let adminDataChannel = null;
  let adminSignalPollTimer = null;
  let adminClaimedCode = null;
  let adminSignalAfterSeq = 0;
  let adminSignalBaseUrl = '';

  let frameCount = 0;
  let realFps = 0;
  let lastLatencyMs = null;
  let pingTimer = null;
  let fpsTimer = null;
  let lastMoveSent = 0;
  let lastVideoFramesDecoded = 0;

  const canvas = $('remoteCanvas');
  const ctx = canvas.getContext('2d');
  const remoteVideo = $('remoteVideo');

  const SPECIAL_VK = {
    Backspace: 0x08, Tab: 0x09, Enter: 0x0D, Shift: 0x10, Control: 0x11, Alt: 0x12,
    Pause: 0x13, CapsLock: 0x14, Escape: 0x1B, ' ': 0x20, PageUp: 0x21, PageDown: 0x22,
    End: 0x23, Home: 0x24, ArrowLeft: 0x25, ArrowUp: 0x26, ArrowRight: 0x27, ArrowDown: 0x28,
    Insert: 0x2D, Delete: 0x2E, Meta: 0x5B,
    F1: 0x70, F2: 0x71, F3: 0x72, F4: 0x73, F5: 0x74, F6: 0x75,
    F7: 0x76, F8: 0x77, F9: 0x78, F10: 0x79, F11: 0x7A, F12: 0x7B
  };

  function getSelectedLanIp() {
    return $('adminLanSelect').value || netInfo?.primaryLanIp || '';
  }

  async function refreshDirectCodeCard() {
    const pin = ($('adminPinInput').value || '').trim();
    if (tunnelActive && activeTunnelInfo?.slug) {
      currentDirectCode = await window.sospc.remoteBuildDirectCode({
        slug: activeTunnelInfo.slug,
        pin
      });
      $('wanDirectCodeValue').textContent = currentDirectCode;
      $('wanDirectCodeArea').classList.remove('hidden');
      $('inviteWanText').textContent = activeTunnelInfo.wssUrl;
    } else {
      currentDirectCode = '';
      $('wanDirectCodeArea').classList.add('hidden');
    }
  }

  function updateInviteDisplay() {
    const port = $('adminPortInput').value || '47820';
    const pin = $('adminPinInput').value || '------';
    const manual = ($('adminManualHost').value || '').trim();
    const lanIp = getSelectedLanIp();

    $('inviteLanIp').textContent = lanIp || 'No detectada';
    $('invitePortText').textContent = port;
    $('inviteWanText').textContent =
      activeTunnelInfo?.wssUrl || manual || (netInfo?.publicIp ? `${netInfo.publicIp}:${port}` : 'Usa Túnel Internet arriba');
    $('invitePinText').textContent = pin;
    refreshDirectCodeCard();
  }

  async function refreshNetwork() {
    $('netPublicIp').textContent = 'Detectando...';
    $('adminLanSelect').innerHTML = '<option value="">Detectando...</option>';
    try {
      netInfo = await window.sospc.getNetworkInfo();
      const list = netInfo.lanIps || [];
      if (list.length) {
        $('adminLanSelect').innerHTML = list
          .map((item) => {
            const sel = item.address === netInfo.primaryLanIp ? 'selected' : '';
            return `<option value="${escapeHtml(item.address)}" ${sel}>${escapeHtml(item.address)} (${escapeHtml(item.interface)})</option>`;
          })
          .join('');
      } else {
        $('adminLanSelect').innerHTML = '<option value="">Sin adaptador LAN</option>';
      }
      $('netPublicIp').textContent = netInfo.publicIp || 'Sin IP pública';
      $('firewallWarnBanner').classList.toggle('hidden', netInfo.networkCategory !== 'Public');
      updateInviteDisplay();
    } catch {
      $('netPublicIp').textContent = 'Error';
    }
  }

  $('adminPinInput').value = randomPin();
  $('btnNewPin').addEventListener('click', async () => {
    $('adminPinInput').value = randomPin();
    updateInviteDisplay();
    if (serverRunning) {
      await startAdminServer();
    }
  });
  $('adminLanSelect').addEventListener('change', updateInviteDisplay);
  $('adminPortInput').addEventListener('input', updateInviteDisplay);
  $('adminPinInput').addEventListener('input', updateInviteDisplay);
  $('adminManualHost').addEventListener('input', updateInviteDisplay);
  $('btnRefreshNet').addEventListener('click', refreshNetwork);

  $('btnCopyLanInvite').addEventListener('click', () => {
    const ip = $('inviteLanIp').textContent;
    const port = $('invitePortText').textContent;
    const pin = $('invitePinText').textContent;
    const msg = `Soporte Remoto SOSPC.cl (Red Local)\nCódigo directo: SOSPC:${ip}:${port}:${pin}`;
    navigator.clipboard.writeText(msg);
    toast('Código LAN copiado al portapapeles', 'success');
  });

  function copyWhatsappDirectInvite() {
    const code = currentDirectCode || `SOSPC:${getSelectedLanIp()}:${$('adminPortInput').value || '47820'}:${$('adminPinInput').value}`;
    const msg =
      `🛠️ *Asistencia Remota SOSPC.cl*\n` +
      `1. Abre *SOSPC Toolkit* en la pestaña *Soporte Remoto*\n` +
      `2. Pega este Código Directo y presiona *Conectar Ahora*:\n\n` +
      `${code}`;
    navigator.clipboard.writeText(msg);
    toast('Invitación con Código Directo copiada para WhatsApp', 'success');
  }

  $('btnCopyWanInvite').addEventListener('click', copyWhatsappDirectInvite);
  $('btnCopyDirectWhatsapp').addEventListener('click', copyWhatsappDirectInvite);

  // ===== 1-CLICK SELF-HOSTED INTERNET TUNNEL (TECH'S OWN PC & INTERNET) =====
  window.sospc.onRemoteTunnelStatus((st) => {
    const pill = $('wanTunnelStatusPill');
    const helper = $('wanTunnelHelperText');
    if (!pill || !helper) return;

    if (st.state === 'downloading') {
      pill.textContent = `Descargando (${st.progress || 0}%)`;
      pill.className = 'server-pill';
      helper.textContent = st.message || 'Descargando conector seguro por única vez...';
    } else if (st.state === 'connecting') {
      pill.textContent = 'Conectando...';
      pill.className = 'server-pill';
      helper.textContent = st.message || 'Abriendo puente directo hacia tu PC...';
    } else if (st.state === 'online') {
      tunnelActive = true;
      activeTunnelInfo = st;
      pill.textContent = '🟢 Internet Activo en Tu PC';
      pill.className = 'server-pill online';
      helper.innerHTML = 'Tu PC ya recibe clientes desde cualquier Internet de Chile/mundo <strong>sin abrir puertos en tu router</strong>. Copia el código abajo y envíalo por WhatsApp:';
      $('btnStartInternetTunnel').classList.add('hidden');
      $('btnStopInternetTunnel').classList.remove('hidden');
      updateInviteDisplay();
      // Publish tunnel to sospc.cl if configured (best-effort)
      window.sospc.remoteWanPublishTunnel({
        wsUrl: st.wssUrl,
        pin: ($('adminPinInput').value || '').trim(),
        adminName: 'Técnico SOSPC.cl'
      }).catch(() => {});
    } else if (st.state === 'offline') {
      tunnelActive = false;
      activeTunnelInfo = null;
      pill.textContent = 'Túnel Internet Apagado';
      pill.className = 'server-pill offline';
      $('btnStartInternetTunnel').classList.remove('hidden');
      $('btnStopInternetTunnel').classList.add('hidden');
      updateInviteDisplay();
    }
  });

  async function startInternetTunnel() {
    const btn = $('btnStartInternetTunnel');
    btn.disabled = true;
    try {
      if (!serverRunning) {
        const ok = await startAdminServer();
        if (!ok) return;
      }
      const port = Number($('adminPortInput').value) || 47820;
      const info = await window.sospc.remoteStartTunnel(port);
      tunnelActive = true;
      activeTunnelInfo = info;
      await refreshDirectCodeCard();
      toast('Recepción por Internet activada en tu PC. Código listo para copiar.', 'success');
    } catch (err) {
      toast(err.message || 'No se pudo activar el túnel a Internet.', 'error');
    } finally {
      btn.disabled = false;
    }
  }

  async function stopInternetTunnel() {
    await window.sospc.remoteStopTunnel();
    window.sospc.remoteWanPublishTunnel({ wsUrl: '' }).catch(() => {});
    tunnelActive = false;
    activeTunnelInfo = null;
    $('wanTunnelHelperText').textContent =
      'Crea un puente seguro hacia tu propio PC saltándose los bloqueos del router de tu proveedor de Internet.';
    updateInviteDisplay();
    toast('Túnel a Internet detenido.', 'info');
  }

  $('btnStartInternetTunnel').addEventListener('click', startInternetTunnel);
  $('btnStopInternetTunnel').addEventListener('click', stopInternetTunnel);

  // ===== WAITING ROOM & 6-DIGIT CLIENT CODE CONNECTION =====
  function renderWaitingRoomClients(clients, cloudReachable) {
    const box = $('adminWaitingRoomList');
    if (!box) return;
    if (!clients || !clients.length) {
      box.innerHTML = cloudReachable
        ? '<span class="lan-empty">Sala de espera activa en <code>sospc.cl</code> — esperando que un cliente abra Modo Usuario...</span>'
        : '<span class="lan-empty">Para ver la lista automática por Internet sube <code>server-api/toolkit-remote.php</code> a <code>sospc.cl/api/</code>, o usa el botón <strong>🚀 Activar Internet en Mi PC</strong> a la izquierda.</span>';
      return;
    }

    box.innerHTML = clients
      .map((c) => {
        const privIcon = c.isAdmin ? '🛡️ Admin' : '👤 Estándar';
        return `
          <button class="lan-peer-btn" data-client-code="${escapeHtml(c.code)}">
            <span>
              <strong class="mono emerald" style="font-size:13.5px;">${escapeHtml(formatPinPretty(c.code))}</strong>
              — <strong>${escapeHtml(c.hostname)}</strong> ${c.username ? `(${escapeHtml(c.username)})` : ''}
              <small style="margin-left:6px;opacity:0.8;">${privIcon}</small>
            </span>
            <small>⚡ Conectar</small>
          </button>
        `;
      })
      .join('');

    box.querySelectorAll('[data-client-code]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const code = btn.dataset.clientCode;
        $('adminTargetClientCode').value = code;
        connectAdminToClientCode(code);
      });
    });
  }

  async function refreshAdminWaitingRoom() {
    if (!adminUnlocked) return;
    try {
      const res = await window.sospc.remoteWanListWaiting();
      renderWaitingRoomClients(res?.clients || [], res?.cloudReachable);
    } catch {}
  }

  window.sospc.onRemoteLocalWaitingClients((clients) => {
    if (adminUnlocked) renderWaitingRoomClients(clients, true);
  });

  $('btnRefreshWaitingRoom').addEventListener('click', refreshAdminWaitingRoom);

  async function connectAdminToClientCode(rawCode) {
    const code = String(rawCode || $('adminTargetClientCode').value || '').replace(/\D/g, '');
    if (code.length !== 6) {
      toast('Ingresa el código de 6 números que aparece en la pantalla del cliente.', 'error');
      return;
    }

    await loadWanConfig();
    if (!serverRunning) {
      await startAdminServer();
    }

    const btn = $('btnConnectByClientCode');
    btn.disabled = true;
    btn.textContent = 'Conectando...';

    try {
      // Try local node first if present, else sospc.cl cloud coordinator
      let baseUrl = '';
      let claimRes = null;
      try {
        claimRes = await window.sospc.remoteWanClaimRoom({
          code,
          adminName: 'Técnico SOSPC.cl',
          fallbackWsUrl: activeTunnelInfo?.wssUrl || '',
          fallbackPin: ($('adminPinInput').value || '').trim()
        });
      } catch (cloudErr) {
        // Fallback to local self-hosted signaling server on Technician's PC
        const port = Number($('adminPortInput').value) || 47820;
        baseUrl = `http://127.0.0.1:${port}/api/toolkit-remote`;
        claimRes = await window.sospc.remoteWanClaimRoom(
          {
            code,
            adminName: 'Técnico SOSPC.cl',
            fallbackWsUrl: activeTunnelInfo?.wssUrl || '',
            fallbackPin: ($('adminPinInput').value || '').trim()
          },
          baseUrl
        );
      }

      adminClaimedCode = code;
      adminSignalAfterSeq = 0;
      adminSignalBaseUrl = baseUrl;
      toast(`Llamando al equipo ${claimRes?.client?.hostname || code}...`, 'info');
      startAdminCloudWebRtcPolling(code, baseUrl, claimRes?.client);
    } catch (err) {
      toast(err.message || 'No se encontró ese código de 6 números. Revisa o usa el Código Directo de la izquierda.', 'error');
    } finally {
      btn.disabled = false;
      btn.textContent = '⚡ Conectar';
    }
  }

  $('btnConnectByClientCode').addEventListener('click', () => connectAdminToClientCode());
  $('adminTargetClientCode').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') connectAdminToClientCode();
  });

  function closeAdminWebRtc() {
    if (adminSignalPollTimer) {
      clearInterval(adminSignalPollTimer);
      adminSignalPollTimer = null;
    }
    if (adminDataChannel) {
      try { adminDataChannel.close(); } catch {}
      adminDataChannel = null;
    }
    if (adminPc) {
      try { adminPc.close(); } catch {}
      adminPc = null;
    }
    if (remoteVideo.srcObject) {
      remoteVideo.srcObject = null;
    }
    remoteVideo.classList.add('hidden');
  }

  function setProToolbarEnabled(enabled) {
    $('btnProSendFile').disabled = !enabled;
    $('btnProPushClipboard').disabled = !enabled;
    $('btnProPullClipboard').disabled = !enabled;
    $('btnProRequestAdmin').disabled = !enabled;
    $('adminQuickToolSelect').disabled = !enabled;
    $('adminRemoteScreenSelect').disabled = !enabled;
  }

  function updateAdminClientPrivBadge(isAdmin) {
    const b = $('viewerClientPrivBadge');
    if (!b) return;
    b.classList.remove('hidden');
    b.textContent = isAdmin ? '🛡️ Admin' : '👤 Estándar';
    b.classList.toggle('admin', Boolean(isAdmin));
    $('btnProRequestAdmin').disabled = Boolean(isAdmin);
    $('btnProRequestAdmin').textContent = isAdmin ? '🛡️ Ya es Admin' : '🛡️ Elevar a Admin';
  }

  function activateAdminViewerSession(hostInfo, transportLabel, mode) {
    clientConnected = true;
    activeTransportMode = mode; // 'webrtc' or 'ws'
    const host = hostInfo?.hostname || 'PC Cliente';
    const user = hostInfo?.username ? ` (${hostInfo.username})` : '';
    $('viewerDot').className = 'status-dot';
    $('viewerClientName').textContent = `${host}${user} • ${transportLabel}`;
    $('btnDisconnectClient').classList.remove('hidden');
    $('viewerPlaceholder').classList.add('hidden');
    setProToolbarEnabled(true);

    if (typeof hostInfo?.isAdmin === 'boolean') {
      updateAdminClientPrivBadge(hostInfo.isAdmin);
    }

    if (mode === 'webrtc') {
      canvas.classList.add('hidden');
      remoteVideo.classList.remove('hidden');
    } else {
      remoteVideo.classList.add('hidden');
      canvas.classList.remove('hidden');
      pushStreamSettings();
    }

    clearInterval(pingTimer);
    clearInterval(fpsTimer);
    pingTimer = setInterval(() => {
      sendAdminChannelMessage({ type: 'ping', ts: Date.now() });
    }, 2000);

    fpsTimer = setInterval(async () => {
      if (activeTransportMode === 'webrtc' && adminPc) {
        try {
          const stats = await adminPc.getStats();
          stats.forEach((report) => {
            if (report.type === 'inbound-rtp' && report.kind === 'video') {
              const decoded = report.framesDecoded || 0;
              realFps = Math.max(0, decoded - lastVideoFramesDecoded);
              lastVideoFramesDecoded = decoded;
            }
          });
        } catch {}
      } else {
        realFps = frameCount;
        frameCount = 0;
      }
      const lat = lastLatencyMs != null ? `${lastLatencyMs} ms` : '—';
      const tag = activeTransportMode === 'webrtc' ? 'P2P H.264' : 'Túnel/WS';
      $('viewerMetrics').textContent = `${tag} • ${realFps} FPS • ${lat}`;
    }, 1000);
  }

  function handleAdminDisconnectedUI(reasonMsg) {
    clientConnected = false;
    activeTransportMode = 'none';
    clearInterval(pingTimer);
    clearInterval(fpsTimer);
    setProToolbarEnabled(false);
    $('viewerClientPrivBadge')?.classList.add('hidden');
    $('viewerDot').className = 'status-dot offline';
    $('viewerClientName').textContent = serverRunning || tunnelActive ? 'Esperando conexión del cliente...' : 'Servidor detenido';
    $('viewerMetrics').textContent = '—';
    $('btnDisconnectClient').classList.add('hidden');
    canvas.classList.add('hidden');
    remoteVideo.classList.add('hidden');
    $('viewerPlaceholder').classList.remove('hidden');
    if (reasonMsg) toast(reasonMsg, 'info');
  }

  // Build Admin RTCPeerConnection upon receiving SDP offer (works for BOTH Cloud 6-digit AND In-Band WS Upgrade!)
  async function handleIncomingWebRtcOfferOnAdmin(offerMsg, sendSignalFn) {
    closeAdminWebRtc();
    lastVideoFramesDecoded = 0;

    const pc = new RTCPeerConnection({ iceServers: wanIceServers });
    adminPc = pc;

    pc.onicecandidate = (ev) => {
      if (ev.candidate) {
        sendSignalFn({ type: 'webrtc_ice', candidate: ev.candidate });
      }
    };

    pc.ontrack = (ev) => {
      if (ev.streams && ev.streams[0]) {
        remoteVideo.srcObject = ev.streams[0];
        remoteVideo.play().catch(() => {});
        activateAdminViewerSession(offerMsg.hostInfo || {}, 'Video Fluido Directo', 'webrtc');
      }
    };

    pc.ondatachannel = (ev) => {
      const dc = ev.channel;
      adminDataChannel = dc;
      dc.onmessage = (msgEv) => {
        if (typeof msgEv.data !== 'string') return;
        try {
          const parsed = JSON.parse(msgEv.data);
          handleAdminInboundPacket(parsed);
        } catch {}
      };
    };

    pc.onconnectionstatechange = () => {
      if (pc.connectionState === 'disconnected' || pc.connectionState === 'failed' || pc.connectionState === 'closed') {
        if (adminPc === pc) {
          closeAdminWebRtc();
          // If underlying WS is still connected, gracefully fall back to WS canvas!
          if (!serverRunning) {
            handleAdminDisconnectedUI('La sesión directa P2P finalizó.');
          }
        }
      }
    };

    await pc.setRemoteDescription(new RTCSessionDescription(offerMsg.sdp));
    const answer = await pc.createAnswer();
    await pc.setLocalDescription(answer);
    sendSignalFn({ type: 'webrtc_answer', sdp: pc.localDescription });

    if (offerMsg.screens) {
      populateAdminScreensDropdown(offerMsg.screens, offerMsg.activeScreenIndex || 0);
    }
    if (typeof offerMsg.hostInfo?.isAdmin === 'boolean') {
      updateAdminClientPrivBadge(offerMsg.hostInfo.isAdmin);
    }
  }

  function startAdminCloudWebRtcPolling(code, baseUrl, initialClientInfo) {
    if (adminSignalPollTimer) clearInterval(adminSignalPollTimer);

    const sendCloudSig = (payload) => {
      window.sospc.remoteWanSendSignal({ payload: { code, role: 'admin', payload }, baseUrl }).catch(() => {});
    };

    adminSignalPollTimer = setInterval(async () => {
      try {
        const res = await window.sospc.remoteWanPollSignal(
          { payload: { code, role: 'admin', after: adminSignalAfterSeq }, baseUrl }
        );
        for (const item of res?.messages || []) {
          if (item.seq > adminSignalAfterSeq) adminSignalAfterSeq = item.seq;
          const p = item.payload;
          if (!p) continue;
          if (p.type === 'webrtc_offer') {
            p.hostInfo = p.hostInfo || initialClientInfo || {};
            await handleIncomingWebRtcOfferOnAdmin(p, sendCloudSig);
          } else if (p.type === 'webrtc_ice' && adminPc && p.candidate) {
            try { await adminPc.addIceCandidate(new RTCIceCandidate(p.candidate)); } catch {}
          } else if (p.type === 'hangup') {
            closeAdminWebRtc();
            handleAdminDisconnectedUI('El cliente desconectó la sesión.');
          }
        }
      } catch {}
    }, 600);
  }

  function sendAdminChannelMessage(obj) {
    if (adminDataChannel && adminDataChannel.readyState === 'open') {
      try {
        adminDataChannel.send(JSON.stringify(obj));
        return true;
      } catch {}
    }
    if (obj.type === 'input') {
      window.sospc.remoteSendInput(obj.cmd);
      return true;
    }
    if (obj.type === 'ping') {
      window.sospc.remotePing();
      return true;
    }
    if (obj.type === 'control') {
      window.sospc.remoteSendControl(obj);
      return true;
    }
    return false;
  }

  function populateAdminScreensDropdown(screens, activeIndex = 0) {
    const sel = $('adminRemoteScreenSelect');
    if (!sel || !Array.isArray(screens) || !screens.length) return;
    sel.innerHTML = screens
      .map((s, idx) => `<option value="${idx}" ${idx === activeIndex ? 'selected' : ''}>${escapeHtml(s.label || `Pantalla ${idx + 1}`)}</option>`)
      .join('');
    sel.disabled = false;
  }

  function handleAdminInboundPacket(msg) {
    if (!msg) return;
    if (msg.type === 'pong' && msg.ts) {
      lastLatencyMs = Math.max(1, Date.now() - msg.ts);
    } else if (msg.type === 'chat' && msg.text) {
      appendChatBubble('adminWsChatMsgs', { sender: 'them', label: 'Cliente', text: msg.text, ts: msg.ts });
      if ($('adminWsChatDrawer').classList.contains('hidden')) {
        updateAdminUnread(adminUnread + 1);
        toast(`Chat Cliente: ${msg.text.slice(0, 60)}`, 'info');
      }
    } else if (msg.type === 'control') {
      handleAdminControlEvent(msg);
    }
  }

  async function handleAdminControlEvent(msg) {
    if (msg.action === 'screens_info') {
      populateAdminScreensDropdown(msg.screens || [], msg.activeIndex || 0);
      if (typeof msg.isAdmin === 'boolean') updateAdminClientPrivBadge(msg.isAdmin);
    } else if (msg.action === 'clipboard_value') {
      await window.sospc.remoteWriteClipboard(msg.text || '');
      toast('Texto del cliente copiado a tu portapapeles.', 'success');
    } else if (msg.action === 'file_saved') {
      $('fileTransferStatusPill').classList.add('hidden');
      toast(`Archivo recibido por el cliente en Descargas\\SOSPC-Soporte (${msg.fileName})`, 'success');
    } else if (msg.action === 'elevating_restarting') {
      toast('El cliente aceptó Modo Administrador — reconectando automáticamente en ~3 segundos...', 'info');
    } else if (msg.action === 'inband_webrtc_offer') {
      await handleIncomingWebRtcOfferOnAdmin(msg.offer, (sig) => {
        window.sospc.remoteSendControl({ action: 'inband_webrtc_sig', sig });
      });
    } else if (msg.action === 'inband_webrtc_ice' && adminPc && msg.candidate) {
      try { await adminPc.addIceCandidate(new RTCIceCandidate(msg.candidate)); } catch {}
    }
  }

  window.sospc.onRemoteControlMessage((msg) => {
    handleAdminControlEvent(msg);
  });

  // ===== LOCAL / TUNNEL ADMIN WS SERVER =====
  async function startAdminServer() {
    const port = Number($('adminPortInput').value) || 47820;
    const pin = ($('adminPinInput').value || '').trim();
    const advertisedIp = getSelectedLanIp();
    if (pin.length < 4) {
      toast('Ingresa un PIN de al menos 4 dígitos.', 'error');
      return false;
    }
    try {
      await loadWanConfig();
      await window.sospc.remoteStartServer({ port, pin, advertisedIp });
      serverRunning = true;
      $('btnStartServer').classList.add('hidden');
      $('btnStopServer').classList.remove('hidden');
      $('serverStatusPill').textContent = `Activo :${port}`;
      $('serverStatusPill').className = 'server-pill online';
      updateInviteDisplay();
      return true;
    } catch (err) {
      toast(err.message || 'No se pudo iniciar el servidor remoto.', 'error');
      return false;
    }
  }

  $('btnStartServer').addEventListener('click', async () => {
    const ok = await startAdminServer();
    if (ok) toast('Servidor activo en red local.', 'success');
  });

  async function stopAdminServer() {
    closeAdminWebRtc();
    await window.sospc.remoteStopServer();
    serverRunning = false;
    $('btnStartServer').classList.remove('hidden');
    $('btnStopServer').classList.add('hidden');
    $('serverStatusPill').textContent = 'Servidor Apagado';
    $('serverStatusPill').className = 'server-pill offline';
    handleAdminDisconnectedUI();
  }

  $('btnStopServer').addEventListener('click', async () => {
    if (tunnelActive) await stopInternetTunnel();
    await stopAdminServer();
    toast('Servidor remoto detenido.', 'info');
  });

  $('btnDisconnectClient').addEventListener('click', async () => {
    sendAdminChannelMessage({ type: 'control', action: 'disconnect_now' });
    if (adminClaimedCode) {
      window.sospc
        .remoteWanSendSignal({
          payload: { code: adminClaimedCode, role: 'admin', payload: { type: 'hangup' } },
          baseUrl: adminSignalBaseUrl
        })
        .catch(() => {});
    }
    closeAdminWebRtc();
    await window.sospc.remoteDisconnectClient();
    handleAdminDisconnectedUI('Cliente desconectado.');
  });

  function pushStreamSettings() {
    const fps = Number($('adminFpsSelect').value) || 24;
    const quality = Number($('adminQualitySelect').value) || 0.72;
    window.sospc.remoteUpdateSettings({ fps, quality });
    sendAdminChannelMessage({ type: 'control', action: 'stream_settings', settings: { fps, quality } });
  }
  $('adminFpsSelect').addEventListener('change', pushStreamSettings);
  $('adminQualitySelect').addEventListener('change', pushStreamSettings);

  $('adminRemoteScreenSelect').addEventListener('change', () => {
    const idx = Number($('adminRemoteScreenSelect').value) || 0;
    sendAdminChannelMessage({ type: 'control', action: 'switch_screen', index: idx });
    toast(`Cambiando a Pantalla ${idx + 1}...`, 'info');
  });

  // Pro Technician Buttons (File Transfer, Clipboard, Elevate to Admin, Quick Tools)
  $('btnProPushClipboard').addEventListener('click', async () => {
    const text = await window.sospc.remoteReadClipboard();
    if (!text) {
      toast('Tu portapapeles no tiene texto copiado.', 'info');
      return;
    }
    sendAdminChannelMessage({ type: 'control', action: 'clipboard_set', text });
    toast('Tu texto copiado fue enviado al portapapeles del cliente.', 'success');
  });

  $('btnProPullClipboard').addEventListener('click', () => {
    sendAdminChannelMessage({ type: 'control', action: 'clipboard_get' });
  });

  $('btnProRequestAdmin').addEventListener('click', () => {
    sendAdminChannelMessage({ type: 'control', action: 'request_elevate' });
    toast('Solicitud de Administrador enviada a la pantalla del cliente (aviso UAC)...', 'info');
  });

  $('adminQuickToolSelect').addEventListener('change', () => {
    const toolId = $('adminQuickToolSelect').value;
    if (!toolId) return;
    $('adminQuickToolSelect').value = '';
    sendAdminChannelMessage({ type: 'control', action: 'run_quick_tool', toolId });
    toast('Abriendo herramienta en el PC del cliente...', 'info');
  });

  let sendingFile = false;
  $('btnProSendFile').addEventListener('click', async () => {
    if (sendingFile || !clientConnected) return;
    const picked = await window.sospc.remotePickFileToSend();
    if (!picked) return;

    sendingFile = true;
    const pill = $('fileTransferStatusPill');
    pill.classList.remove('hidden');
    pill.textContent = `Enviando ${picked.name} (0%)...`;

    const transferId = `tf_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    const CHUNK_SIZE = 48 * 1024;
    let offset = 0;

    try {
      while (offset < picked.size || picked.size === 0) {
        if (!clientConnected) throw new Error('Conexión cerrada durante el envío.');

        // Respect WebRTC DataChannel backpressure so mouse & video stay buttery smooth
        if (adminDataChannel && adminDataChannel.readyState === 'open') {
          while (adminDataChannel.bufferedAmount > 512 * 1024) {
            await new Promise((r) => setTimeout(r, 15));
          }
        }

        const len = Math.min(CHUNK_SIZE, Math.max(0, picked.size - offset));
        const chunkRes = len > 0
          ? await window.sospc.remoteReadFileChunk(picked.filePath, offset, len)
          : { bytesRead: 0, base64: '' };

        const isFirst = offset === 0;
        offset += chunkRes.bytesRead;
        const isLast = offset >= picked.size || chunkRes.bytesRead === 0;

        sendAdminChannelMessage({
          type: 'control',
          action: 'file_chunk',
          transferId,
          fileName: picked.name,
          totalSize: picked.size,
          chunkBase64: chunkRes.base64,
          isFirst,
          isLast
        });

        const pct = picked.size > 0 ? Math.min(100, Math.round((offset / picked.size) * 100)) : 100;
        pill.textContent = `Enviando ${picked.name} (${pct}%)...`;

        if (isLast) break;
        await new Promise((r) => setTimeout(r, 4));
      }
    } catch (err) {
      pill.classList.add('hidden');
      toast(err.message || 'Error al enviar archivo.', 'error');
    } finally {
      sendingFile = false;
    }
  });

  $('btnViewerFullscreen').addEventListener('click', () => {
    const stage = $('viewerStage');
    if (!document.fullscreenElement) stage.requestFullscreen().catch(() => {});
    else document.exitFullscreen().catch(() => {});
  });

  window.sospc.onRemoteClientConnected((info) => {
    const label = info?.transport === 'internet-tunnel' ? 'Túnel Internet' : 'Red Local';
    // Only switch UI to WS canvas if WebRTC isn't already driving the video
    if (activeTransportMode !== 'webrtc') {
      activateAdminViewerSession(info?.hostInfo || {}, label, 'ws');
    }
    toast(`Cliente conectado: ${info?.hostInfo?.hostname || info?.remoteAddr || 'PC Cliente'}`, 'success');
  });

  window.sospc.onRemoteClientDisconnected(() => {
    if (activeTransportMode !== 'webrtc') {
      handleAdminDisconnectedUI('El cliente cerró la conexión.');
    }
  });

  window.sospc.onRemoteLatency((ms) => { lastLatencyMs = ms; });

  let renderingFrame = false;
  window.sospc.onRemoteFrame(async (buf) => {
    if (activeTransportMode === 'webrtc' || renderingFrame) return;
    renderingFrame = true;
    try {
      const blob = new Blob([buf], { type: 'image/jpeg' });
      const bmp = await createImageBitmap(blob);
      if (canvas.width !== bmp.width || canvas.height !== bmp.height) {
        canvas.width = bmp.width;
        canvas.height = bmp.height;
      }
      ctx.drawImage(bmp, 0, 0);
      bmp.close();
      frameCount++;
    } catch {} finally {
      renderingFrame = false;
    }
  });

  // Pixel-accurate mouse normalization accounting for aspect ratio / fullscreen letterboxing
  function getNormCoords(e, el) {
    const rect = el.getBoundingClientRect();
    const intrinsicW = el === remoteVideo ? remoteVideo.videoWidth : canvas.width;
    const intrinsicH = el === remoteVideo ? remoteVideo.videoHeight : canvas.height;

    let renderW = rect.width;
    let renderH = rect.height;
    let offsetX = 0;
    let offsetY = 0;

    if (intrinsicW > 0 && intrinsicH > 0 && rect.width > 0 && rect.height > 0) {
      const mediaRatio = intrinsicW / intrinsicH;
      const boxRatio = rect.width / rect.height;
      if (boxRatio > mediaRatio) {
        renderW = rect.height * mediaRatio;
        offsetX = (rect.width - renderW) / 2;
      } else {
        renderH = rect.width / mediaRatio;
        offsetY = (rect.height - renderH) / 2;
      }
    }

    const x = Math.max(0, Math.min(1, (e.clientX - rect.left - offsetX) / Math.max(1, renderW)));
    const y = Math.max(0, Math.min(1, (e.clientY - rect.top - offsetY) / Math.max(1, renderH)));
    return { x, y };
  }

  function buttonName(btnNum) {
    if (btnNum === 2) return 'right';
    if (btnNum === 1) return 'middle';
    return 'left';
  }

  function bindRemoteInputSurface(surfaceEl) {
    surfaceEl.addEventListener('contextmenu', (e) => e.preventDefault());
    surfaceEl.addEventListener('mousemove', (e) => {
      if (!clientConnected || !$('adminControlEnabled').checked) return;
      const now = performance.now();
      if (now - lastMoveSent < 22) return;
      lastMoveSent = now;
      const { x, y } = getNormCoords(e, surfaceEl);
      sendAdminChannelMessage({ type: 'input', cmd: { t: 'move', x, y } });
    });
    surfaceEl.addEventListener('mousedown', (e) => {
      if (!clientConnected || !$('adminControlEnabled').checked) return;
      e.preventDefault();
      surfaceEl.focus();
      const { x, y } = getNormCoords(e, surfaceEl);
      sendAdminChannelMessage({ type: 'input', cmd: { t: 'down', x, y, b: buttonName(e.button) } });
    });
    surfaceEl.addEventListener('mouseup', (e) => {
      if (!clientConnected || !$('adminControlEnabled').checked) return;
      e.preventDefault();
      const { x, y } = getNormCoords(e, surfaceEl);
      sendAdminChannelMessage({ type: 'input', cmd: { t: 'up', x, y, b: buttonName(e.button) } });
    });
    surfaceEl.addEventListener('wheel', (e) => {
      if (!clientConnected || !$('adminControlEnabled').checked) return;
      e.preventDefault();
      sendAdminChannelMessage({ type: 'input', cmd: { t: 'wheel', d: e.deltaY < 0 ? 120 : -120 } });
    }, { passive: false });
    surfaceEl.addEventListener('keydown', (e) => {
      if (!clientConnected || !$('adminControlEnabled').checked) return;
      e.preventDefault();
      if ((e.ctrlKey || e.altKey) && e.key.length === 1) {
        const code = e.key.toUpperCase().charCodeAt(0);
        if (code >= 0x30 && code <= 0x5A) {
          sendAdminChannelMessage({ type: 'input', cmd: { t: 'key', vk: code, down: true } });
          return;
        }
      }
      if (SPECIAL_VK[e.key]) {
        sendAdminChannelMessage({ type: 'input', cmd: { t: 'key', vk: SPECIAL_VK[e.key], down: true } });
        return;
      }
      if (e.key.length === 1) {
        sendAdminChannelMessage({ type: 'input', cmd: { t: 'char', c: e.key } });
      }
    });
    surfaceEl.addEventListener('keyup', (e) => {
      if (!clientConnected || !$('adminControlEnabled').checked) return;
      e.preventDefault();
      if ((e.ctrlKey || e.altKey) && e.key.length === 1) {
        const code = e.key.toUpperCase().charCodeAt(0);
        if (code >= 0x30 && code <= 0x5A) {
          sendAdminChannelMessage({ type: 'input', cmd: { t: 'key', vk: code, down: false } });
          return;
        }
      }
      if (SPECIAL_VK[e.key]) {
        sendAdminChannelMessage({ type: 'input', cmd: { t: 'key', vk: SPECIAL_VK[e.key], down: false } });
      }
    });
  }

  bindRemoteInputSurface(canvas);
  bindRemoteInputSurface(remoteVideo);

  // ===== CLIENT (USER) MODE — 6-DIGIT WAITING ROOM + DIRECT CODE + WEBRTC H.264 =====
  let clientOwnCode = localStorage.getItem('sospc_client_pin6') || randomPin();
  let clientOwnSecret = localStorage.getItem('sospc_client_secret') || '';
  localStorage.setItem('sospc_client_pin6', clientOwnCode);

  let clientWaitingHeartbeatTimer = null;
  let clientWaitingPollTimer = null;
  let clientCloudAfterSeq = 0;

  let clientWs = null;
  let clientPc = null;
  let clientDataChannel = null;
  let clientVideoSender = null;
  let clientWebRtcActive = false;

  let availableScreens = [];
  let activeScreenIndex = 0;
  let activeMonitorRect = null;

  let captureStream = null;
  let captureVideo = null;
  let captureCanvas = null;
  let captureCtx = null;
  let captureTimer = null;
  let clientSettings = { fps: 24, quality: 0.72, maxWidth: 1440 };
  let framesSent = 0;
  let pendingAdminInvite = null;
  let lastClientConnectionSpec = null;

  $('clientOwnPinDisplay').textContent = formatPinPretty(clientOwnCode);

  $('btnCopyClientOwnPin').addEventListener('click', () => {
    navigator.clipboard.writeText(clientOwnCode);
    toast(`Tu código ${formatPinPretty(clientOwnCode)} fue copiado al portapapeles`, 'success');
  });

  async function triggerClientAdminElevation(customReconnectSpec = null) {
    try {
      const spec = customReconnectSpec || lastClientConnectionSpec || { mode: 'waiting', ownCode: clientOwnCode };
      toast('Acepta el permiso de Administrador (Sí) — SOSPC se abrirá y reconectará automáticamente...', 'info');
      await window.sospc.remoteElevateAndReconnect(spec);
    } catch (err) {
      toast(err.message || 'No se otorgaron permisos de Administrador.', 'error');
    }
  }

  $('btnClientElevateNow')?.addEventListener('click', () => triggerClientAdminElevation());
  $('btnClientElevateInSession')?.addEventListener('click', () => {
    sendClientChannelMessage({ type: 'control', action: 'elevating_restarting' });
    triggerClientAdminElevation();
  });

  async function registerClientInCloudWaitingRoom() {
    if (adminUnlocked || clientWs || clientPc) return;
    try {
      const sys = await window.sospc.getSystemSummary();
      const res = await window.sospc.remoteWanRegisterClient({
        code: clientOwnCode,
        clientSecret: clientOwnSecret,
        hostname: sys.hostname,
        username: sys.username,
        platform: sys.platform,
        isAdmin: localIsAdmin
      });
      if (res?.ok && res.code) {
        clientOwnCode = res.code;
        clientOwnSecret = res.clientSecret || clientOwnSecret;
        localStorage.setItem('sospc_client_pin6', clientOwnCode);
        localStorage.setItem('sospc_client_secret', clientOwnSecret);
        $('clientOwnPinDisplay').textContent = formatPinPretty(clientOwnCode);
        $('clientWaitingStatusText').innerHTML = '🟢 En línea en <strong>sospc.cl</strong> — dicta este código a tu técnico.';
      }
    } catch {
      $('clientWaitingStatusText').textContent =
        'Equipo listo — pega abajo el Código Directo enviado por tu técnico (o usa red local).';
    }
  }

  function startClientWaitingRoomLoop() {
    stopClientWaitingRoomLoop();
    registerClientInCloudWaitingRoom();
    clientWaitingHeartbeatTimer = setInterval(registerClientInCloudWaitingRoom, 20000);

    clientWaitingPollTimer = setInterval(async () => {
      if (adminUnlocked || clientWs || clientPc || !clientOwnSecret) return;
      try {
        const res = await window.sospc.remoteWanPollSignal({
          code: clientOwnCode,
          role: 'client',
          after: clientCloudAfterSeq,
          secret: clientOwnSecret
        });
        for (const item of res?.messages || []) {
          if (item.seq > clientCloudAfterSeq) clientCloudAfterSeq = item.seq;
          const p = item.payload;
          if (!p) continue;
          if (p.type === 'admin_connect') {
            if (!$('clientConsentCheck').checked) {
              toast('Tu técnico intenta conectar. Marca la casilla de autorización arriba.', 'info');
              return;
            }
            await startClientCloudWebRtcSession(clientOwnCode, p);
          }
        }
      } catch {}
    }, 1600);
  }

  function stopClientWaitingRoomLoop() {
    if (clientWaitingHeartbeatTimer) {
      clearInterval(clientWaitingHeartbeatTimer);
      clientWaitingHeartbeatTimer = null;
    }
    if (clientWaitingPollTimer) {
      clearInterval(clientWaitingPollTimer);
      clientWaitingPollTimer = null;
    }
  }

  function buildWsUrl(rawHost, rawPort) {
    const clean = (rawHost || '').trim();
    if (!clean) return null;
    if (/^wss?:\/\//i.test(clean)) return clean;
    if (/^https:\/\//i.test(clean)) return clean.replace(/^https:\/\//i, 'wss://');
    if (/^http:\/\//i.test(clean)) return clean.replace(/^http:\/\//i, 'ws://');
    if (clean.includes(':')) return `ws://${clean}`;
    const port = (rawPort || '47820').toString().trim() || '47820';
    return `ws://${clean}:${port}`;
  }

  function parseDirectCode(rawText) {
    const raw = String(rawText || '').trim();
    if (!raw) return null;
    // Match SOSPC:slug:pin or SOSPC:ip:port:pin (even if user pasted the full WhatsApp message!)
    const m4 = raw.match(/SOSPC:([^:\s]+):(\d{2,5}):(\d{4,8})/i);
    if (m4) {
      return { host: m4[1], port: m4[2], pin: m4[3] };
    }
    const m3 = raw.match(/SOSPC:([a-z0-9-]+):(\d{4,8})/i);
    if (m3) {
      return { host: `wss://${m3[1]}.trycloudflare.com`, port: '', pin: m3[2] };
    }
    const mUrl = raw.match(/(wss?:\/\/[^\s|]+)\s*[:#|\s]\s*(\d{4,8})/i);
    if (mUrl) {
      return { host: mUrl[1], port: '', pin: mUrl[2] };
    }
    return null;
  }

  async function stopClientSession(notifyMsg) {
    clientWebRtcActive = false;
    if (captureTimer) {
      clearInterval(captureTimer);
      captureTimer = null;
    }
    if (captureStream) {
      captureStream.getTracks().forEach((t) => t.stop());
      captureStream = null;
    }
    if (clientDataChannel) {
      try { clientDataChannel.close(); } catch {}
      clientDataChannel = null;
    }
    if (clientPc) {
      try { clientPc.close(); } catch {}
      clientPc = null;
    }
    clientVideoSender = null;
    if (clientWs) {
      try { clientWs.close(); } catch {}
      clientWs = null;
    }
    await window.sospc.remoteStopInputHelper();

    $('clientFormArea').classList.remove('hidden');
    $('clientConnectedArea').classList.add('hidden');
    $('btnClientConnect').disabled = false;
    $('btnClientQuickConnect').disabled = false;
    $('btnClientQuickConnect').textContent = '⚡ Conectar Ahora';
    if (notifyMsg) toast(notifyMsg, 'info');

    if (!adminUnlocked) startClientWaitingRoomLoop();
  }

  async function captureMonitorStream(screenIdx = 0) {
    availableScreens = await window.sospc.remoteGetScreenSources();
    if (!availableScreens || !availableScreens.length) {
      throw new Error('No se encontró ninguna pantalla disponible para compartir.');
    }

    activeScreenIndex = Math.max(0, Math.min(screenIdx, availableScreens.length - 1));
    const chosen = availableScreens[activeScreenIndex];
    activeMonitorRect = chosen.rect || null;

    const newStream = await navigator.mediaDevices.getUserMedia({
      audio: false,
      video: {
        mandatory: {
          chromeMediaSource: 'desktop',
          chromeMediaSourceId: chosen.id,
          maxFrameRate: 30
        }
      }
    });

    const oldStream = captureStream;
    captureStream = newStream;

    if (!captureVideo) {
      captureVideo = document.createElement('video');
      captureVideo.muted = true;
    }
    captureVideo.srcObject = captureStream;
    await captureVideo.play();

    if (clientVideoSender) {
      const newTrack = newStream.getVideoTracks()[0];
      if (newTrack) {
        await clientVideoSender.replaceTrack(newTrack);
      }
    }

    if (oldStream) {
      oldStream.getTracks().forEach((t) => t.stop());
    }

    if (!captureCanvas) {
      captureCanvas = document.createElement('canvas');
      captureCtx = captureCanvas.getContext('2d');
    }

    return newStream;
  }

  function restartWsFallbackCaptureLoop() {
    if (captureTimer) clearInterval(captureTimer);
    const intervalMs = Math.max(33, Math.round(1000 / (clientSettings.fps || 24)));
    let encoding = false;

    captureTimer = setInterval(() => {
      // Pause JPEG frames whenever direct GPU WebRTC H.264 stream is active!
      if (clientWebRtcActive) return;
      if (!clientWs || clientWs.readyState !== WebSocket.OPEN || !captureVideo || encoding) return;
      if (clientWs.bufferedAmount > 320 * 1024) return;
      const vw = captureVideo.videoWidth;
      const vh = captureVideo.videoHeight;
      if (!vw || !vh) return;

      const scale = vw > clientSettings.maxWidth ? clientSettings.maxWidth / vw : 1;
      const tw = Math.round(vw * scale);
      const th = Math.round(vh * scale);
      if (captureCanvas.width !== tw || captureCanvas.height !== th) {
        captureCanvas.width = tw;
        captureCanvas.height = th;
      }

      encoding = true;
      captureCtx.drawImage(captureVideo, 0, 0, tw, th);
      captureCanvas.toBlob(
        (blob) => {
          encoding = false;
          if (!clientWebRtcActive && blob && clientWs && clientWs.readyState === WebSocket.OPEN) {
            clientWs.send(blob);
            framesSent++;
            if (framesSent % 20 === 0) {
              $('clientLiveInfo').textContent = `Transmitiendo ${tw}×${th} • Túnel Seguro Directo`;
            }
          }
        },
        'image/jpeg',
        clientSettings.quality || 0.72
      );
    }, intervalMs);
  }

  function sendClientChannelMessage(obj) {
    if (clientDataChannel && clientDataChannel.readyState === 'open') {
      try {
        clientDataChannel.send(JSON.stringify(obj));
        return true;
      } catch {}
    }
    if (clientWs && clientWs.readyState === WebSocket.OPEN) {
      try {
        clientWs.send(JSON.stringify(obj));
        return true;
      } catch {}
    }
    return false;
  }

  function injectInputWithMonitorBounds(cmd) {
    if (!$('clientAllowControl').checked || !cmd) return;
    if (activeMonitorRect && (cmd.t === 'move' || cmd.t === 'down' || cmd.t === 'up')) {
      window.sospc.remoteInjectInput({ ...cmd, rect: activeMonitorRect });
    } else {
      window.sospc.remoteInjectInput(cmd);
    }
  }

  function renderClientReceivedFile(fileName, savedPath, sizeBytes) {
    const box = $('clientReceivedFilesBox');
    const list = $('clientReceivedFilesList');
    if (!box || !list) return;
    box.classList.remove('hidden');

    const row = document.createElement('div');
    row.style.cssText = 'display:flex;justify-content:space-between;align-items:center;gap:8px;';
    row.innerHTML = `
      <span class="mono" style="font-size:11.5px;">${escapeHtml(fileName)} (${formatBytesShort(sizeBytes)})</span>
      <button class="btn btn-ghost btn-sm" style="padding:2px 8px;">📂 Ver en carpeta</button>
    `;
    row.querySelector('button').addEventListener('click', () => {
      window.sospc.revealInExplorer(savedPath);
    });
    list.prepend(row);
  }

  async function handleClientInboundPacket(msg) {
    if (!msg) return;
    if (msg.type === 'settings' && msg.settings) {
      clientSettings = { ...clientSettings, ...msg.settings };
      restartWsFallbackCaptureLoop();
    } else if (msg.type === 'ping') {
      sendClientChannelMessage({ type: 'pong', ts: msg.ts });
    } else if (msg.type === 'chat' && msg.text) {
      appendChatBubble('clientWsChatMsgs', { sender: 'them', label: 'Técnico SOSPC', text: msg.text, ts: msg.ts });
      toast(`Técnico SOSPC: ${msg.text.slice(0, 65)}`, 'info');
    } else if (msg.type === 'input' && msg.cmd) {
      injectInputWithMonitorBounds(msg.cmd);
    } else if (msg.type === 'control') {
      if (msg.action === 'disconnect_now') {
        await stopClientSession('Tu técnico finalizó la sesión de soporte.');
      } else if (msg.action === 'stream_settings' && msg.settings) {
        clientSettings = { ...clientSettings, ...msg.settings };
        restartWsFallbackCaptureLoop();
      } else if (msg.action === 'switch_screen') {
        await captureMonitorStream(Number(msg.index) || 0);
        sendClientChannelMessage({
          type: 'control',
          action: 'screens_info',
          screens: availableScreens,
          activeIndex: activeScreenIndex,
          isAdmin: localIsAdmin
        });
      } else if (msg.action === 'clipboard_set' && $('clientAllowControl').checked) {
        await window.sospc.remoteWriteClipboard(msg.text || '');
        toast('El técnico copió un texto en tu portapapeles.', 'info');
      } else if (msg.action === 'clipboard_get' && $('clientAllowControl').checked) {
        const text = await window.sospc.remoteReadClipboard();
        sendClientChannelMessage({ type: 'control', action: 'clipboard_value', text });
      } else if (msg.action === 'run_quick_tool' && $('clientAllowControl').checked) {
        await window.sospc.remoteRunQuickTool(msg.toolId);
      } else if (msg.action === 'request_elevate') {
        sendClientChannelMessage({ type: 'control', action: 'elevating_restarting' });
        await triggerClientAdminElevation();
      } else if (msg.action === 'file_chunk') {
        const res = await window.sospc.remoteSaveIncomingChunk({
          transferId: msg.transferId,
          fileName: msg.fileName,
          chunkBase64: msg.chunkBase64,
          isFirst: msg.isFirst,
          isLast: msg.isLast
        });
        if (res?.completed) {
          renderClientReceivedFile(msg.fileName, res.savedPath, res.bytesWritten);
          toast(`Archivo recibido del técnico: ${msg.fileName}`, 'success');
          sendClientChannelMessage({
            type: 'control',
            action: 'file_saved',
            fileName: msg.fileName
          });
        }
      } else if (msg.action === 'inband_webrtc_sig' && msg.sig && clientPc) {
        if (msg.sig.type === 'webrtc_answer') {
          await clientPc.setRemoteDescription(new RTCSessionDescription(msg.sig.sdp));
        } else if (msg.sig.type === 'webrtc_ice' && msg.sig.candidate) {
          try { await clientPc.addIceCandidate(new RTCIceCandidate(msg.sig.candidate)); } catch {}
        }
      }
    }
  }

  // Upgrade an active WS/Tunnel session to direct P2P WebRTC H.264 30 FPS automatically!
  async function startInBandWebRtcUpgrade(sysInfo) {
    try {
      await loadWanConfig();
      const pc = new RTCPeerConnection({ iceServers: wanIceServers });
      clientPc = pc;

      const dc = pc.createDataChannel('sospc-control', { ordered: true });
      clientDataChannel = dc;
      dc.onopen = () => {
        clientWebRtcActive = true;
        $('clientTransportBadge').textContent = 'P2P Video Fluido HD';
        $('clientLiveInfo').textContent = 'Conectado directo con Técnico SOSPC.cl (Video Fluido HD)';
        sendClientChannelMessage({
          type: 'control',
          action: 'screens_info',
          screens: availableScreens,
          activeIndex: activeScreenIndex,
          isAdmin: localIsAdmin
        });
      };
      dc.onmessage = (ev) => {
        if (typeof ev.data === 'string') {
          try { handleClientInboundPacket(JSON.parse(ev.data)); } catch {}
        }
      };
      dc.onclose = () => {
        clientWebRtcActive = false;
      };

      const vTrack = captureStream?.getVideoTracks()?.[0];
      if (vTrack) {
        clientVideoSender = pc.addTrack(vTrack, captureStream);
      }

      pc.onicecandidate = (ev) => {
        if (ev.candidate && clientWs && clientWs.readyState === WebSocket.OPEN) {
          clientWs.send(JSON.stringify({
            type: 'control',
            action: 'inband_webrtc_ice',
            candidate: ev.candidate
          }));
        }
      };

      pc.onconnectionstatechange = () => {
        if (pc.connectionState === 'failed' || pc.connectionState === 'disconnected') {
          clientWebRtcActive = false;
          $('clientTransportBadge').textContent = 'Túnel Encriptado';
        }
      };

      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);

      if (clientWs && clientWs.readyState === WebSocket.OPEN) {
        clientWs.send(JSON.stringify({
          type: 'control',
          action: 'inband_webrtc_offer',
          offer: {
            sdp: pc.localDescription,
            screens: availableScreens,
            activeScreenIndex,
            hostInfo: {
              hostname: sysInfo.hostname,
              username: sysInfo.username,
              platform: sysInfo.platform,
              isAdmin: localIsAdmin
            }
          }
        }));
      }
    } catch {}
  }

  // Pure Cloud 6-Digit WebRTC Session (with automatic Tunnel WSS fallback if strict CGNAT blocks UDP!)
  async function startClientCloudWebRtcSession(code, connectInvite) {
    stopClientWaitingRoomLoop();
    await loadWanConfig();
    await refreshLocalPrivilegeBadge();

    try {
      const sysInfo = await window.sospc.getSystemSummary();
      await window.sospc.remoteStartInputHelper();
      await captureMonitorStream(0);

      lastClientConnectionSpec = { mode: 'waiting', ownCode: code };

      const pc = new RTCPeerConnection({ iceServers: wanIceServers });
      clientPc = pc;

      const dc = pc.createDataChannel('sospc-control', { ordered: true });
      clientDataChannel = dc;

      let connected = false;
      const fallbackTimer = setTimeout(() => {
        if (!connected && connectInvite?.fallbackWsUrl && connectInvite?.fallbackPin) {
          // Automatic CGNAT fallback to Technician's Tunnel!
          try { pc.close(); } catch {}
          clientPc = null;
          connectClientToAdmin(connectInvite.fallbackWsUrl, '', connectInvite.fallbackPin);
        }
      }, 7500);

      dc.onopen = () => {
        connected = true;
        clearTimeout(fallbackTimer);
        clientWebRtcActive = true;
        $('clientFormArea').classList.add('hidden');
        $('clientConnectedArea').classList.remove('hidden');
        $('clientTransportBadge').textContent = 'P2P Video Fluido HD';
        $('clientLiveInfo').textContent = `Conectado con ${connectInvite.adminName || 'Técnico SOSPC.cl'}`;
        toast('Conectado con tu técnico de SOSPC.cl', 'success');
        sendClientChannelMessage({
          type: 'control',
          action: 'screens_info',
          screens: availableScreens,
          activeIndex: activeScreenIndex,
          isAdmin: localIsAdmin
        });
      };

      dc.onmessage = (ev) => {
        if (typeof ev.data === 'string') {
          try { handleClientInboundPacket(JSON.parse(ev.data)); } catch {}
        }
      };

      const vTrack = captureStream.getVideoTracks()[0];
      if (vTrack) {
        clientVideoSender = pc.addTrack(vTrack, captureStream);
      }

      pc.onicecandidate = (ev) => {
        if (ev.candidate) {
          window.sospc.remoteWanSendSignal({
            payload: {
              code,
              role: 'client',
              clientSecret: clientOwnSecret,
              payload: { type: 'webrtc_ice', candidate: ev.candidate }
            }
          }).catch(() => {});
        }
      };

      pc.onconnectionstatechange = () => {
        if (pc.connectionState === 'disconnected' || pc.connectionState === 'closed') {
          clearTimeout(fallbackTimer);
          if (clientPc === pc) stopClientSession('Sesión remota finalizada.');
        } else if (pc.connectionState === 'failed' && !connected) {
          clearTimeout(fallbackTimer);
          if (connectInvite?.fallbackWsUrl && connectInvite?.fallbackPin) {
            try { pc.close(); } catch {}
            clientPc = null;
            connectClientToAdmin(connectInvite.fallbackWsUrl, '', connectInvite.fallbackPin);
          } else {
            stopClientSession('El router bloqueó la conexión directa. Pide a tu técnico su Código Directo.');
          }
        }
      };

      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);

      await window.sospc.remoteWanSendSignal({
        payload: {
          code,
          role: 'client',
          clientSecret: clientOwnSecret,
          payload: {
            type: 'webrtc_offer',
            sdp: pc.localDescription,
            screens: availableScreens,
            activeScreenIndex,
            hostInfo: {
              hostname: sysInfo.hostname,
              username: sysInfo.username,
              platform: sysInfo.platform,
              isAdmin: localIsAdmin
            }
          }
        }
      });

      // Poll for Admin's SDP Answer & ICE candidates
      const sigPoll = setInterval(async () => {
        if (clientPc !== pc || connected) {
          if (connected) clearInterval(sigPoll);
          return;
        }
        try {
          const res = await window.sospc.remoteWanPollSignal({
            code,
            role: 'client',
            after: clientCloudAfterSeq,
            secret: clientOwnSecret
          });
          for (const item of res?.messages || []) {
            if (item.seq > clientCloudAfterSeq) clientCloudAfterSeq = item.seq;
            const p = item.payload;
            if (!p) continue;
            if (p.type === 'webrtc_answer') {
              await pc.setRemoteDescription(new RTCSessionDescription(p.sdp));
            } else if (p.type === 'webrtc_ice' && p.candidate) {
              try { await pc.addIceCandidate(new RTCIceCandidate(p.candidate)); } catch {}
            } else if (p.type === 'hangup') {
              clearInterval(sigPoll);
              stopClientSession('Sesión finalizada.');
            }
          }
        } catch {}
      }, 500);
    } catch (err) {
      await stopClientSession(err.message || 'No se pudo compartir la pantalla.');
    }
  }

  async function connectClientToAdmin(host, port, pin, retryLeft = 2) {
    const wsUrl = buildWsUrl(host, port);
    if (!wsUrl) {
      toast('Ingresa el Código Directo o la dirección del técnico.', 'error');
      return;
    }
    if (!pin || pin.length < 4) {
      toast('Falta el PIN de seguridad del técnico.', 'error');
      return;
    }

    stopClientWaitingRoomLoop();
    await refreshLocalPrivilegeBadge();

    $('btnClientConnect').disabled = true;
    $('btnClientQuickConnect').disabled = true;
    $('btnClientQuickConnect').textContent = 'Conectando...';

    lastClientConnectionSpec = { mode: 'direct', host, port, pin };

    try {
      const sysInfo = await window.sospc.getSystemSummary();
      const ws = new WebSocket(wsUrl);
      clientWs = ws;

      let opened = false;
      ws.onopen = () => {
        opened = true;
        ws.send(JSON.stringify({
          type: 'auth',
          pin,
          hostInfo: {
            hostname: sysInfo.hostname,
            username: sysInfo.username,
            platform: sysInfo.platform,
            isAdmin: localIsAdmin
          }
        }));
      };

      ws.onmessage = async (event) => {
        if (typeof event.data !== 'string') return;
        let msg;
        try { msg = JSON.parse(event.data); } catch { return; }

        if (msg.type === 'auth_ok') {
          if (msg.settings) clientSettings = { ...clientSettings, ...msg.settings };
          await window.sospc.remoteStartInputHelper();
          try {
            framesSent = 0;
            await captureMonitorStream(0);
            restartWsFallbackCaptureLoop();
            $('clientFormArea').classList.add('hidden');
            $('clientConnectedArea').classList.remove('hidden');
            $('clientTransportBadge').textContent = wsUrl.startsWith('wss://') ? 'Túnel Encriptado' : 'Red Local';
            $('clientLiveInfo').textContent = 'Conectado con Técnico SOSPC.cl';
            toast('Conectado con tu técnico de SOSPC.cl', 'success');

            ws.send(JSON.stringify({
              type: 'control',
              action: 'screens_info',
              screens: availableScreens,
              activeIndex: activeScreenIndex,
              isAdmin: localIsAdmin
            }));

            // Automatically upgrade in-band to 30 FPS direct P2P WebRTC H.264!
            startInBandWebRtcUpgrade(sysInfo);
          } catch (err) {
            await stopClientSession(`Error al capturar pantalla: ${err.message}`);
          }
        } else if (msg.type === 'auth_fail') {
          await stopClientSession(msg.reason || 'Código o PIN incorrecto');
        } else {
          await handleClientInboundPacket(msg);
        }
      };

      ws.onerror = () => {
        if (!opened && retryLeft > 0 && wsUrl.startsWith('wss://')) {
          clientWs = null;
          setTimeout(() => connectClientToAdmin(host, port, pin, retryLeft - 1), 1400);
          return;
        }
        stopClientSession('No se pudo conectar. Verifica que tu técnico tenga activo el Túnel o el Servidor.');
      };

      ws.onclose = () => {
        if (clientWs === ws && !clientWebRtcActive) {
          stopClientSession('Sesión remota finalizada.');
        }
      };
    } catch (err) {
      await stopClientSession(err.message || 'Error al iniciar conexión');
    }
  }

  function handleQuickCodeConnect() {
    if (!$('clientConsentCheck').checked) {
      toast('Marca la casilla de autorización antes de conectar.', 'error');
      return;
    }
    const raw = ($('clientQuickCodeInput').value || '').trim();
    const parsed = parseDirectCode(raw);
    if (!parsed) {
      toast('Pega el Código Directo completo enviado por tu técnico (ej: SOSPC:nodo:482913).', 'error');
      return;
    }
    connectClientToAdmin(parsed.host, parsed.port, parsed.pin);
  }

  $('btnClientQuickConnect').addEventListener('click', handleQuickCodeConnect);
  $('clientQuickCodeInput').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') handleQuickCodeConnect();
  });

  $('btnClientConnect').addEventListener('click', () => {
    if (!$('clientConsentCheck').checked) {
      toast('Debes marcar la casilla de autorización antes de compartir pantalla.', 'error');
      return;
    }
    connectClientToAdmin(
      $('clientHostInput').value,
      $('clientPortInput').value,
      ($('clientPinInput').value || '').trim()
    );
  });

  $('btnClientDisconnect').addEventListener('click', () => {
    stopClientSession('Desconectaste la sesión de soporte.');
  });

  // Incoming Admin LAN Invite (Client accepts with 1 click!)
  window.sospc.onRemoteAdminInvite((invite) => {
    if (adminUnlocked || clientWs || clientPc) return;
    pendingAdminInvite = invite;
    $('invAdminHost').textContent = invite.adminHostname || 'Técnico SOSPC';
    $('invAdminAddr').textContent = `${invite.adminIp}:${invite.adminPort}`;
    $('incomingInviteModal').classList.remove('hidden');
  });

  $('btnRejectInvite').addEventListener('click', () => {
    pendingAdminInvite = null;
    $('incomingInviteModal').classList.add('hidden');
    toast('Solicitud rechazada.', 'info');
  });

  $('btnAcceptInvite').addEventListener('click', () => {
    if (!pendingAdminInvite) return;
    const inv = pendingAdminInvite;
    pendingAdminInvite = null;
    $('incomingInviteModal').classList.add('hidden');
    $('clientHostInput').value = inv.adminIp;
    $('clientPortInput').value = inv.adminPort;
    $('clientPinInput').value = inv.pin;
    connectClientToAdmin(inv.adminIp, inv.adminPort, inv.pin);
  });

  // ===== LIVE SESSION CHAT & CLOUD ONLINE CHAT (sospc.cl) =====
  function fmtChatTime(ts) {
    return new Date(ts || Date.now()).toLocaleTimeString('es-CL', { hour: '2-digit', minute: '2-digit' });
  }

  function appendChatBubble(containerId, { sender, label, text, ts, inviteData = null }) {
    const box = $(containerId);
    if (!box) return;
    const empty = box.querySelector('.chat-empty');
    if (empty) empty.remove();

    const div = document.createElement('div');
    div.className = `chat-bubble ${sender === 'me' ? 'me' : 'them'}`;
    div.innerHTML = `
      <div>${escapeHtml(text)}</div>
      ${inviteData ? `<button class="btn btn-primary btn-sm" style="margin-top:6px;width:100%;justify-content:center;" data-chat-connect="${escapeHtml(inviteData.host)}|${escapeHtml(inviteData.port)}|${escapeHtml(inviteData.pin)}">⚡ Conectar Pantalla Ahora</button>` : ''}
      <div class="chat-meta">${escapeHtml(label)} • ${fmtChatTime(ts)}</div>
    `;
    box.appendChild(div);
    box.scrollTop = box.scrollHeight;

    const connBtn = div.querySelector('[data-chat-connect]');
    if (connBtn) {
      connBtn.addEventListener('click', () => {
        const [host, port, pin] = connBtn.dataset.chatConnect.split('|');
        connectClientToAdmin(host, port, pin);
      });
    }
  }

  function parseInviteTag(text) {
    const m = String(text || '').match(/\[SOSPC_INVITE\|([^|]+)\|([^|]*)\|([^\]]+)\]/);
    if (!m) return { cleanText: text, inviteData: null };
    return {
      cleanText: text.replace(m[0], '').trim() || 'Tu técnico te envió una invitación directa de Control Remoto:',
      inviteData: { host: m[1], port: m[2], pin: m[3] }
    };
  }

  // --- 1. Live Session Chat (Client Side — DataChannel or WS) ---
  function sendClientWsChat() {
    const inp = $('clientWsChatInput');
    const text = (inp.value || '').trim();
    if (!text) return;
    const ok = sendClientChannelMessage({ type: 'chat', text, ts: Date.now() });
    if (ok) {
      appendChatBubble('clientWsChatMsgs', { sender: 'me', label: 'Tú', text, ts: Date.now() });
      inp.value = '';
    }
  }
  $('btnClientWsChatSend').addEventListener('click', sendClientWsChat);
  $('clientWsChatInput').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') sendClientWsChat();
  });

  // --- 2. Live Session Chat (Admin Side — DataChannel or WS) ---
  let adminUnread = 0;
  function updateAdminUnread(n) {
    adminUnread = n;
    const el = $('adminChatUnread');
    if (!el) return;
    el.textContent = `(${n})`;
    el.classList.toggle('hidden', n <= 0);
  }

  $('btnToggleAdminWsChat').addEventListener('click', () => {
    const dr = $('adminWsChatDrawer');
    const isHidden = dr.classList.toggle('hidden');
    if (!isHidden) updateAdminUnread(0);
  });
  $('btnCloseAdminWsChat').addEventListener('click', () => $('adminWsChatDrawer').classList.add('hidden'));

  async function sendAdminWsChat(customText) {
    const inp = $('adminWsChatInput');
    const text = (customText !== undefined ? customText : inp.value || '').trim();
    if (!text) return;

    let sent = false;
    if (adminDataChannel && adminDataChannel.readyState === 'open') {
      sent = sendAdminChannelMessage({ type: 'chat', sender: 'admin', text: text.slice(0, 800), ts: Date.now() });
    } else {
      const res = await window.sospc.remoteSendChat(text);
      sent = Boolean(res?.sent);
    }

    if (sent) {
      appendChatBubble('adminWsChatMsgs', { sender: 'me', label: 'Técnico', text, ts: Date.now() });
      if (customText === undefined) inp.value = '';
    } else {
      toast('No hay un cliente conectado en la sesión remota.', 'error');
    }
  }
  $('btnAdminWsChatSend').addEventListener('click', () => sendAdminWsChat());
  $('adminWsChatInput').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') sendAdminWsChat();
  });
  document.querySelectorAll('.qr-btn').forEach((btn) => {
    btn.addEventListener('click', () => sendAdminWsChat(btn.dataset.qr));
  });

  window.sospc.onRemoteChatMessage((msg) => {
    appendChatBubble('adminWsChatMsgs', { sender: 'them', label: 'Cliente', text: msg.text, ts: msg.ts });
    if ($('adminWsChatDrawer').classList.contains('hidden')) {
      updateAdminUnread(adminUnread + 1);
      toast(`Chat Cliente: ${msg.text.slice(0, 60)}`, 'info');
    }
  });

  // --- 3. Cloud Online Presence & Pre-Session Chat (sospc.cl/api/toolkit-chat.php) ---
  const clientCloudSessionId = `cli_${Math.random().toString(36).slice(2, 10)}`;
  let clientCloudLastTs = 0;
  let clientCloudPollTimer = null;

  async function refreshClientCloudStatus() {
    const pill = $('clientCloudStatusPill');
    const note = $('clientCloudNote');
    const inp = $('clientCloudInput');
    const sendBtn = $('btnClientCloudSend');
    try {
      const st = await window.sospc.cloudChatStatus();
      if (st.online) {
        pill.textContent = '🟢 Técnico En Línea';
        pill.className = 'server-pill online';
        note.innerHTML = `<strong>${escapeHtml(st.adminName || 'Técnico SOSPC.cl')}</strong> está conectado ahora. Escribe aquí para iniciar soporte.`;
        inp.disabled = false;
        sendBtn.disabled = false;
        startClientCloudPolling();
      } else {
        pill.textContent = st.unreachable ? '⚪ Chat Web opcional' : '⚪ Técnico Desconectado';
        pill.className = 'server-pill offline';
        note.innerHTML = st.unreachable
          ? 'Puedes conectar directo pegando a la izquierda el <strong>Código Directo</strong> que te envíe tu técnico por WhatsApp.'
          : 'El técnico no está en el chat directo ahora. Pídele su código por <strong>WhatsApp sospc.cl</strong>.';
        inp.disabled = true;
        sendBtn.disabled = true;
      }
    } catch {}
  }

  function startClientCloudPolling() {
    if (clientCloudPollTimer) return;
    clientCloudPollTimer = setInterval(async () => {
      if (adminUnlocked) return;
      try {
        const res = await window.sospc.cloudChatPoll(clientCloudSessionId, clientCloudLastTs);
        for (const m of res.messages || []) {
          if (m.ts > clientCloudLastTs) clientCloudLastTs = m.ts;
          if (m.sender === 'admin') {
            const parsed = parseInviteTag(m.text);
            appendChatBubble('clientCloudMsgs', {
              sender: 'them',
              label: res.adminName || 'Técnico SOSPC',
              text: parsed.cleanText,
              ts: m.ts,
              inviteData: parsed.inviteData
            });
          }
        }
      } catch {}
    }, 3000);
  }

  async function sendClientCloudMsg() {
    const inp = $('clientCloudInput');
    const text = (inp.value || '').trim();
    if (!text) return;
    inp.value = '';
    try {
      const sys = await window.sospc.getSystemSummary();
      const res = await window.sospc.cloudChatSend({
        sessionId: clientCloudSessionId,
        sender: 'client',
        text: `[Código: ${clientOwnCode}] ${text}`,
        clientName: sys.username || 'Cliente',
        hostname: sys.hostname || ''
      });
      if (res?.message?.ts) clientCloudLastTs = Math.max(clientCloudLastTs, res.message.ts);
      appendChatBubble('clientCloudMsgs', { sender: 'me', label: 'Tú', text, ts: Date.now() });
    } catch {
      toast('No se pudo enviar el mensaje al chat online.', 'error');
    }
  }

  $('btnClientCloudSend').addEventListener('click', sendClientCloudMsg);
  $('clientCloudInput').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') sendClientCloudMsg();
  });
  $('btnClientCloudRefresh').addEventListener('click', refreshClientCloudStatus);
  $('btnClientOpenWeb').addEventListener('click', () => window.sospc.openExternalUrl('https://sospc.cl/soporte-online.php'));

  // --- Admin Online Toggle & Cloud Chat Inbox ---
  let adminCloudOnline = false;
  let adminCloudTimer = null;
  let selectedCloudSession = null;
  let adminCloudLastTs = 0;

  async function pollAdminCloudInbox() {
    if (!adminCloudOnline) return;
    try {
      const data = await window.sospc.cloudChatSessions();
      const list = data.sessions || [];
      const el = $('adminCloudSessions');
      if (!list.length) {
        el.innerHTML = '<span class="lan-empty">En línea — esperando mensajes de clientes...</span>';
      } else {
        el.innerHTML = list
          .map((s) => `
            <button class="cloud-sess-btn ${selectedCloudSession === s.sessionId ? 'active' : ''}" data-csid="${escapeHtml(s.sessionId)}">
              <strong>${escapeHtml(s.clientName)} ${s.hostname ? `(${escapeHtml(s.hostname)})` : ''}</strong>
              <div class="cloud-sess-sub">${escapeHtml(s.lastMessage || 'Sin mensajes')}</div>
            </button>
          `)
          .join('');
        el.querySelectorAll('.cloud-sess-btn').forEach((btn) => {
          btn.addEventListener('click', () => selectAdminCloudSession(btn.dataset.csid));
        });
      }

      if (selectedCloudSession) {
        const res = await window.sospc.cloudChatPoll(selectedCloudSession, adminCloudLastTs);
        for (const m of res.messages || []) {
          if (m.ts > adminCloudLastTs) adminCloudLastTs = m.ts;
          appendChatBubble('adminCloudMsgs', {
            sender: m.sender === 'admin' ? 'me' : 'them',
            label: m.sender === 'admin' ? 'Tú (Técnico)' : 'Cliente',
            text: parseInviteTag(m.text).cleanText,
            ts: m.ts
          });
        }
      }
    } catch {}
  }

  async function selectAdminCloudSession(sid) {
    selectedCloudSession = sid;
    adminCloudLastTs = 0;
    $('adminCloudMsgs').innerHTML = '';
    $('adminCloudInput').disabled = false;
    $('btnAdminCloudSend').disabled = false;
    $('btnAdminCloudSendInvite').disabled = false;
    await pollAdminCloudInbox();
  }

  $('btnAdminToggleOnline').addEventListener('click', async () => {
    const btn = $('btnAdminToggleOnline');
    btn.disabled = true;
    try {
      const nextOnline = !adminCloudOnline;
      await window.sospc.cloudChatSetAdminOnline(nextOnline, 'Técnico SOSPC.cl');
      adminCloudOnline = nextOnline;
      btn.textContent = adminCloudOnline ? '🟢 En Línea (Desconectarse)' : '⚪ Ponerse En Línea (Chat)';
      btn.className = adminCloudOnline ? 'btn btn-primary btn-sm' : 'btn btn-secondary btn-sm';
      $('adminCloudChatPanel').classList.toggle('hidden', !adminCloudOnline);
      if (adminCloudOnline) {
        toast('Ahora apareces 🟢 En Línea para clientes de SOSPC Toolkit.', 'success');
        pollAdminCloudInbox();
        clearInterval(adminCloudTimer);
        adminCloudTimer = setInterval(pollAdminCloudInbox, 3500);
      } else {
        clearInterval(adminCloudTimer);
        toast('Estado cambiado a Desconectado.', 'info');
      }
    } catch {
      toast('No se pudo conectar con sospc.cl/api/toolkit-chat.php.', 'error');
    } finally {
      btn.disabled = false;
    }
  });

  $('btnAdminCloudRefresh').addEventListener('click', pollAdminCloudInbox);

  async function sendAdminCloudReply(customText) {
    if (!selectedCloudSession) return;
    const inp = $('adminCloudInput');
    const text = (customText !== undefined ? customText : inp.value || '').trim();
    if (!text) return;
    if (customText === undefined) inp.value = '';
    try {
      const res = await window.sospc.cloudChatSend({
        sessionId: selectedCloudSession,
        sender: 'admin',
        text
      });
      if (res?.message?.ts) adminCloudLastTs = Math.max(adminCloudLastTs, res.message.ts);
      appendChatBubble('adminCloudMsgs', {
        sender: 'me',
        label: 'Tú (Técnico)',
        text: parseInviteTag(text).cleanText,
        ts: Date.now()
      });
    } catch {
      toast('No se pudo enviar el mensaje.', 'error');
    }
  }

  $('btnAdminCloudSend').addEventListener('click', () => sendAdminCloudReply());
  $('adminCloudInput').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') sendAdminCloudReply();
  });

  $('btnAdminCloudSendInvite').addEventListener('click', async () => {
    if (!selectedCloudSession) return;
    if (!serverRunning) {
      const ok = await startAdminServer();
      if (!ok) return;
    }
    const host =
      activeTunnelInfo?.wssUrl ||
      ($('adminManualHost').value || '').trim() ||
      netInfo?.publicIp ||
      getSelectedLanIp();
    const port = activeTunnelInfo?.wssUrl ? '' : ($('adminPortInput').value || '47820');
    const pin = $('adminPinInput').value || '';
    if (!host || !pin) {
      toast('Activa primero el Túnel a Internet o configura tu IP/PIN.', 'error');
      return;
    }
    await sendAdminCloudReply(`[SOSPC_INVITE|${host}|${port}|${pin}] Haz clic abajo para conectar tu pantalla de forma segura:`);
    toast('Invitación de 1 clic enviada al chat del cliente.', 'success');
  });

  // ===== STARTUP: PRIVILEGE CHECK, AUTO-RECONNECT AFTER UAC ELEVATION & PASSIVE PRESENCE =====
  const remoteNavBtn = document.querySelector('.nav-item[data-view="remote"]');
  if (remoteNavBtn) {
    remoteNavBtn.addEventListener('click', () => {
      refreshLocalPrivilegeBadge();
      if (!adminUnlocked) {
        ensureClientPresence();
        refreshClientCloudStatus();
        startClientWaitingRoomLoop();
      }
    });
  }

  (async () => {
    await refreshLocalPrivilegeBadge();
    ensureClientPresence();

    // Check if app just relaunched elevated as Administrator during an active support session!
    try {
      const recon = await window.sospc.remoteConsumeAutoReconnect();
      if (recon) {
        remoteNavBtn?.click();
        toast('🛡️ Permisos de Administrador activados — reconectando con tu técnico...', 'success');
        if (recon.mode === 'direct' && recon.host && recon.pin) {
          setTimeout(() => connectClientToAdmin(recon.host, recon.port || '', recon.pin), 600);
        } else {
          startClientWaitingRoomLoop();
        }
      }
    } catch {}
  })();
})();
