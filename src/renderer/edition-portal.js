(() => {
  const $ = (id) => document.getElementById(id);

  function escapeHtml(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function cleanErr(err) {
    const raw = typeof err === 'string' ? err : err?.message || String(err || '');
    return raw.replace(/^Error invoking remote method '[^']+':\s*(Error:\s*)?/i, '').trim();
  }

  function toast(msg, type = 'success') {
    const el = document.createElement('div');
    el.className = `toast ${type}`;
    el.textContent = cleanErr(msg);
    const box = $('toastContainer');
    if (box) {
      box.appendChild(el);
      setTimeout(() => el.remove(), 4500);
    }
  }

  function fmtBytes(bytes) {
    if (!bytes || bytes <= 0) return '0 MB';
    const gb = bytes / (1024 * 1024 * 1024);
    if (gb >= 1) return `${gb.toFixed(1)} GB`;
    return `${Math.max(1, Math.round(bytes / (1024 * 1024)))} MB`;
  }

  function fmtDatePretty(ymd) {
    if (!ymd) return 'Sin registro aún';
    const parts = String(ymd).split('-');
    if (parts.length === 3) return `${parts[2]}/${parts[1]}/${parts[0]}`;
    return ymd;
  }

  // ===== 1. INITIALIZE EDITION UI (CLIENT vs MASTER) + REMOTE TECH TOOLS UNLOCK + SIDEBAR TOGGLE =====
  let currentEdition = 'master';

  window.__sospcSetTechToolsUnlocked = (unlocked, { silent = false } = {}) => {
    if (currentEdition !== 'client') return;
    const active = Boolean(unlocked);
    document.body.classList.toggle('tech-tools-unlocked', active);
    if ($('sidebarEditionRoleText')) {
      $('sidebarEditionRoleText').textContent = active
        ? 'Modo Taller Técnico Activo'
        : 'Asistencia Oficial SOSPC.cl';
    }
    if (!active) {
      // Return client to clean Receive Support view whenever workshop tools are re-locked
      const activeView = document.querySelector('.view.active')?.id || '';
      if (activeView !== 'view-remote' && activeView !== 'view-checkup' && activeView !== 'view-account') {
        $('navRemoteItem')?.click();
      }
    }
    if (!silent) {
      toast(
        active
          ? 'Tu técnico activó las herramientas de taller en esta ventana.'
          : 'Herramientas de taller ocultadas. Volviendo a vista cliente.',
        'info'
      );
    }
  };

  // In-person technician shortcut (Ctrl+Shift+T) inside SOSPC Asistencia
  window.addEventListener('keydown', (e) => {
    if (currentEdition === 'client' && e.ctrlKey && e.shiftKey && e.key.toUpperCase() === 'T') {
      e.preventDefault();
      const next = !document.body.classList.contains('tech-tools-unlocked');
      window.__sospcSetTechToolsUnlocked(next);
    }
  });

  // Collapsible sidebar toggle (huge help on 1024x768 square monitors!)
  $('btnToggleSidebar')?.addEventListener('click', () => {
    document.body.classList.toggle('sidebar-collapsed');
  });

  async function initEditionLayout() {
    try {
      const info = await window.sospc.getEdition();
      currentEdition = info?.edition === 'client' ? 'client' : 'master';
      const ver = info?.version || '3.1.0-beta';
      const modeTag = info?.isPortable ? 'PORTABLE' : 'INSTALADO';

      document.body.classList.remove('edition-client', 'edition-master');
      document.body.classList.add(`edition-${currentEdition}`);

      if ($('sidebarVersionLine')) {
        $('sidebarVersionLine').textContent = `v${ver} • sospc.cl`;
      }

      if (currentEdition === 'client') {
        document.title = 'SOSPC.cl Asistencia — Soporte Remoto y Diagnóstico';
        if ($('appTitlebarBrand')) {
          $('appTitlebarBrand').innerHTML = 'SOSPC<span class="accent">.cl</span> Asistencia';
        }
        if ($('appEditionBadge')) {
          $('appEditionBadge').textContent = 'SOPORTE CLIENTE';
        }
        if ($('navPrimarySectionLabel')) {
          $('navPrimarySectionLabel').textContent = 'ASISTENCIA SOSPC.CL';
        }
        if ($('navRemoteLabel')) $('navRemoteLabel').textContent = 'Recibir Soporte';
        if ($('navRemotePill')) $('navRemotePill').textContent = 'SOS';
        if ($('sidebarBrandSub')) $('sidebarBrandSub').textContent = 'ASISTENCIA REMOTA';
        if ($('sidebarEditionRoleText')) $('sidebarEditionRoleText').textContent = 'Asistencia Oficial SOSPC.cl';
        if ($('remoteViewTitle')) $('remoteViewTitle').textContent = 'Asistencia Remota Directa — SOSPC.cl';
        if ($('remoteViewSubtitle')) {
          $('remoteViewSubtitle').textContent =
            'Comparte tu pantalla de forma segura y temporal con tu técnico oficial de SOSPC.cl.';
        }

        // Open straight onto Remote Support -> Client Pane!
        $('navRemoteItem')?.click();
        document.querySelector('[data-remote-mode="client"]')?.click();

        // Auto-restore optional client session if previously logged in
        restoreOptionalClientSession();
      } else {
        document.title = 'SOSPC.cl Master — Suite Técnica y Control Remoto';
        if ($('appTitlebarBrand')) {
          $('appTitlebarBrand').innerHTML = 'SOSPC<span class="accent">.cl</span> Master';
        }
        if ($('appEditionBadge')) {
          $('appEditionBadge').textContent = modeTag;
        }
        if ($('sidebarBrandSub')) {
          $('sidebarBrandSub').textContent = 'CONSOLA MAESTRA';
        }
        if ($('sidebarEditionRoleText')) {
          $('sidebarEditionRoleText').textContent = 'Consola Maestra SOSPC';
        }
      }
    } catch {}
  }

  // ===== 2. CLIENT EDITION: 1-CLICK FRIENDLY PC CHECKUP =====
  let lastTempCategoryIds = [];

  async function runFriendlyPcCheckup() {
    const grid = $('checkupResultsGrid');
    const btn = $('btnRunQuickCheckup');
    if (!grid) return;
    if (btn) {
      btn.disabled = true;
      btn.textContent = 'Analizando equipo...';
    }
    grid.innerHTML =
      '<div class="glass-panel" style="grid-column:1/-1;padding:22px;text-align:center;color:var(--text-body);">Revisando discos, salud SMART, memoria RAM y archivos temporales...</div>';

    try {
      const [drives, live, smart, tempReport] = await Promise.all([
        window.sospc.getDrives().catch(() => []),
        window.sospc.getLiveTelemetry().catch(() => null),
        window.sospc.getSmartHealth().catch(() => null),
        window.sospc.cleanerScan().catch(() => null)
      ]);

      // 1) Main Drive Space (C:)
      const mainDrive = drives.find((d) => String(d.letter || '').toUpperCase().startsWith('C')) || drives[0];
      let driveStatus = 'ok';
      let driveTitle = 'Espacio en Disco Principal';
      let driveHeadline = 'Espacio saludable';
      let driveDesc = 'Tu disco tiene suficiente espacio libre para que Windows funcione fluido.';
      if (mainDrive) {
        const freeBytes = Math.max(0, (mainDrive.totalBytes || 0) - (mainDrive.usedBytes || 0));
        driveTitle = `Disco ${mainDrive.letter} (${mainDrive.usedPercent}% ocupado)`;
        driveHeadline = `${fmtBytes(freeBytes)} libres de ${fmtBytes(mainDrive.totalBytes)}`;
        if (mainDrive.usedPercent >= 90) {
          driveStatus = 'crit';
          driveDesc = 'Tu disco está casi lleno. Esto vuelve lento a Windows y puede impedir actualizaciones.';
        } else if (mainDrive.usedPercent >= 78) {
          driveStatus = 'warn';
          driveDesc = 'Te queda poco espacio libre. Conviene limpiar archivos pesados o temporales.';
        }
      }

      // 2) Disk Physical Health (SMART & Temp)
      const disks = smart?.disks || [];
      let smartStatus = 'ok';
      let smartHeadline = disks.length ? `${disks[0].friendlyName || 'Unidad Principal'}` : 'Unidad verificada';
      let smartDesc = 'No se detectan alertas físicas ni errores graves de lectura en tu unidad.';
      for (const d of disks) {
        const st = String(d.healthStatus || '').toLowerCase();
        const temp = Number(d.temperatureC) || 0;
        if ((st && st !== 'healthy' && st !== 'ok') || temp >= 62) {
          smartStatus = 'crit';
          smartDesc = `Atención: tu disco reporta estado "${d.healthStatus || 'Riesgo'}"${temp ? ` (${temp} °C)` : ''}. Respalda tus datos y pide revisión.`;
          break;
        } else if (temp >= 52) {
          smartStatus = 'warn';
          smartDesc = `Temperatura elevada (${temp} °C). Recomendable limpieza interna y revisión de ventilación.`;
        } else if (temp > 0) {
          smartDesc = `Salud física óptima • Temperatura actual: ${temp} °C.`;
        }
      }

      // 3) RAM Usage
      const ramPct = Number(live?.ram?.usedPercent) || 0;
      const ramTotalGb = live?.ram?.totalBytes ? (live.ram.totalBytes / (1024 ** 3)).toFixed(1) : '—';
      let ramStatus = ramPct >= 88 ? 'crit' : ramPct >= 75 ? 'warn' : 'ok';
      let ramHeadline = `${ramPct}% en uso (${ramTotalGb} GB instalados)`;
      let ramDesc =
        ramStatus === 'crit'
          ? 'Memoria casi saturada. Cerrar programas de inicio o ampliar RAM mejorará mucho la velocidad.'
          : ramStatus === 'warn'
          ? 'Consumo moderado-alto. Si sientes lentitud al abrir varias pestañas, podemos optimizar el inicio.'
          : 'Memoria RAM trabajando con holgura.';

      // 4) Junk / Temporary Files
      const cats = tempReport?.categories || [];
      const totalJunkBytes = cats.reduce((acc, c) => acc + (Number(c.sizeBytes) || 0), 0);
      lastTempCategoryIds = cats.filter((c) => c.defaultSelected !== false && c.sizeBytes > 0).map((c) => c.id);
      let junkStatus = totalJunkBytes >= 3 * 1024 ** 3 ? 'warn' : 'ok';
      let junkHeadline = `${fmtBytes(totalJunkBytes)} acumulados`;
      let junkDesc =
        totalJunkBytes > 150 * 1024 * 1024
          ? 'Archivos temporales y cachés que puedes limpiar de forma segura sin borrar tus fotos ni documentos.'
          : 'Muy poca basura temporal acumulada.';

      const badgeText = { ok: 'Óptimo', warn: 'Atención', crit: 'Revisar' };
      const cards = [
        { title: driveTitle, status: driveStatus, headline: driveHeadline, desc: driveDesc },
        { title: 'Salud Física de Disco (SMART)', status: smartStatus, headline: smartHeadline, desc: smartDesc },
        { title: 'Memoria RAM del Sistema', status: ramStatus, headline: ramHeadline, desc: ramDesc },
        { title: 'Archivos Temporales y Cachés', status: junkStatus, headline: junkHeadline, desc: junkDesc }
      ];

      grid.innerHTML = cards
        .map(
          (c) => `
          <div class="checkup-card ${c.status}">
            <div class="checkup-head">
              <strong style="font-size:13.5px;color:var(--text-main);">${escapeHtml(c.title)}</strong>
              <span class="checkup-badge ${c.status}">${badgeText[c.status]}</span>
            </div>
            <div class="mono" style="font-size:15px;font-weight:700;color:var(--primary);margin:2px 0;">${escapeHtml(c.headline)}</div>
            <div style="font-size:12.5px;color:var(--text-body);line-height:1.45;">${escapeHtml(c.desc)}</div>
          </div>
        `
        )
        .join('');

      const cta = $('checkupCtaBanner');
      if (cta) {
        cta.classList.remove('hidden');
        const cleanBtn = $('btnCheckupCleanTemp');
        if (cleanBtn) {
          cleanBtn.classList.toggle('hidden', totalJunkBytes < 50 * 1024 * 1024 || !lastTempCategoryIds.length);
          cleanBtn.textContent = `Limpiar ${fmtBytes(totalJunkBytes)} de Temporales`;
        }
        const hasIssues = cards.some((x) => x.status === 'crit' || x.status === 'warn');
        $('checkupCtaTitle').textContent = hasIssues
          ? 'Detectamos puntos que se pueden optimizar en tu equipo'
          : 'Tu equipo se encuentra en buen estado general';
      }
    } catch (err) {
      grid.innerHTML = `<div class="lan-empty" style="grid-column:1/-1;">No se pudo completar el chequeo: ${escapeHtml(cleanErr(err))}</div>`;
    } finally {
      if (btn) {
        btn.disabled = false;
        btn.textContent = 'Volver a Analizar Mi PC';
      }
    }
  }

  $('btnRunQuickCheckup')?.addEventListener('click', runFriendlyPcCheckup);
  $('btnRunQuickCheckupHero')?.addEventListener('click', runFriendlyPcCheckup);

  $('btnCheckupCleanTemp')?.addEventListener('click', async () => {
    if (!lastTempCategoryIds.length) return;
    const btn = $('btnCheckupCleanTemp');
    btn.disabled = true;
    btn.textContent = '⏳ Limpiando temporales...';
    try {
      const res = await window.sospc.cleanerClean(lastTempCategoryIds);
      toast(`¡Listo! Se liberaron ${fmtBytes(res?.freedBytes || 0)} de archivos temporales.`, 'success');
      await runFriendlyPcCheckup();
    } catch (err) {
      toast(err, 'error');
    } finally {
      btn.disabled = false;
    }
  });

  $('btnCheckupGoRemote')?.addEventListener('click', () => {
    $('navRemoteItem')?.click();
  });

  $('btnCheckupOpenWhatsapp')?.addEventListener('click', () => {
    window.sospc.openExternalUrl('https://sospc.cl/soporte-online.php');
  });

  // ===== 3. CLIENT EDITION: OPTIONAL SOSPC.CL ACCOUNT & SERVICE HISTORY =====
  function renderRecordsList(containerId, records, allowDelete = false, onDeleteRecord = null) {
    const box = $(containerId);
    if (!box) return;
    if (!records || !records.length) {
      box.innerHTML =
        '<div class="lan-empty" style="padding:16px;">Aún no hay informes de atención registrados en esta cuenta.</div>';
      return;
    }

    box.innerHTML = records
      .map(
        (r) => `
        <div class="record-card">
          <div class="record-card-head">
            <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
              <span class="record-type-pill">${escapeHtml(r.serviceType || 'Atención SOSPC')}</span>
              <strong style="font-size:14px;color:var(--text-main);">${escapeHtml(r.summary || r.serviceType)}</strong>
            </div>
            <div style="display:flex;align-items:center;gap:8px;">
              <span class="mono" style="font-size:12px;color:var(--primary);">${escapeHtml(fmtDatePretty(r.serviceDate))}</span>
              ${
                allowDelete
                  ? `<button class="btn btn-ghost btn-sm" style="padding:2px 7px;color:#F87171;" data-del-rec="${escapeHtml(r.id)}" title="Eliminar informe">×</button>`
                  : ''
              }
            </div>
          </div>
          <div class="mono" style="font-size:11.5px;color:var(--text-muted);margin-bottom:6px;">
            Equipo: <strong>${escapeHtml(r.deviceName || 'PC Cliente')}</strong> • Técnico: ${escapeHtml(r.technician || 'SOSPC.cl')}
          </div>
          ${
            r.reportDetails
              ? `<div style="font-size:13px;color:var(--text-body);line-height:1.5;white-space:pre-line;margin-bottom:6px;">${escapeHtml(r.reportDetails)}</div>`
              : ''
          }
          ${
            r.recommendations || r.nextSuggestedDate
              ? `<div style="font-size:12px;color:var(--text-main);background:var(--bg-surface);border:1px solid var(--border-subtle);padding:7px 10px;border-radius:6px;margin-top:6px;">
                  ${r.recommendations ? `<strong>Recomendación:</strong> ${escapeHtml(r.recommendations)} ` : ''}
                  ${r.nextSuggestedDate ? `<br/><strong>Próxima mantención sugerida:</strong> ${escapeHtml(fmtDatePretty(r.nextSuggestedDate))}` : ''}
                 </div>`
              : ''
          }
        </div>
      `
      )
      .join('');

    if (allowDelete && onDeleteRecord) {
      box.querySelectorAll('[data-del-rec]').forEach((btn) => {
        btn.addEventListener('click', () => onDeleteRecord(btn.dataset.delRec));
      });
    }
  }

  function renderClientPortalUI(portal) {
    if (!portal || !portal.client) {
      $('clientAccountLoginBox')?.classList.remove('hidden');
      $('clientAccountPortalBox')?.classList.add('hidden');
      $('btnClientAccountRefresh')?.classList.add('hidden');
      $('btnClientAccountLogout')?.classList.add('hidden');
      return;
    }

    $('clientAccountLoginBox')?.classList.add('hidden');
    $('clientAccountPortalBox')?.classList.remove('hidden');
    $('btnClientAccountRefresh')?.classList.remove('hidden');
    $('btnClientAccountLogout')?.classList.remove('hidden');

    $('portalClientName').textContent = portal.client.name || portal.client.identifier;
    $('portalLastMaint').textContent = fmtDatePretty(portal.summary?.lastMaintenanceDate);
    $('portalLastRemote').textContent = fmtDatePretty(portal.summary?.lastRemoteSupportDate);

    const months = portal.summary?.monthsSinceMaintenance;
    const stEl = $('portalMaintStatus');
    if (months === null || months === undefined) {
      stEl.textContent = 'Sin mantención previa';
    } else if (months >= 10) {
      stEl.textContent = `Hace ${months} meses (Urgente)`;
    } else if (months >= 6) {
      stEl.textContent = `Hace ${months} meses (Recomendable)`;
    } else {
      stEl.textContent = `Al día (${months === 0 ? 'Este mes' : `hace ${months} mes(es)`})`;
    }

    const recs = portal.records || [];
    $('portalRecordsCountLabel').textContent = `${recs.length} atención(es) registrada(s)`;
    renderRecordsList('portalRecordsTimeline', recs, false);
  }

  async function restoreOptionalClientSession() {
    try {
      const sess = await window.sospc.accountGetSession();
      if (!sess?.loggedIn) return;
      const portal = await window.sospc.accountGetPortal();
      if (portal) renderClientPortalUI(portal);
    } catch {}
  }

  $('btnClientAccountLogin')?.addEventListener('click', async () => {
    const identifier = ($('clientLoginIdentifier').value || '').trim();
    const password = ($('clientLoginPassword').value || '').trim();
    if (!identifier || !password) {
      toast('Ingresa tu Correo o RUT y tu clave de cliente.', 'error');
      return;
    }
    const btn = $('btnClientAccountLogin');
    btn.disabled = true;
    btn.textContent = 'Verificando en sospc.cl...';
    try {
      const portal = await window.sospc.accountLogin({ identifier, password });
      $('clientLoginPassword').value = '';
      renderClientPortalUI(portal);
      toast(`Bienvenido/a, ${portal?.client?.name || 'Cliente SOSPC'}`, 'success');
    } catch (err) {
      toast(err, 'error');
    } finally {
      btn.disabled = false;
      btn.textContent = 'Ver Mis Atenciones e Informes';
    }
  });

  $('clientLoginPassword')?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') $('btnClientAccountLogin')?.click();
  });

  $('btnClientAccountRefresh')?.addEventListener('click', async () => {
    try {
      const portal = await window.sospc.accountGetPortal();
      renderClientPortalUI(portal);
      toast('Historial actualizado desde sospc.cl', 'success');
    } catch (err) {
      toast(err, 'error');
    }
  });

  $('btnClientAccountLogout')?.addEventListener('click', async () => {
    await window.sospc.accountLogout();
    renderClientPortalUI(null);
    toast('Sesión cerrada en este equipo.', 'info');
  });

  // ===== 4. MASTER EDITION: ADMINISTER CLIENTS & WRITE SERVICE REPORTS =====
  let adminClientsCache = [];
  let selectedAdminClientId = '';

  function resetReportDatesDefault() {
    const today = new Date().toISOString().slice(0, 10);
    if ($('admRecDate') && !$('admRecDate').value) $('admRecDate').value = today;
    if ($('admRecNextDate') && !$('admRecNextDate').value) {
      const d = new Date();
      d.setMonth(d.getMonth() + 6);
      $('admRecNextDate').value = d.toISOString().slice(0, 10);
    }
  }

  function renderAdminClientsDirectory() {
    const box = $('adminClientsListBox');
    if (!box) return;
    const q = ($('adminClientSearchInput')?.value || '').trim().toLowerCase();
    const filtered = adminClientsCache.filter(
      (c) =>
        !q ||
        String(c.name || '').toLowerCase().includes(q) ||
        String(c.identifier || '').toLowerCase().includes(q) ||
        String(c.phone || '').toLowerCase().includes(q)
    );

    if ($('adminClientsCountLbl')) {
      $('adminClientsCountLbl').textContent = `${adminClientsCache.length} cliente(s)`;
    }

    if (!filtered.length) {
      box.innerHTML =
        '<div class="lan-empty" style="padding:12px;">No hay clientes registrados aún. Crea el primero abajo.</div>';
      return;
    }

    box.innerHTML = filtered
      .map(
        (c) => `
        <button class="adm-client-item ${c.id === selectedAdminClientId ? 'active' : ''}" data-adm-cid="${escapeHtml(c.id)}">
          <div style="min-width:0;">
            <div style="font-size:13px;font-weight:700;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">${escapeHtml(c.name)}</div>
            <div class="mono" style="font-size:11px;color:#94A3B8;">${escapeHtml(c.identifier)} ${c.phone ? `• ${escapeHtml(c.phone)}` : ''}</div>
          </div>
          <div style="text-align:right;flex-shrink:0;">
            <span class="mono emerald" style="font-size:11px;font-weight:700;">${c.recordsCount || 0} inf.</span>
            <div class="mono" style="font-size:10px;color:#64748B;">${c.lastServiceDate ? fmtDatePretty(c.lastServiceDate) : 'Nuevo'}</div>
          </div>
        </button>
      `
      )
      .join('');

    box.querySelectorAll('[data-adm-cid]').forEach((btn) => {
      btn.addEventListener('click', () => selectAdminClient(btn.dataset.admCid));
    });
  }

  async function loadAdminClientsFromCloud() {
    if (currentEdition !== 'master') return;
    resetReportDatesDefault();
    try {
      const res = await window.sospc.accountAdminListClients();
      adminClientsCache = res?.clients || [];
      renderAdminClientsDirectory();
      if (selectedAdminClientId && adminClientsCache.some((c) => c.id === selectedAdminClientId)) {
        await selectAdminClient(selectedAdminClientId);
      }
    } catch (err) {
      const box = $('adminClientsListBox');
      if (box) {
        box.innerHTML = `<div class="lan-empty" style="padding:12px;">${escapeHtml(cleanErr(err))}</div>`;
      }
    }
  }

  async function selectAdminClient(clientId) {
    selectedAdminClientId = clientId;
    renderAdminClientsDirectory();
    const found = adminClientsCache.find((c) => c.id === clientId);
    if (found) {
      $('admCliId').value = found.id;
      $('admCliName').value = found.name || '';
      $('admCliIdent').value = found.identifier || '';
      $('admCliPhone').value = found.phone || '';
      $('admCliPass').value = '';
      $('adminClientFormTitle').textContent = `Editando: ${found.name}`;
      $('admSelectedClientBadge').textContent = `Cliente activo: ${found.name}`;
    }

    try {
      const res = await window.sospc.accountAdminGetClientDetail(clientId);
      renderRecordsList('admClientRecordsBox', res?.portal?.records || [], true, async (recId) => {
        await window.sospc.accountAdminDeleteRecord(recId);
        toast('Informe eliminado.', 'info');
        await loadAdminClientsFromCloud();
      });
    } catch (err) {
      toast(err, 'error');
    }
  }

  function clearAdminClientForm() {
    $('admCliId').value = '';
    $('admCliName').value = '';
    $('admCliIdent').value = '';
    $('admCliPhone').value = '';
    $('admCliPass').value = '';
    $('adminClientFormTitle').textContent = 'Crear Nueva Cuenta de Cliente';
    $('admCliName').focus();
  }

  $('btnAdminNewClient')?.addEventListener('click', clearAdminClientForm);
  $('btnAdmCliClear')?.addEventListener('click', clearAdminClientForm);
  $('btnAdminReloadClients')?.addEventListener('click', loadAdminClientsFromCloud);
  $('adminClientSearchInput')?.addEventListener('input', renderAdminClientsDirectory);

  $('btnAdmCliSave')?.addEventListener('click', async () => {
    const payload = {
      id: $('admCliId').value,
      name: ($('admCliName').value || '').trim(),
      identifier: ($('admCliIdent').value || '').trim(),
      phone: ($('admCliPhone').value || '').trim(),
      password: ($('admCliPass').value || '').trim()
    };
    if (!payload.name || !payload.identifier) {
      toast('Completa el Nombre y el Correo o RUT del cliente.', 'error');
      return;
    }
    try {
      const res = await window.sospc.accountAdminSaveClient(payload);
      selectedAdminClientId = res.clientId;
      toast(res.isNew ? 'Cuenta de cliente creada en sospc.cl' : 'Datos del cliente actualizados', 'success');
      await loadAdminClientsFromCloud();
    } catch (err) {
      toast(err, 'error');
    }
  });

  $('btnAdmPublishRecord')?.addEventListener('click', async () => {
    if (!selectedAdminClientId) {
      toast('Primero selecciona o crea un cliente en la columna izquierda.', 'error');
      return;
    }
    const payload = {
      clientId: selectedAdminClientId,
      serviceType: $('admRecType').value,
      serviceDate: $('admRecDate').value,
      deviceName: ($('admRecDevice').value || '').trim() || 'PC / Notebook',
      summary: ($('admRecSummary').value || '').trim(),
      reportDetails: ($('admRecDetails').value || '').trim(),
      recommendations: ($('admRecRecom').value || '').trim(),
      nextSuggestedDate: $('admRecNextDate').value
    };
    if (!payload.summary && !payload.reportDetails) {
      toast('Escribe al menos el título corto o el detalle del trabajo realizado.', 'error');
      return;
    }
    const btn = $('btnAdmPublishRecord');
    btn.disabled = true;
    try {
      await window.sospc.accountAdminAddRecord(payload);
      $('admRecSummary').value = '';
      $('admRecDetails').value = '';
      $('admRecRecom').value = '';
      toast('¡Informe publicado! El cliente ya puede verlo al iniciar sesión en su app.', 'success');
      await loadAdminClientsFromCloud();
    } catch (err) {
      toast(err, 'error');
    } finally {
      btn.disabled = false;
    }
  });

  // Nav click hook for #view-clients-admin and #view-account
  document.querySelector('.nav-item[data-view="clients-admin"]')?.addEventListener('click', () => {
    loadAdminClientsFromCloud();
  });
  document.querySelector('.nav-item[data-view="account"]')?.addEventListener('click', () => {
    restoreOptionalClientSession();
  });

  // 1-Click shortcut from Live Remote Support Toolbar -> Register Service Report pre-filling Client Hostname!
  $('btnViewerLogService')?.addEventListener('click', () => {
    const remoteHost = window.__sospcLastRemoteHostname || '';
    document.querySelector('.nav-item[data-view="clients-admin"]')?.click();
    resetReportDatesDefault();
    if (remoteHost && $('admRecDevice')) {
      $('admRecDevice').value = remoteHost;
    }
    if ($('admRecType')) {
      $('admRecType').value = 'Soporte Remoto';
    }
    toast('Selecciona al cliente y redacta el resumen de la sesión remota.', 'info');
  });

  // ===== 5. 1-CLICK AUTO-UPDATER (GITHUB RELEASES) =====
  let latestUpdateCheck = null;

  async function runAppUpdateCheck({ silent = false } = {}) {
    const btn = $('btnCheckAppUpdate');
    const lbl = $('sidebarUpdateLabel');
    if (!silent && btn) btn.disabled = true;
    if (!silent && lbl) lbl.textContent = 'Buscando...';

    try {
      const info = await window.sospc.updaterCheck();
      latestUpdateCheck = info;

      if (info?.updateAvailable) {
        if (lbl) lbl.textContent = `Nueva versión v${info.latestVersion}`;
        if (btn) btn.style.borderColor = 'rgba(16,185,129,0.75)';
        if (!silent) {
          openUpdateModal(info);
        } else {
          toast(`Hay una nueva versión disponible (v${info.latestVersion}). Pulsa "Nueva versión" abajo a la izquierda.`, 'info');
        }
      } else {
        if (lbl) lbl.textContent = 'Buscar actualización';
        if (!silent) {
          toast(`Ya tienes la última versión oficial (v${info?.currentVersion || '3.5.0-beta'}).`, 'success');
        }
      }
    } catch (err) {
      if (lbl) lbl.textContent = 'Buscar actualización';
      if (!silent) toast(err, 'error');
    } finally {
      if (btn) btn.disabled = false;
    }
  }

  function openUpdateModal(info) {
    if (!info) return;
    $('updModalTitle').textContent = `Nueva versión v${info.latestVersion} disponible`;
    $('updModalSub').textContent = info.asset
      ? `Paquete detectado: ${info.asset.name} (${fmtBytes(info.asset.size)})`
      : 'Disponible en GitHub Releases oficial de SOSPC.cl';
    $('updCurrVer').textContent = `v${info.currentVersion}`;
    $('updNewVer').textContent = `v${info.latestVersion}`;
    $('updNotesBox').textContent =
      info.releaseNotes || 'Mejoras de rendimiento, estabilidad y nuevas herramientas de SOSPC.cl.';
    $('updProgressWrap').classList.add('hidden');
    $('updProgressBar').style.width = '0%';
    $('updProgressPct').textContent = '0%';
    $('btnApplyAppUpdateNow').disabled = !info.asset?.downloadUrl;
    $('btnApplyAppUpdateNow').textContent = info.asset?.downloadUrl
      ? 'Descargar y Actualizar Ahora'
      : 'Descargar desde GitHub';
    $('updateAppModal').classList.remove('hidden');
  }

  $('btnCheckAppUpdate')?.addEventListener('click', () => {
    if (latestUpdateCheck?.updateAvailable) {
      openUpdateModal(latestUpdateCheck);
    } else {
      runAppUpdateCheck({ silent: false });
    }
  });

  $('btnCloseUpdModal')?.addEventListener('click', () => {
    $('updateAppModal').classList.add('hidden');
  });

  $('btnOpenUpdReleasePage')?.addEventListener('click', () => {
    window.sospc.openExternalUrl(
      latestUpdateCheck?.releaseUrl || 'https://github.com/Nightbowns/sospc-toolkit/releases/latest'
    );
  });

  window.sospc.onUpdaterProgress((prog) => {
    const pct = Math.max(0, Math.min(100, Number(prog?.percent) || 0));
    $('updProgressWrap')?.classList.remove('hidden');
    if ($('updProgressBar')) $('updProgressBar').style.width = `${pct}%`;
    if ($('updProgressPct')) $('updProgressPct').textContent = `${pct}%`;
    if ($('updProgressText')) {
      $('updProgressText').textContent =
        pct >= 100
          ? 'Descarga completa — aplicando actualización y reiniciando...'
          : `Descargando ${fmtBytes(prog?.receivedBytes)} de ${fmtBytes(prog?.totalBytes)}...`;
    }
  });

  $('btnApplyAppUpdateNow')?.addEventListener('click', async () => {
    if (!latestUpdateCheck?.asset?.downloadUrl) {
      $('btnOpenUpdReleasePage')?.click();
      return;
    }
    const btn = $('btnApplyAppUpdateNow');
    btn.disabled = true;
    btn.textContent = 'Descargando...';
    $('updProgressWrap')?.classList.remove('hidden');
    try {
      await window.sospc.updaterDownloadAndApply({
        downloadUrl: latestUpdateCheck.asset.downloadUrl,
        assetName: latestUpdateCheck.asset.name
      });
      toast('Actualización lista — reiniciando con la nueva versión...', 'success');
    } catch (err) {
      btn.disabled = false;
      btn.textContent = 'Reintentar Descarga';
      toast(err, 'error');
    }
  });

  initEditionLayout();
  setTimeout(() => runAppUpdateCheck({ silent: true }), 6500);
})();
