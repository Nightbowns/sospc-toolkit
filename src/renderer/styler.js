(() => {
  const $ = (id) => document.getElementById(id);

  function toast(msg, type = 'success') {
    const el = document.createElement('div');
    el.className = `toast ${type}`;
    el.textContent = msg;
    const container = $('toastContainer');
    if (container) {
      container.appendChild(el);
      setTimeout(() => el.remove(), 3800);
    }
  }

  function escapeHtml(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  let allPresets = [];
  let activeCategory = 'all';
  let customImgPath = '';
  let pickedLockImagePath = '';
  let clearLockImageFlag = false;

  function hydrateLockScreenControls(ls) {
    if (!ls) return;
    pickedLockImagePath = '';
    clearLockImageFlag = false;
    if ($('lockImagePathLbl')) {
      $('lockImagePathLbl').textContent = ls.lockImage || 'Por defecto de Windows';
    }
    if ($('lockHideTips')) $('lockHideTips').checked = Boolean(ls.hideTips);
    if ($('lockDisableBlur')) $('lockDisableBlur').checked = Boolean(ls.disableBlur);
    if ($('lockHideLastUser')) $('lockHideLastUser').checked = Boolean(ls.hideLastUser);
    if ($('lockNoticeCaption')) $('lockNoticeCaption').value = ls.noticeCaption || '';
    if ($('lockNoticeText')) $('lockNoticeText').value = ls.noticeText || '';
  }

  function hydrateControls(state) {
    if (!state) return;
    const hex = state.accentHex || '#10B981';
    $('stylerAccentColor').value = hex;
    $('stylerAccentHex').textContent = hex;
    $('stylerAppsLight').checked = Boolean(state.appsLight);
    $('stylerSystemLight').checked = Boolean(state.systemLight);
    $('stylerColorPrevalence').checked = Boolean(state.colorPrevalence);
    $('stylerColorTitlebar').checked = Boolean(state.colorOnTitlebar);
    $('stylerTransparency').checked = Boolean(state.transparency);
    $('stylerTaskbarAlign').value = String(state.taskbarAlign === 0 ? 0 : 1);
    $('stylerShowSeconds').checked = Boolean(state.showSeconds);
    $('stylerClassicMenu').checked = Boolean(state.classicContextMenu);

    if (state.icons) {
      $('stylerIconPC').checked = Boolean(state.icons.thisPC);
      $('stylerIconUser').checked = Boolean(state.icons.userFiles);
      $('stylerIconNet').checked = Boolean(state.icons.network);
      $('stylerIconCP').checked = Boolean(state.icons.controlPanel);
    }

    $('btnStylerRestore').disabled = !state.hasBackup;
    $('stylerBackupStatus').textContent = state.hasBackup
      ? 'Respaldo original guardado — vuelve al estado inicial en 1 clic.'
      : 'Se guardará un respaldo automático antes del primer cambio.';
  }

  async function loadStylerView() {
    try {
      const [presets, state, lockState] = await Promise.all([
        window.sospc.stylerGetPresets(),
        window.sospc.stylerGetState(),
        window.sospc.stylerGetLockScreen().catch(() => null)
      ]);
      allPresets = presets || [];
      renderPresets();
      hydrateControls(state);
      hydrateLockScreenControls(lockState);
    } catch {
      toast('No se pudo leer la configuración actual de Windows.', 'error');
    }
  }

  function renderPresets() {
    const grid = $('stylerThemesGrid');
    const list = allPresets.filter((t) => activeCategory === 'all' || t.category === activeCategory);

    if (!list.length) {
      grid.innerHTML = `<div class="empty-state" style="grid-column:1/-1;padding:28px;"><h2>Aún no has creado temas propios</h2><p>Haz clic en <strong>+ Crear Nuevo Tema</strong> arriba para diseñar tu primer tema personalizado.</p></div>`;
      return;
    }

    grid.innerHTML = list
      .map((t) => `
        <div class="theme-card">
          <div class="theme-preview" style="background: ${t.previewBg}">
            <div class="theme-mini-win ${t.appsLight ? 'light' : 'dark'}" style="border-top: 3px solid ${t.accentHex}">
              <div style="height:5px;width:60%;border-radius:3px;background:${t.accentHex};opacity:0.9"></div>
              <div style="height:4px;width:85%;border-radius:2px;background:${t.appsLight ? '#94A3B8' : '#475569'}"></div>
            </div>
            <div class="theme-mini-bar ${t.taskbarAlign === 0 ? 'left' : 'center'}" style="${t.colorPrevalence ? `background:${t.accentHex}CC` : ''}">
              <span class="theme-mini-dot"></span>
              <span class="theme-mini-dot"></span>
              <span class="theme-mini-dot"></span>
            </div>
          </div>
          <div class="theme-card-body">
            <div class="theme-card-head">
              <strong>${t.isCustom ? '⭐ ' : ''}${escapeHtml(t.name)}</strong>
              <span class="theme-accent-dot" style="background:${t.accentHex}"></span>
            </div>
            <div class="theme-tagline">${escapeHtml(t.tagline)}</div>
            <div style="display:flex;gap:6px;margin-top:4px;">
              <button class="btn btn-primary btn-sm" data-apply-preset="${escapeHtml(t.id)}" style="flex:1;justify-content:center;">
                Aplicar Tema
              </button>
              ${t.isCustom ? `<button class="btn btn-danger-outline btn-sm" data-del-theme="${escapeHtml(t.id)}" title="Eliminar tema personalizado">🗑</button>` : ''}
            </div>
          </div>
        </div>
      `)
      .join('');

    grid.querySelectorAll('[data-apply-preset]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const id = btn.dataset.applyPreset;
        const orig = btn.textContent;
        btn.disabled = true;
        btn.textContent = 'Aplicando...';
        try {
          const nextState = await window.sospc.stylerApplyPreset(id);
          hydrateControls(nextState);
          toast('Tema aplicado correctamente a Windows 11.', 'success');
        } catch (err) {
          toast(err.message || 'No se pudo aplicar el tema.', 'error');
        } finally {
          btn.disabled = false;
          btn.textContent = orig;
        }
      });
    });

    grid.querySelectorAll('[data-del-theme]').forEach((btn) => {
      btn.addEventListener('click', async () => {
        try {
          const res = await window.sospc.stylerDeleteCustomTheme(btn.dataset.delTheme);
          allPresets = res.presets || [];
          renderPresets();
          toast('Tema personalizado eliminado.', 'info');
        } catch {
          toast('No se pudo eliminar el tema.', 'error');
        }
      });
    });
  }

  // Category Tabs
  $('stylerCatTabs').querySelectorAll('.cat-tab').forEach((btn) => {
    btn.addEventListener('click', () => {
      $('stylerCatTabs').querySelectorAll('.cat-tab').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      activeCategory = btn.dataset.tcat;
      renderPresets();
    });
  });

  // ===== CREATE CUSTOM THEME MODAL =====
  function updateCreatePreview() {
    const acc = $('ctAccent').value;
    const c1 = $('ctC1').value;
    const c2 = $('ctC2').value;
    const pat = $('ctPattern').value;
    const appsLight = $('ctAppsLight').checked;
    const colorBar = $('ctColorBar').checked;
    const align = Number($('ctTaskbarAlign').value);

    $('ctAccentLbl').textContent = acc.toUpperCase();
    $('ctC1Lbl').textContent = c1.toUpperCase();
    $('ctC2Lbl').textContent = c2.toUpperCase();

    const prev = $('ctLivePreview');
    prev.style.background = pat === 'hills'
      ? `linear-gradient(180deg, ${c1} 0%, ${c2} 54%, ${acc} 56%, #2C7A22 100%)`
      : `linear-gradient(135deg, ${c1} 0%, ${c2} 58%, ${acc} 100%)`;

    const win = $('ctPrevWin');
    win.className = `theme-mini-win ${appsLight ? 'light' : 'dark'}`;
    win.style.borderTop = `3px solid ${acc}`;
    $('ctPrevAccentBar').style.background = acc;

    const bar = $('ctPrevBar');
    bar.className = `theme-mini-bar ${align === 0 ? 'left' : 'center'}`;
    bar.style.background = colorBar ? `${acc}CC` : 'rgba(10, 15, 26, 0.78)';
  }

  ['ctAccent', 'ctC1', 'ctC2', 'ctPattern', 'ctAppsLight', 'ctSystemLight', 'ctColorBar', 'ctTaskbarAlign'].forEach((id) => {
    const el = $(id);
    if (el) el.addEventListener('input', updateCreatePreview);
    if (el) el.addEventListener('change', updateCreatePreview);
  });

  $('btnOpenCreateTheme').addEventListener('click', () => {
    customImgPath = '';
    $('ctName').value = '';
    $('ctImgLabel').textContent = 'Fondo HD generado automáticamente';
    updateCreatePreview();
    $('createThemeModal').classList.remove('hidden');
  });

  $('btnCloseCreateTheme').addEventListener('click', () => $('createThemeModal').classList.add('hidden'));

  $('btnCtPickImg').addEventListener('click', async () => {
    const file = await window.sospc.stylerPickWallpaper();
    if (file) {
      customImgPath = file;
      $('ctImgLabel').textContent = file;
    }
  });

  async function saveNewTheme(applyImmediately) {
    const name = ($('ctName').value || '').trim();
    if (!name) {
      toast('Escribe un nombre para tu nuevo tema.', 'error');
      return;
    }
    const payload = {
      name,
      c1: $('ctC1').value,
      c2: $('ctC2').value,
      accentHex: $('ctAccent').value,
      glowHex: $('ctAccent').value,
      pattern: $('ctPattern').value,
      customWallpaper: customImgPath,
      appsLight: $('ctAppsLight').checked,
      systemLight: $('ctSystemLight').checked,
      colorPrevalence: $('ctColorBar').checked,
      colorOnTitlebar: $('ctColorBar').checked,
      transparency: $('ctTransparency').checked,
      taskbarAlign: Number($('ctTaskbarAlign').value)
    };

    try {
      const res = await window.sospc.stylerSaveCustomTheme(payload);
      allPresets = res.presets || [];
      $('createThemeModal').classList.add('hidden');
      renderPresets();
      toast(`Tema "${name}" guardado en Mis Temas.`, 'success');

      if (applyImmediately && res.theme?.id) {
        const nextState = await window.sospc.stylerApplyPreset(res.theme.id);
        hydrateControls(nextState);
        toast(`Tema "${name}" aplicado a Windows 11.`, 'success');
      }
    } catch (err) {
      toast(err.message || 'No se pudo guardar el tema.', 'error');
    }
  }

  $('btnSaveThemeOnly').addEventListener('click', () => saveNewTheme(false));
  $('btnSaveAndApplyTheme').addEventListener('click', () => saveNewTheme(true));

  // Manual Controls
  function collectSettings() {
    return {
      accentHex: $('stylerAccentColor').value,
      appsLight: $('stylerAppsLight').checked,
      systemLight: $('stylerSystemLight').checked,
      colorPrevalence: $('stylerColorPrevalence').checked,
      colorOnTitlebar: $('stylerColorTitlebar').checked,
      transparency: $('stylerTransparency').checked,
      taskbarAlign: Number($('stylerTaskbarAlign').value),
      showSeconds: $('stylerShowSeconds').checked,
      classicContextMenu: $('stylerClassicMenu').checked,
      icons: {
        thisPC: $('stylerIconPC').checked,
        userFiles: $('stylerIconUser').checked,
        network: $('stylerIconNet').checked,
        controlPanel: $('stylerIconCP').checked
      }
    };
  }

  $('stylerAccentColor').addEventListener('input', (e) => {
    $('stylerAccentHex').textContent = e.target.value.toUpperCase();
  });

  document.querySelectorAll('#stylerSwatches .swatch').forEach((sw) => {
    sw.addEventListener('click', () => {
      $('stylerAccentColor').value = sw.dataset.color;
      $('stylerAccentHex').textContent = sw.dataset.color;
    });
  });

  async function applyManual(restartExplorer) {
    const btn = restartExplorer ? $('btnStylerApplyRestart') : $('btnStylerApply');
    const orig = btn.textContent;
    btn.disabled = true;
    btn.textContent = 'Aplicando...';
    try {
      const nextState = await window.sospc.stylerApplySettings(collectSettings(), restartExplorer);
      hydrateControls(nextState);
      toast(restartExplorer ? 'Ajustes aplicados y Explorador reiniciado.' : 'Ajustes aplicados a Windows 11.', 'success');
    } catch (err) {
      toast(err.message || 'Error al aplicar ajustes.', 'error');
    } finally {
      btn.disabled = false;
      btn.textContent = orig;
    }
  }

  $('btnStylerApply').addEventListener('click', () => applyManual(false));
  $('btnStylerApplyRestart').addEventListener('click', () => applyManual(true));

  $('btnStylerPickWallpaper').addEventListener('click', async () => {
    const file = await window.sospc.stylerPickWallpaper();
    if (!file) return;
    try {
      const nextState = await window.sospc.stylerApplySettings({ wallpaper: file }, false);
      hydrateControls(nextState);
      toast('Fondo de pantalla actualizado.', 'success');
    } catch (err) {
      toast(err.message || 'No se pudo cambiar el fondo.', 'error');
    }
  });

  // Lock Screen & User Accounts Customization
  $('btnPickLockImage')?.addEventListener('click', async () => {
    const file = await window.sospc.stylerPickWallpaper();
    if (file) {
      pickedLockImagePath = file;
      clearLockImageFlag = false;
      $('lockImagePathLbl').textContent = file;
    }
  });

  $('btnClearLockImage')?.addEventListener('click', () => {
    pickedLockImagePath = '';
    clearLockImageFlag = true;
    $('lockImagePathLbl').textContent = 'Se restaurará el fondo por defecto de Windows';
  });

  $('btnApplyLockScreen')?.addEventListener('click', async () => {
    const btn = $('btnApplyLockScreen');
    btn.disabled = true;
    try {
      toast('Acepta el permiso de Administrador (UAC) para aplicar cambios en la Pantalla de Cuentas...', 'info');
      const ls = await window.sospc.stylerApplyLockScreen({
        lockImage: pickedLockImagePath || undefined,
        clearLockImage: clearLockImageFlag,
        hideTips: $('lockHideTips').checked,
        disableBlur: $('lockDisableBlur').checked,
        hideLastUser: $('lockHideLastUser').checked,
        noticeCaption: $('lockNoticeCaption').value,
        noticeText: $('lockNoticeText').value
      });
      hydrateLockScreenControls(ls);
      toast('¡Pantalla de Inicio de Sesión / Cuentas personalizada! Prueba presionando Win + L.', 'success');
    } catch (err) {
      toast(err.message || 'No se pudo personalizar la Pantalla de Cuentas.', 'error');
    } finally {
      btn.disabled = false;
    }
  });

  $('btnLockScreenReset')?.addEventListener('click', async () => {
    try {
      toast('Restaurando Pantalla de Cuentas original (acepta UAC)...', 'info');
      const ls = await window.sospc.stylerApplyLockScreen({ resetDefault: true });
      hydrateLockScreenControls(ls);
      toast('Pantalla de Cuentas restaurada a los valores originales de Windows.', 'success');
    } catch (err) {
      toast(err.message || 'No se pudo restaurar.', 'error');
    }
  });

  $('btnStylerRestore').addEventListener('click', async () => {
    const btn = $('btnStylerRestore');
    btn.disabled = true;
    btn.textContent = 'Restaurando...';
    try {
      const state = await window.sospc.stylerRestoreBackup();
      hydrateControls(state);
      toast('Configuración original de Windows restaurada.', 'success');
    } catch (err) {
      toast(err.message || 'No se pudo restaurar el respaldo.', 'error');
    } finally {
      btn.textContent = '↩ Restaurar Original';
      btn.disabled = false;
    }
  });

  const stylerNavBtn = document.querySelector('.nav-item[data-view="styler"]');
  if (stylerNavBtn) {
    stylerNavBtn.addEventListener('click', loadStylerView);
  }
})();
