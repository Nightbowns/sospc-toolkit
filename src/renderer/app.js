(() => {
  const CATEGORY_META = {
    videos: { label: 'Videos', color: '#8B5CF6' },
    images: { label: 'Imágenes', color: '#00E5FF' },
    archives: { label: 'Comprimidos / ISO', color: '#F59E0B' },
    installers: { label: 'Instaladores / Apps', color: '#EF4444' },
    documents: { label: 'Documentos', color: '#3B82F6' },
    audio: { label: 'Audio', color: '#EC4899' },
    system: { label: 'Sistema / Temp', color: '#10B981' },
    other: { label: 'Otros', color: '#64748B' }
  };

  const ROADMAP_MODULES = {
    cleaner: {
      title: 'Limpieza Rápida de Temporales',
      desc: 'Módulo planificado para liberar espacio en 1 clic durante soportes remotos sin tocar archivos personales del cliente.',
      items: [
        'Limpieza segura de %TEMP%, C:\\Windows\\Temp y Prefetch',
        'Caché de navegadores (Chrome, Edge, Firefox) sin borrar contraseñas',
        'Limpieza de caché de Windows Update (SoftwareDistribution)',
        'Vaciado de Papelera con resumen de MB recuperados'
      ]
    },
    startup: {
      title: 'Gestor de Inicio de Windows',
      desc: 'Controla qué aplicaciones ralentizan el arranque del equipo del cliente.',
      items: [
        'Lectura de claves Run / RunOnce y carpeta Inicio',
        'Desactivar o reactivar programas sin eliminarlos',
        'Indicador de impacto en el arranque'
      ]
    },
    smart: {
      title: 'Salud de Discos (SMART)',
      desc: 'Diagnóstico preventivo de SSD y HDD para detectar fallas antes de perder datos.',
      items: [
        'Estado de salud general y temperatura',
        'Sectores reasignados y horas de encendido',
        'Exportación de informe para cotizar cambio a SSD'
      ]
    }
  };

  // State
  let currentSummary = null;
  let currentFolderData = null;
  let activeScanPath = null;
  let isScanning = false;
  let pendingDeleteItem = null;
  let sensitiveOnlyFilter = false;
  const folderAiCache = new Map();

  // DOM helpers
  const $ = (id) => document.getElementById(id);

  function formatBytes(bytes) {
    if (!bytes || bytes <= 0) return '0 B';
    const units = ['B', 'KB', 'MB', 'GB', 'TB'];
    const i = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
    return `${(bytes / Math.pow(1024, i)).toFixed(i >= 2 ? 2 : 1)} ${units[i]}`;
  }

  function formatDate(ms) {
    if (!ms) return '—';
    return new Date(ms).toLocaleDateString('es-CL', {
      year: 'numeric',
      month: '2-digit',
      day: '2-digit'
    });
  }

  function formatUptime(sec) {
    const h = Math.floor(sec / 3600);
    const m = Math.floor((sec % 3600) / 60);
    return `${h}h ${m}m`;
  }

  function escapeHtml(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function showToast(msg, type = 'success') {
    const el = document.createElement('div');
    el.className = `toast ${type}`;
    el.textContent = msg;
    $('toastContainer').appendChild(el);
    setTimeout(() => el.remove(), 3600);
  }

  // Window Controls
  $('btnMin').addEventListener('click', () => window.sospc.minimize());
  $('btnMax').addEventListener('click', () => window.sospc.maximize());
  $('btnClose').addEventListener('click', () => window.sospc.close());

  // Circadian App UI Theme Switcher (🌙 Noche / 🌅 Atardecer / ☀️ Día / 🕒 Auto — matches sospc.cl)
  const THEME_MODES = ['noche', 'atardecer', 'dia', 'auto'];
  const THEME_LABELS = {
    noche: '🌙 Noche',
    atardecer: '🌅 Atardecer',
    dia: '☀️ Día',
    auto: '🕒 Auto'
  };

  function resolveCircadianTheme(mode) {
    if (mode !== 'auto') return mode;
    const h = new Date().getHours();
    if (h >= 7 && h < 18) return 'dia';
    if (h >= 18 && h < 21) return 'atardecer';
    return 'noche';
  }

  function applyAppTheme(mode) {
    const resolved = resolveCircadianTheme(mode);
    if (resolved === 'noche') {
      document.documentElement.removeAttribute('data-theme');
    } else {
      document.documentElement.setAttribute('data-theme', resolved);
    }
    const btn = $('btnAppTheme');
    if (btn) btn.textContent = THEME_LABELS[mode] || '🌙 Noche';
    try { localStorage.setItem('sospc_ui_theme', mode); } catch {}
  }

  let currentUiTheme = 'noche';
  try {
    const savedTheme = localStorage.getItem('sospc_ui_theme');
    if (savedTheme && THEME_MODES.includes(savedTheme)) currentUiTheme = savedTheme;
  } catch {}
  applyAppTheme(currentUiTheme);

  const themeBtn = $('btnAppTheme');
  if (themeBtn) {
    themeBtn.addEventListener('click', () => {
      const nextIdx = (THEME_MODES.indexOf(currentUiTheme) + 1) % THEME_MODES.length;
      currentUiTheme = THEME_MODES[nextIdx];
      applyAppTheme(currentUiTheme);
      showToast(`Tema de interfaz: ${THEME_LABELS[currentUiTheme]}`, 'info');
    });
  }

  // Navigation
  const mainContentEl = document.querySelector('.main-content');
  if (mainContentEl) mainContentEl.classList.add('disk-locked');

  document.querySelectorAll('.nav-item').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.nav-item').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');

      const view = btn.dataset.view;
      document.querySelectorAll('.view').forEach((v) => v.classList.remove('active'));
      $(`view-${view}`).classList.add('active');

      if (mainContentEl) {
        mainContentEl.classList.toggle('disk-locked', view === 'disk');
      }

      if (view === 'disk') loadDrives();
      if (view === 'system') loadSystemSummary();
      if (view === 'processes') loadProcesses();
      if (view === 'apps') loadInstalledApps();
      if (view === 'roadmap') renderRoadmap(btn.dataset.module);
    });
  });

  $('btnBackToDisk').addEventListener('click', () => {
    document.querySelector('.nav-item[data-view="disk"]').click();
  });

  function renderRoadmap(moduleKey) {
    const info = ROADMAP_MODULES[moduleKey] || ROADMAP_MODULES.cleaner;
    $('roadmapTitle').textContent = info.title;
    $('roadmapDesc').textContent = info.desc;
    $('roadmapList').innerHTML = info.items.map((i) => `<li>${escapeHtml(i)}</li>`).join('');
  }

  // Tabs inside Disk Analyzer
  document.querySelectorAll('.tab-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.tab-btn').forEach((b) => b.classList.remove('active'));
      document.querySelectorAll('.tab-panel').forEach((p) => p.classList.remove('active'));
      btn.classList.add('active');
      $(`tab-${btn.dataset.tab}`).classList.add('active');
    });
  });

  // Load Drives
  async function loadDrives() {
    const grid = $('drivesGrid');
    grid.innerHTML = '<div class="drive-skeleton">Detectando unidades...</div>';
    try {
      const drives = await window.sospc.getDrives();
      if (!drives.length) {
        grid.innerHTML = '<div class="drive-skeleton">No se detectaron unidades. Usa "Analizar Carpeta...".</div>';
        return;
      }
      grid.innerHTML = drives
        .map((d) => {
          const barClass = d.usedPercent >= 88 ? 'crit' : d.usedPercent >= 72 ? 'warn' : '';
          const activeClass = activeScanPath && activeScanPath.toUpperCase() === d.path.toUpperCase() ? 'active-drive' : '';
          return `
            <div class="drive-card ${activeClass}" data-path="${escapeHtml(d.path)}">
              <div class="drive-top">
                <div class="drive-title">
                  <span class="drive-letter">${escapeHtml(d.letter)}</span>
                  <span>${escapeHtml(d.label)}</span>
                </div>
                <span class="drive-fs">${escapeHtml(d.fileSystem)}</span>
              </div>
              <div class="drive-bar-track">
                <div class="drive-bar-fill ${barClass}" style="width: ${Math.min(100, d.usedPercent)}%"></div>
              </div>
              <div class="drive-meta">
                <span>${formatBytes(d.freeBytes)} libres de ${formatBytes(d.totalBytes)}</span>
                <strong>${d.usedPercent}%</strong>
              </div>
            </div>
          `;
        })
        .join('');

      grid.querySelectorAll('.drive-card').forEach((card) => {
        card.addEventListener('click', () => {
          if (isScanning) {
            showToast('Ya hay un escaneo en curso. Detenlo primero si deseas cambiar.', 'info');
            return;
          }
          startScan(card.dataset.path);
        });
      });
    } catch (err) {
      grid.innerHTML = '<div class="drive-skeleton">Error al leer unidades.</div>';
    }
  }

  // Load System Summary
  async function loadSystemSummary() {
    try {
      const info = await window.sospc.getSystemSummary();
      $('hostLabel').textContent = `${info.hostname} • ${info.username}`;
      $('systemGrid').innerHTML = `
        <div class="sys-card">
          <h3>Equipo y Usuario</h3>
          <div class="sys-big">${escapeHtml(info.hostname)}</div>
          <div class="sys-sub">Sesión activa: <strong>${escapeHtml(info.username)}</strong></div>
        </div>
        <div class="sys-card">
          <h3>Sistema Operativo</h3>
          <div class="sys-big">${escapeHtml(info.platform)}</div>
          <div class="sys-sub">Tiempo encendido: <strong>${formatUptime(info.uptimeSeconds)}</strong></div>
        </div>
        <div class="sys-card">
          <h3>Procesador</h3>
          <div class="sys-big">${escapeHtml(info.cpuModel)}</div>
          <div class="sys-sub">${info.cpuCores} núcleos lógicos</div>
        </div>
        <div class="sys-card">
          <h3>Memoria RAM</h3>
          <div class="sys-big">${formatBytes(info.usedMem)} / ${formatBytes(info.totalMem)}</div>
          <div class="sys-sub">En uso: <strong>${info.memUsedPercent}%</strong> (${formatBytes(info.freeMem)} libres)</div>
        </div>
      `;
    } catch {}
  }

  // Start / Cancel Scan
  async function startScan(targetPath) {
    isScanning = true;
    activeScanPath = targetPath;
    $('emptyState').classList.add('hidden');
    $('scanBanner').classList.remove('hidden');
    $('scanTargetLabel').textContent = targetPath;
    $('scanCurrentPath').textContent = 'Preparando escaneo...';
    $('liveFiles').textContent = '0';
    $('liveDirs').textContent = '0';
    $('liveBytes').textContent = '0 B';
    $('liveElapsed').textContent = '0.0 s';

    document.querySelectorAll('.drive-card').forEach((c) => {
      c.classList.toggle('active-drive', c.dataset.path.toUpperCase() === targetPath.toUpperCase());
    });

    try {
      await window.sospc.startScan(targetPath);
    } catch (err) {
      isScanning = false;
      $('scanBanner').classList.add('hidden');
      showToast(err.message || 'No se pudo iniciar el escaneo', 'error');
    }
  }

  $('btnRefreshDrives').addEventListener('click', loadDrives);
  $('btnRefreshSystem').addEventListener('click', loadSystemSummary);

  $('btnPickFolder').addEventListener('click', async () => {
    if (isScanning) {
      showToast('Detén el escaneo actual antes de elegir otra carpeta.', 'info');
      return;
    }
    const folder = await window.sospc.pickFolder();
    if (folder) startScan(folder);
  });

  $('btnCancelScan').addEventListener('click', async () => {
    await window.sospc.cancelScan();
    showToast('Deteniendo escaneo y calculando resultados parciales...', 'info');
  });

  // Worker Events
  window.sospc.onScanProgress((p) => {
    $('liveFiles').textContent = p.filesScanned.toLocaleString('es-CL');
    $('liveDirs').textContent = p.dirsScanned.toLocaleString('es-CL');
    $('liveBytes').textContent = formatBytes(p.totalBytes);
    $('liveElapsed').textContent = `${(p.elapsedMs / 1000).toFixed(1)} s`;
    $('scanCurrentPath').textContent = p.currentPath || '';
  });

  window.sospc.onScanComplete((summary) => {
    isScanning = false;
    $('scanBanner').classList.add('hidden');
    $('emptyState').classList.add('hidden');
    $('resultsArea').classList.remove('hidden');
    $('btnExportReport').classList.remove('hidden');
    sensitiveOnlyFilter = false;
    $('btnToggleSensitiveOnly').classList.remove('active');
    folderAiCache.clear();

    currentSummary = summary;
    renderSummary(summary);
    if (summary.rootChildren) {
      currentFolderData = summary.rootChildren;
      renderExplorer(currentFolderData);
    }
    renderTopFiles(summary.topFiles || []);

    const statusMsg = summary.cancelled
      ? 'Escaneo detenido — mostrando resultados parciales.'
      : `Escaneo completado en ${(summary.elapsedMs / 1000).toFixed(1)} s`;
    showToast(statusMsg, summary.cancelled ? 'info' : 'success');
  });

  window.sospc.onScanError((msg) => {
    isScanning = false;
    $('scanBanner').classList.add('hidden');
    showToast(`Error en escaneo: ${msg}`, 'error');
  });

  // Render Summary & Categories
  function renderSummary(s) {
    $('kpiTotalSize').textContent = formatBytes(s.totalBytes);
    $('kpiTotalFiles').textContent = (s.filesScanned || 0).toLocaleString('es-CL');
    $('kpiTotalDirs').textContent = (s.dirsScanned || 0).toLocaleString('es-CL');
    $('kpiElapsed').textContent = `${((s.elapsedMs || 0) / 1000).toFixed(1)} s • ${s.accessErrors || 0} omit.`;

    const entries = Object.entries(s.categories || {})
      .filter(([, v]) => v.size > 0)
      .sort((a, b) => b[1].size - a[1].size);

    const total = s.totalBytes || 1;
    $('categoryBar').innerHTML = entries
      .map(([key, val]) => {
        const pct = (val.size / total) * 100;
        const meta = CATEGORY_META[key] || CATEGORY_META.other;
        return `<div class="cat-seg" data-cat="${key}" style="width:${Math.max(pct, 0.5)}%; background:${meta.color}" title="${meta.label}: ${formatBytes(val.size)} (${pct.toFixed(1)}%)"></div>`;
      })
      .join('');

    $('categoryLegend').innerHTML = entries
      .map(([key, val]) => {
        const pct = ((val.size / total) * 100).toFixed(1);
        const meta = CATEGORY_META[key] || CATEGORY_META.other;
        return `
          <button class="cat-pill" data-cat="${key}">
            <span class="cat-dot" style="background:${meta.color}"></span>
            <span>${meta.label}</span>
            <strong>${formatBytes(val.size)} (${pct}%)</strong>
          </button>
        `;
      })
      .join('');

    const jumpToCat = (cat) => {
      document.querySelector('.tab-btn[data-tab="search"]').click();
      $('globalCategory').value = cat;
      $('globalMinSize').value = '0';
      $('globalSearchInput').value = '';
      runGlobalSearch();
    };

    $('categoryBar').querySelectorAll('.cat-seg').forEach((el) => {
      el.addEventListener('click', () => jumpToCat(el.dataset.cat));
    });
    $('categoryLegend').querySelectorAll('.cat-pill').forEach((el) => {
      el.addEventListener('click', () => jumpToCat(el.dataset.cat));
    });
  }

  // Render Folder Explorer
  function renderExplorer(folderData) {
    if (!folderData) return;
    $('btnUpFolder').disabled = !folderData.parentPath;

    // Breadcrumbs
    $('breadcrumbs').innerHTML = (folderData.breadcrumbs || [])
      .map((b, idx, arr) => {
        const isLast = idx === arr.length - 1;
        return `${idx > 0 ? '<span class="crumb-sep">›</span>' : ''}<button class="crumb-btn ${isLast ? 'current' : ''}" data-path="${escapeHtml(b.path)}">${escapeHtml(b.name)}</button>`;
      })
      .join('');

    $('breadcrumbs').querySelectorAll('.crumb-btn').forEach((btn) => {
      btn.addEventListener('click', () => openFolder(btn.dataset.path));
    });

    const allItems = folderData.items || [];
    const sensCount = allItems.filter((it) => it.type === 'dir' && it.sensitivity && it.sensitivity !== 'none').length;
    if ($('sensitiveCountBadge')) $('sensitiveCountBadge').textContent = String(sensCount);

    const filterText = ($('folderFilterInput').value || '').trim().toLowerCase();
    const items = allItems.filter((it) => {
      if (sensitiveOnlyFilter && !(it.type === 'dir' && it.sensitivity && it.sensitivity !== 'none')) {
        return false;
      }
      return !filterText || it.name.toLowerCase().includes(filterText);
    });

    const tbody = $('explorerBody');
    if (!items.length) {
      tbody.innerHTML = '<tr><td colspan="6" class="empty-cell">No hay elementos que coincidan con el filtro actual en esta carpeta.</td></tr>';
      return;
    }

    const folderIcon = `<svg class="item-icon dir" viewBox="0 0 24 24" fill="currentColor"><path d="M10 4H4a2 2 0 00-2 2v12a2 2 0 002 2h16a2 2 0 002-2V8a2 2 0 00-2-2h-8l-2-2z"/></svg>`;
    const fileIcon = `<svg class="item-icon file" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M14 2H6a2 2 0 00-2 2v16a2 2 0 002 2h12a2 2 0 002-2V8z"/><path d="M14 2v6h6"/></svg>`;

    tbody.innerHTML = items
      .slice(0, 300)
      .map((item) => {
        const isDir = item.type === 'dir';
        const contentInfo = isDir
          ? `${(item.fileCount || 0).toLocaleString('es-CL')} arch. / ${(item.dirCount || 0).toLocaleString('es-CL')} carp.`
          : (CATEGORY_META[item.category]?.label || 'Archivo');

        let sensBadge = '';
        if (isDir && item.sensitivity === 'high') {
          const tip = (item.sensitivityReasons || []).join(' • ') || 'Contenido personal/sensible detectado';
          sensBadge = `<span class="sens-badge high" title="${escapeHtml(tip)}">🔒 Sensible</span>`;
        } else if (isDir && item.sensitivity === 'medium') {
          const tip = (item.sensitivityReasons || []).join(' • ') || 'Posible contenido personal o documentos';
          sensBadge = `<span class="sens-badge medium" title="${escapeHtml(tip)}">📁 Personal</span>`;
        }

        const aiBtn = isDir
          ? `<button class="icon-btn ai-btn" data-ai-folder="${escapeHtml(item.path)}" title="Analizar esta carpeta con IA (contenido, app asociada y sensibilidad)">✦ IA</button>`
          : '';

        return `
          <tr>
            <td>
              <div class="item-cell ${isDir ? 'clickable' : ''}" data-open="${isDir ? escapeHtml(item.path) : ''}">
                ${isDir ? folderIcon : fileIcon}
                <div class="item-text">
                  <div class="item-name" title="${escapeHtml(item.path)}">${escapeHtml(item.name)}${sensBadge}</div>
                </div>
              </div>
            </td>
            <td class="size-cell">${formatBytes(item.size)}</td>
            <td>
              <div class="pct-wrap">
                <div class="pct-track"><div class="pct-fill" style="width:${Math.min(100, item.percentOfParent)}%"></div></div>
                <span class="pct-num">${item.percentOfParent}%</span>
              </div>
            </td>
            <td>${escapeHtml(contentInfo)}</td>
            <td>${formatDate(item.mtime)}</td>
            <td>
              <div class="row-actions">
                ${aiBtn}
                <button class="icon-btn" data-reveal="${escapeHtml(item.path)}" title="Mostrar en el Explorador">
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M18 13v6a2 2 0 01-2 2H5a2 2 0 01-2-2V8a2 2 0 012-2h6"/><path d="M15 3h6v6M10 14L21 3"/></svg>
                </button>
                <button class="icon-btn del" data-del-path="${escapeHtml(item.path)}" data-del-name="${escapeHtml(item.name)}" data-del-size="${item.size}" title="Enviar a la Papelera">
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M3 6h18M8 6V4h8v2M19 6l-1 14H6L5 6"/></svg>
                </button>
              </div>
            </td>
          </tr>
        `;
      })
      .join('');

    bindTableActions(tbody);
  }

  function renderTopFiles(files) {
    const tbody = $('topFilesBody');
    if (!files.length) {
      tbody.innerHTML = '<tr><td colspan="5" class="empty-cell">No se encontraron archivos grandes (&gt; 1 MB).</td></tr>';
      return;
    }

    tbody.innerHTML = files
      .map((f) => {
        const meta = CATEGORY_META[f.category] || CATEGORY_META.other;
        return `
          <tr>
            <td>
              <div class="item-text">
                <div class="item-name">${escapeHtml(f.name)}</div>
                <div class="item-subpath" title="${escapeHtml(f.path)}">${escapeHtml(f.path)}</div>
              </div>
            </td>
            <td><span class="cat-badge" style="border-left: 3px solid ${meta.color}">${meta.label}</span></td>
            <td class="size-cell">${formatBytes(f.size)}</td>
            <td>${formatDate(f.mtime)}</td>
            <td>
              <div class="row-actions">
                <button class="icon-btn ai-btn" data-ai-file="${escapeHtml(f.path)}" data-ai-name="${escapeHtml(f.name)}" data-ai-size="${f.size}" title="Consultar con IA qué es este archivo y si es seguro borrarlo">✦</button>
                <button class="icon-btn" data-reveal="${escapeHtml(f.path)}" title="Mostrar en el Explorador">
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M18 13v6a2 2 0 01-2 2H5a2 2 0 01-2-2V8a2 2 0 012-2h6"/><path d="M15 3h6v6M10 14L21 3"/></svg>
                </button>
                <button class="icon-btn del" data-del-path="${escapeHtml(f.path)}" data-del-name="${escapeHtml(f.name)}" data-del-size="${f.size}" title="Enviar a la Papelera">
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M3 6h18M8 6V4h8v2M19 6l-1 14H6L5 6"/></svg>
                </button>
              </div>
            </td>
          </tr>
        `;
      })
      .join('');

    bindTableActions(tbody);
  }

  async function runGlobalSearch() {
    if (!currentSummary) return;
    const query = $('globalSearchInput').value;
    const minSizeBytes = Number($('globalMinSize').value) || 0;
    const categoryFilter = $('globalCategory').value;

    try {
      const results = await window.sospc.searchFiles({ query, minSizeBytes, categoryFilter });
      const tbody = $('searchBody');
      if (!results.length) {
        tbody.innerHTML = '<tr><td colspan="4" class="empty-cell">Sin coincidencias con los filtros actuales.</td></tr>';
        return;
      }

      tbody.innerHTML = results
        .map((f) => {
          const meta = CATEGORY_META[f.category] || CATEGORY_META.other;
          return `
            <tr>
              <td>
                <div class="item-text">
                  <div class="item-name">${escapeHtml(f.name)}</div>
                  <div class="item-subpath" title="${escapeHtml(f.path)}">${escapeHtml(f.path)}</div>
                </div>
              </td>
              <td><span class="cat-badge" style="border-left: 3px solid ${meta.color}">${meta.label}</span></td>
              <td class="size-cell">${formatBytes(f.size)}</td>
              <td>
                <div class="row-actions">
                  <button class="icon-btn ai-btn" data-ai-file="${escapeHtml(f.path)}" data-ai-name="${escapeHtml(f.name)}" data-ai-size="${f.size}" title="Consultar con IA qué es este archivo y si es seguro borrarlo">✦</button>
                  <button class="icon-btn" data-reveal="${escapeHtml(f.path)}" title="Mostrar en el Explorador">
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M18 13v6a2 2 0 01-2 2H5a2 2 0 01-2-2V8a2 2 0 012-2h6"/><path d="M15 3h6v6M10 14L21 3"/></svg>
                  </button>
                  <button class="icon-btn del" data-del-path="${escapeHtml(f.path)}" data-del-name="${escapeHtml(f.name)}" data-del-size="${f.size}" title="Enviar a la Papelera">
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M3 6h18M8 6V4h8v2M19 6l-1 14H6L5 6"/></svg>
                  </button>
                </div>
              </td>
            </tr>
          `;
        })
        .join('');

      bindTableActions(tbody);
    } catch (err) {
      showToast('Error al buscar archivos', 'error');
    }
  }

  function bindTableActions(container) {
    container.querySelectorAll('[data-open]').forEach((el) => {
      if (!el.dataset.open) return;
      el.addEventListener('click', () => openFolder(el.dataset.open));
    });

    container.querySelectorAll('[data-ai-folder]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        analyzeFolderInDrawer(btn.dataset.aiFolder);
      });
    });

    container.querySelectorAll('[data-ai-file]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        analyzeFileInDrawer({
          path: btn.dataset.aiFile,
          name: btn.dataset.aiName,
          size: Number(btn.dataset.aiSize) || 0
        });
      });
    });

    container.querySelectorAll('[data-reveal]').forEach((btn) => {
      btn.addEventListener('click', () => window.sospc.revealInExplorer(btn.dataset.reveal));
    });

    container.querySelectorAll('[data-del-path]').forEach((btn) => {
      btn.addEventListener('click', () => {
        promptSafeDelete({
          path: btn.dataset.delPath,
          name: btn.dataset.delName,
          size: Number(btn.dataset.delSize) || 0
        });
      });
    });
  }

  async function analyzeFileInDrawer(fileInfo) {
    if (!fileInfo?.path) return;
    const drawer = $('diskAiDrawer');
    const body = $('diskAiInspector');
    drawer.classList.remove('hidden');

    body.innerHTML = `
      <div class="ai-loading">
        <span class="spinner"></span>
        <div>
          <strong style="color:#F8FAFC">Analizando archivo con IA...</strong>
          <p class="mono" style="font-size:11px;margin-top:4px;color:#94A3B8;word-break:break-all">${escapeHtml(fileInfo.path)}</p>
        </div>
      </div>
    `;

    try {
      const ext = fileInfo.name.includes('.') ? '.' + fileInfo.name.split('.').pop().toLowerCase() : '';
      const payload = {
        path: fileInfo.path,
        name: fileInfo.name,
        size: fileInfo.size,
        fileCount: 1,
        dirCount: 0,
        topExtensions: ext ? [{ ext, count: 1, size: fileInfo.size }] : [],
        sampleFiles: [fileInfo.name],
        sensitiveLevel: 'none',
        sensitiveReasons: []
      };
      const cacheKey = `file|${fileInfo.path.toLowerCase()}|${fileInfo.size}`;
      let res = folderAiCache.get(cacheKey);
      if (!res) {
        res = await window.sospc.analyzeFolderWithAI(payload);
        folderAiCache.set(cacheKey, res);
      }
      renderFolderAiDrawer(payload, res);
    } catch (err) {
      body.innerHTML = `<div class="ai-inspector-empty"><h3>Error al analizar archivo</h3><p>${escapeHtml(err.message || String(err))}</p></div>`;
    }
  }

  async function analyzeFolderInDrawer(folderPath) {
    if (!folderPath) return;
    const drawer = $('diskAiDrawer');
    const body = $('diskAiInspector');
    drawer.classList.remove('hidden');

    body.innerHTML = `
      <div class="ai-loading">
        <span class="spinner"></span>
        <div>
          <strong style="color:#F8FAFC">Analizando carpeta con IA...</strong>
          <p class="mono" style="font-size:11px;margin-top:4px;color:#94A3B8;word-break:break-all">${escapeHtml(folderPath)}</p>
        </div>
      </div>
    `;

    try {
      const inspectData = await window.sospc.inspectFolder(folderPath);
      if (!inspectData) {
        body.innerHTML = `<div class="ai-inspector-empty"><h3>Carpeta no encontrada</h3><p>Vuelve a escanear la unidad para inspeccionar esta ruta.</p></div>`;
        return;
      }

      const cacheKey = `${inspectData.path.toLowerCase()}|${inspectData.size}`;
      let res = folderAiCache.get(cacheKey);
      if (!res) {
        res = await window.sospc.analyzeFolderWithAI(inspectData);
        folderAiCache.set(cacheKey, res);
      }

      renderFolderAiDrawer(inspectData, res);
    } catch (err) {
      body.innerHTML = `<div class="ai-inspector-empty"><h3>Error al analizar carpeta</h3><p>${escapeHtml(err.message || String(err))}</p></div>`;
    }
  }

  function renderFolderAiDrawer(info, res) {
    const body = $('diskAiInspector');
    const catLabels = {
      sistema: { text: 'Sistema Windows', cls: 'esencial' },
      app: { text: 'Aplicación / Juego', cls: 'seguro' },
      personal: { text: 'Contenido Personal', cls: 'opcional' },
      limpiable: { text: 'Limpiable / Caché', cls: 'seguro' },
      revisar: { text: 'Revisar', cls: 'opcional' }
    };
    const catMeta = catLabels[res.category] || catLabels.revisar;

    const sensLabel = res.sensitivity === 'alta'
      ? '🔒 Sensibilidad ALTA — Respaldar antes de tocar'
      : res.sensitivity === 'media'
        ? '📁 Sensibilidad MEDIA — Verificar contenido personal'
        : '✓ Sensibilidad BAJA — Contenido técnico / no personal';

    const cleanLabel = res.canClean === 'si'
      ? 'Sí (seguro de limpiar)'
      : res.canClean === 'parcial'
        ? 'Parcial (revisar subcarpetas / desinstalar app)'
        : 'No eliminar manualmente';

    const recClass = res.sensitivity === 'alta' ? 'warn' : res.canClean === 'no' ? 'danger' : '';

    const chips = [
      `${formatBytes(info.size)}`,
      `${(info.fileCount || 0).toLocaleString('es-CL')} arch.`,
      `${(info.dirCount || 0).toLocaleString('es-CL')} carp.`
    ];
    if (info.docCount > 0) chips.push(`📄 ${info.docCount} docs`);
    if (info.imgCount > 0) chips.push(`🖼 ${info.imgCount} fotos`);
    if (info.vidCount > 0) chips.push(`🎬 ${info.vidCount} videos`);
    if (info.secretCount > 0) chips.push(`🔑 ${info.secretCount} claves/respaldos`);

    const extsHtml = (info.topExtensions || [])
      .slice(0, 5)
      .map((e) => `<span class="folder-meta-chip">.${escapeHtml(e.ext)} (${formatBytes(e.size)})</span>`)
      .join('');

    body.innerHTML = `
      <div class="ai-result-head">
        <div style="min-width:0">
          <div class="ai-result-title" style="word-break:break-word">${escapeHtml(info.name)}</div>
          <div class="ai-result-sub mono" style="word-break:break-all;font-size:10.5px">${escapeHtml(info.path)}</div>
        </div>
        <span class="verdict-badge ${catMeta.cls}">${catMeta.text}</span>
      </div>

      <div class="folder-meta-chips">
        ${chips.map((c) => `<span class="folder-meta-chip">${escapeHtml(c)}</span>`).join('')}
      </div>

      <div class="folder-sens-alert ${escapeHtml(res.sensitivity || 'baja')}">
        <strong>${sensLabel}</strong><br/>
        <span>${escapeHtml(res.sensitivityNote || '')}</span>
      </div>

      <div class="ai-section">
        <div class="ai-section-label">Tipo de contenido</div>
        <p>${escapeHtml(res.contentType)}</p>
      </div>

      <div class="ai-section">
        <div class="ai-section-label">Aplicación / Componente asociado</div>
        <p><strong>${escapeHtml(res.associatedApps)}</strong></p>
      </div>

      <div class="ai-section">
        <div class="ai-section-label">Diagnóstico técnico</div>
        <p>${escapeHtml(res.summary)}</p>
      </div>

      ${extsHtml ? `<div class="ai-section"><div class="ai-section-label">Extensiones más pesadas</div><div class="folder-meta-chips">${extsHtml}</div></div>` : ''}

      <div class="ai-rec-box ${recClass}">
        <div class="ai-section-label">¿Se puede limpiar? — ${cleanLabel}</div>
        <p style="font-size:12px;color:#F8FAFC;margin-top:3px">${escapeHtml(res.recommendationText)}</p>
      </div>

      <div class="ai-inspector-actions">
        <button class="btn btn-secondary btn-sm" id="btnDrawerOpenDir">Entrar a carpeta</button>
        <button class="btn btn-ghost btn-sm" id="btnDrawerReveal">Ver en Explorador</button>
      </div>

      <div class="ai-source-tag">
        <span>${escapeHtml(res.source || 'IA Gratis')}</span>
        <span>${res.fallbackReason ? 'Modo respaldo' : 'En vivo'}</span>
      </div>
    `;

    const openBtn = $('btnDrawerOpenDir');
    if (openBtn) {
      openBtn.addEventListener('click', () => openFolder(info.path));
    }
    const revBtn = $('btnDrawerReveal');
    if (revBtn) {
      revBtn.addEventListener('click', () => window.sospc.revealInExplorer(info.path));
    }
  }

  $('btnCloseDiskAiDrawer').addEventListener('click', () => {
    $('diskAiDrawer').classList.add('hidden');
  });

  $('btnAnalyzeCurrentFolder').addEventListener('click', () => {
    if (currentFolderData && currentFolderData.path) {
      analyzeFolderInDrawer(currentFolderData.path);
    }
  });

  $('btnToggleSensitiveOnly').addEventListener('click', () => {
    sensitiveOnlyFilter = !sensitiveOnlyFilter;
    $('btnToggleSensitiveOnly').classList.toggle('active', sensitiveOnlyFilter);
    if (currentFolderData) renderExplorer(currentFolderData);
  });

  async function openFolder(folderPath) {
    try {
      const data = await window.sospc.getFolderChildren(folderPath);
      if (data) {
        currentFolderData = data;
        $('folderFilterInput').value = '';
        renderExplorer(data);
      }
    } catch {
      showToast('No se pudo abrir la carpeta en los resultados.', 'error');
    }
  }

  $('btnUpFolder').addEventListener('click', () => {
    if (currentFolderData && currentFolderData.parentPath) {
      openFolder(currentFolderData.parentPath);
    }
  });

  $('folderFilterInput').addEventListener('input', () => {
    if (currentFolderData) renderExplorer(currentFolderData);
  });

  $('btnRunSearch').addEventListener('click', runGlobalSearch);
  $('globalSearchInput').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') runGlobalSearch();
  });

  // Safe Delete Flow
  async function promptSafeDelete(item) {
    const safety = await window.sospc.checkPathSafety(item.path);
    if (!safety.safe) {
      showToast(safety.reason, 'error');
      return;
    }
    pendingDeleteItem = item;
    $('delName').textContent = item.name;
    $('delSize').textContent = formatBytes(item.size);
    $('delPath').textContent = item.path;
    $('deleteModal').classList.remove('hidden');
  }

  $('btnCancelDelete').addEventListener('click', () => {
    pendingDeleteItem = null;
    $('deleteModal').classList.add('hidden');
  });

  $('btnConfirmDelete').addEventListener('click', async () => {
    if (!pendingDeleteItem) return;
    const target = pendingDeleteItem;
    $('btnConfirmDelete').disabled = true;
    try {
      const res = await window.sospc.trashItem(target.path);
      $('deleteModal').classList.add('hidden');
      pendingDeleteItem = null;
      showToast(`Enviado a la Papelera: ${target.name} (${formatBytes(target.size)})`, 'success');

      if (res.updated && res.updated.summary) {
        currentSummary = res.updated.summary;
        renderSummary(currentSummary);
        renderTopFiles(currentSummary.topFiles || []);
      }
      if (currentFolderData) {
        await openFolder(currentFolderData.path);
      }
      if ($('tab-search').classList.contains('active')) {
        await runGlobalSearch();
      }
      loadDrives();
    } catch (err) {
      showToast(err.message || 'No se pudo enviar a la Papelera (puede estar en uso).', 'error');
    } finally {
      $('btnConfirmDelete').disabled = false;
    }
  });

  // Export Report
  $('btnExportReport').addEventListener('click', async () => {
    if (!currentSummary) return;
    try {
      const rootFolders = (currentSummary.rootChildren?.items || []).filter((i) => i.type === 'dir');
      const res = await window.sospc.exportHtmlReport({
        rootPath: currentSummary.rootPath,
        totalBytes: currentSummary.totalBytes,
        filesScanned: currentSummary.filesScanned,
        dirsScanned: currentSummary.dirsScanned,
        elapsedMs: currentSummary.elapsedMs,
        categories: currentSummary.categories,
        topFolders: rootFolders,
        topFiles: currentSummary.topFiles || []
      });
      if (res.saved) {
        showToast('Reporte HTML exportado con marca SOSPC.cl', 'success');
      }
    } catch {
      showToast('Error al exportar el reporte.', 'error');
    }
  });

  // ===== PROCESSES + AI =====
  let processesList = [];
  const procAiResults = new Map(); // key -> AI result
  let selectedProcKey = null;

  // ===== INSTALLED APPS + AI =====
  let appsList = [];
  const appAiResults = new Map(); // key -> AI result
  let selectedAppKey = null;

  // Generic action confirm callback
  let pendingActionConfirm = null;

  const VERDICT_LABELS = {
    esencial: 'Esencial',
    seguro: 'Seguro',
    opcional: 'Opcional',
    sospechoso: 'Sospechoso'
  };

  function renderVerdictBadge(res) {
    if (!res) return '<span class="verdict-pending">—</span>';
    const v = res.verdict || 'opcional';
    return `<span class="verdict-badge verdict-${v}">${VERDICT_LABELS[v] || v}</span>`;
  }

  function openActionConfirm({ title, sub, target, detail, btnText, onConfirm }) {
    $('actionModalTitle').textContent = title;
    $('actionModalSub').textContent = sub;
    $('actionModalTarget').textContent = target;
    $('actionModalDetail').textContent = detail;
    $('btnConfirmAction').textContent = btnText || 'Confirmar';
    pendingActionConfirm = onConfirm;
    $('actionModal').classList.remove('hidden');
  }

  $('btnCancelAction').addEventListener('click', () => {
    pendingActionConfirm = null;
    $('actionModal').classList.add('hidden');
  });

  $('btnConfirmAction').addEventListener('click', async () => {
    if (!pendingActionConfirm) return;
    const fn = pendingActionConfirm;
    $('btnConfirmAction').disabled = true;
    try {
      await fn();
      $('actionModal').classList.add('hidden');
      pendingActionConfirm = null;
    } finally {
      $('btnConfirmAction').disabled = false;
    }
  });

  // ---- Processes Logic ----
  async function loadProcesses() {
    $('processesBody').innerHTML = '<tr><td colspan="5" class="empty-cell">Leyendo procesos activos de Windows...</td></tr>';
    try {
      processesList = await window.sospc.getProcesses();
      renderProcesses();
    } catch (err) {
      $('processesBody').innerHTML = '<tr><td colspan="5" class="empty-cell">Error al obtener procesos.</td></tr>';
      showToast('No se pudieron cargar los procesos.', 'error');
    }
  }

  function getFilteredProcesses() {
    const q = ($('procSearchInput').value || '').trim().toLowerCase();
    const sortBy = $('procSortSelect').value;
    const hideCrit = $('procHideCritical').checked;

    const filtered = processesList.filter((p) => {
      if (hideCrit && p.isCritical) return false;
      if (!q) return true;
      return (
        (p.name || '').toLowerCase().includes(q) ||
        (p.description || '').toLowerCase().includes(q) ||
        (p.company || '').toLowerCase().includes(q) ||
        (p.path || '').toLowerCase().includes(q)
      );
    });

    filtered.sort((a, b) => {
      if (sortBy === 'ram') return (b.ramBytes || 0) - (a.ramBytes || 0);
      if (sortBy === 'cpu') return (b.cpuSeconds || 0) - (a.cpuSeconds || 0);
      if (sortBy === 'pid') return (a.pid || 0) - (b.pid || 0);
      return (a.name || '').localeCompare(b.name || '');
    });
    return filtered;
  }

  function updateProcKpis() {
    const totalRam = processesList.reduce((acc, p) => acc + (p.ramBytes || 0), 0);
    let flagged = 0;
    for (const r of procAiResults.values()) {
      if (r.verdict === 'opcional' || r.verdict === 'sospechoso') flagged++;
    }
    $('procKpiCount').textContent = processesList.length.toLocaleString('es-CL');
    $('procKpiRam').textContent = formatBytes(totalRam);
    $('procKpiAnalyzed').textContent = procAiResults.size.toLocaleString('es-CL');
    $('procKpiFlagged').textContent = flagged.toLocaleString('es-CL');
  }

  function renderProcesses() {
    updateProcKpis();
    const list = getFilteredProcesses();
    const tbody = $('processesBody');

    if (!list.length) {
      tbody.innerHTML = '<tr><td colspan="5" class="empty-cell">No hay procesos que coincidan con el filtro.</td></tr>';
      return;
    }

    tbody.innerHTML = list
      .slice(0, 250)
      .map((p) => {
        const key = `${p.pid}`;
        const aiKey = (p.name || '').toLowerCase();
        const aiRes = procAiResults.get(aiKey);
        const isSel = selectedProcKey === key;
        const sub = p.description || p.company || p.path || 'Proceso de Windows';
        return `
          <tr class="${isSel ? 'row-selected' : ''}" data-proc-pid="${p.pid}">
            <td>
              <div class="item-text">
                <div class="item-name">
                  ${escapeHtml(p.exeName || p.name)}
                  ${p.isCritical ? '<span class="crit-tag">SISTEMA</span>' : ''}
                </div>
                <div class="item-subpath" title="${escapeHtml(p.path || sub)}">${escapeHtml(sub)}</div>
              </div>
            </td>
            <td class="mono">${p.pid}</td>
            <td class="size-cell">${formatBytes(p.ramBytes)}</td>
            <td>${renderVerdictBadge(aiRes)}</td>
            <td>
              <div class="row-actions">
                <button class="icon-btn ai-btn" data-ai-proc="${p.pid}" title="Analizar con IA gratuita">✦ IA</button>
                ${p.path ? `<button class="icon-btn" data-reveal="${escapeHtml(p.path)}" title="Abrir ubicación"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M18 13v6a2 2 0 01-2 2H5a2 2 0 01-2-2V8a2 2 0 012-2h6"/><path d="M15 3h6v6M10 14L21 3"/></svg></button>` : ''}
                <button class="icon-btn del ${p.isCritical ? 'locked' : ''}" data-kill-proc="${p.pid}" ${p.isCritical ? 'disabled title="Proceso crítico protegido"' : 'title="Finalizar proceso"'}>
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M18 6L6 18M6 6l12 12"/></svg>
                </button>
              </div>
            </td>
          </tr>
        `;
      })
      .join('');

    tbody.querySelectorAll('[data-reveal]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        window.sospc.revealInExplorer(btn.dataset.reveal);
      });
    });

    tbody.querySelectorAll('[data-ai-proc]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const proc = processesList.find((x) => x.pid === Number(btn.dataset.aiProc));
        if (proc) analyzeSingleProcess(proc);
      });
    });

    tbody.querySelectorAll('[data-kill-proc]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const proc = processesList.find((x) => x.pid === Number(btn.dataset.killProc));
        if (proc) promptKillProcess(proc);
      });
    });
  }

  async function analyzeSingleProcess(proc) {
    selectedProcKey = `${proc.pid}`;
    renderProcesses();
    const panel = $('procAiInspector');
    panel.innerHTML = `
      <div class="ai-loading">
        <span class="spinner"></span>
        <div>
          <strong style="color:#F8FAFC">Analizando ${escapeHtml(proc.exeName)}...</strong>
          <p style="font-size:12px;margin-top:4px;color:#94A3B8">Consultando motor de IA gratuito</p>
        </div>
      </div>
    `;

    try {
      const res = await window.sospc.analyzeProcessWithAI(proc);
      procAiResults.set((proc.name || '').toLowerCase(), res);
      renderProcesses();
      renderProcessAiPanel(proc, res);
    } catch (err) {
      panel.innerHTML = `<div class="ai-inspector-empty"><h3>Error al analizar</h3><p>${escapeHtml(err.message)}</p></div>`;
    }
  }

  function renderProcessAiPanel(proc, res) {
    const recClass = res.verdict === 'sospechoso' ? 'danger' : res.verdict === 'opcional' ? 'warn' : '';
    const panel = $('procAiInspector');
    panel.innerHTML = `
      <div class="ai-result-head">
        <div>
          <div class="ai-result-title">${escapeHtml(proc.exeName || proc.name)}</div>
          <div class="ai-result-sub">PID ${proc.pid} • ${formatBytes(proc.ramBytes)} RAM</div>
        </div>
        ${renderVerdictBadge(res)}
      </div>

      <div class="ai-section">
        <div class="ai-section-label">Qué es</div>
        <p>${escapeHtml(res.summary)}</p>
      </div>

      <div class="ai-section">
        <div class="ai-section-label">Qué está haciendo en el PC</div>
        <p>${escapeHtml(res.whatItDoes)}</p>
      </div>

      <div class="ai-section">
        <div class="ai-section-label">Software asociado</div>
        <p><strong>${escapeHtml(res.associatedSoftware)}</strong></p>
      </div>

      <div class="ai-rec-box ${recClass}">
        <div class="ai-section-label">Recomendación SOSPC (${escapeHtml(res.recommendation)})</div>
        <p style="font-size:12.5px;color:#F8FAFC">${escapeHtml(res.recommendationText)}</p>
      </div>

      <div class="ai-inspector-actions">
        ${!proc.isCritical ? `<button class="btn btn-danger-outline btn-sm" id="btnPanelKillProc">Finalizar proceso (${proc.pid})</button>` : ''}
        <button class="btn btn-cyan btn-sm" id="btnPanelJumpApps">Buscar "${escapeHtml(res.associatedSoftware)}" en Apps Instaladas</button>
        ${proc.path ? `<button class="btn btn-secondary btn-sm" id="btnPanelRevealProc">Abrir ubicación del .exe</button>` : ''}
      </div>

      <div class="ai-source-tag">
        <span>${escapeHtml(res.source || 'IA Gratis')}</span>
        <span>Riesgo: ${escapeHtml(res.riskLevel || 'bajo')}</span>
      </div>
    `;

    const killBtn = $('btnPanelKillProc');
    if (killBtn) killBtn.addEventListener('click', () => promptKillProcess(proc));
    const revBtn = $('btnPanelRevealProc');
    if (revBtn) revBtn.addEventListener('click', () => window.sospc.revealInExplorer(proc.path));
    const jumpBtn = $('btnPanelJumpApps');
    if (jumpBtn) {
      jumpBtn.addEventListener('click', () => {
        const keyword = (res.associatedSoftware || proc.company || proc.name || '').split(' ')[0];
        document.querySelector('.nav-item[data-view="apps"]').click();
        $('appsSearchInput').value = keyword;
        setTimeout(() => renderInstalledApps(), 250);
      });
    }
  }

  function promptKillProcess(proc) {
    openActionConfirm({
      title: 'Finalizar Proceso',
      sub: 'El proceso se cerrará inmediatamente (trabajo no guardado en esa app puede perderse)',
      target: `${proc.exeName || proc.name} (PID ${proc.pid})`,
      detail: proc.path || proc.description || 'Sin ruta disponible',
      btnText: 'Finalizar Proceso',
      onConfirm: async () => {
        try {
          await window.sospc.killProcess(proc.pid, proc.name);
          showToast(`Proceso finalizado: ${proc.exeName} (PID ${proc.pid})`, 'success');
          await loadProcesses();
        } catch (err) {
          showToast(err.message || 'No se pudo finalizar el proceso.', 'error');
        }
      }
    });
  }

  $('btnRefreshProcs').addEventListener('click', loadProcesses);
  $('procSearchInput').addEventListener('input', renderProcesses);
  $('procSortSelect').addEventListener('change', renderProcesses);
  $('procHideCritical').addEventListener('change', renderProcesses);

  $('btnBatchAnalyzeProcs').addEventListener('click', async () => {
    const candidates = getFilteredProcesses()
      .filter((p) => !p.isCritical && !procAiResults.has((p.name || '').toLowerCase()));
    // Deduplicate by process name
    const unique = [];
    const seen = new Set();
    for (const p of candidates) {
      const k = (p.name || '').toLowerCase();
      if (!seen.has(k)) {
        seen.add(k);
        unique.push(p);
      }
      if (unique.length >= 5) break;
    }
    if (!unique.length) {
      showToast('Los procesos principales visibles ya fueron analizados.', 'info');
      return;
    }
    const btn = $('btnBatchAnalyzeProcs');
    btn.disabled = true;
    btn.textContent = 'Analizando Top 5...';
    for (const proc of unique) {
      await analyzeSingleProcess(proc);
    }
    btn.disabled = false;
    btn.textContent = '✦ Analizar Top 5 con IA';
    showToast(`Análisis completado para ${unique.length} procesos.`, 'success');
  });

  // ---- Installed Apps Logic ----
  async function loadInstalledApps() {
    $('appsBody').innerHTML = '<tr><td colspan="5" class="empty-cell">Leyendo registro de aplicaciones instaladas...</td></tr>';
    try {
      appsList = await window.sospc.getInstalledApps();
      renderInstalledApps();
    } catch {
      $('appsBody').innerHTML = '<tr><td colspan="5" class="empty-cell">Error al listar aplicaciones.</td></tr>';
      showToast('No se pudieron leer las aplicaciones instaladas.', 'error');
    }
  }

  function getFilteredApps() {
    const q = ($('appsSearchInput').value || '').trim().toLowerCase();
    const sortBy = $('appsSortSelect').value;

    const filtered = appsList.filter((a) => {
      if (!q) return true;
      return (
        (a.name || '').toLowerCase().includes(q) ||
        (a.publisher || '').toLowerCase().includes(q) ||
        (a.version || '').toLowerCase().includes(q)
      );
    });

    filtered.sort((a, b) => {
      if (sortBy === 'size') return (b.sizeBytes || 0) - (a.sizeBytes || 0);
      if (sortBy === 'publisher') return (a.publisher || '').localeCompare(b.publisher || '');
      if (sortBy === 'date') return (b.installDate || '').localeCompare(a.installDate || '');
      return (a.name || '').localeCompare(b.name || '');
    });
    return filtered;
  }

  function updateAppsKpis() {
    const totalSize = appsList.reduce((acc, a) => acc + (a.sizeBytes || 0), 0);
    let flagged = 0;
    for (const r of appAiResults.values()) {
      if (r.verdict === 'opcional' || r.verdict === 'sospechoso') flagged++;
    }
    $('appsKpiCount').textContent = appsList.length.toLocaleString('es-CL');
    $('appsKpiSize').textContent = formatBytes(totalSize);
    $('appsKpiAnalyzed').textContent = appAiResults.size.toLocaleString('es-CL');
    $('appsKpiFlagged').textContent = flagged.toLocaleString('es-CL');
  }

  function renderInstalledApps() {
    updateAppsKpis();
    const list = getFilteredApps();
    const tbody = $('appsBody');

    if (!list.length) {
      tbody.innerHTML = '<tr><td colspan="5" class="empty-cell">No se encontraron aplicaciones con ese filtro.</td></tr>';
      return;
    }

    tbody.innerHTML = list
      .map((a) => {
        const aiKey = (a.name || '').toLowerCase();
        const aiRes = appAiResults.get(aiKey);
        const isSel = selectedAppKey === a.id;
        return `
          <tr class="${isSel ? 'row-selected' : ''}">
            <td>
              <div class="item-text">
                <div class="item-name" title="${escapeHtml(a.name)}">${escapeHtml(a.name)}</div>
                <div class="item-subpath">${escapeHtml(a.publisher)} • ${escapeHtml(a.scope)}</div>
              </div>
            </td>
            <td class="mono">${escapeHtml(a.version || '—')}</td>
            <td class="size-cell">${a.sizeBytes > 0 ? formatBytes(a.sizeBytes) : '—'}</td>
            <td>${renderVerdictBadge(aiRes)}</td>
            <td>
              <div class="row-actions">
                <button class="icon-btn ai-btn" data-ai-app="${a.id}" title="Analizar con IA gratuita">✦ IA</button>
                <button class="icon-btn del ${!a.hasUninstaller ? 'locked' : ''}" data-uninst-app="${a.id}" ${!a.hasUninstaller ? 'disabled title="Sin desinstalador estándar"' : 'title="Desinstalar programa"'}>
                  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M3 6h18M8 6V4h8v2M19 6l-1 14H6L5 6"/></svg>
                </button>
              </div>
            </td>
          </tr>
        `;
      })
      .join('');

    tbody.querySelectorAll('[data-ai-app]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const appItem = appsList.find((x) => x.id === btn.dataset.aiApp);
        if (appItem) analyzeSingleApp(appItem);
      });
    });

    tbody.querySelectorAll('[data-uninst-app]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const appItem = appsList.find((x) => x.id === btn.dataset.uninstApp);
        if (appItem) promptUninstallApp(appItem);
      });
    });
  }

  async function analyzeSingleApp(appItem) {
    selectedAppKey = appItem.id;
    renderInstalledApps();
    const panel = $('appAiInspector');
    panel.innerHTML = `
      <div class="ai-loading">
        <span class="spinner"></span>
        <div>
          <strong style="color:#F8FAFC">Analizando ${escapeHtml(appItem.name)}...</strong>
          <p style="font-size:12px;margin-top:4px;color:#94A3B8">Consultando motor de IA gratuito</p>
        </div>
      </div>
    `;

    try {
      const res = await window.sospc.analyzeAppWithAI(appItem);
      appAiResults.set((appItem.name || '').toLowerCase(), res);
      renderInstalledApps();
      renderAppAiPanel(appItem, res);
    } catch (err) {
      panel.innerHTML = `<div class="ai-inspector-empty"><h3>Error al analizar</h3><p>${escapeHtml(err.message)}</p></div>`;
    }
  }

  function renderAppAiPanel(appItem, res) {
    const recClass = res.verdict === 'sospechoso' ? 'danger' : res.verdict === 'opcional' ? 'warn' : '';
    const panel = $('appAiInspector');
    panel.innerHTML = `
      <div class="ai-result-head">
        <div>
          <div class="ai-result-title">${escapeHtml(appItem.name)}</div>
          <div class="ai-result-sub">${escapeHtml(appItem.publisher)} ${appItem.version ? '• v' + escapeHtml(appItem.version) : ''}</div>
        </div>
        ${renderVerdictBadge(res)}
      </div>

      <div class="ai-section">
        <div class="ai-section-label">Qué es esta aplicación</div>
        <p>${escapeHtml(res.summary)}</p>
      </div>

      <div class="ai-section">
        <div class="ai-section-label">Utilidad e impacto en el PC</div>
        <p>${escapeHtml(res.whatItDoes)}</p>
      </div>

      <div class="ai-rec-box ${recClass}">
        <div class="ai-section-label">Recomendación SOSPC (${escapeHtml(res.recommendation)})</div>
        <p style="font-size:12.5px;color:#F8FAFC">${escapeHtml(res.recommendationText)}</p>
      </div>

      <div class="ai-inspector-actions">
        ${appItem.hasUninstaller ? `<button class="btn btn-danger-outline btn-sm" id="btnPanelUninstall">Desinstalar aplicación</button>` : ''}
        ${appItem.installLocation ? `<button class="btn btn-secondary btn-sm" id="btnPanelOpenAppDir">Abrir carpeta de instalación</button>` : ''}
      </div>

      <div class="ai-source-tag">
        <span>${escapeHtml(res.source || 'IA Gratis')}</span>
        <span>Riesgo: ${escapeHtml(res.riskLevel || 'bajo')}</span>
      </div>
    `;

    const unBtn = $('btnPanelUninstall');
    if (unBtn) unBtn.addEventListener('click', () => promptUninstallApp(appItem));
    const dirBtn = $('btnPanelOpenAppDir');
    if (dirBtn) dirBtn.addEventListener('click', () => window.sospc.revealInExplorer(appItem.installLocation));
  }

  function promptUninstallApp(appItem) {
    openActionConfirm({
      title: 'Iniciar Desinstalador',
      sub: 'Se abrirá el desinstalador oficial de Windows para este programa',
      target: appItem.name,
      detail: `${appItem.publisher} — ${appItem.uninstallString}`,
      btnText: 'Desinstalar ahora',
      onConfirm: async () => {
        try {
          await window.sospc.uninstallApp(appItem.uninstallString);
          showToast(`Desinstalador iniciado para: ${appItem.name}`, 'info');
        } catch (err) {
          showToast(err.message || 'No se pudo lanzar el desinstalador.', 'error');
        }
      }
    });
  }

  $('btnRefreshApps').addEventListener('click', loadInstalledApps);
  $('appsSearchInput').addEventListener('input', renderInstalledApps);
  $('appsSortSelect').addEventListener('change', renderInstalledApps);

  $('btnBatchAnalyzeApps').addEventListener('click', async () => {
    const candidates = getFilteredApps()
      .filter((a) => !appAiResults.has((a.name || '').toLowerCase()))
      .slice(0, 5);
    if (!candidates.length) {
      showToast('Las primeras aplicaciones visibles ya fueron analizadas.', 'info');
      return;
    }
    const btn = $('btnBatchAnalyzeApps');
    btn.disabled = true;
    btn.textContent = 'Analizando 5 apps...';
    for (const appItem of candidates) {
      await analyzeSingleApp(appItem);
    }
    btn.disabled = false;
    btn.textContent = '✦ Analizar 5 visibles con IA';
    showToast(`Análisis completado para ${candidates.length} aplicaciones.`, 'success');
  });

  // ---- AI Config Modal ----
  const PROVIDER_DEFAULTS = {
    pollinations: { model: 'openai', label: 'IA Gratis: Pollinations', needsKey: false, note: 'Funciona al instante en cualquier PC de cliente con internet, sin registrar cuentas ni llaves.' },
    gemini: { model: 'gemini-2.0-flash', label: 'IA: Gemini Free', needsKey: true, note: 'Obtén tu API Key gratuita en aistudio.google.com/apikey (alta precisión y cuota gratuita diaria).' },
    groq: { model: 'llama-3.3-70b-versatile', label: 'IA: Groq Free', needsKey: true, note: 'Obtén tu API Key gratuita en console.groq.com (respuestas en menos de 1 segundo).' },
    openrouter: { model: 'meta-llama/llama-3.3-70b-instruct:free', label: 'IA: OpenRouter Free', needsKey: true, note: 'Soporta modelos gratuitos terminados en :free desde openrouter.ai.' },
    ollama: { model: 'llama3.2', label: 'IA: Ollama Local', needsKey: false, note: '100% privado y sin internet si Ollama está corriendo en este equipo.' }
  };

  function syncAiConfigFields(provider) {
    const meta = PROVIDER_DEFAULTS[provider] || PROVIDER_DEFAULTS.pollinations;
    $('aiKeyGroup').classList.toggle('hidden', !meta.needsKey);
    $('aiOllamaGroup').classList.toggle('hidden', provider !== 'ollama');
    $('aiProviderNote').textContent = meta.note;
  }

  async function refreshAiBadge() {
    try {
      const cfg = await window.sospc.getAiConfig();
      const meta = PROVIDER_DEFAULTS[cfg.provider] || PROVIDER_DEFAULTS.pollinations;
      $('sidebarAiLabel').textContent = meta.label;
    } catch {}
  }

  $('btnOpenAiConfig').addEventListener('click', async () => {
    const cfg = await window.sospc.getAiConfig();
    $('aiProviderSelect').value = cfg.provider || 'pollinations';
    $('aiModelInput').value = cfg.model || PROVIDER_DEFAULTS[cfg.provider]?.model || 'openai';
    $('aiKeyInput').value = '';
    $('aiKeyInput').placeholder = cfg.hasApiKey ? `Guardada (${cfg.apiKeyMasked}) — deja vacío para mantener` : 'Pega tu API Key gratuita aquí...';
    $('aiOllamaInput').value = cfg.ollamaUrl || 'http://localhost:11434';
    syncAiConfigFields(cfg.provider || 'pollinations');
    $('aiConfigModal').classList.remove('hidden');
  });

  $('aiProviderSelect').addEventListener('change', (e) => {
    const prov = e.target.value;
    $('aiModelInput').value = PROVIDER_DEFAULTS[prov]?.model || '';
    syncAiConfigFields(prov);
  });

  $('btnCloseAiConfig').addEventListener('click', () => $('aiConfigModal').classList.add('hidden'));

  $('btnSaveAiConfig').addEventListener('click', async () => {
    const provider = $('aiProviderSelect').value;
    const model = $('aiModelInput').value.trim() || PROVIDER_DEFAULTS[provider]?.model;
    const apiKey = $('aiKeyInput').value.trim();
    const ollamaUrl = $('aiOllamaInput').value.trim() || 'http://localhost:11434';

    const payload = { provider, model, ollamaUrl };
    if (apiKey) payload.apiKey = apiKey;

    await window.sospc.saveAiConfig(payload);
    $('aiConfigModal').classList.add('hidden');
    await refreshAiBadge();
    showToast(`Motor de IA actualizado: ${PROVIDER_DEFAULTS[provider]?.label || provider}`, 'success');
  });

  // Init
  loadDrives();
  loadSystemSummary();
  refreshAiBadge();
})();
