(() => {
  const $ = (id) => document.getElementById(id);

  let startupItems = [];
  let startupLoaded = false;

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
      setTimeout(() => el.remove(), 4200);
    }
  }

  function updateKpis() {
    const total = startupItems.length;
    const enabled = startupItems.filter((i) => i.enabled).length;
    const disabled = total - enabled;
    const highImpact = startupItems.filter((i) => i.enabled && i.impact === 'Alto').length;

    if ($('startupKpiTotal')) $('startupKpiTotal').textContent = String(total);
    if ($('startupKpiEnabled')) $('startupKpiEnabled').textContent = String(enabled);
    if ($('startupKpiDisabled')) $('startupKpiDisabled').textContent = String(disabled);
    if ($('startupKpiHigh')) $('startupKpiHigh').textContent = String(highImpact);
  }

  function renderStartupTable() {
    const tbody = $('startupBody');
    if (!tbody) return;
    updateKpis();

    const q = ($('startupSearchInput')?.value || '').trim().toLowerCase();
    const filter = $('startupFilterSelect')?.value || 'all';

    const list = startupItems.filter((item) => {
      if (filter === 'enabled' && !item.enabled) return false;
      if (filter === 'disabled' && item.enabled) return false;
      if (filter === 'high' && item.impact !== 'Alto') return false;
      if (q) {
        const hay = `${item.name} ${item.command} ${item.scopeLabel}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    if (!list.length) {
      tbody.innerHTML =
        '<tr><td colspan="5" class="empty-cell">No se encontraron programas de inicio con ese filtro.</td></tr>';
      return;
    }

    tbody.innerHTML = list
      .map((item) => {
        const impCls =
          item.impact === 'Alto' ? 'crit' : item.impact === 'Medio' ? 'warn' : 'ok';
        const statePill = item.enabled
          ? '<span class="checkup-badge ok">Activo</span>'
          : '<span class="checkup-badge" style="background:rgba(148,163,184,0.14);color:var(--text-muted);">Desactivado</span>';
        const toggleLabel = item.enabled ? 'Desactivar' : 'Reactivar';
        const toggleCls = item.enabled ? 'btn-danger-outline' : 'btn-primary';

        return `
          <tr>
            <td>
              <div style="font-weight:600;color:var(--text-main);font-size:13px;">
                ${escapeHtml(item.name)}
                ${item.critical ? '<span class="disk-tech-tag" style="margin-left:5px;">Sistema</span>' : ''}
              </div>
              <div class="mono" style="font-size:11px;color:var(--text-muted);max-width:420px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;" title="${escapeHtml(item.command)}">
                ${escapeHtml(item.command || item.exePath)}
              </div>
            </td>
            <td style="font-size:11.5px;color:var(--text-body);">${escapeHtml(item.scopeLabel)}</td>
            <td><span class="checkup-badge ${impCls}">${escapeHtml(item.impact)}</span></td>
            <td>${statePill}</td>
            <td>
              <div class="row-actions">
                <button class="btn ${toggleCls} btn-sm" data-st-toggle="${escapeHtml(item.id)}">${toggleLabel}</button>
                <button class="icon-btn ai-btn" data-st-ai="${escapeHtml(item.id)}" title="Analizar con IA si conviene desactivarlo al inicio">IA</button>
                ${
                  item.exePath
                    ? `<button class="icon-btn" data-st-reveal="${escapeHtml(item.exePath)}" title="Abrir ubicación del archivo"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M18 13v6a2 2 0 01-2 2H5a2 2 0 01-2-2V8a2 2 0 012-2h6"/><path d="M15 3h6v6M10 14L21 3"/></svg></button>`
                    : ''
                }
              </div>
            </td>
          </tr>
        `;
      })
      .join('');

    tbody.querySelectorAll('[data-st-toggle]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const item = startupItems.find((x) => x.id === btn.dataset.stToggle);
        if (!item) return;
        btn.disabled = true;
        try {
          const nextState = !item.enabled;
          await window.sospc.toggleStartupItem({
            name: item.name,
            scope: item.scope,
            enabled: nextState
          });
          item.enabled = nextState;
          renderStartupTable();
          toast(
            nextState
              ? `${item.name} reactivado al iniciar Windows.`
              : `${item.name} desactivado del inicio de Windows (reversible).`,
            'success'
          );
        } catch (err) {
          toast(err, 'error');
        } finally {
          btn.disabled = false;
        }
      });
    });

    tbody.querySelectorAll('[data-st-reveal]').forEach((btn) => {
      btn.addEventListener('click', () => {
        window.sospc.revealInExplorer(btn.dataset.stReveal);
      });
    });

    tbody.querySelectorAll('[data-st-ai]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const item = startupItems.find((x) => x.id === btn.dataset.stAi);
        if (!item) return;
        const box = $('startupAiInspector');
        if (box) {
          box.innerHTML = `<div class="ai-loading"><span class="spinner"></span><div><strong style="color:var(--text-main)">Analizando ${escapeHtml(item.name)}...</strong><p style="font-size:12px;margin-top:4px;color:var(--text-muted)">Consultando motor de IA</p></div></div>`;
        }
        try {
          const res = await window.sospc.analyzeProcessWithAI({
            name: item.name,
            path: item.exePath || item.command,
            description: `Elemento de inicio automático de Windows (${item.scopeLabel})`
          });
          if (box) {
            box.innerHTML = `
              <div style="display:flex;flex-direction:column;gap:10px;">
                <div style="display:flex;justify-content:space-between;align-items:center;gap:6px;">
                  <strong style="font-size:14px;color:var(--text-main);">${escapeHtml(item.name)}</strong>
                  <span class="checkup-badge ${res?.verdict === 'seguro' || res?.verdict === 'esencial' ? 'ok' : 'warn'}">${escapeHtml(res?.verdictLabel || res?.verdict || 'Evaluado')}</span>
                </div>
                <p style="font-size:12.5px;color:var(--text-body);line-height:1.5;margin:0;">${escapeHtml(res?.summary || res?.explanation || 'Programa de inicio detectado.')}</p>
                ${
                  res?.recommendation
                    ? `<div class="ai-rec-box"><strong>Recomendación:</strong> ${escapeHtml(res.recommendation)}</div>`
                    : ''
                }
              </div>
            `;
          }
        } catch (err) {
          if (box) {
            box.innerHTML = `<div class="ai-inspector-empty"><p>${escapeHtml(cleanErr(err))}</p></div>`;
          }
        }
      });
    });
  }

  async function loadStartupItems() {
    const tbody = $('startupBody');
    if (tbody) {
      tbody.innerHTML = '<tr><td colspan="5" class="empty-cell">Leyendo programas de inicio de Windows...</td></tr>';
    }
    try {
      startupItems = await window.sospc.getStartupItems();
      startupLoaded = true;
      renderStartupTable();
    } catch (err) {
      if (tbody) {
        tbody.innerHTML = `<tr><td colspan="5" class="empty-cell">${escapeHtml(cleanErr(err))}</td></tr>`;
      }
    }
  }

  $('btnRefreshStartup')?.addEventListener('click', loadStartupItems);
  $('startupSearchInput')?.addEventListener('input', renderStartupTable);
  $('startupFilterSelect')?.addEventListener('change', renderStartupTable);

  document.querySelector('.nav-item[data-view="startup"]')?.addEventListener('click', () => {
    if (!startupLoaded) loadStartupItems();
  });
})();
