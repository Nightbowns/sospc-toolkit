(() => {
  const $ = (id) => document.getElementById(id);

  function cleanIpcError(errOrMsg) {
    const raw = typeof errOrMsg === 'string' ? errOrMsg : errOrMsg?.message || String(errOrMsg || '');
    return raw.replace(/^Error invoking remote method '[^']+':\s*(Error:\s*)?/i, '').trim();
  }

  function toast(msg, type = 'success') {
    const el = document.createElement('div');
    el.className = `toast ${type}`;
    el.textContent = cleanIpcError(msg);
    const container = $('toastContainer');
    if (container) {
      container.appendChild(el);
      setTimeout(() => el.remove(), 4800);
    }
  }

  function randomPin() {
    return String(Math.floor(100000 + Math.random() * 900000));
  }

  function formatPinPretty(code) {
    const c = String(code || '').replace(/\D/g, '');
    if (c.length === 9) return `${c.slice(0, 3)} ${c.slice(3, 6)} ${c.slice(6)}`;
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
  let myAgentStatus = null;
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

  // ===== MY WORKSTATION IDENTITY & UNATTENDED / RESIDENT SETUP =====
  function renderMyWorkstationHero(st) {
    if (!st) return;
    myAgentStatus = st;
    if ($('myAgentIdDisplay')) {
      $('myAgentIdDisplay').textContent = formatPinPretty(st.deviceId);
    }
    if ($('myAgentNameBadge')) {
      $('myAgentNameBadge').textContent = `${st.isAdmin ? '🛡️' : '💻'} ${st.alias || st.hostname}`;
      $('myAgentNameBadge').classList.toggle('admin', Boolean(st.isAdmin));
    }
    if ($('myUnattendedBadge')) {
      $('myUnattendedBadge').textContent = st.unattendedEnabled
        ? '🔑 Acceso Permanente Activo'
        : '⚪ Sin contraseña permanente';
      $('myUnattendedBadge').classList.toggle('admin', Boolean(st.unattendedEnabled));
    }
    if ($('myResidentBadge')) {
      const isRes = st.residentTrayEnabled || st.autoStartInstalled;
      $('myResidentBadge').classList.toggle('hidden', !isRes);
      $('myResidentBadge').textContent = st.autoStartInstalled
        ? '📌 Inicio Automático Admin'
        : '📌 Bandeja Reloj Activa';
    }
  }

  async function refreshMyAgentStatus() {
    try {
      const st = await window.sospc.agentGetStatus();
      renderMyWorkstationHero(st);
    } catch {}
  }

  window.sospc.onAgentStateChanged((st) => renderMyWorkstationHero(st));

  $('myAgentIdDisplay')?.addEventListener('click', () => {
    if (!myAgentStatus?.deviceId) return;
    navigator.clipboard.writeText(myAgentStatus.deviceId);
    toast(`ID de este equipo (${formatPinPretty(myAgentStatus.deviceId)}) copiado`, 'success');
  });

  // Setup Modal (Unattended Password + Tray + Scheduled Task Auto-Start)
  function syncResidentModalButtons() {
    if (!myAgentStatus) return;
    $('agentResidentStatusLabel').textContent = myAgentStatus.autoStartInstalled
      ? '🟢 Instalado: Inicia con Windows como Administrador'
      : '⚪ Inicio con Windows: No instalado';
    $('btnInstallResidentNow').textContent = myAgentStatus.autoStartInstalled
      ? '↻ Reinstalar Inicio Automático + Firewall'
      : '📌 Instalar Inicio Automático (Admin + Firewall)';
    $('btnUninstallResidentNow').classList.toggle('hidden', !myAgentStatus.autoStartInstalled);
  }

  $('btnOpenAgentSetup')?.addEventListener('click', async () => {
    await refreshMyAgentStatus();
    if (!myAgentStatus) return;
    $('agentAliasInput').value = myAgentStatus.alias || myAgentStatus.hostname || '';
    $('agentUnattendedCheck').checked = Boolean(myAgentStatus.unattendedEnabled);
    $('agentUnattendedPassInput').value = '';
    $('agentUnattendedPassInput').placeholder = myAgentStatus.unattendedEnabled
      ? 'Contraseña ya guardada (escribe otra solo si quieres cambiarla)'
      : 'Define tu contraseña secreta (mín. 4 caracteres)';
    $('agentTrayCheck').checked = Boolean(myAgentStatus.residentTrayEnabled);
    $('agentProtectExitCheck').checked = Boolean(myAgentStatus.protectExitWithPassword);
    syncResidentModalButtons();
    $('agentSetupModal').classList.remove('hidden');
  });

  $('btnCloseAgentSetup')?.addEventListener('click', () => $('agentSetupModal').classList.add('hidden'));

  $('btnSaveAgentSetup')?.addEventListener('click', async () => {
    try {
      const st = await window.sospc.agentConfigure({
        alias: $('agentAliasInput').value,
        enabled: $('agentUnattendedCheck').checked,
        password: $('agentUnattendedPassInput').value,
        residentTrayEnabled: $('agentTrayCheck').checked,
        protectExitWithPassword: $('agentProtectExitCheck').checked
      });
      renderMyWorkstationHero(st);
      $('agentSetupModal').classList.add('hidden');
      toast('Configuración de Acceso Permanente guardada en este equipo', 'success');
    } catch (err) {
      toast(err.message || 'No se pudo guardar la configuración', 'error');
    }
  });

  $('btnInstallResidentNow')?.addEventListener('click', async () => {
    const btn = $('btnInstallResidentNow');
    btn.disabled = true;
    try {
      // Save password/alias settings first if user typed them!
      if ($('agentUnattendedCheck').checked || $('agentUnattendedPassInput').value) {
        await window.sospc.agentConfigure({
          alias: $('agentAliasInput').value,
          enabled: $('agentUnattendedCheck').checked || Boolean($('agentUnattendedPassInput').value),
          password: $('agentUnattendedPassInput').value,
          residentTrayEnabled: true,
          protectExitWithPassword: $('agentProtectExitCheck').checked
        });
      }
      toast('Acepta el permiso de Administrador (UAC) para registrar inicio con Windows y abrir Firewall...', 'info');
      const st = await window.sospc.agentInstallResident();
      renderMyWorkstationHero(st);
      $('agentTrayCheck').checked = true;
      syncResidentModalButtons();
      toast('¡Listo! SOSPC iniciará siempre con Windows en segundo plano con permisos de Admin.', 'success');
    } catch (err) {
      toast(err.message || 'No se completó la instalación en segundo plano.', 'error');
    } finally {
      btn.disabled = false;
    }
  });

  $('btnUninstallResidentNow')?.addEventListener('click', async () => {
    try {
      const pwd = $('agentUnattendedPassInput').value || prompt('Ingresa la contraseña del equipo (si está protegido):') || '';
      const st = await window.sospc.agentUninstallResident(pwd);
      renderMyWorkstationHero(st);
      syncResidentModalButtons();
      toast('Inicio automático con Windows desactivado.', 'info');
    } catch (err) {
      toast(err.message || 'No se pudo quitar el inicio automático.', 'error');
    }
  });

  // Protected Exit Modal (when child/user tries to quit from Windows Tray)
  window.sospc.onAgentRequestProtectedExit(() => {
    $('protectedExitPassInput').value = '';
    $('protectedExitModal').classList.remove('hidden');
    $('protectedExitPassInput').focus();
  });
  $('btnCancelProtectedExit')?.addEventListener('click', () => $('protectedExitModal').classList.add('hidden'));
  $('btnConfirmProtectedExit')?.addEventListener('click', async () => {
    try {
      await window.sospc.agentConfirmProtectedExit($('protectedExitPassInput').value);
    } catch (err) {
      toast(err.message || 'Contraseña incorrecta', 'error');
    }
  });

  // Allow Tray menu to jump directly to #view-remote
  window.sospc.onNavigateView((viewName) => {
    document.querySelector(`.nav-item[data-view="${viewName}"]`)?.click();
  });

  // ===== ANYDESK-STYLE PEER CARDS & FULL RUST LAN SCANNER =====
  let knownPeers = [];
  let lanScanRunning = false;
  let hasAutoScannedOnce = false;

  function renderAnydeskPeerCards(peers) {
    knownPeers = Array.isArray(peers) ? peers : [];
    const grid = $('anydeskPeersGrid');
    const lbl = $('discoveredPeersCountLabel');
    if (!grid) return;

    const onlineCount = knownPeers.filter((p) => p.online).length;
    if (lbl) {
      lbl.textContent = knownPeers.length
        ? `${onlineCount} en línea • ${knownPeers.length} equipo(s) registrados`
        : 'Escuchando equipos en vivo en tu red...';
    }

    if (!knownPeers.length) {
      grid.innerHTML = `
        <div class="lan-empty" style="grid-column:1/-1;padding:14px;">
          Abre <strong>SOSPC Toolkit</strong> en tu otro notebook o PC de la red: aparecerá aquí automáticamente como tarjeta verde lista para conectar en <strong>1 clic</strong>.
        </div>
      `;
      return;
    }

    grid.innerHTML = knownPeers
      .map((p) => {
        const displayName = p.label && p.label !== p.deviceId ? p.label : p.hostname || 'Equipo SOSPC';
        const onlineCls = p.online ? 'online' : 'offline';
        const dotCls = p.online ? '' : 'off';
        const starCls = p.favorite ? 'fav' : '';
        const canReach = p.online && Boolean(p.ip || p.cloudCode);
        const dis = canReach ? '' : 'disabled';

        const tags = [];
        if (p.hasSavedKey) tags.push('<span class="peer-tag key">🔑 1-Clic Guardado</span>');
        else if (p.unattendedEnabled) tags.push('<span class="peer-tag key">🔑 Con Contraseña</span>');
        else tags.push('<span class="peer-tag">🔔 Pide Permiso</span>');
        if (p.cloudCode) tags.push('<span class="peer-tag">🌐 En línea sospc.cl</span>');
        if (p.isAdmin) tags.push('<span class="peer-tag">🛡️ Admin</span>');
        if (p.parentalEnabled) tags.push('<span class="peer-tag parental">🛡️ Parental</span>');

        return `
          <div class="peer-card ${onlineCls}">
            <div>
              <div class="peer-card-top">
                <div class="peer-host-row">
                  <span class="peer-dot ${dotCls}"></span>
                  <div class="peer-name">${escapeHtml(displayName)}</div>
                </div>
                <div style="display:flex;gap:2px;">
                  <button class="peer-star-btn ${starCls}" data-star-id="${escapeHtml(p.deviceId)}" title="${p.favorite ? 'Guardado en Mis Equipos' : 'Guardar en Mis Equipos'}">★</button>
                  ${p.favorite ? `<button class="peer-star-btn" data-del-peer="${escapeHtml(p.deviceId)}" title="Olvidar equipo guardado">×</button>` : ''}
                </div>
              </div>
              <div class="peer-meta mono">
                ID: <strong>${escapeHtml(formatPinPretty(p.deviceId))}</strong>
                ${p.ip ? ` • ${escapeHtml(p.ip)}` : ''}
                ${p.cloudCode ? `<br/>Código Online: <strong class="emerald">${escapeHtml(formatPinPretty(p.cloudCode))}</strong>` : ''}
                ${p.username ? `<br/>Usuario: ${escapeHtml(p.username)}` : ''}
              </div>
              <div class="peer-tags" style="margin-top:8px;">${tags.join('')}</div>
            </div>

            <div class="peer-actions">
              <button class="btn btn-primary btn-sm" ${dis} data-peer-act="control" data-peer-id="${escapeHtml(p.deviceId)}" title="Conectar y controlar mouse/teclado">🖥️ Controlar</button>
              <button class="btn btn-secondary btn-sm" ${dis} data-peer-act="view" data-peer-id="${escapeHtml(p.deviceId)}" title="Mirar pantalla en silencio sin mover su mouse">👁️ Mirar</button>
              <button class="btn btn-cyan btn-sm" ${dis} data-peer-act="parental" data-peer-id="${escapeHtml(p.deviceId)}" title="Control Parental: juegos, Internet, sitios y horarios">🛡️ Parental</button>
            </div>
          </div>
        `;
      })
      .join('');

    grid.querySelectorAll('[data-star-id]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const peer = knownPeers.find((x) => x.deviceId === btn.dataset.starId);
        if (!peer) return;
        const updated = await window.sospc.agentSavePeer({
          deviceId: peer.deviceId,
          label: peer.hostname,
          hostname: peer.hostname,
          lastIp: peer.ip,
          port: peer.port,
          favorite: true
        });
        renderAnydeskPeerCards(updated);
        toast(`${peer.hostname} guardado en Mis Equipos`, 'success');
      });
    });

    grid.querySelectorAll('[data-del-peer]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const updated = await window.sospc.agentRemovePeer(btn.dataset.delPeer);
        renderAnydeskPeerCards(updated);
        toast('Equipo eliminado de guardados', 'info');
      });
    });

    grid.querySelectorAll('[data-peer-act]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const peer = knownPeers.find((x) => x.deviceId === btn.dataset.peerId);
        if (!peer || (!peer.ip && !peer.cloudCode)) {
          toast('Ese equipo no aparece encendido en la red ahora.', 'error');
          return;
        }
        const act = btn.dataset.peerAct;
        if (act === 'control') {
          initiatePeerConnection(peer, { viewOnly: false });
        } else if (act === 'view') {
          initiatePeerConnection(peer, { viewOnly: true });
        } else if (act === 'parental') {
          if (!peer.ip) {
            toast('Para Control Parental directo asegúrate de que ambos PCs estén en la misma red local con Firewall habilitado.', 'info');
            return;
          }
          openRemoteParentalCenter(peer);
        }
      });
    });
  }

  async function refreshSavedAndLivePeers() {
    try {
      const list = await window.sospc.agentGetPeers();
      renderAnydeskPeerCards(list);
    } catch {}
  }

  window.sospc.onAgentPeersChanged((peers) => renderAnydeskPeerCards(peers));

  const DEVICE_TYPE_UI = {
    sospc: { icon: '🟢', label: 'SOSPC Toolkit Activo' },
    windows: { icon: '💻', label: 'PC / Notebook Windows' },
    router: { icon: '🌐', label: 'Router / Fibra Wi-Fi' },
    printer: { icon: '🖨️', label: 'Impresora en Red' },
    tv_cast: { icon: '📺', label: 'Smart TV / Streaming' },
    mobile_iot: { icon: '📱', label: 'Móvil / Dispositivo' },
    device: { icon: '📶', label: 'Dispositivo en Wi-Fi / Red' }
  };

  function renderFullLanDevices(report) {
    const grid = $('fullLanDevicesGrid');
    const summary = $('fullLanScanSummaryText');
    if (!grid || !report) return;

    const devices = report.devices || [];
    if (summary) {
      summary.innerHTML = `Subred <code>${escapeHtml(report.subnetPrefix)}.0/24</code> — <strong>${devices.length} dispositivos activos</strong> (${report.sospcCount || 0} otros PCs con SOSPC abierto).`;
    }

    if (!devices.length) {
      grid.innerHTML = '<div class="lan-empty" style="grid-column:1/-1;">No se encontraron dispositivos activos.</div>';
      return;
    }

    grid.innerHTML = devices
      .map((d) => {
        const meta = DEVICE_TYPE_UI[d.deviceType] || DEVICE_TYPE_UI.device;
        const title = d.isLocal
          ? `${d.hostname || 'Este Equipo'} (Tu PC)`
          : d.hostname || d.vendorHint || meta.label;
        const sub = [d.ip, d.vendorHint || meta.label, d.mac ? d.mac : ''].filter(Boolean).join(' • ');

        let actionHtml = '';
        if (d.hasSospc && !d.isLocal && d.sospcAgent) {
          actionHtml = `<button class="btn btn-primary btn-sm" data-lan-connect-ip="${escapeHtml(d.ip)}" data-lan-id="${escapeHtml(d.sospcAgent.deviceId)}" data-lan-host="${escapeHtml(title)}">⚡ Conectar</button>`;
        } else if (!d.isLocal && (d.deviceType === 'windows' || d.deviceType === 'device')) {
          actionHtml = `<button class="btn btn-ghost btn-sm" data-lan-try-ip="${escapeHtml(d.ip)}" title="Probar conexión SOSPC a esta IP">Probar</button>`;
        } else if (d.isLocal) {
          actionHtml = `<span class="mono" style="font-size:11px;color:#10B981;">Este PC</span>`;
        }

        return `
          <div class="lan-dev-item ${d.hasSospc && !d.isLocal ? 'is-sospc' : ''}">
            <div style="display:flex;align-items:center;gap:10px;min-width:0;">
              <div class="lan-dev-icon">${meta.icon}</div>
              <div style="min-width:0;">
                <div style="font-size:13px;font-weight:700;color:#F8FAFC;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${escapeHtml(title)}</div>
                <div class="mono" style="font-size:11px;color:#94A3B8;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${escapeHtml(sub)}</div>
              </div>
            </div>
            <div>${actionHtml}</div>
          </div>
        `;
      })
      .join('');

    grid.querySelectorAll('[data-lan-connect-ip]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.dataset.lanId;
        const peer = knownPeers.find((p) => p.deviceId === id) || {
          deviceId: id,
          ip: btn.dataset.lanConnectIp,
          port: 47819,
          hostname: btn.dataset.lanHost,
          unattendedEnabled: true
        };
        initiatePeerConnection(peer, { viewOnly: false });
      });
    });

    grid.querySelectorAll('[data-lan-try-ip]').forEach((btn) => {
      btn.addEventListener('click', () => {
        $('directAgentTargetInput').value = btn.dataset.lanTryIp;
        connectFromQuickBar(false);
      });
    });
  }

  async function runFullNetworkScan() {
    if (lanScanRunning) return;
    lanScanRunning = true;
    const btn = $('btnRunFullLanScan');
    if (btn) {
      btn.disabled = true;
      btn.textContent = '⏳ Escaneando Red...';
    }
    try {
      const res = await window.sospc.lanScanFullNetwork();
      if (res?.peers) renderAnydeskPeerCards(res.peers);
      if (res?.report) renderFullLanDevices(res.report);
    } catch (err) {
      toast(err.message || 'Error al escanear la red local.', 'error');
    } finally {
      lanScanRunning = false;
      if (btn) {
        btn.disabled = false;
        btn.textContent = '🔄 Escanear Mi Red Ahora';
      }
    }
  }

  $('btnRunFullLanScan')?.addEventListener('click', runFullNetworkScan);

  // ===== DIRECT CONTROLLER -> AGENT OUTBOUND CONNECTION (:47819 — ZERO-PROMPT WITH PASSWORD!) =====
  let activeAgentControllerWs = null;
  let activeControlledPeer = null;
  let pendingPasswordAction = null; // callback(password, remember, interactiveInstead)

  function askPeerPasswordModal(peer, subtitleText, cb, { allowInteractive = true } = {}) {
    pendingPasswordAction = cb;
    $('peerPassModalTitle').textContent = `Conectar a ${peer.hostname || peer.ip || 'Equipo'}`;
    $('peerPassModalSub').textContent =
      subtitleText || 'Ingresa la contraseña de Acceso Permanente configurada en ese equipo';
    $('peerPassInput').value = '';
    $('peerRememberPassCheck').checked = true;
    $('btnAskInteractiveInstead')?.classList.toggle('hidden', !allowInteractive);
    $('peerPasswordModal').classList.remove('hidden');
    setTimeout(() => $('peerPassInput').focus(), 60);
  }

  $('btnCancelPeerPass')?.addEventListener('click', () => {
    pendingPasswordAction = null;
    $('peerPasswordModal').classList.add('hidden');
  });

  function submitPeerPasswordModal(interactiveInstead = false) {
    const cb = pendingPasswordAction;
    if (!cb) return;
    pendingPasswordAction = null;
    const pwd = $('peerPassInput').value;
    const rem = $('peerRememberPassCheck').checked;
    $('peerPasswordModal').classList.add('hidden');
    cb(pwd, rem, interactiveInstead);
  }

  $('btnConfirmPeerPass')?.addEventListener('click', () => submitPeerPasswordModal(false));
  $('peerPassInput')?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') submitPeerPasswordModal(false);
  });
  $('btnAskInteractiveInstead')?.addEventListener('click', () => submitPeerPasswordModal(true));

  function initiatePeerConnection(peer, { viewOnly = false, typedPassword = '', forceInteractive = false } = {}) {
    if (!peer.ip && peer.cloudCode) {
      connectAdminToClientCode(peer.cloudCode, { viewOnly });
      return;
    }

    if (peer.hasSavedKey || typedPassword || forceInteractive || !peer.unattendedEnabled) {
      connectDirectToAgent({
        ip: peer.ip,
        port: peer.port || 47819,
        deviceId: peer.deviceId,
        hostname: peer.hostname,
        cloudCode: peer.cloudCode || '',
        viewOnly,
        typedPassword,
        forceInteractive: forceInteractive || (!peer.unattendedEnabled && !peer.hasSavedKey && !typedPassword)
      });
      return;
    }

    askPeerPasswordModal(peer, null, async (pwd, remember, interactiveInstead) => {
      if (interactiveInstead) {
        initiatePeerConnection(peer, { viewOnly, forceInteractive: true });
        return;
      }
      if (!pwd) {
        toast('Ingresa la contraseña del equipo o elige "Pedir permiso allá".', 'error');
        return;
      }
      if (remember && peer.deviceId) {
        const list = await window.sospc.agentSavePeer({
          deviceId: peer.deviceId,
          label: peer.hostname,
          hostname: peer.hostname,
          lastIp: peer.ip,
          port: peer.port || 47819,
          password: pwd,
          favorite: true
        });
        renderAnydeskPeerCards(list);
      }
      initiatePeerConnection(peer, { viewOnly, typedPassword: pwd });
    });
  }

  async function connectFromQuickBar(viewOnly = false) {
    const raw = ($('directAgentTargetInput').value || '').trim();
    if (!raw) {
      toast('Ingresa la IP local del otro equipo (ej: 192.168.1.5) o selecciona una tarjeta abajo.', 'info');
      return;
    }

    // Check if user pasted a SOSPC:... Direct Internet Code!
    const directParsed = parseDirectCode(raw);
    if (directParsed) {
      document.querySelector('[data-remote-mode="client"]')?.click();
      $('clientQuickCodeInput').value = raw;
      handleQuickCodeConnect();
      return;
    }

    // Check if user typed a 9-digit known SOSPC ID
    const digitsOnly = raw.replace(/\s+/g, '');
    if (/^\d{9}$/.test(digitsOnly)) {
      const matched = knownPeers.find((p) => p.deviceId === digitsOnly);
      if (matched && matched.ip) {
        initiatePeerConnection(matched, { viewOnly });
        return;
      }
      toast('Ese ID de 9 dígitos no aparece en tu red local. Presiona Escanear Mi Red primero.', 'error');
      return;
    }

    // Connect directly by IP (:port defaults to 47819)
    let ip = raw;
    let port = 47819;
    if (raw.includes(':')) {
      const parts = raw.split(':');
      ip = parts[0];
      port = Number(parts[1]) || 47819;
    }
    const existingByIp = knownPeers.find((p) => p.ip === ip);
    if (existingByIp) {
      initiatePeerConnection(existingByIp, { viewOnly });
    } else {
      connectDirectToAgent({ ip, port, viewOnly });
    }
  }

  $('btnBarControlNow')?.addEventListener('click', () => connectFromQuickBar(false));
  $('btnBarViewOnly')?.addEventListener('click', () => connectFromQuickBar(true));
  $('directAgentTargetInput')?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') connectFromQuickBar(false);
  });

  async function connectDirectToAgent({
    ip,
    port = 47819,
    deviceId = '',
    hostname = '',
    cloudCode = '',
    viewOnly = false,
    typedPassword = '',
    forceInteractive = false
  }) {
    closeDirectAgentController();
    closeAdminWebRtc();
    await loadWanConfig();

    const wsUrl = `ws://${ip}:${port}`;
    toast(`Conectando a ${hostname || ip}...`, 'info');

    const ws = new WebSocket(wsUrl);
    ws.binaryType = 'arraybuffer';
    activeAgentControllerWs = ws;
    let wsOpened = false;
    let cloudFallbackTriggered = false;

    const triggerCloudFallbackIfAvailable = () => {
      if (cloudFallbackTriggered || !cloudCode) return false;
      cloudFallbackTriggered = true;
      closeDirectAgentController();
      toast(`Red Wi-Fi aislada o Firewall cerrado en ${hostname || ip} — conectando vía sospc.cl...`, 'info');
      connectAdminToClientCode(cloudCode, { viewOnly });
      return true;
    };

    const connectTimeout = setTimeout(() => {
      if (!wsOpened && activeAgentControllerWs === ws) {
        if (!triggerCloudFallbackIfAvailable()) {
          closeDirectAgentController();
          toast(
            `Tiempo agotado hacia ${ip}:${port}. Habilita el botón "🛡️ Firewall Red Local" en el otro equipo.`,
            'error'
          );
        }
      }
    }, 2800);

    ws.onopen = () => {
      wsOpened = true;
      clearTimeout(connectTimeout);
    };

    ws.onmessage = async (ev) => {
      if (ev.data instanceof ArrayBuffer) {
        renderIncomingJpegBuffer(ev.data);
        return;
      }
      if (ev.data instanceof Blob) {
        const ab = await ev.data.arrayBuffer();
        renderIncomingJpegBuffer(ab);
        return;
      }
      if (typeof ev.data !== 'string') return;
      let msg;
      try {
        msg = JSON.parse(ev.data);
      } catch {
        return;
      }

      if (msg.type === 'agent_challenge') {
        const targetId = msg.deviceId || deviceId;
        activeControlledPeer = {
          deviceId: targetId,
          hostname: msg.hostname || hostname || ip,
          ip,
          port,
          unattendedEnabled: msg.unattendedEnabled
        };

        if (!forceInteractive && msg.unattendedEnabled) {
          const proofRes = await window.sospc.agentBuildProof({
            deviceId: targetId,
            nonce: msg.nonce,
            password: typedPassword
          });
          if (proofRes?.proof) {
            ws.send(
              JSON.stringify({
                type: 'agent_auth',
                mode: 'unattended',
                proof: proofRes.proof,
                viewOnly,
                controllerName: myAgentStatus?.alias || myAgentStatus?.hostname || 'Administrador SOSPC'
              })
            );
            return;
          }

          // No saved password yet -> prompt modal right now!
          ws.close();
          activeAgentControllerWs = null;
          askPeerPasswordModal(activeControlledPeer, null, async (pwd, remember, interactiveInstead) => {
            if (interactiveInstead) {
              connectDirectToAgent({ ip, port, deviceId: targetId, hostname: msg.hostname, viewOnly, forceInteractive: true });
              return;
            }
            if (!pwd) return;
            if (remember && targetId) {
              const list = await window.sospc.agentSavePeer({
                deviceId: targetId,
                label: msg.hostname || ip,
                hostname: msg.hostname || ip,
                lastIp: ip,
                port,
                password: pwd,
                favorite: true
              });
              renderAnydeskPeerCards(list);
            }
            connectDirectToAgent({ ip, port, deviceId: targetId, hostname: msg.hostname, viewOnly, typedPassword: pwd });
          });
          return;
        }

        // Interactive request (asks approval on target PC)
        toast(`Esperando que acepten la conexión en ${msg.hostname || ip}...`, 'info');
        ws.send(
          JSON.stringify({
            type: 'agent_auth',
            mode: 'interactive',
            viewOnly,
            controllerName: myAgentStatus?.alias || myAgentStatus?.hostname || 'Equipo SOSPC'
          })
        );
        return;
      }

      if (msg.type === 'auth_ok') {
        $('adminControlEnabled').checked = !viewOnly;
        $('remoteViewerPanel').classList.remove('hidden');
        $('btnViewerOpenParental').classList.toggle('hidden', !activeControlledPeer);
        activateAdminViewerSession(
          msg.hostInfo || { hostname: hostname || ip },
          viewOnly ? 'Modo Observador Silencioso' : 'Control Directo LAN',
          'ws'
        );
        $('remoteViewerPanel').scrollIntoView({ behavior: 'smooth', block: 'start' });
        toast(
          viewOnly
            ? `Viendo pantalla de ${msg.hostInfo?.hostname || ip} en silencio`
            : `Controlando ${msg.hostInfo?.hostname || ip}`,
          'success'
        );
        return;
      }

      if (msg.type === 'auth_fail') {
        closeDirectAgentController();
        toast(msg.reason || 'Contraseña rechazada por el equipo remoto.', 'error');
        // Clear wrong saved key if any so user can re-enter
        if (activeControlledPeer?.deviceId) {
          askPeerPasswordModal(
            activeControlledPeer,
            'La contraseña anterior no coincidió. Ingresa la contraseña actual del equipo:',
            async (pwd, remember, interactiveInstead) => {
              if (interactiveInstead) {
                connectDirectToAgent({ ...activeControlledPeer, viewOnly, forceInteractive: true });
                return;
              }
              if (!pwd) return;
              if (remember) {
                const list = await window.sospc.agentSavePeer({
                  ...activeControlledPeer,
                  lastIp: activeControlledPeer.ip,
                  password: pwd,
                  favorite: true
                });
                renderAnydeskPeerCards(list);
              }
              connectDirectToAgent({ ...activeControlledPeer, viewOnly, typedPassword: pwd });
            }
          );
        }
        return;
      }

      // Authenticated session packets (pong, chat, WebRTC upgrade offer/ice, screens_info, etc.)
      handleAdminInboundPacket(msg);
    };

    ws.onerror = () => {
      clearTimeout(connectTimeout);
      if (activeAgentControllerWs === ws) {
        if (!wsOpened && triggerCloudFallbackIfAvailable()) return;
        closeDirectAgentController();
        toast(
          `No se pudo conectar a ${ip}:${port}. Habilita "🛡️ Firewall Red Local" en ese PC o verifica que SOSPC esté abierto.`,
          'error'
        );
      }
    };

    ws.onclose = () => {
      clearTimeout(connectTimeout);
      if (activeAgentControllerWs === ws) {
        activeAgentControllerWs = null;
        if (activeTransportMode !== 'webrtc') {
          handleAdminDisconnectedUI('Conexión con el equipo finalizada.');
        }
      }
    };
  }

  function closeDirectAgentController() {
    if (activeAgentControllerWs) {
      try { activeAgentControllerWs.close(); } catch {}
      activeAgentControllerWs = null;
    }
  }

  // ===== TARGET PC SIDE: BACKGROUND AGENT STREAMING RESPONDER (Works even while hidden in Tray!) =====
  let agentStreamingActive = false;
  let agentFrameTimer = null;

  window.sospc.onAgentStartStreaming(async (opts) => {
    try {
      agentStreamingActive = true;
      await captureMonitorStream(0);

      // Send available screens info immediately
      await window.sospc.agentSendPacket({
        type: 'control',
        action: 'screens_info',
        screens: availableScreens,
        activeIndex: activeScreenIndex,
        isAdmin: localIsAdmin
      });

      // Start immediate binary JPEG frames so screen shows in <200ms
      if (agentFrameTimer) clearInterval(agentFrameTimer);
      let encBusy = false;
      agentFrameTimer = setInterval(() => {
        if (!agentStreamingActive || clientWebRtcActive || !captureVideo || encBusy) return;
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
        encBusy = true;
        captureCtx.drawImage(captureVideo, 0, 0, tw, th);
        captureCanvas.toBlob(
          async (blob) => {
            try {
              if (blob && agentStreamingActive && !clientWebRtcActive) {
                const ab = await blob.arrayBuffer();
                window.sospc.agentSendFrame(new Uint8Array(ab));
              }
            } catch {} finally {
              encBusy = false;
            }
          },
          'image/jpeg',
          clientSettings.quality || 0.72
        );
      }, Math.max(35, Math.round(1000 / (clientSettings.fps || 24))));

      // And automatically upgrade in-band to 30 FPS GPU WebRTC H.264!
      const sysInfo = await window.sospc.getSystemSummary();
      await startAgentWebRtcUpgrade(sysInfo);
    } catch {}
  });

  async function startAgentWebRtcUpgrade(sysInfo) {
    try {
      await loadWanConfig();
      if (clientPc) {
        try { clientPc.close(); } catch {}
      }
      const pc = new RTCPeerConnection({ iceServers: wanIceServers });
      clientPc = pc;

      const dc = pc.createDataChannel('sospc-control', { ordered: true });
      clientDataChannel = dc;
      dc.onopen = () => {
        clientWebRtcActive = true;
      };
      dc.onmessage = (ev) => {
        if (typeof ev.data === 'string') {
          try { handleAgentInboundPacket(JSON.parse(ev.data)); } catch {}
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
        if (ev.candidate && agentStreamingActive) {
          window.sospc.agentSendPacket({
            type: 'control',
            action: 'inband_webrtc_ice',
            candidate: ev.candidate
          });
        }
      };

      pc.onconnectionstatechange = () => {
        if (pc.connectionState === 'failed' || pc.connectionState === 'disconnected') {
          clientWebRtcActive = false;
        }
      };

      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);

      await window.sospc.agentSendPacket({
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
      });
    } catch {}
  }

  window.sospc.onAgentStopStreaming(() => {
    agentStreamingActive = false;
    clientWebRtcActive = false;
    if (agentFrameTimer) {
      clearInterval(agentFrameTimer);
      agentFrameTimer = null;
    }
    if (clientDataChannel) {
      try { clientDataChannel.close(); } catch {}
      clientDataChannel = null;
    }
    if (clientPc) {
      try { clientPc.close(); } catch {}
      clientPc = null;
    }
    if (captureStream && !clientWs) {
      captureStream.getTracks().forEach((t) => t.stop());
      captureStream = null;
    }
  });

  async function handleAgentInboundPacket(msg) {
    if (!msg) return;
    if (msg.type === 'ping') {
      if (clientDataChannel?.readyState === 'open') {
        clientDataChannel.send(JSON.stringify({ type: 'pong', ts: msg.ts }));
      } else {
        window.sospc.agentSendPacket({ type: 'pong', ts: msg.ts });
      }
    } else if (msg.type === 'input' && msg.cmd) {
      if (activeMonitorRect && (msg.cmd.t === 'move' || msg.cmd.t === 'down' || msg.cmd.t === 'up')) {
        window.sospc.remoteInjectInput({ ...msg.cmd, rect: activeMonitorRect });
      } else {
        window.sospc.remoteInjectInput(msg.cmd);
      }
    } else if (msg.type === 'chat' && msg.text) {
      toast(`Mensaje de ${msg.sender || 'SOSPC'}: ${msg.text}`, 'info');
    } else if (msg.type === 'control') {
      if (msg.action === 'switch_screen') {
        await captureMonitorStream(Number(msg.index) || 0);
        window.sospc.agentSendPacket({
          type: 'control',
          action: 'screens_info',
          screens: availableScreens,
          activeIndex: activeScreenIndex,
          isAdmin: localIsAdmin
        });
      } else if (msg.action === 'stream_settings' && msg.settings) {
        clientSettings = { ...clientSettings, ...msg.settings };
      } else if (msg.action === 'clipboard_set') {
        await window.sospc.remoteWriteClipboard(msg.text || '');
      } else if (msg.action === 'clipboard_get') {
        const text = await window.sospc.remoteReadClipboard();
        window.sospc.agentSendPacket({ type: 'control', action: 'clipboard_value', text });
      } else if (msg.action === 'run_quick_tool') {
        await window.sospc.remoteRunQuickTool(msg.toolId);
      } else if (msg.action === 'set_tech_tools') {
        window.__sospcSetTechToolsUnlocked?.(Boolean(msg.unlocked));
      } else if (msg.action === 'file_chunk') {
        const res = await window.sospc.remoteSaveIncomingChunk({
          transferId: msg.transferId,
          fileName: msg.fileName,
          chunkBase64: msg.chunkBase64,
          isFirst: msg.isFirst,
          isLast: msg.isLast
        });
        if (res?.completed) {
          toast(`Archivo recibido en Descargas\\SOSPC-Soporte: ${msg.fileName}`, 'success');
          window.sospc.agentSendPacket({ type: 'control', action: 'file_saved', fileName: msg.fileName });
        }
      } else if (msg.action === 'inband_webrtc_sig' && msg.sig && clientPc) {
        if (msg.sig.type === 'webrtc_answer') {
          await clientPc.setRemoteDescription(new RTCSessionDescription(msg.sig.sdp));
        } else if (msg.sig.type === 'webrtc_ice' && msg.sig.candidate) {
          try { await clientPc.addIceCandidate(new RTCIceCandidate(msg.sig.candidate)); } catch {}
        }
      } else if (msg.action === 'disconnect_now') {
        window.sospc.agentSendPacket({ type: 'hangup' });
      }
    }
  }

  window.sospc.onAgentControllerPacket((msg) => handleAgentInboundPacket(msg));

  // Interactive approval request modal on target PC when no Unattended Password is set
  let pendingAgentInteractiveReqId = null;
  window.sospc.onAgentInteractiveRequest((req) => {
    pendingAgentInteractiveReqId = req.reqId;
    pendingAdminInvite = null;
    $('invAdminHost').textContent = req.controllerName || 'Equipo SOSPC';
    $('invAdminAddr').textContent = req.remoteIp || 'Red Local';
    $('incomingInviteModal').classList.remove('hidden');
  });

  // ===== PARENTAL CONTROL & REMOTE DEVICE MANAGEMENT CENTER =====
  let parentalTarget = null; // null = local PC, or { ip, port, deviceId, hostname, password }
  let editingParentalPolicy = null;

  async function execParentalOp(command, params = {}) {
    if (!parentalTarget) {
      // Local PC mode!
      if (command === 'get_snapshot') {
        const pol = await window.sospc.parentalGetLocalPolicy();
        return {
          hostname: myAgentStatus?.hostname || 'Este PC',
          username: myAgentStatus?.username || '',
          uptimeMinutes: 0,
          activeWindow: 'Configurando reglas locales en este equipo',
          apps: [],
          policy: pol
        };
      }
      if (command === 'update_policy') {
        return window.sospc.parentalUpdateLocalPolicy(params.policy);
      }
      throw new Error('Esta acción se ejecuta de forma remota desde tu PC principal hacia el notebook.');
    }

    return window.sospc.parentalRemoteRpc({
      host: parentalTarget.ip,
      port: parentalTarget.port || 47819,
      deviceId: parentalTarget.deviceId,
      password: parentalTarget.password || '',
      command,
      params
    });
  }

  function renderChips(containerId, items, onRemove) {
    const box = $(containerId);
    if (!box) return;
    box.innerHTML = (items || [])
      .map(
        (val, idx) =>
          `<span class="chip-item"><span>${escapeHtml(val)}</span><button data-chip-idx="${idx}">×</button></span>`
      )
      .join('');
    box.querySelectorAll('[data-chip-idx]').forEach((b) => {
      b.addEventListener('click', () => onRemove(Number(b.dataset.chipIdx)));
    });
  }

  function renderParentalSnapshot(snap) {
    editingParentalPolicy = JSON.parse(JSON.stringify(snap.policy || {}));
    const pol = editingParentalPolicy;

    $('parentalUptimeLabel').textContent = snap.uptimeMinutes
      ? `Encendido: ${Math.floor(snap.uptimeMinutes / 60)}h ${snap.uptimeMinutes % 60}m • Usuario: ${snap.username || ''}`
      : 'Equipo Local';
    $('parentalActiveWindowText').textContent = snap.activeWindow || '(Escritorio / Sin ventana en primer plano)';

    const appsBox = $('parentalRunningAppsList');
    const apps = snap.apps || [];
    if (!parentalTarget) {
      appsBox.innerHTML = '<div class="lan-empty" style="padding:10px;">Abre este panel desde tu otro PC haciendo clic en <strong>🛡️ Parental</strong> sobre la tarjeta de este notebook para ver y cerrar sus juegos en vivo.</div>';
    } else if (!apps.length) {
      appsBox.innerHTML = '<div class="lan-empty" style="padding:10px;">No hay aplicaciones con ventana abierta en este momento.</div>';
    } else {
      appsBox.innerHTML = apps
        .map(
          (a) => `
          <div class="parental-app-row">
            <div style="min-width:0;flex:1;">
              <strong style="color:#F8FAFC;">${escapeHtml(a.ProcessName)}</strong>
              <span class="mono" style="color:#64748B;font-size:11px;">(${a.MemMB || 0} MB)</span>
              <div style="color:#94A3B8;font-size:11px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${escapeHtml(a.MainWindowTitle)}</div>
            </div>
            <div style="display:flex;gap:4px;flex-shrink:0;">
              <button class="btn btn-secondary btn-sm" style="padding:2px 7px;" data-pkill-pid="${a.Id}" data-pkill-name="${escapeHtml(a.ProcessName)}">Cerrar</button>
              <button class="btn btn-danger-outline btn-sm" style="padding:2px 7px;" data-pblock-pid="${a.Id}" data-pblock-name="${escapeHtml(a.ProcessName)}" title="Cerrar ahora y agregar a juegos bloqueados permanentes">🚫 Bloquear</button>
            </div>
          </div>
        `
        )
        .join('');

      appsBox.querySelectorAll('[data-pkill-pid]').forEach((b) => {
        b.addEventListener('click', async () => {
          await execParentalOp('kill_app', {
            pid: Number(b.dataset.pkillPid),
            processName: b.dataset.pkillName,
            blockPermanently: false
          });
          toast(`Aplicación ${b.dataset.pkillName} cerrada.`, 'success');
          refreshParentalModalData();
        });
      });

      appsBox.querySelectorAll('[data-pblock-pid]').forEach((b) => {
        b.addEventListener('click', async () => {
          await execParentalOp('kill_app', {
            pid: Number(b.dataset.pblockPid),
            processName: b.dataset.pblockName,
            blockPermanently: true
          });
          toast(`${b.dataset.pblockName}.exe cerrado y bloqueado permanentemente.`, 'success');
          refreshParentalModalData();
        });
      });
    }

    // Internet Pause toggle button
    const netBtn = $('btnToggleParentalInternet');
    netBtn.disabled = !parentalTarget;
    if (pol.internetPaused) {
      netBtn.textContent = '▶️ Reanudar Internet';
      netBtn.className = 'btn btn-primary btn-sm';
    } else {
      netBtn.textContent = '⏸️ Pausar Internet';
      netBtn.className = 'btn btn-danger btn-sm';
    }

    $('parentalMasterEnabled').checked = Boolean(pol.enabled);
    $('pCatAdults').checked = Boolean(pol.blockedCategories?.adults);
    $('pCatSocial').checked = Boolean(pol.blockedCategories?.social);
    $('pCatGamesWeb').checked = Boolean(pol.blockedCategories?.gamesWeb);

    const redrawPolicyChips = () => {
      renderChips('pBlockedDomainsChips', pol.customBlockedDomains || [], (idx) => {
        pol.customBlockedDomains.splice(idx, 1);
        redrawPolicyChips();
      });
      renderChips('pBlockedAppsChips', pol.blockedApps || [], (idx) => {
        pol.blockedApps.splice(idx, 1);
        redrawPolicyChips();
      });
    };
    redrawPolicyChips();

    $('pBedtimeEnabled').checked = Boolean(pol.bedtime?.enabled);
    $('pBedtimeStart').value = pol.bedtime?.start || '22:30';
    $('pBedtimeEnd').value = pol.bedtime?.end || '07:00';
    $('pBedtimeAction').value = pol.bedtime?.action || 'pause_net';
  }

  async function refreshParentalModalData() {
    try {
      const snap = await execParentalOp('get_snapshot');
      $('parentalControlModal').classList.remove('hidden');
      renderParentalSnapshot(snap);
    } catch (err) {
      const msg = cleanIpcError(err);
      if (msg.includes('TARGET_HAS_NO_PASSWORD') && parentalTarget) {
        $('parentalControlModal').classList.add('hidden');
        toast(
          `Primero activa una contraseña en ${parentalTarget.hostname || 'el otro equipo'}: pulsa allá "⚙️ Configurar Acceso Permanente / Segundo Plano" y guarda una clave.`,
          'error'
        );
        return;
      }
      if (
        (msg.includes('NEED_PASSWORD') || msg.includes('Contraseña de Acceso Permanente incorrecta')) &&
        parentalTarget
      ) {
        $('parentalControlModal').classList.add('hidden');
        const isWrong = msg.includes('incorrecta');
        askPeerPasswordModal(
          parentalTarget,
          isWrong
            ? 'La contraseña ingresada no coincide con la configurada en ese notebook. Intenta de nuevo:'
            : 'Ingresa la contraseña de Acceso Permanente que configuraste en ese notebook para abrir Control Parental:',
          async (pwd, remember) => {
            if (!pwd) return;
            parentalTarget.password = pwd;
            if (remember && parentalTarget.deviceId) {
              const list = await window.sospc.agentSavePeer({
                deviceId: parentalTarget.deviceId,
                label: parentalTarget.hostname,
                hostname: parentalTarget.hostname,
                lastIp: parentalTarget.ip,
                port: parentalTarget.port || 47819,
                password: pwd,
                favorite: true
              });
              renderAnydeskPeerCards(list);
            }
            openRemoteParentalCenter(parentalTarget);
          },
          { allowInteractive: false }
        );
        return;
      }
      toast(msg || 'No se pudo leer el estado parental del equipo.', 'error');
    }
  }

  async function openRemoteParentalCenter(peer) {
    parentalTarget = { ...peer };
    $('parentalModalTitle').textContent = `🛡️ Control Parental — ${peer.hostname || peer.ip}`;
    $('parentalModalSub').textContent = `Administrando ${peer.ip} en tiempo real (ID ${formatPinPretty(peer.deviceId)})`;
    $('btnParentalWatchScreen').classList.remove('hidden');
    await refreshParentalModalData();
  }

  $('btnOpenLocalParental')?.addEventListener('click', async () => {
    parentalTarget = null;
    $('parentalModalTitle').textContent = '🛡️ Reglas de Control Parental en Este Equipo';
    $('parentalModalSub').textContent = 'Estas reglas se aplican en segundo plano en esta máquina.';
    $('btnParentalWatchScreen').classList.add('hidden');
    $('parentalControlModal').classList.remove('hidden');
    await refreshParentalModalData();
  });

  $('btnViewerOpenParental')?.addEventListener('click', () => {
    if (activeControlledPeer) openRemoteParentalCenter(activeControlledPeer);
  });

  $('btnCloseParentalModal')?.addEventListener('click', () => $('parentalControlModal').classList.add('hidden'));
  $('btnRefreshParentalSnap')?.addEventListener('click', refreshParentalModalData);

  $('btnParentalWatchScreen')?.addEventListener('click', () => {
    if (!parentalTarget) return;
    $('parentalControlModal').classList.add('hidden');
    initiatePeerConnection(parentalTarget, { viewOnly: true, typedPassword: parentalTarget.password || '' });
  });

  $('btnToggleParentalInternet')?.addEventListener('click', async () => {
    if (!editingParentalPolicy || !parentalTarget) return;
    try {
      const nextPaused = !editingParentalPolicy.internetPaused;
      await execParentalOp('set_internet_paused', { paused: nextPaused });
      toast(
        nextPaused
          ? '⏸️ Internet pausado en el notebook (tu control LAN sigue activo).'
          : '▶️ Internet reactivado en el notebook.',
        'success'
      );
      await refreshParentalModalData();
    } catch (err) {
      toast(err.message || 'Requiere que SOSPC corra como Administrador en el notebook.', 'error');
    }
  });

  $('btnParentalAddDomain')?.addEventListener('click', () => {
    if (!editingParentalPolicy) return;
    const val = ($('pAddDomainInput').value || '').trim().toLowerCase();
    if (!val) return;
    $('pAddDomainInput').value = '';
    editingParentalPolicy.customBlockedDomains = editingParentalPolicy.customBlockedDomains || [];
    if (!editingParentalPolicy.customBlockedDomains.includes(val)) {
      editingParentalPolicy.customBlockedDomains.push(val);
      editingParentalPolicy.enabled = true;
      $('parentalMasterEnabled').checked = true;
    }
    renderChips('pBlockedDomainsChips', editingParentalPolicy.customBlockedDomains, (idx) => {
      editingParentalPolicy.customBlockedDomains.splice(idx, 1);
      $('btnParentalAddDomain').click();
    });
  });

  $('btnParentalAddApp')?.addEventListener('click', () => {
    if (!editingParentalPolicy) return;
    const raw = ($('pAddAppInput').value || '').trim();
    if (!raw) return;
    $('pAddAppInput').value = '';
    const exe = raw.toLowerCase().endsWith('.exe') ? raw : `${raw}.exe`;
    editingParentalPolicy.blockedApps = editingParentalPolicy.blockedApps || [];
    if (!editingParentalPolicy.blockedApps.includes(exe)) {
      editingParentalPolicy.blockedApps.push(exe);
      editingParentalPolicy.enabled = true;
      $('parentalMasterEnabled').checked = true;
    }
    renderChips('pBlockedAppsChips', editingParentalPolicy.blockedApps, (idx) => {
      editingParentalPolicy.blockedApps.splice(idx, 1);
      $('btnParentalAddApp').click();
    });
  });

  $('btnSaveParentalPolicy')?.addEventListener('click', async () => {
    if (!editingParentalPolicy) return;
    const nextPolicy = {
      enabled: $('parentalMasterEnabled').checked,
      blockedCategories: {
        adults: $('pCatAdults').checked,
        social: $('pCatSocial').checked,
        gamesWeb: $('pCatGamesWeb').checked
      },
      customBlockedDomains: editingParentalPolicy.customBlockedDomains || [],
      blockedApps: editingParentalPolicy.blockedApps || [],
      bedtime: {
        enabled: $('pBedtimeEnabled').checked,
        start: $('pBedtimeStart').value || '22:30',
        end: $('pBedtimeEnd').value || '07:00',
        action: $('pBedtimeAction').value || 'pause_net'
      }
    };
    try {
      const res = await execParentalOp('update_policy', { policy: nextPolicy });
      if (res?.hostsWarning) {
        toast(`Reglas guardadas (Nota Sitios Web: ${res.hostsWarning})`, 'info');
      } else {
        toast('Reglas de Control Parental aplicadas correctamente.', 'success');
      }
      await refreshParentalModalData();
    } catch (err) {
      toast(err.message || 'No se pudieron guardar las reglas.', 'error');
    }
  });

  $('btnParentalSendMsg')?.addEventListener('click', async () => {
    if (!parentalTarget) {
      toast('Abre este panel sobre el notebook remoto para enviarle un cartel a su pantalla.', 'info');
      return;
    }
    const text = ($('parentalScreenMsgInput').value || '').trim();
    if (!text) return;
    try {
      await execParentalOp('screen_message', {
        title: '💬 Mensaje Familiar',
        message: text,
        durationSec: 15
      });
      $('parentalScreenMsgInput').value = '';
      toast('Cartel mostrado encima de la pantalla del notebook.', 'success');
    } catch (err) {
      toast(err.message || 'Error al enviar mensaje.', 'error');
    }
  });

  document.querySelectorAll('[data-p-power]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      if (!parentalTarget) {
        toast('Acción disponible cuando administras el notebook remoto.', 'info');
        return;
      }
      try {
        const res = await execParentalOp('power_action', { action: btn.dataset.pPower });
        toast(res?.message || 'Acción ejecutada.', 'success');
      } catch (err) {
        toast(err.message || 'Error al ejecutar acción de energía.', 'error');
      }
    });
  });

  // ===== MODE SWITCH (NETWORK HOME vs CLIENT vs INTERNET ADMIN) =====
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
      $(`remote-${mode}-pane`)?.classList.add('active');

      if (mode === 'network') {
        refreshMyAgentStatus();
        refreshLanFirewallNotice();
        refreshSavedAndLivePeers();
      } else if (mode === 'client') {
        await ensureClientPresence();
        refreshClientCloudStatus();
        startClientWaitingRoomLoop();
      } else if (mode === 'admin') {
        await syncAdminGateFirstTimeUI();
        if (adminUnlocked && !netInfo) refreshNetwork();
      }
    });
  });

  // ===== ADMIN LOGIN GATE (EXTERNAL INTERNET SUPPORT) =====
  let waitingRoomPollTimer = null;

  async function syncAdminGateFirstTimeUI() {
    try {
      const st = await window.sospc.remoteAdminHasPassword();
      const configured = Boolean(st?.configured);
      $('adminGateTitle').textContent = configured
        ? 'Centro Técnico Internet (Modo Admin)'
        : 'Crear Clave Local de Técnico (Primer uso)';
      $('adminGateSubtitle').textContent = configured
        ? 'Ingresa tu contraseña local de técnico para atender clientes externos por Internet.'
        : 'Define una contraseña local (mín. 4 caracteres) para proteger el Centro Técnico en este equipo.';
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

  // ===== FIREWALL HELPER =====
  async function refreshLanFirewallNotice() {
    try {
      const fw = await window.sospc.remoteCheckFirewall();
      $('lanFirewallNoticeBanner')?.classList.toggle('hidden', Boolean(fw?.configured));
    } catch {}
  }

  async function runFirewallHelper() {
    const port = Number($('adminPortInput')?.value) || 47820;
    try {
      toast('Acepta el aviso de Administrador (UAC) para abrir los puertos en Windows Firewall...', 'info');
      await window.sospc.remoteConfigureFirewall(port);
      $('firewallWarnBanner')?.classList.add('hidden');
      $('lanFirewallNoticeBanner')?.classList.add('hidden');
      toast('Windows Firewall configurado permanentemente para Red Local.', 'success');
    } catch (err) {
      toast(err.message || 'No se pudo configurar el Firewall.', 'error');
    }
  }
  $('btnConfigFirewall')?.addEventListener('click', runFirewallHelper);
  $('btnFixFirewallInline')?.addEventListener('click', runFirewallHelper);
  $('btnEnableLanFirewallBanner')?.addEventListener('click', runFirewallHelper);

  // ===== CLASSIC ADMIN LAN RADAR =====
  function renderAdminLanPeers(peers) {
    const listEl = $('adminLanPeersList');
    if (!listEl) return;
    if (!peers || !peers.length) {
      listEl.innerHTML = '<span class="lan-empty">Buscando equipos...</span>';
      return;
    }
    listEl.innerHTML = peers
      .map(
        (p) => `
        <button class="lan-peer-btn" data-peer-ip="${escapeHtml(p.ip)}" data-peer-port="${p.invitePort}" data-peer-host="${escapeHtml(p.hostname)}">
          <span><strong>${escapeHtml(p.hostname)}</strong> ${p.username ? `(${escapeHtml(p.username)})` : ''} — <span class="mono">${escapeHtml(p.ip)}</span></span>
          <small>⚡ Solicitar Conexión</small>
        </button>
      `
      )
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
          toast(`Solicitud enviada a ${targetHost} (${targetIp}).`, 'success');
        } catch (err) {
          toast(err.message || 'No se pudo enviar la solicitud.', 'error');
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

  // ===== VIEWER & SESSION STATE =====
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
    if (serverRunning) await startAdminServer();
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
    navigator.clipboard.writeText(`Soporte Remoto SOSPC.cl\nCódigo directo: SOSPC:${ip}:${port}:${pin}`);
    toast('Código LAN copiado al portapapeles', 'success');
  });

  function copyWhatsappDirectInvite() {
    const code = currentDirectCode || `SOSPC:${getSelectedLanIp()}:${$('adminPortInput').value || '47820'}:${$('adminPinInput').value}`;
    const msg =
      `🛠️ *Asistencia Remota SOSPC.cl*\n` +
      `1. Abre *SOSPC Toolkit* -> *Conexión Remota* -> *Recibir Asistencia*\n` +
      `2. Pega este Código Directo y presiona *Conectar Ahora*:\n\n` +
      `${code}`;
    navigator.clipboard.writeText(msg);
    toast('Invitación copiada para WhatsApp', 'success');
  }

  $('btnCopyWanInvite').addEventListener('click', copyWhatsappDirectInvite);
  $('btnCopyDirectWhatsapp').addEventListener('click', copyWhatsappDirectInvite);

  // ===== 1-CLICK SELF-HOSTED INTERNET TUNNEL =====
  window.sospc.onRemoteTunnelStatus((st) => {
    const pill = $('wanTunnelStatusPill');
    const helper = $('wanTunnelHelperText');
    if (!pill || !helper) return;

    if (st.state === 'downloading') {
      pill.textContent = `Descargando (${st.progress || 0}%)`;
      pill.className = 'server-pill';
      helper.textContent = st.message || 'Descargando conector seguro...';
    } else if (st.state === 'connecting') {
      pill.textContent = 'Conectando...';
      pill.className = 'server-pill';
      helper.textContent = st.message || 'Abriendo puente directo hacia tu PC...';
    } else if (st.state === 'online') {
      tunnelActive = true;
      activeTunnelInfo = st;
      pill.textContent = '🟢 Internet Activo en Tu PC';
      pill.className = 'server-pill online';
      helper.innerHTML = 'Tu PC ya recibe clientes desde cualquier Internet <strong>sin abrir puertos</strong>. Copia el código abajo:';
      $('btnStartInternetTunnel').classList.add('hidden');
      $('btnStopInternetTunnel').classList.remove('hidden');
      updateInviteDisplay();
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
      toast('Recepción por Internet activada en tu PC.', 'success');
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
    updateInviteDisplay();
    toast('Túnel a Internet detenido.', 'info');
  }

  $('btnStartInternetTunnel').addEventListener('click', startInternetTunnel);
  $('btnStopInternetTunnel').addEventListener('click', stopInternetTunnel);

  // ===== WAITING ROOM & 6-DIGIT CLIENT CODE =====
  function renderWaitingRoomClients(clients, cloudReachable, authError = false) {
    const box = $('adminWaitingRoomList');
    if (!box) return;
    if (!clients || !clients.length) {
      if (authError) {
        box.innerHTML =
          '<span class="lan-empty">⚠️ Falta ingresar tu <strong>Token privado de sospc.cl</strong> en <strong>Cambiar clave</strong> arriba para leer la sala de espera online.</span>';
      } else {
        box.innerHTML = cloudReachable
          ? '<span class="lan-empty">Sala de espera activa en <code>sospc.cl</code> — sin clientes esperando ahora.</span>'
          : '<span class="lan-empty">Usa el botón <strong>🚀 Activar Internet en Mi PC</strong> a la izquierda o verifica tu conexión a <code>sospc.cl</code>.</span>';
      }
      return;
    }

    box.innerHTML = clients
      .map(
        (c) => `
          <button class="lan-peer-btn" data-client-code="${escapeHtml(c.code)}">
            <span>
              <strong class="mono emerald" style="font-size:13.5px;">${escapeHtml(formatPinPretty(c.code))}</strong>
              — <strong>${escapeHtml(c.hostname)}</strong> ${c.username ? `(${escapeHtml(c.username)})` : ''}
            </span>
            <small>⚡ Conectar</small>
          </button>
        `
      )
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
      renderWaitingRoomClients(res?.clients || [], res?.cloudReachable, Boolean(res?.authError));
    } catch {}
  }

  window.sospc.onRemoteLocalWaitingClients((clients) => {
    if (adminUnlocked) renderWaitingRoomClients(clients, true);
  });

  $('btnRefreshWaitingRoom').addEventListener('click', refreshAdminWaitingRoom);

  async function connectAdminToClientCode(rawCode, { viewOnly = false } = {}) {
    const code = String(rawCode || $('adminTargetClientCode').value || '').replace(/\D/g, '');
    if (code.length !== 6) {
      toast('Ingresa el código de 6 números del cliente.', 'error');
      return;
    }

    await loadWanConfig();
    if (!netInfo) {
      try { netInfo = await window.sospc.getNetworkInfo(); } catch {}
    }
    if (!serverRunning) await startAdminServer();

    const btn = $('btnConnectByClientCode');
    if (btn) {
      btn.disabled = true;
      btn.textContent = 'Conectando...';
    }

    const lanFallbackWs =
      getSelectedLanIp() ? `ws://${getSelectedLanIp()}:${$('adminPortInput')?.value || 47820}` : '';
    const fallbackWsUrl = activeTunnelInfo?.wssUrl || lanFallbackWs;
    const fallbackPin = ($('adminPinInput')?.value || '').trim();

    try {
      let baseUrl = '';
      let claimRes = null;
      try {
        claimRes = await window.sospc.remoteWanClaimRoom({
          code,
          adminName: myAgentStatus?.alias || 'Técnico SOSPC.cl',
          fallbackWsUrl,
          fallbackPin
        });
      } catch (cloudErr) {
        if (/No autorizado|401/i.test(String(cloudErr?.message || ''))) {
          throw new Error('Ingresa tu Token privado de sospc.cl en Centro Técnico -> Cambiar clave.');
        }
        const port = Number($('adminPortInput')?.value) || 47820;
        baseUrl = `http://127.0.0.1:${port}/api/toolkit-remote`;
        claimRes = await window.sospc.remoteWanClaimRoom(
          {
            code,
            adminName: myAgentStatus?.alias || 'Técnico SOSPC.cl',
            fallbackWsUrl,
            fallbackPin
          },
          baseUrl
        );
      }

      $('adminControlEnabled').checked = !viewOnly;
      adminClaimedCode = code;
      adminSignalAfterSeq = 0;
      adminSignalBaseUrl = baseUrl;
      toast(`Conectando con ${claimRes?.client?.hostname || formatPinPretty(code)}...`, 'info');
      startAdminCloudWebRtcPolling(code, baseUrl, claimRes?.client);
    } catch (err) {
      toast(err.message || 'No se encontró ese código.', 'error');
    } finally {
      if (btn) {
        btn.disabled = false;
        btn.textContent = '⚡ Conectar';
      }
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

  let remoteTechToolsUnlocked = false;

  function setProToolbarEnabled(enabled) {
    $('btnProSendFile').disabled = !enabled;
    $('btnProPushClipboard').disabled = !enabled;
    $('btnProPullClipboard').disabled = !enabled;
    $('btnProRequestAdmin').disabled = !enabled;
    if ($('btnProToggleTechTools')) {
      $('btnProToggleTechTools').disabled = !enabled;
      if (!enabled) {
        remoteTechToolsUnlocked = false;
        $('btnProToggleTechTools').textContent = '🧰 Modo Taller allá';
        $('btnProToggleTechTools').className = 'btn btn-cyan btn-sm master-only';
      }
    }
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
    activeTransportMode = mode;
    $('remoteViewerPanel').classList.remove('hidden');
    const host = hostInfo?.hostname || 'Equipo Remoto';
    window.__sospcLastRemoteHostname = host;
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
      const tag = activeTransportMode === 'webrtc' ? 'Video HD' : 'Directo';
      $('viewerMetrics').textContent = `${tag} • ${realFps} FPS • ${lat}`;
    }, 1000);
  }

  function handleAdminDisconnectedUI(reasonMsg) {
    clientConnected = false;
    activeTransportMode = 'none';
    activeControlledPeer = null;
    clearInterval(pingTimer);
    clearInterval(fpsTimer);
    setProToolbarEnabled(false);
    $('viewerClientPrivBadge')?.classList.add('hidden');
    $('btnViewerOpenParental')?.classList.add('hidden');
    $('viewerDot').className = 'status-dot offline';
    $('viewerClientName').textContent = 'Sesión desconectada';
    $('viewerMetrics').textContent = '—';
    $('btnDisconnectClient').classList.add('hidden');
    canvas.classList.add('hidden');
    remoteVideo.classList.add('hidden');
    $('viewerPlaceholder').classList.remove('hidden');
    $('remoteViewerPanel').classList.add('hidden');
    if (reasonMsg) toast(reasonMsg, 'info');
  }

  let pendingAdminIce = [];

  async function addAdminIceSafe(candidate) {
    if (!candidate) return;
    if (!adminPc || !adminPc.remoteDescription) {
      pendingAdminIce.push(candidate);
      return;
    }
    try {
      await adminPc.addIceCandidate(new RTCIceCandidate(candidate));
    } catch {}
  }

  async function handleIncomingWebRtcOfferOnAdmin(offerMsg, sendSignalFn) {
    closeAdminWebRtc();
    pendingAdminIce = [];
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
        const label = !$('adminControlEnabled').checked ? 'Observador Silencioso HD' : 'Video Fluido HD';
        activateAdminViewerSession(offerMsg.hostInfo || {}, label, 'webrtc');
      }
    };

    pc.ondatachannel = (ev) => {
      const dc = ev.channel;
      adminDataChannel = dc;
      dc.onmessage = (msgEv) => {
        if (typeof msgEv.data === 'string') {
          try { handleAdminInboundPacket(JSON.parse(msgEv.data)); } catch {}
        }
      };
    };

    pc.onconnectionstatechange = () => {
      if (pc.connectionState === 'disconnected' || pc.connectionState === 'failed' || pc.connectionState === 'closed') {
        if (adminPc === pc) {
          closeAdminWebRtc();
          if (!serverRunning && !activeAgentControllerWs) {
            handleAdminDisconnectedUI('La sesión remota finalizó.');
          }
        }
      }
    };

    await pc.setRemoteDescription(new RTCSessionDescription(offerMsg.sdp));
    while (pendingAdminIce.length) {
      const cand = pendingAdminIce.shift();
      try { await pc.addIceCandidate(new RTCIceCandidate(cand)); } catch {}
    }
    const answer = await pc.createAnswer();
    await pc.setLocalDescription(answer);
    sendSignalFn({ type: 'webrtc_answer', sdp: pc.localDescription });

    if (offerMsg.screens) populateAdminScreensDropdown(offerMsg.screens, offerMsg.activeScreenIndex || 0);
    if (typeof offerMsg.hostInfo?.isAdmin === 'boolean') updateAdminClientPrivBadge(offerMsg.hostInfo.isAdmin);
  }

  function startAdminCloudWebRtcPolling(code, baseUrl, initialClientInfo) {
    if (adminSignalPollTimer) clearInterval(adminSignalPollTimer);

    const sendCloudSig = (payload) => {
      window.sospc.remoteWanSendSignal({ code, role: 'admin', payload }, baseUrl).catch(() => {});
    };

    adminSignalPollTimer = setInterval(async () => {
      try {
        const res = await window.sospc.remoteWanPollSignal(
          { code, role: 'admin', after: adminSignalAfterSeq },
          baseUrl
        );
        for (const item of res?.messages || []) {
          if (item.seq > adminSignalAfterSeq) adminSignalAfterSeq = item.seq;
          const p = item.payload;
          if (!p) continue;
          if (p.type === 'webrtc_offer') {
            p.hostInfo = p.hostInfo || initialClientInfo || {};
            await handleIncomingWebRtcOfferOnAdmin(p, sendCloudSig);
          } else if (p.type === 'webrtc_ice' && p.candidate) {
            await addAdminIceSafe(p.candidate);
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
    if (activeAgentControllerWs && activeAgentControllerWs.readyState === WebSocket.OPEN) {
      try {
        activeAgentControllerWs.send(JSON.stringify(obj));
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
      appendChatBubble('adminWsChatMsgs', { sender: 'them', label: 'Remoto', text: msg.text, ts: msg.ts });
      if ($('adminWsChatDrawer').classList.contains('hidden')) {
        updateAdminUnread(adminUnread + 1);
        toast(`Chat: ${msg.text.slice(0, 60)}`, 'info');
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
      toast('Texto remoto copiado a tu portapapeles.', 'success');
    } else if (msg.action === 'file_saved') {
      $('fileTransferStatusPill').classList.add('hidden');
      toast(`Archivo recibido en Descargas\\SOSPC-Soporte (${msg.fileName})`, 'success');
    } else if (msg.action === 'elevating_restarting') {
      toast('El equipo remoto se está reiniciando como Administrador — reconectando...', 'info');
    } else if (msg.action === 'inband_webrtc_offer') {
      await handleIncomingWebRtcOfferOnAdmin(msg.offer, (sig) => {
        if (activeAgentControllerWs && activeAgentControllerWs.readyState === WebSocket.OPEN) {
          activeAgentControllerWs.send(JSON.stringify({ type: 'control', action: 'inband_webrtc_sig', sig }));
        } else {
          window.sospc.remoteSendControl({ action: 'inband_webrtc_sig', sig });
        }
      });
    } else if (msg.action === 'inband_webrtc_ice' && msg.candidate) {
      await addAdminIceSafe(msg.candidate);
    }
  }

  window.sospc.onRemoteControlMessage((msg) => handleAdminControlEvent(msg));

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
      const started = await window.sospc.remoteStartServer({ port, pin, advertisedIp });
      const actualPort = Number(started?.port) || port;
      if (actualPort !== port && $('adminPortInput')) {
        $('adminPortInput').value = String(actualPort);
      }
      serverRunning = true;
      $('btnStartServer').classList.add('hidden');
      $('btnStopServer').classList.remove('hidden');
      $('serverStatusPill').textContent = `Activo :${actualPort}`;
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
    if (!activeAgentControllerWs) handleAdminDisconnectedUI();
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
        .remoteWanSendSignal(
          { code: adminClaimedCode, role: 'admin', payload: { type: 'hangup' } },
          adminSignalBaseUrl
        )
        .catch(() => {});
    }
    closeDirectAgentController();
    closeAdminWebRtc();
    await window.sospc.remoteDisconnectClient();
    handleAdminDisconnectedUI('Sesión desconectada.');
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

  $('btnProPushClipboard').addEventListener('click', async () => {
    const text = await window.sospc.remoteReadClipboard();
    if (!text) {
      toast('Tu portapapeles no tiene texto copiado.', 'info');
      return;
    }
    sendAdminChannelMessage({ type: 'control', action: 'clipboard_set', text });
    toast('Texto enviado al portapapeles del otro PC.', 'success');
  });

  $('btnProPullClipboard').addEventListener('click', () => {
    sendAdminChannelMessage({ type: 'control', action: 'clipboard_get' });
  });

  $('btnProRequestAdmin').addEventListener('click', () => {
    sendAdminChannelMessage({ type: 'control', action: 'request_elevate' });
    toast('Solicitud de Administrador enviada al otro PC...', 'info');
  });

  $('btnProToggleTechTools')?.addEventListener('click', () => {
    remoteTechToolsUnlocked = !remoteTechToolsUnlocked;
    sendAdminChannelMessage({
      type: 'control',
      action: 'set_tech_tools',
      unlocked: remoteTechToolsUnlocked
    });
    const btn = $('btnProToggleTechTools');
    if (btn) {
      btn.textContent = remoteTechToolsUnlocked ? '🔒 Ocultar Taller allá' : '🧰 Modo Taller allá';
      btn.className = remoteTechToolsUnlocked
        ? 'btn btn-primary btn-sm master-only'
        : 'btn btn-cyan btn-sm master-only';
    }
    toast(
      remoteTechToolsUnlocked
        ? '🧰 Herramientas de Taller activadas en el PC del cliente.'
        : '🔒 Herramientas de Taller ocultadas en el PC del cliente.',
      'success'
    );
  });

  $('adminQuickToolSelect').addEventListener('change', () => {
    const toolId = $('adminQuickToolSelect').value;
    if (!toolId) return;
    $('adminQuickToolSelect').value = '';
    sendAdminChannelMessage({ type: 'control', action: 'run_quick_tool', toolId });
    toast('Abriendo herramienta en el otro PC...', 'info');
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
        if (adminDataChannel && adminDataChannel.readyState === 'open') {
          while (adminDataChannel.bufferedAmount > 512 * 1024) {
            await new Promise((r) => setTimeout(r, 15));
          }
        }
        const len = Math.min(CHUNK_SIZE, Math.max(0, picked.size - offset));
        const chunkRes =
          len > 0 ? await window.sospc.remoteReadFileChunk(picked.filePath, offset, len) : { bytesRead: 0, base64: '' };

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
    $('adminControlEnabled').checked = true;
    $('btnViewerOpenParental').classList.add('hidden');
    if (activeTransportMode !== 'webrtc') {
      activateAdminViewerSession(info?.hostInfo || {}, label, 'ws');
    }
    toast(`Cliente conectado: ${info?.hostInfo?.hostname || info?.remoteAddr || 'PC Cliente'}`, 'success');
  });

  window.sospc.onRemoteClientDisconnected(() => {
    if (activeTransportMode !== 'webrtc' && !activeAgentControllerWs) {
      handleAdminDisconnectedUI('El cliente cerró la conexión.');
    }
  });

  window.sospc.onRemoteLatency((ms) => {
    lastLatencyMs = ms;
  });

  let renderingFrame = false;
  async function renderIncomingJpegBuffer(buf) {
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
  }

  window.sospc.onRemoteFrame((buf) => renderIncomingJpegBuffer(buf));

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

  // ===== TAB 2: EXTERNAL CLIENT MODE =====
  let clientOwnCode = localStorage.getItem('sospc_client_pin6') || randomPin();
  let clientOwnSecret = localStorage.getItem('sospc_client_secret') || '';
  localStorage.setItem('sospc_client_pin6', clientOwnCode);

  let clientWaitingHeartbeatTimer = null;
  let clientWaitingPollTimer = null;
  let clientCloudAfterSeq = 0;
  let lastHandledCloudSessionId = '';
  let pendingCloudConnectInvite = null;
  let cachedLocalLanIp = '';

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
    toast(`Tu código ${formatPinPretty(clientOwnCode)} fue copiado`, 'success');
  });

  async function triggerClientAdminElevation(customReconnectSpec = null) {
    try {
      const spec = customReconnectSpec || lastClientConnectionSpec || { mode: 'waiting', ownCode: clientOwnCode };
      toast('Acepta el permiso de Administrador (Sí)...', 'info');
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
    if (clientWs || clientPc || agentStreamingActive) return;
    try {
      const sys = await window.sospc.getSystemSummary();
      if (!cachedLocalLanIp) {
        const net = await window.sospc.getNetworkInfo().catch(() => null);
        cachedLocalLanIp = net?.primaryLanIp || '';
      }
      if (!myAgentStatus) {
        try { myAgentStatus = await window.sospc.agentGetStatus(); } catch {}
      }
      const platformMeta = [
        'Win',
        cachedLocalLanIp ? `ip=${cachedLocalLanIp}` : '',
        myAgentStatus?.deviceId ? `id=${myAgentStatus.deviceId}` : '',
        `u=${myAgentStatus?.unattendedEnabled ? 1 : 0}`,
        `p=${myAgentStatus?.parentalEnabled ? 1 : 0}`
      ]
        .filter(Boolean)
        .join('|');

      const res = await window.sospc.remoteWanRegisterClient({
        code: clientOwnCode,
        clientSecret: clientOwnSecret,
        hostname: myAgentStatus?.alias || sys.hostname,
        username: sys.username,
        platform: platformMeta,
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
      $('clientWaitingStatusText').textContent = 'Pega abajo el Código Directo enviado por tu técnico.';
    }
  }

  function startClientWaitingRoomLoop() {
    stopClientWaitingRoomLoop();
    registerClientInCloudWaitingRoom();
    clientWaitingHeartbeatTimer = setInterval(registerClientInCloudWaitingRoom, 18000);

    clientWaitingPollTimer = setInterval(async () => {
      if (clientWs || clientPc || agentStreamingActive || clientConnected || !clientOwnSecret) return;
      try {
        const res = await window.sospc.remoteWanPollSignal({
          code: clientOwnCode,
          role: 'client',
          after: 0,
          secret: clientOwnSecret
        });
        for (const item of res?.messages || []) {
          const p = item.payload;
          if (!p || p.type !== 'admin_connect') continue;
          const sid = p.sessionId || `seq_${item.seq}_${item.ts || 0}`;
          if (sid === lastHandledCloudSessionId) continue;

          lastHandledCloudSessionId = sid;
          clientCloudAfterSeq = item.seq || 1;

          const isOnClientSupportTab = Boolean($('remote-client-pane')?.classList.contains('active'));
          const hasUnattended = Boolean(myAgentStatus?.unattendedEnabled);

          if ((isOnClientSupportTab && $('clientConsentCheck')?.checked) || hasUnattended) {
            await startClientCloudWebRtcSession(clientOwnCode, p);
          } else {
            pendingAgentInteractiveReqId = null;
            pendingAdminInvite = null;
            pendingCloudConnectInvite = { code: clientOwnCode, invite: p };
            $('invAdminHost').textContent = p.adminName || 'Técnico SOSPC.cl';
            $('invAdminAddr').textContent = 'Conexión Segura SOSPC.cl';
            $('incomingInviteModal').classList.remove('hidden');
          }
          break;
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
    const m4 = raw.match(/SOSPC:([^:\s]+):(\d{2,5}):(\d{4,8})/i);
    if (m4) return { host: m4[1], port: m4[2], pin: m4[3] };
    const m3 = raw.match(/SOSPC:([a-z0-9-]+):(\d{4,8})/i);
    if (m3) return { host: `wss://${m3[1]}.trycloudflare.com`, port: '', pin: m3[2] };
    const mUrl = raw.match(/(wss?:\/\/[^\s|]+)\s*[:#|\s]\s*(\d{4,8})/i);
    if (mUrl) return { host: mUrl[1], port: '', pin: mUrl[2] };
    return null;
  }

  async function stopClientSession(notifyMsg) {
    clientWebRtcActive = false;
    if (captureTimer) {
      clearInterval(captureTimer);
      captureTimer = null;
    }
    if (captureStream && !agentStreamingActive) {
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
    window.__sospcSetTechToolsUnlocked?.(false, { silent: true });
    startClientWaitingRoomLoop();
  }

  async function captureMonitorStream(screenIdx = 0) {
    availableScreens = await window.sospc.remoteGetScreenSources();
    if (!availableScreens || !availableScreens.length) {
      throw new Error('No se encontró ninguna pantalla disponible.');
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
      if (newTrack) await clientVideoSender.replaceTrack(newTrack);
    }

    if (oldStream) oldStream.getTracks().forEach((t) => t.stop());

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
    row.querySelector('button').addEventListener('click', () => window.sospc.revealInExplorer(savedPath));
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
        await stopClientSession('Tu técnico finalizó la sesión.');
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
      } else if (msg.action === 'clipboard_get' && $('clientAllowControl').checked) {
        const text = await window.sospc.remoteReadClipboard();
        sendClientChannelMessage({ type: 'control', action: 'clipboard_value', text });
      } else if (msg.action === 'run_quick_tool' && $('clientAllowControl').checked) {
        await window.sospc.remoteRunQuickTool(msg.toolId);
      } else if (msg.action === 'set_tech_tools') {
        window.__sospcSetTechToolsUnlocked?.(Boolean(msg.unlocked));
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
          toast(`Archivo recibido: ${msg.fileName}`, 'success');
          sendClientChannelMessage({ type: 'control', action: 'file_saved', fileName: msg.fileName });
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
      if (vTrack) clientVideoSender = pc.addTrack(vTrack, captureStream);

      pc.onicecandidate = (ev) => {
        if (ev.candidate && clientWs && clientWs.readyState === WebSocket.OPEN) {
          clientWs.send(JSON.stringify({ type: 'control', action: 'inband_webrtc_ice', candidate: ev.candidate }));
        }
      };

      pc.onconnectionstatechange = () => {
        if (pc.connectionState === 'failed' || pc.connectionState === 'disconnected') {
          clientWebRtcActive = false;
        }
      };

      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);

      if (clientWs && clientWs.readyState === WebSocket.OPEN) {
        clientWs.send(
          JSON.stringify({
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
          })
        );
      }
    } catch {}
  }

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
      const pendingClientIce = [];

      const dc = pc.createDataChannel('sospc-control', { ordered: true });
      clientDataChannel = dc;

      let connected = false;
      const fallbackTimer = setTimeout(() => {
        if (!connected && connectInvite?.fallbackWsUrl && connectInvite?.fallbackPin) {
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
      if (vTrack) clientVideoSender = pc.addTrack(vTrack, captureStream);

      pc.onicecandidate = (ev) => {
        if (ev.candidate) {
          window.sospc
            .remoteWanSendSignal({
              code,
              role: 'client',
              clientSecret: clientOwnSecret,
              payload: { type: 'webrtc_ice', candidate: ev.candidate }
            })
            .catch(() => {});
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
            stopClientSession('El router bloqueó la conexión directa.');
          }
        }
      };

      const offer = await pc.createOffer();
      await pc.setLocalDescription(offer);

      await window.sospc.remoteWanSendSignal({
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
      });

      const sigPoll = setInterval(async () => {
        if (clientPc !== pc || connected) {
          if (connected || clientPc !== pc) clearInterval(sigPoll);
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
              while (pendingClientIce.length) {
                const cand = pendingClientIce.shift();
                try { await pc.addIceCandidate(new RTCIceCandidate(cand)); } catch {}
              }
            } else if (p.type === 'webrtc_ice' && p.candidate) {
              if (!pc.remoteDescription) {
                pendingClientIce.push(p.candidate);
              } else {
                try { await pc.addIceCandidate(new RTCIceCandidate(p.candidate)); } catch {}
              }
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
    if (!wsUrl || !pin || pin.length < 4) {
      toast('Revisa el Código Directo o PIN.', 'error');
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
        ws.send(
          JSON.stringify({
            type: 'auth',
            pin,
            hostInfo: {
              hostname: sysInfo.hostname,
              username: sysInfo.username,
              platform: sysInfo.platform,
              isAdmin: localIsAdmin
            }
          })
        );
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

            ws.send(
              JSON.stringify({
                type: 'control',
                action: 'screens_info',
                screens: availableScreens,
                activeIndex: activeScreenIndex,
                isAdmin: localIsAdmin
              })
            );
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
        stopClientSession('No se pudo conectar con el servidor del técnico.');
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
      toast('Pega el Código Directo completo enviado por tu técnico.', 'error');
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
      toast('Marca la casilla de autorización primero.', 'error');
      return;
    }
    connectClientToAdmin($('clientHostInput').value, $('clientPortInput').value, ($('clientPinInput').value || '').trim());
  });

  $('btnClientDisconnect').addEventListener('click', () => {
    stopClientSession('Desconectaste la sesión de soporte.');
  });

  window.sospc.onRemoteAdminInvite((invite) => {
    if (adminUnlocked || clientWs || clientPc) return;
    pendingAgentInteractiveReqId = null;
    pendingAdminInvite = invite;
    $('invAdminHost').textContent = invite.adminHostname || 'Técnico SOSPC';
    $('invAdminAddr').textContent = `${invite.adminIp}:${invite.adminPort}`;
    $('incomingInviteModal').classList.remove('hidden');
  });

  $('btnRejectInvite').addEventListener('click', () => {
    if (pendingAgentInteractiveReqId) {
      window.sospc.agentResolveInteractive({ reqId: pendingAgentInteractiveReqId, accepted: false });
      pendingAgentInteractiveReqId = null;
    }
    pendingCloudConnectInvite = null;
    pendingAdminInvite = null;
    $('incomingInviteModal').classList.add('hidden');
    toast('Solicitud rechazada.', 'info');
  });

  $('btnAcceptInvite').addEventListener('click', () => {
    if (pendingAgentInteractiveReqId) {
      window.sospc.agentResolveInteractive({ reqId: pendingAgentInteractiveReqId, accepted: true });
      pendingAgentInteractiveReqId = null;
      $('incomingInviteModal').classList.add('hidden');
      toast('Conexión autorizada.', 'success');
      return;
    }
    if (pendingCloudConnectInvite) {
      const cloudInv = pendingCloudConnectInvite;
      pendingCloudConnectInvite = null;
      $('incomingInviteModal').classList.add('hidden');
      document.querySelector('[data-remote-mode="client"]')?.click();
      startClientCloudWebRtcSession(cloudInv.code, cloudInv.invite);
      return;
    }
    if (!pendingAdminInvite) return;
    const inv = pendingAdminInvite;
    pendingAdminInvite = null;
    $('incomingInviteModal').classList.add('hidden');
    document.querySelector('[data-remote-mode="client"]')?.click();
    connectClientToAdmin(inv.adminIp, inv.adminPort, inv.pin);
  });

  // ===== CHAT & CLOUD ONLINE CHAT =====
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
      cleanText: text.replace(m[0], '').trim() || 'Tu técnico te envió una invitación directa:',
      inviteData: { host: m[1], port: m[2], pin: m[3] }
    };
  }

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
    if ((adminDataChannel && adminDataChannel.readyState === 'open') || (activeAgentControllerWs && activeAgentControllerWs.readyState === WebSocket.OPEN)) {
      sent = sendAdminChannelMessage({ type: 'chat', sender: 'SOSPC', text: text.slice(0, 800), ts: Date.now() });
    } else {
      const res = await window.sospc.remoteSendChat(text);
      sent = Boolean(res?.sent);
    }

    if (sent) {
      appendChatBubble('adminWsChatMsgs', { sender: 'me', label: 'Tú', text, ts: Date.now() });
      if (customText === undefined) inp.value = '';
    } else {
      toast('No hay sesión activa.', 'error');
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
    appendChatBubble('adminWsChatMsgs', { sender: 'them', label: 'Remoto', text: msg.text, ts: msg.ts });
    if ($('adminWsChatDrawer').classList.contains('hidden')) {
      updateAdminUnread(adminUnread + 1);
      toast(`Chat: ${msg.text.slice(0, 60)}`, 'info');
    }
  });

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
        note.innerHTML = `<strong>${escapeHtml(st.adminName || 'Técnico SOSPC.cl')}</strong> está conectado ahora.`;
        inp.disabled = false;
        sendBtn.disabled = false;
        startClientCloudPolling();
      } else {
        pill.textContent = st.unreachable ? '⚪ Chat Web opcional' : '⚪ Técnico Desconectado';
        pill.className = 'server-pill offline';
        note.innerHTML = 'Conecta directo con el Código Directo que te envíe tu técnico por WhatsApp.';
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
      toast('No se pudo enviar el mensaje.', 'error');
    }
  }

  $('btnClientCloudSend').addEventListener('click', sendClientCloudMsg);
  $('clientCloudInput').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') sendClientCloudMsg();
  });
  $('btnClientCloudRefresh').addEventListener('click', refreshClientCloudStatus);
  $('btnClientOpenWeb').addEventListener('click', () => window.sospc.openExternalUrl('https://sospc.cl/soporte-online.php'));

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
        el.innerHTML = '<span class="lan-empty">En línea — esperando mensajes...</span>';
      } else {
        el.innerHTML = list
          .map(
            (s) => `
            <button class="cloud-sess-btn ${selectedCloudSession === s.sessionId ? 'active' : ''}" data-csid="${escapeHtml(s.sessionId)}">
              <strong>${escapeHtml(s.clientName)} ${s.hostname ? `(${escapeHtml(s.hostname)})` : ''}</strong>
              <div class="cloud-sess-sub">${escapeHtml(s.lastMessage || 'Sin mensajes')}</div>
            </button>
          `
          )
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
        pollAdminCloudInbox();
        clearInterval(adminCloudTimer);
        adminCloudTimer = setInterval(pollAdminCloudInbox, 3500);
      } else {
        clearInterval(adminCloudTimer);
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
    await sendAdminCloudReply(`[SOSPC_INVITE|${host}|${port}|${pin}] Haz clic abajo para conectar tu pantalla:`);
    toast('Invitación enviada al chat.', 'success');
  });

  // ===== INITIALIZATION ON REMOTE VIEW OPEN & STARTUP =====
  const remoteNavBtn = document.querySelector('.nav-item[data-view="remote"]');
  if (remoteNavBtn) {
    remoteNavBtn.addEventListener('click', () => {
      refreshLocalPrivilegeBadge();
      refreshMyAgentStatus();
      refreshLanFirewallNotice();
      refreshSavedAndLivePeers();
      if (!hasAutoScannedOnce) {
        hasAutoScannedOnce = true;
        runFullNetworkScan();
      }
    });
  }

  (async () => {
    await refreshLocalPrivilegeBadge();
    await refreshMyAgentStatus();
    await refreshLanFirewallNotice();
    await refreshSavedAndLivePeers();
    ensureClientPresence();
    startClientWaitingRoomLoop();

    try {
      const recon = await window.sospc.remoteConsumeAutoReconnect();
      if (recon) {
        remoteNavBtn?.click();
        document.querySelector('[data-remote-mode="client"]')?.click();
        toast('🛡️ Permisos de Administrador activados — reconectando...', 'success');
        if (recon.mode === 'direct' && recon.host && recon.pin) {
          setTimeout(() => connectClientToAdmin(recon.host, recon.port || '', recon.pin), 600);
        } else {
          startClientWaitingRoomLoop();
        }
      }
    } catch {}
  })();
})();
