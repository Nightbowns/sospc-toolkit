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

  function escapeHtml(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  let catalog = [];
  let isAdmin = false;
  let pendingReboot = false;
  let activeCategory = 'all';
  let isRunning = false;
  let initialized = false;
  let activeTool = null;
  let runStartMs = 0;
  let elapsedTimer = null;
  let detectedPercent = null;
  let currentRunBuffer = '';

  function formatTimer(ms) {
    const totalSec = Math.floor(ms / 1000);
    const m = String(Math.floor(totalSec / 60)).padStart(2, '0');
    const s = String(totalSec % 60).padStart(2, '0');
    return `${m}:${s}`;
  }

  /**
   * Built-in deterministic Windows repair output interpreter (works 100% offline).
   */
  function interpretRepairResult(tool, info, output) {
    const text = (output || '').toLowerCase();

    if (info?.cancelled) {
      return {
        level: 'warn',
        icon: '■',
        pct: 'Detenido',
        title: `Detenido: ${tool?.title || 'Mantenimiento'}`,
        message: 'Ejecución detenida manualmente por el técnico.',
        action: null
      };
    }

    // 1. Pending Reboot / Windows Update blocking SFC or DISM
    if (
      /pendiente una reparaci[oó]n del sistema|pending system repair|requiere reiniciar para completarse|reboot.*required|restart windows and run sfc/i.test(text)
    ) {
      return {
        level: 'warn',
        icon: '🔄',
        pct: 'Reiniciar',
        title: 'Reinicio requerido antes de reparar',
        message: 'Windows tiene una actualización o reparación pendiente. Reinicia el equipo para completarla y luego vuelve a ejecutar SFC.',
        action: 'reboot'
      };
    }

    // 2. Missing Admin privileges / UAC denied
    if (
      info?.uacDenied ||
      /requiere elevaci[oó]n|requires elevation|debe ser un administrador|must be an administrator|acceso denegado|access is denied/i.test(text) ||
      (!isAdmin && tool?.requiresAdmin && info?.code !== 0)
    ) {
      return {
        level: 'warn',
        icon: '🛡️',
        pct: 'Sin Admin',
        title: 'Se requieren permisos de Administrador',
        message: 'Windows bloqueó el comando por falta de privilegios. Usa "Relanzar como Admin" para trabajar sin bloqueos.',
        action: 'relaunch'
      };
    }

    // 3. SFC found corrupt files and could NOT fix all -> recommend DISM RestoreHealth
    if (/no pudo reparar algunos|unable to fix some/i.test(text)) {
      return {
        level: 'warn',
        icon: '⚠️',
        pct: 'Usar DISM',
        title: 'SFC detectó daños que requieren DISM',
        message: 'SFC encontró archivos dañados que no pudo reparar solo. Ejecuta DISM RestoreHealth y luego repite SFC.',
        action: 'dism'
      };
    }

    // 4. SFC clean or repaired successfully
    if (/no encontr[oó] ninguna infracci[oó]n de integridad|did not find any integrity violations/i.test(text)) {
      return {
        level: 'ok',
        icon: '✓',
        pct: '100%',
        title: 'Sistema íntegro (0 archivos dañados)',
        message: 'Protección de recursos de Windows no encontró ninguna infracción de integridad.',
        action: null
      };
    }
    if (/encontr[oó] archivos da[nñ]ados y los repar[oó]|found corrupt files and successfully repaired/i.test(text)) {
      return {
        level: 'ok',
        icon: '✓',
        pct: '100%',
        title: 'Archivos dañados reparados con éxito',
        message: 'Windows reparó los archivos de sistema dañados. Se recomienda reiniciar al terminar la mantención.',
        action: 'reboot'
      };
    }

    // 5. CHKDSK scheduled on next reboot
    if (/se comprobar[aá] la pr[oó]xima vez que se reinicie|will be checked the next time the system restarts/i.test(text)) {
      return {
        level: 'ok',
        icon: '🔄',
        pct: 'Programado',
        title: 'CHKDSK programado para el próximo reinicio',
        message: 'La unidad está en uso y se reparará automáticamente apenas reinicies Windows.',
        action: 'reboot'
      };
    }

    // 6. Winsock / Network stack reset -> recommend reboot
    if (/cat[aá]logo winsock|winsock catalog/i.test(text) && info?.code === 0) {
      return {
        level: 'ok',
        icon: '✓',
        pct: '100%',
        title: 'Pila de red restablecida correctamente',
        message: 'Winsock y TCP/IP fueron reiniciados. Reinicia el equipo para aplicar por completo los cambios de red.',
        action: 'reboot'
      };
    }

    // 7. Generic Success
    if (info?.code === 0) {
      return {
        level: 'ok',
        icon: '✓',
        pct: '100%',
        title: `Completado: ${tool?.title || 'Mantenimiento'}`,
        message: 'La operación terminó correctamente sin errores.',
        action: null
      };
    }

    // 8. Generic Non-zero exit code
    return {
      level: 'warn',
      icon: '!',
      pct: `Cód. ${info?.code ?? 1}`,
      title: `Finalizado con observaciones (${tool?.title || ''})`,
      message: 'Windows devolvió un código de advertencia. Revisa el mensaje exacto en la consola de abajo.',
      action: !isAdmin ? 'relaunch' : null
    };
  }

  function hideContextualButtons() {
    $('rvRebootBtn').classList.add('hidden');
    $('rvWinUpdateBtn').classList.add('hidden');
    $('rvRunDismBtn').classList.add('hidden');
    $('rvRelaunchBtn').classList.add('hidden');
  }

  let consoleLines = ['SOSPC.cl Repair Console v2.7 — Lista para ejecutar comandos de Windows...'];

  function renderConsoleText() {
    const el = $('repairConsole');
    el.textContent = consoleLines.join('\n');
    el.scrollTop = el.scrollHeight;
  }

  function appendConsole(text) {
    currentRunBuffer += text;

    // Normalize CRLF -> LF, then emulate real terminal carriage return (\r overwrites current line)
    const normalized = text.replace(/\r\n/g, '\n');
    const parts = normalized.split('\n');

    for (let i = 0; i < parts.length; i++) {
      let segment = parts[i];
      if (i > 0) {
        consoleLines.push('');
      }
      if (segment.includes('\r')) {
        // Real terminal behavior: each bare \r resets the current line from column 0
        const crParts = segment.split('\r');
        // Keep the last non-empty overwrite, or reset if trailing \r
        const lastNonEmpty = crParts.filter((s) => s.length > 0).pop() ?? '';
        consoleLines[consoleLines.length - 1] = lastNonEmpty;
      } else {
        consoleLines[consoleLines.length - 1] += segment;
      }
    }

    if (consoleLines.length > 600) {
      consoleLines = consoleLines.slice(-600);
    }
    renderConsoleText();

    // Extract live percentage from SFC / DISM / CHKDSK output
    const matches = [...text.matchAll(/(\d{1,3}(?:[.,]\d)?)\s*%/g)];
    if (matches.length) {
      const lastNum = parseFloat(matches[matches.length - 1][1].replace(',', '.'));
      if (Number.isFinite(lastNum) && lastNum >= 0 && lastNum <= 100) {
        detectedPercent = lastNum;
        const fill = $('rvFill');
        fill.classList.remove('indeterminate');
        fill.style.width = `${lastNum}%`;
        $('rvPct').textContent = `${lastNum.toFixed(lastNum % 1 === 0 ? 0 : 1)}%`;
      }
    }

    // Update clean latest status line for the visual card
    for (let i = consoleLines.length - 1; i >= 0; i--) {
      const l = consoleLines[i].trim();
      if (l.length > 4 && !/^=+$/.test(l) && !/^\[=*\s*\d/.test(l)) {
        $('rvPhase').textContent = l;
        break;
      }
    }
  }

  function startVisualProgress(tool, cmdPreview) {
    activeTool = tool;
    detectedPercent = null;
    currentRunBuffer = '';
    runStartMs = Date.now();

    const card = $('repairVisualCard');
    card.classList.remove('hidden', 'done-ok', 'done-warn');
    $('rvIcon').innerHTML = '<span class="spinner"></span>';
    $('rvTitle').textContent = `Ejecutando: ${tool.title}`;
    $('rvCmd').textContent = cmdPreview;
    $('rvPct').textContent = 'En curso';
    $('rvTimer').textContent = '00:00';
    $('rvPhase').textContent = tool.requiresAdmin && !isAdmin
      ? 'Solicitando confirmación de Administrador (UAC)...'
      : 'Ejecutando mantenimiento en Windows...';

    const fill = $('rvFill');
    fill.classList.remove('warn-fill');
    fill.classList.add('indeterminate');
    fill.style.width = '38%';

    hideContextualButtons();
    $('rvStopBtn').classList.remove('hidden');

    clearInterval(elapsedTimer);
    elapsedTimer = setInterval(() => {
      $('rvTimer').textContent = formatTimer(Date.now() - runStartMs);
    }, 500);
  }

  function finishVisualProgress(info) {
    clearInterval(elapsedTimer);
    elapsedTimer = null;

    const card = $('repairVisualCard');
    const fill = $('rvFill');
    fill.classList.remove('indeterminate');
    $('rvStopBtn').classList.add('hidden');
    hideContextualButtons();

    const diagnosis = interpretRepairResult(activeTool, info, currentRunBuffer);
    $('rvTitle').textContent = diagnosis.title;
    $('rvPct').textContent = diagnosis.pct;
    $('rvPhase').textContent = diagnosis.message;

    if (diagnosis.level === 'ok') {
      card.classList.add('done-ok');
      $('rvIcon').innerHTML = `<span style="color:#10B981;font-weight:800">${diagnosis.icon}</span>`;
      fill.style.width = '100%';
    } else {
      card.classList.add('done-warn');
      $('rvIcon').innerHTML = `<span style="color:#F59E0B">${diagnosis.icon}</span>`;
      fill.classList.add('warn-fill');
      fill.style.width = `${detectedPercent || 100}%`;
    }

    if (diagnosis.action === 'reboot') {
      $('rvRebootBtn').classList.remove('hidden');
      $('rvWinUpdateBtn').classList.remove('hidden');
      $('repairPendingRebootBanner').classList.remove('hidden');
    } else if (diagnosis.action === 'relaunch') {
      $('rvRelaunchBtn').classList.remove('hidden');
    } else if (diagnosis.action === 'dism') {
      $('rvRunDismBtn').classList.remove('hidden');
    }
  }

  function setRunningState(running, title = '') {
    isRunning = running;
    $('btnRepairStop').classList.toggle('hidden', !running);
    $('repairTermStatus').textContent = running
      ? `Ejecutando: ${title}...`
      : 'Consola SOSPC — Lista';
    document.querySelectorAll('[data-run-repair]').forEach((btn) => {
      btn.disabled = running;
    });
  }

  async function executeToolById(toolId) {
    const tool = catalog.find((x) => x.id === toolId);
    if (!tool || isRunning) return;
    const selectedDrive = $('repairDriveSelect').value || 'C:';
    const preview = tool.command.replace(/\{DRIVE\}/g, selectedDrive);

    setRunningState(true, tool.title);
    startVisualProgress(tool, preview);
    try {
      await window.sospc.repairRun({ toolId, drive: selectedDrive });
    } catch (err) {
      setRunningState(false);
      finishVisualProgress({ code: 1, cancelled: false });
      toast(err.message || 'No se pudo iniciar el comando.', 'error');
    }
  }

  function renderCards() {
    const grid = $('repairCardsGrid');
    const drive = $('repairDriveSelect').value || 'C:';
    const items = catalog.filter((t) => activeCategory === 'all' || t.category === activeCategory);

    grid.innerHTML = items
      .map((t) => {
        const preview = t.command.replace(/\{DRIVE\}/g, drive);
        return `
          <div class="repair-card">
            <div class="repair-card-head">
              <strong>${escapeHtml(t.title)}</strong>
              <span class="repair-tag">${escapeHtml(t.badge)}</span>
            </div>
            <div class="repair-desc">${escapeHtml(t.desc)}</div>
            <div class="repair-cmd-preview" title="${escapeHtml(preview)}">${escapeHtml(preview)}</div>
            <div class="repair-card-foot">
              <span class="admin-req-note">${t.requiresAdmin ? '🛡️ Requiere Admin' : '⚡ Sin UAC'}</span>
              <button class="btn btn-primary btn-sm" data-run-repair="${escapeHtml(t.id)}" ${isRunning ? 'disabled' : ''}>▶ Ejecutar</button>
            </div>
          </div>
        `;
      })
      .join('');

    grid.querySelectorAll('[data-run-repair]').forEach((btn) => {
      btn.addEventListener('click', () => executeToolById(btn.dataset.runRepair));
    });
  }

  async function loadRepairView() {
    try {
      const [data, drives] = await Promise.all([
        window.sospc.repairGetCatalog(),
        window.sospc.getDrives()
      ]);

      catalog = data.tools || [];
      isAdmin = Boolean(data.isAdmin);
      pendingReboot = Boolean(data.pendingReboot);

      $('repairPendingRebootBanner').classList.toggle('hidden', !pendingReboot);

      const badge = $('repairAdminBadge');
      if (isAdmin) {
        badge.textContent = '🛡️ Modo Administrador Activo';
        badge.classList.add('is-admin');
        $('btnRelaunchAdmin').classList.add('hidden');
      } else {
        badge.textContent = 'Modo Estándar (pedirá UAC por comando)';
        badge.classList.remove('is-admin');
        $('btnRelaunchAdmin').classList.remove('hidden');
      }

      if (drives && drives.length) {
        const current = $('repairDriveSelect').value || 'C:';
        $('repairDriveSelect').innerHTML = drives
          .map((d) => `<option value="${escapeHtml(d.letter)}" ${d.letter === current ? 'selected' : ''}>${escapeHtml(d.letter)} (${escapeHtml(d.label)})</option>`)
          .join('');
      }

      initialized = true;
      renderCards();
    } catch {
      toast('Error al cargar el catálogo de reparación.', 'error');
    }
  }

  async function triggerRelaunchAdmin() {
    try {
      toast('Relanzando SOSPC Toolkit como Administrador...', 'info');
      await window.sospc.relaunchAsAdmin();
    } catch (err) {
      toast(err.message || 'No se pudo relanzar como Administrador.', 'error');
    }
  }

  function openRebootModal() {
    $('rebootConfirmModal').classList.remove('hidden');
  }

  $('btnCancelReboot').addEventListener('click', () => $('rebootConfirmModal').classList.add('hidden'));
  $('btnConfirmReboot').addEventListener('click', async () => {
    $('rebootConfirmModal').classList.add('hidden');
    try {
      await window.sospc.repairRestartWindows();
      toast('Windows se reiniciará en 5 segundos...', 'info');
    } catch (err) {
      toast(err.message || 'No se pudo iniciar el reinicio.', 'error');
    }
  });

  $('btnOpenWinUpdate').addEventListener('click', () => window.sospc.repairOpenWindowsUpdate());
  $('rvWinUpdateBtn').addEventListener('click', () => window.sospc.repairOpenWindowsUpdate());
  $('btnRebootFromBanner').addEventListener('click', openRebootModal);
  $('rvRebootBtn').addEventListener('click', openRebootModal);
  $('rvRunDismBtn').addEventListener('click', () => executeToolById('dism-restore'));

  $('repairCatTabs').querySelectorAll('.cat-tab').forEach((btn) => {
    btn.addEventListener('click', () => {
      $('repairCatTabs').querySelectorAll('.cat-tab').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      activeCategory = btn.dataset.rcat;
      renderCards();
    });
  });

  $('repairDriveSelect').addEventListener('change', renderCards);
  $('btnRepairStop').addEventListener('click', () => window.sospc.repairStop());
  $('rvStopBtn').addEventListener('click', () => window.sospc.repairStop());
  $('btnRelaunchAdmin').addEventListener('click', triggerRelaunchAdmin);
  $('rvRelaunchBtn').addEventListener('click', triggerRelaunchAdmin);

  $('btnRepairClear').addEventListener('click', () => {
    consoleLines = ['Consola limpiada.'];
    renderConsoleText();
  });

  $('btnRepairCopy').addEventListener('click', () => {
    navigator.clipboard.writeText($('repairConsole').textContent || '');
    toast('Log de consola copiado al portapapeles.', 'success');
  });

  window.sospc.onRepairOutput((chunk) => {
    appendConsole(chunk);
  });

  window.sospc.onRepairDone((info) => {
    setRunningState(false);
    finishVisualProgress(info);
  });

  const repairNavBtn = document.querySelector('.nav-item[data-view="repair"]');
  if (repairNavBtn) {
    repairNavBtn.addEventListener('click', () => {
      if (!initialized) loadRepairView();
    });
  }
})();
