(() => {
  const $ = (id) => document.getElementById(id);

  const GROUP_LABELS = {
    windows: { label: 'Windows', color: '#3B82F6' },
    browsers: { label: 'Navegador', color: '#00E5FF' },
    apps: { label: 'Apps', color: '#8B5CF6' },
    dev: { label: 'Dev / IA', color: '#10B981' }
  };

  function formatBytes(bytes) {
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

  let items = [];
  let hibernationState = { enabled: false, sizeBytes: 0 };
  let cleanerIsAdmin = false;
  const selectedIds = new Set();

  async function refreshCleanerAdminBtn() {
    try {
      const st = await window.sospc.remoteGetPrivilegeStatus();
      cleanerIsAdmin = Boolean(st?.isAdmin);
      $('btnCleanerRelaunchAdmin')?.classList.toggle('hidden', cleanerIsAdmin);
    } catch {}
  }

  $('btnCleanerRelaunchAdmin')?.addEventListener('click', async () => {
    try {
      toast('Acepta el aviso de Administrador (UAC) para limpiar carpetas protegidas del sistema...', 'info');
      await window.sospc.relaunchAsAdmin();
    } catch (err) {
      toast(err.message || 'No se pudo abrir como Administrador.', 'error');
    }
  });

  function renderHibernationBtn() {
    const btn = $('btnToggleHibernation');
    if (!btn) return;
    if (hibernationState?.enabled) {
      btn.textContent = `💤 Desactivar Hibernación (Libera ${formatBytes(hibernationState.sizeBytes)})`;
      btn.className = 'btn btn-cyan btn-sm';
    } else {
      btn.textContent = '💤 Hibernación Apagada (Reactivar)';
      btn.className = 'btn btn-ghost btn-sm';
    }
  }
  let activeGroup = 'all';
  let sessionFreedBytes = 0;
  let scanning = false;
  let cleaning = false;
  let initialized = false;

  function updateKpis() {
    const total = items.reduce((acc, i) => acc + (i.sizeBytes || 0), 0);
    const selectedBytes = items
      .filter((i) => selectedIds.has(i.id))
      .reduce((acc, i) => acc + (i.sizeBytes || 0), 0);
    const nonZeroCats = items.filter((i) => i.sizeBytes > 0).length;

    $('clnKpiTotal').textContent = formatBytes(total);
    $('clnKpiSelected').textContent = formatBytes(selectedBytes);
    $('clnKpiCats').textContent = String(nonZeroCats);
    $('clnKpiFreed').textContent = formatBytes(sessionFreedBytes);

    const runBtn = $('btnCleanerRun');
    runBtn.disabled = scanning || cleaning || selectedIds.size === 0 || selectedBytes === 0;
    runBtn.textContent = selectedBytes > 0
      ? `🧹 Limpiar Seleccionados (${formatBytes(selectedBytes)})`
      : '🧹 Limpiar Seleccionados';
  }

  function renderTable() {
    updateKpis();
    const tbody = $('cleanerBody');
    const filtered = items
      .filter((i) => activeGroup === 'all' || i.group === activeGroup)
      .sort((a, b) => (b.sizeBytes || 0) - (a.sizeBytes || 0));

    if (!filtered.length) {
      tbody.innerHTML = '<tr><td colspan="6" class="empty-cell">No hay categorías en este grupo.</td></tr>';
      return;
    }

    tbody.innerHTML = filtered
      .map((item) => {
        const g = GROUP_LABELS[item.group] || { label: item.group, color: '#64748B' };
        const checked = selectedIds.has(item.id) ? 'checked' : '';
        const disabled = !item.available || item.sizeBytes <= 0 ? 'disabled' : '';
        const sub = item.extraNote || (item.paths && item.paths.length ? item.paths[0] : item.desc);
        const firstPath = item.paths && item.paths.length ? item.paths[0] : '';
        const sizeCls = item.sizeBytes >= 1024 ** 3 ? 'emerald' : '';

        return `
          <tr>
            <td>
              <input type="checkbox" class="cln-check" data-cln-id="${escapeHtml(item.id)}" ${checked} ${disabled} style="accent-color:#10B981;width:15px;height:15px;cursor:pointer;" />
            </td>
            <td>
              <div class="item-text">
                <div class="item-name">${escapeHtml(item.title)}</div>
                <div class="item-subpath" title="${escapeHtml(item.desc)}">${escapeHtml(item.desc)}</div>
                <div class="item-subpath" style="color:#475569">${escapeHtml(sub)}</div>
              </div>
            </td>
            <td><span class="cat-badge" style="border-left:3px solid ${g.color}">${g.label}</span></td>
            <td class="mono">${item.fileCount ? item.fileCount.toLocaleString('es-CL') : '—'}</td>
            <td class="size-cell ${sizeCls}">${formatBytes(item.sizeBytes)}</td>
            <td>
              ${firstPath
                ? `<button class="icon-btn" data-cln-reveal="${escapeHtml(firstPath)}" title="Abrir carpeta en el Explorador"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M18 13v6a2 2 0 01-2 2H5a2 2 0 01-2-2V8a2 2 0 012-2h6"/><path d="M15 3h6v6M10 14L21 3"/></svg></button>`
                : '<span style="color:#475569;font-size:11px">—</span>'}
            </td>
          </tr>
        `;
      })
      .join('');

    tbody.querySelectorAll('.cln-check').forEach((chk) => {
      chk.addEventListener('change', () => {
        const id = chk.dataset.clnId;
        if (chk.checked) selectedIds.add(id);
        else selectedIds.delete(id);
        updateKpis();
      });
    });

    tbody.querySelectorAll('[data-cln-reveal]').forEach((btn) => {
      btn.addEventListener('click', () => window.sospc.revealInExplorer(btn.dataset.clnReveal));
    });
  }

  async function runScan() {
    if (scanning || cleaning) return;
    scanning = true;
    $('btnCleanerRescan').disabled = true;
    $('btnCleanerRun').disabled = true;
    $('clnKpiTotal').textContent = 'Escaneando...';
    $('cleanerBody').innerHTML = '<tr><td colspan="6" class="empty-cell">Midiendo carpetas temporales, cachés de navegadores, Docker y Antigravity...</td></tr>';

    try {
      const res = await window.sospc.cleanerScan();
      items = res.items || [];
      if (res.hibernation) {
        hibernationState = res.hibernation;
        renderHibernationBtn();
      }
      selectedIds.clear();
      for (const it of items) {
        if (it.safeDefault && it.available && it.sizeBytes > 0) {
          selectedIds.add(it.id);
        }
      }
      initialized = true;
      renderTable();
      toast(`Análisis listo: ${formatBytes(res.totalBytes)} recuperables detectados.`, 'success');
    } catch (err) {
      $('cleanerBody').innerHTML = '<tr><td colspan="6" class="empty-cell">Error al analizar archivos temporales.</td></tr>';
      toast('Error al escanear temporales.', 'error');
    } finally {
      scanning = false;
      $('btnCleanerRescan').disabled = false;
      updateKpis();
    }
  }

  $('btnCleanerRescan').addEventListener('click', runScan);

  $('btnToggleHibernation')?.addEventListener('click', async () => {
    const btn = $('btnToggleHibernation');
    btn.disabled = true;
    try {
      const next = !hibernationState?.enabled;
      toast('Acepta el permiso de Administrador (UAC) para cambiar la Hibernación...', 'info');
      hibernationState = await window.sospc.cleanerSetHibernation(next);
      renderHibernationBtn();
      toast(
        hibernationState.enabled
          ? 'Hibernación reactivada en Windows.'
          : '¡Hibernación desactivada! Archivo hiberfil.sys eliminado (espacio liberado en C:).',
        'success'
      );
    } catch (err) {
      toast(err.message || 'No se pudo cambiar el estado de Hibernación.', 'error');
    } finally {
      btn.disabled = false;
    }
  });

  $('cleanerGroupTabs').querySelectorAll('.cat-tab').forEach((btn) => {
    btn.addEventListener('click', () => {
      $('cleanerGroupTabs').querySelectorAll('.cat-tab').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      activeGroup = btn.dataset.cgroup;
      renderTable();
    });
  });

  $('btnClnSelSafe').addEventListener('click', () => {
    selectedIds.clear();
    for (const it of items) {
      if (it.safeDefault && it.available && it.sizeBytes > 0) selectedIds.add(it.id);
    }
    renderTable();
  });

  $('btnClnSelAll').addEventListener('click', () => {
    selectedIds.clear();
    for (const it of items) {
      if (it.available && it.sizeBytes > 0) selectedIds.add(it.id);
    }
    renderTable();
  });

  $('btnClnSelNone').addEventListener('click', () => {
    selectedIds.clear();
    renderTable();
  });

  $('btnCleanerRun').addEventListener('click', async () => {
    if (cleaning || !selectedIds.size) return;
    cleaning = true;
    $('btnCleanerRun').disabled = true;
    $('btnCleanerRescan').disabled = true;
    $('cleanerProgressBanner').classList.remove('hidden');
    $('cleanerProgressTitle').textContent = 'Iniciando limpieza segura...';

    try {
      const res = await window.sospc.cleanerClean(Array.from(selectedIds));
      sessionFreedBytes += res.totalFreed || 0;
      if ((res.totalFreed || 0) === 0 && (res.totalSkipped || 0) > 0) {
        toast(
          cleanerIsAdmin
            ? `Windows mantuvo bloqueados ${res.totalSkipped} elemento(s) en uso. Cierra Edge/Chrome e intenta de nuevo.`
            : `No se pudieron borrar ${res.totalSkipped} carpeta(s) protegidas del sistema (EdgeUpdate / Windows). Pulsa "🛡️ Relanzar como Admin" arriba.`,
          'error'
        );
      } else {
        toast(
          `¡Limpieza completada! Liberados ${formatBytes(res.totalFreed)} (${res.totalDeleted.toLocaleString('es-CL')} archivos)${
            res.totalSkipped > 0 && !cleanerIsAdmin ? ' — pulsa 🛡️ Relanzar como Admin para limpiar lo del sistema.' : '.'
          }`,
          'success'
        );
      }
    } catch (err) {
      toast(err.message || 'Ocurrió un error durante la limpieza.', 'error');
    } finally {
      cleaning = false;
      $('cleanerProgressBanner').classList.add('hidden');
      await runScan();
    }
  });

  window.sospc.onCleanerProgress((prog) => {
    $('cleanerProgressTitle').textContent = `Limpiando (${prog.index}/${prog.total}): ${prog.title}`;
  });

  const navBtn = document.querySelector('.nav-item[data-view="cleaner"]');
  if (navBtn) {
    navBtn.addEventListener('click', () => {
      refreshCleanerAdminBtn();
      if (!initialized) runScan();
    });
  }
  refreshCleanerAdminBtn();
})();
