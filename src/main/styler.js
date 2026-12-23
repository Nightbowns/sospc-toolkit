const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');

const THEME_PRESETS = [
  // ===== CYBER / TECH (5) =====
  {
    id: 'sospc-emerald',
    category: 'cyber',
    name: 'SOSPC Cyber Emerald',
    tagline: 'Estética Dark High-Tech oficial de sospc.cl con acento Esmeralda',
    c1: '#04070D', c2: '#081D1A', accentHex: '#10B981', glowHex: '#00E5FF',
    pattern: 'grid', appsLight: false, systemLight: false,
    colorPrevalence: true, colorOnTitlebar: true, transparency: true, taskbarAlign: 1
  },
  {
    id: 'obsidian-cyan',
    category: 'cyber',
    name: 'Obsidian Neon Cyan',
    tagline: 'Oscuro profundo con bordes y barra en Cyber Cyan de alto contraste',
    c1: '#03060C', c2: '#091B33', accentHex: '#00B8D4', glowHex: '#3B82F6',
    pattern: 'orbs', appsLight: false, systemLight: false,
    colorPrevalence: true, colorOnTitlebar: true, transparency: true, taskbarAlign: 1
  },
  {
    id: 'matrix-green',
    category: 'cyber',
    name: 'Matrix Terminal',
    tagline: 'Negro consola puro con rejilla verde fosforescente estilo hacker',
    c1: '#020604', c2: '#051F10', accentHex: '#22C55E', glowHex: '#4ADE80',
    pattern: 'grid', appsLight: false, systemLight: false,
    colorPrevalence: true, colorOnTitlebar: true, transparency: false, taskbarAlign: 0
  },
  {
    id: 'deep-indigo',
    category: 'cyber',
    name: 'Deep Space Indigo',
    tagline: 'Espacio profundo azul índigo con orbes luminosos suaves',
    c1: '#050614', c2: '#15193B', accentHex: '#6366F1', glowHex: '#818CF8',
    pattern: 'orbs', appsLight: false, systemLight: false,
    colorPrevalence: true, colorOnTitlebar: true, transparency: true, taskbarAlign: 1
  },
  {
    id: 'arctic-blueprint',
    category: 'cyber',
    name: 'Arctic Blueprint',
    tagline: 'Azul técnico de ingeniería con líneas de precisión',
    c1: '#071324', c2: '#0C2B4B', accentHex: '#0EA5E9', glowHex: '#38BDF8',
    pattern: 'grid', appsLight: false, systemLight: false,
    colorPrevalence: true, colorOnTitlebar: true, transparency: true, taskbarAlign: 1
  },

  // ===== GAMING / NEÓN (5) =====
  {
    id: 'rog-crimson',
    category: 'gaming',
    name: 'ROG Crimson Pulse',
    tagline: 'Rojo gaming agresivo sobre carbón oscuro con aura carmesí',
    c1: '#0A0406', c2: '#290910', accentHex: '#FF2E4D', glowHex: '#FF7A00',
    pattern: 'aurora', appsLight: false, systemLight: false,
    colorPrevalence: true, colorOnTitlebar: true, transparency: true, taskbarAlign: 1
  },
  {
    id: 'cyberpunk-synth',
    category: 'gaming',
    name: 'Cyberpunk Synthwave',
    tagline: 'Fucsia neón y púrpura ochentero con rejilla retrofuturista',
    c1: '#12061F', c2: '#2E0B3D', accentHex: '#EC4899', glowHex: '#00E5FF',
    pattern: 'grid', appsLight: false, systemLight: false,
    colorPrevalence: true, colorOnTitlebar: true, transparency: true, taskbarAlign: 1
  },
  {
    id: 'hyper-violet',
    category: 'gaming',
    name: 'Hyper Violet Neon',
    tagline: 'Violeta eléctrico de alto brillo ideal para setups RGB',
    c1: '#0B0617', c2: '#231047', accentHex: '#A855F7', glowHex: '#E879F9',
    pattern: 'orbs', appsLight: false, systemLight: false,
    colorPrevalence: true, colorOnTitlebar: true, transparency: true, taskbarAlign: 1
  },
  {
    id: 'toxic-lime',
    category: 'gaming',
    name: 'Toxic Acid Lime',
    tagline: 'Verde ácido Razer sobre negro grafito mate',
    c1: '#070A05', c2: '#17260A', accentHex: '#84CC16', glowHex: '#BEF264',
    pattern: 'grid', appsLight: false, systemLight: false,
    colorPrevalence: true, colorOnTitlebar: true, transparency: true, taskbarAlign: 1
  },
  {
    id: 'inferno-magma',
    category: 'gaming',
    name: 'Inferno Magma',
    tagline: 'Naranja volcánico y brasa oscura con ondas de energía',
    c1: '#120804', c2: '#331407', accentHex: '#F97316', glowHex: '#FACC15',
    pattern: 'aurora', appsLight: false, systemLight: false,
    colorPrevalence: true, colorOnTitlebar: true, transparency: true, taskbarAlign: 1
  },

  // ===== RETRO / CLÁSICO (4) =====
  {
    id: 'xp-luna',
    category: 'retro',
    name: 'Nostalgia XP Luna',
    tagline: 'Barra clásica a la izquierda, azul Luna vibrante y colinas verdes',
    c1: '#1A6EE0', c2: '#6AC0FF', accentHex: '#0058E6', glowHex: '#47A432',
    pattern: 'hills', appsLight: true, systemLight: false,
    colorPrevalence: true, colorOnTitlebar: true, transparency: false, taskbarAlign: 0
  },
  {
    id: 'xp-royale-noir',
    category: 'retro',
    name: 'XP Royale Noir',
    tagline: 'El mítico tema oscuro de Media Center con barra a la izquierda',
    c1: '#070B17', c2: '#13244A', accentHex: '#1D4ED8', glowHex: '#60A5FA',
    pattern: 'aurora', appsLight: false, systemLight: false,
    colorPrevalence: true, colorOnTitlebar: true, transparency: false, taskbarAlign: 0
  },
  {
    id: 'vista-aero',
    category: 'retro',
    name: 'Vista Aero Aurora',
    tagline: 'Ondas turquesa translúcidas estilo Windows Vista Ultimate',
    c1: '#031522', c2: '#073647', accentHex: '#06B6D4', glowHex: '#10B981',
    pattern: 'aurora', appsLight: false, systemLight: false,
    colorPrevalence: true, colorOnTitlebar: true, transparency: true, taskbarAlign: 0
  },
  {
    id: 'turbo-classic',
    category: 'retro',
    name: 'Modo Rendimiento Clásico',
    tagline: 'Sin transparencias ni peso visual — acelera PCs antiguos',
    c1: '#0B1120', c2: '#1E293B', accentHex: '#3B82F6', glowHex: '#60A5FA',
    pattern: 'orbs', appsLight: false, systemLight: false,
    colorPrevalence: false, colorOnTitlebar: true, transparency: false, taskbarAlign: 0
  },

  // ===== MINIMAL / CLARO (3) =====
  {
    id: 'win11-minimal',
    category: 'light',
    name: 'Win11 Minimal Light',
    tagline: 'Limpio, luminoso y corporativo con transparencia Mica y azul Zafiro',
    c1: '#EFF6FF', c2: '#DBEAFE', accentHex: '#0078D4', glowHex: '#60A5FA',
    pattern: 'aurora', appsLight: true, systemLight: true,
    colorPrevalence: false, colorOnTitlebar: false, transparency: true, taskbarAlign: 1
  },
  {
    id: 'nordic-frost',
    category: 'light',
    name: 'Nordic Frost',
    tagline: 'Blanco glaciar y celeste suave para máxima claridad de lectura',
    c1: '#F0F9FF', c2: '#E0F2FE', accentHex: '#0284C7', glowHex: '#38BDF8',
    pattern: 'orbs', appsLight: true, systemLight: true,
    colorPrevalence: false, colorOnTitlebar: true, transparency: true, taskbarAlign: 1
  },
  {
    id: 'warm-paper',
    category: 'light',
    name: 'Warm Paper Studio',
    tagline: 'Tonos crema cálidos sin fatiga visual para oficina y escritura',
    c1: '#FFFBEB', c2: '#FEF3C7', accentHex: '#B45309', glowHex: '#F59E0B',
    pattern: 'orbs', appsLight: true, systemLight: true,
    colorPrevalence: false, colorOnTitlebar: false, transparency: true, taskbarAlign: 1
  },

  // ===== NATURALEZA / ESTUDIO (3) =====
  {
    id: 'amber-studio',
    category: 'nature',
    name: 'Amber Studio Pro',
    tagline: 'Modo oscuro cálido con barra clásica a la izquierda y acento Ámbar',
    c1: '#110C08', c2: '#2A1B0E', accentHex: '#D97706', glowHex: '#FBBF24',
    pattern: 'orbs', appsLight: false, systemLight: false,
    colorPrevalence: true, colorOnTitlebar: true, transparency: true, taskbarAlign: 0
  },
  {
    id: 'forest-pine',
    category: 'nature',
    name: 'Forest Pine Dark',
    tagline: 'Verde bosque profundo y relajante para largas jornadas técnicas',
    c1: '#04120C', c2: '#0B2E20', accentHex: '#059669', glowHex: '#34D399',
    pattern: 'aurora', appsLight: false, systemLight: false,
    colorPrevalence: true, colorOnTitlebar: true, transparency: true, taskbarAlign: 1
  },
  {
    id: 'midnight-ocean',
    category: 'nature',
    name: 'Midnight Ocean',
    tagline: 'Azul marino abisal con reflejos oceánicos en calma',
    c1: '#030B1A', c2: '#0A214A', accentHex: '#2563EB', glowHex: '#38BDF8',
    pattern: 'aurora', appsLight: false, systemLight: false,
    colorPrevalence: true, colorOnTitlebar: true, transparency: true, taskbarAlign: 1
  }
].map((t) => ({
  ...t,
  previewBg: t.pattern === 'hills'
    ? `linear-gradient(180deg, ${t.c1} 0%, ${t.c2} 54%, ${t.glowHex} 56%, #2C7A22 100%)`
    : `linear-gradient(135deg, ${t.c1} 0%, ${t.c2} 58%, ${t.accentHex} 100%)`
}));

function hexToAbgrDword(hex) {
  const clean = String(hex || '#10B981').replace('#', '').trim();
  const r = parseInt(clean.slice(0, 2), 16) || 0;
  const g = parseInt(clean.slice(2, 4), 16) || 0;
  const b = parseInt(clean.slice(4, 6), 16) || 0;
  return ((0xFF << 24) | (b << 16) | (g << 8) | r) >>> 0;
}

function hexToArgbDword(hex) {
  const clean = String(hex || '#10B981').replace('#', '').trim();
  const r = parseInt(clean.slice(0, 2), 16) || 0;
  const g = parseInt(clean.slice(2, 4), 16) || 0;
  const b = parseInt(clean.slice(4, 6), 16) || 0;
  return ((0xC4 << 24) | (r << 16) | (g << 8) | b) >>> 0;
}

function runPs(script, timeoutMs = 15000) {
  return new Promise((resolve, reject) => {
    execFile(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', script],
      { windowsHide: true, timeout: timeoutMs, maxBuffer: 5 * 1024 * 1024 },
      (err, stdout, stderr) => {
        if (err) {
          reject(new Error((stderr || stdout || err.message || 'Error PowerShell').trim()));
          return;
        }
        resolve((stdout || '').trim());
      }
    );
  });
}

class Win11Styler {
  constructor(userDataDir) {
    this.userDataDir = userDataDir;
    this.backupPath = path.join(userDataDir, 'sospc-theme-backup.json');
    this.customThemesPath = path.join(userDataDir, 'sospc-custom-themes.json');
    this.wallpapersDir = path.join(userDataDir, 'wallpapers');
  }

  loadCustomThemes() {
    try {
      if (fs.existsSync(this.customThemesPath)) {
        const list = JSON.parse(fs.readFileSync(this.customThemesPath, 'utf8'));
        return Array.isArray(list) ? list : [];
      }
    } catch {}
    return [];
  }

  saveCustomThemesList(list) {
    fs.mkdirSync(path.dirname(this.customThemesPath), { recursive: true });
    fs.writeFileSync(this.customThemesPath, JSON.stringify(list, null, 2), 'utf8');
  }

  getPresets() {
    const custom = this.loadCustomThemes().map((t) => ({ ...t, isCustom: true, category: 'custom' }));
    return [...custom, ...THEME_PRESETS];
  }

  saveCustomTheme(themeData) {
    const name = String(themeData?.name || '').trim().slice(0, 40);
    if (!name) throw new Error('Ingresa un nombre para tu tema.');
    const c1 = themeData.c1 || '#070B14';
    const c2 = themeData.c2 || '#111A2E';
    const accentHex = themeData.accentHex || '#10B981';
    const glowHex = themeData.glowHex || accentHex;
    const pattern = themeData.pattern || 'grid';
    const id = `custom-${Date.now()}`;

    const entry = {
      id,
      category: 'custom',
      isCustom: true,
      name,
      tagline: String(themeData.tagline || 'Tema personalizado creado en SOSPC Styler').trim().slice(0, 90),
      c1,
      c2,
      accentHex,
      glowHex,
      pattern,
      customWallpaper: themeData.customWallpaper || '',
      appsLight: Boolean(themeData.appsLight),
      systemLight: Boolean(themeData.systemLight),
      colorPrevalence: Boolean(themeData.colorPrevalence),
      colorOnTitlebar: Boolean(themeData.colorOnTitlebar),
      transparency: Boolean(themeData.transparency),
      taskbarAlign: Number(themeData.taskbarAlign) === 0 ? 0 : 1,
      previewBg: pattern === 'hills'
        ? `linear-gradient(180deg, ${c1} 0%, ${c2} 54%, ${glowHex} 56%, #2C7A22 100%)`
        : `linear-gradient(135deg, ${c1} 0%, ${c2} 58%, ${accentHex} 100%)`
    };

    const list = this.loadCustomThemes();
    list.unshift(entry);
    this.saveCustomThemesList(list);
    return { theme: entry, presets: this.getPresets() };
  }

  deleteCustomTheme(themeId) {
    const list = this.loadCustomThemes().filter((t) => t.id !== themeId);
    this.saveCustomThemesList(list);
    return { deleted: true, presets: this.getPresets() };
  }

  hasBackup() {
    return fs.existsSync(this.backupPath);
  }

  async getCurrentState() {
    const ps = `
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$ErrorActionPreference = 'SilentlyContinue'
$p = Get-ItemProperty 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Themes\\Personalize'
$d = Get-ItemProperty 'HKCU:\\Software\\Microsoft\\Windows\\DWM'
$a = Get-ItemProperty 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\Advanced'
$desk = Get-ItemProperty 'HKCU:\\Control Panel\\Desktop'
$ico = Get-ItemProperty 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\HideDesktopIcons\\NewStartPanel'
$classicMenu = Test-Path 'HKCU:\\Software\\Classes\\CLSID\\{86ca1aa0-34aa-4e8b-a509-50c905bae2a2}\\InprocServer32'

[PSCustomObject]@{
  appsLight = if ($null -ne $p.AppsUseLightTheme) { [bool]$p.AppsUseLightTheme } else { $true }
  systemLight = if ($null -ne $p.SystemUsesLightTheme) { [bool]$p.SystemUsesLightTheme } else { $false }
  transparency = if ($null -ne $p.EnableTransparency) { [bool]$p.EnableTransparency } else { $true }
  colorPrevalence = if ($null -ne $p.ColorPrevalence) { [bool]$p.ColorPrevalence } else { $false }
  colorOnTitlebar = if ($null -ne $d.ColorPrevalence) { [bool]$d.ColorPrevalence } else { $false }
  accentDword = if ($null -ne $d.AccentColor) { [uint32]$d.AccentColor } else { 0 }
  taskbarAlign = if ($null -ne $a.TaskbarAl) { [int]$a.TaskbarAl } else { 1 }
  showSeconds = if ($null -ne $a.ShowSecondsInSystemClock) { [bool]$a.ShowSecondsInSystemClock } else { $false }
  classicContextMenu = [bool]$classicMenu
  wallpaper = [string]$desk.WallPaper
  icons = @{
    thisPC = if ($null -ne $ico.'{20D04FE0-3AEA-1069-A2D8-08002B30309D}') { $ico.'{20D04FE0-3AEA-1069-A2D8-08002B30309D}' -eq 0 } else { $false }
    userFiles = if ($null -ne $ico.'{59031a47-3f72-44a7-89c5-5595fe6b30ee}') { $ico.'{59031a47-3f72-44a7-89c5-5595fe6b30ee}' -eq 0 } else { $false }
    network = if ($null -ne $ico.'{F02C1A0D-BE21-4350-88B0-7367FC96EF3C}') { $ico.'{F02C1A0D-BE21-4350-88B0-7367FC96EF3C}' -eq 0 } else { $false }
    controlPanel = if ($null -ne $ico.'{5399E694-6CE5-4D6C-8FCE-1D8870FDCBA0}') { $ico.'{5399E694-6CE5-4D6C-8FCE-1D8870FDCBA0}' -eq 0 } else { $false }
  }
} | ConvertTo-Json -Depth 4 -Compress
`;
    const out = await runPs(ps);
    const parsed = JSON.parse(out);

    let accentHex = '#10B981';
    if (parsed.accentDword) {
      const r = (parsed.accentDword & 0xFF).toString(16).padStart(2, '0');
      const g = ((parsed.accentDword >> 8) & 0xFF).toString(16).padStart(2, '0');
      const b = ((parsed.accentDword >> 16) & 0xFF).toString(16).padStart(2, '0');
      accentHex = `#${r}${g}${b}`.toUpperCase();
    }

    return {
      ...parsed,
      accentHex,
      hasBackup: this.hasBackup()
    };
  }

  async ensureBackup() {
    if (this.hasBackup()) return;
    try {
      const state = await this.getCurrentState();
      fs.mkdirSync(path.dirname(this.backupPath), { recursive: true });
      fs.writeFileSync(this.backupPath, JSON.stringify(state, null, 2), 'utf8');
    } catch {}
  }

  async generateThemeWallpaper(theme) {
    if (theme.customWallpaper && fs.existsSync(theme.customWallpaper)) {
      return theme.customWallpaper;
    }
    fs.mkdirSync(this.wallpapersDir, { recursive: true });
    const outFile = path.join(this.wallpapersDir, `sospc-${theme.id}.png`);
    if (fs.existsSync(outFile)) return outFile;

    const c1 = theme.c1 || '#04070D';
    const c2 = theme.c2 || '#081D1A';
    const c3 = theme.accentHex || '#10B981';
    const cg = theme.glowHex || '#00E5FF';
    const pat = theme.pattern || 'grid';

    let drawBlock = '';
    if (pat === 'hills') {
      drawBlock = `
$hillBrush1 = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::FromArgb(235, 63, 163, 54))
$hillBrush2 = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::FromArgb(245, 42, 128, 36))
$g.FillEllipse($hillBrush1, -300, 620, 1700, 760)
$g.FillEllipse($hillBrush2, 650, 680, 1650, 720)
$sunBrush = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::FromArgb(45, 255, 255, 255))
$g.FillEllipse($sunBrush, 1380, 90, 340, 340)
`;
    } else if (pat === 'aurora') {
      drawBlock = `
$b1 = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::FromArgb(62, $c3.R, $c3.G, $c3.B))
$b2 = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::FromArgb(46, $cg.R, $cg.G, $cg.B))
$g.FillEllipse($b1, -240, 260, 1600, 620)
$g.FillEllipse($b2, 580, 120, 1540, 560)
$wavePen = New-Object System.Drawing.Pen([System.Drawing.Color]::FromArgb(70, $cg.R, $cg.G, $cg.B), 2.2)
for ($i = 0; $i -lt 6; $i++) {
  $yOff = 240 + ($i * 95)
  $g.DrawBezier($wavePen, 0, $yOff, 600, $yOff - 160, 1300, $yOff + 160, 1920, $yOff - 40)
}
`;
    } else if (pat === 'orbs') {
      drawBlock = `
$o1 = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::FromArgb(58, $c3.R, $c3.G, $c3.B))
$o2 = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::FromArgb(44, $cg.R, $cg.G, $cg.B))
$o3 = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::FromArgb(30, $c3.R, $c3.G, $c3.B))
$g.FillEllipse($o1, -180, -140, 940, 940)
$g.FillEllipse($o2, 1120, 360, 960, 960)
$g.FillEllipse($o3, 560, 180, 740, 740)
`;
    } else {
      // grid
      drawBlock = `
$orb1 = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::FromArgb(46, $c3.R, $c3.G, $c3.B))
$orb2 = New-Object System.Drawing.SolidBrush([System.Drawing.Color]::FromArgb(34, $cg.R, $cg.G, $cg.B))
$g.FillEllipse($orb1, -180, -160, 960, 960)
$g.FillEllipse($orb2, 1180, 420, 920, 920)
$pen = New-Object System.Drawing.Pen([System.Drawing.Color]::FromArgb(24, $c3.R, $c3.G, $c3.B), 1)
for ($x = 0; $x -lt $w; $x += 80) { $g.DrawLine($pen, $x, 0, $x, $h) }
for ($y = 0; $y -lt $h; $y += 80) { $g.DrawLine($pen, 0, $y, $w, $y) }
$ringPen = New-Object System.Drawing.Pen([System.Drawing.Color]::FromArgb(75, $c3.R, $c3.G, $c3.B), 2)
$g.DrawEllipse($ringPen, 620, 200, 680, 680)
$ringPen2 = New-Object System.Drawing.Pen([System.Drawing.Color]::FromArgb(42, $cg.R, $cg.G, $cg.B), 1.5)
$g.DrawEllipse($ringPen2, 520, 100, 880, 880)
`;
    }

    const ps = `
Add-Type -AssemblyName System.Drawing
$w = 1920; $h = 1080
$bmp = New-Object System.Drawing.Bitmap($w, $h)
$g = [System.Drawing.Graphics]::FromImage($bmp)
$g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
$c1 = [System.Drawing.ColorTranslator]::FromHtml('${c1}')
$c2 = [System.Drawing.ColorTranslator]::FromHtml('${c2}')
$c3 = [System.Drawing.ColorTranslator]::FromHtml('${c3}')
$cg = [System.Drawing.ColorTranslator]::FromHtml('${cg}')
$rect = New-Object System.Drawing.Rectangle(0, 0, $w, $h)
$grad = New-Object System.Drawing.Drawing2D.LinearGradientBrush($rect, $c1, $c2, ${pat === 'hills' ? '90' : '135'})
$g.FillRectangle($grad, $rect)
${drawBlock}
$bmp.Save('${outFile.replace(/'/g, "''")}', [System.Drawing.Imaging.ImageFormat]::Png)
$g.Dispose(); $bmp.Dispose()
`;
    await runPs(ps, 15000);
    return outFile;
  }

  async applySettings(opts = {}, restartExplorer = false) {
    await this.ensureBackup();

    const lines = [
      "$ErrorActionPreference = 'SilentlyContinue'",
      "$persPath = 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Themes\\Personalize'",
      "$dwmPath  = 'HKCU:\\Software\\Microsoft\\Windows\\DWM'",
      "$advPath  = 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\Advanced'",
      "$icoPath  = 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\HideDesktopIcons\\NewStartPanel'",
      "New-Item -Path $icoPath -Force | Out-Null"
    ];

    if (typeof opts.appsLight === 'boolean') {
      lines.push(`Set-ItemProperty -Path $persPath -Name AppsUseLightTheme -Type DWord -Value ${opts.appsLight ? 1 : 0}`);
    }
    if (typeof opts.systemLight === 'boolean') {
      lines.push(`Set-ItemProperty -Path $persPath -Name SystemUsesLightTheme -Type DWord -Value ${opts.systemLight ? 1 : 0}`);
    }
    if (typeof opts.transparency === 'boolean') {
      lines.push(`Set-ItemProperty -Path $persPath -Name EnableTransparency -Type DWord -Value ${opts.transparency ? 1 : 0}`);
    }
    if (typeof opts.colorPrevalence === 'boolean') {
      lines.push(`Set-ItemProperty -Path $persPath -Name ColorPrevalence -Type DWord -Value ${opts.colorPrevalence ? 1 : 0}`);
    }
    if (typeof opts.colorOnTitlebar === 'boolean') {
      lines.push(`Set-ItemProperty -Path $dwmPath -Name ColorPrevalence -Type DWord -Value ${opts.colorOnTitlebar ? 1 : 0}`);
    }
    if (opts.accentHex) {
      const abgr = hexToAbgrDword(opts.accentHex);
      const argb = hexToArgbDword(opts.accentHex);
      lines.push(`Set-ItemProperty -Path $dwmPath -Name AccentColor -Type DWord -Value ${abgr}`);
      lines.push(`Set-ItemProperty -Path $dwmPath -Name ColorizationColor -Type DWord -Value ${argb}`);
      lines.push(`Set-ItemProperty -Path 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\Accent' -Name AccentColorMenu -Type DWord -Value ${abgr}`);
    }
    if (opts.taskbarAlign === 0 || opts.taskbarAlign === 1) {
      lines.push(`Set-ItemProperty -Path $advPath -Name TaskbarAl -Type DWord -Value ${opts.taskbarAlign}`);
    }
    if (typeof opts.showSeconds === 'boolean') {
      lines.push(`Set-ItemProperty -Path $advPath -Name ShowSecondsInSystemClock -Type DWord -Value ${opts.showSeconds ? 1 : 0}`);
    }
    if (typeof opts.classicContextMenu === 'boolean') {
      if (opts.classicContextMenu) {
        lines.push("New-Item -Path 'HKCU:\\Software\\Classes\\CLSID\\{86ca1aa0-34aa-4e8b-a509-50c905bae2a2}\\InprocServer32' -Force | Out-Null");
        lines.push("Set-ItemProperty -Path 'HKCU:\\Software\\Classes\\CLSID\\{86ca1aa0-34aa-4e8b-a509-50c905bae2a2}\\InprocServer32' -Name '(Default)' -Value ''");
      } else {
        lines.push("Remove-Item -Path 'HKCU:\\Software\\Classes\\CLSID\\{86ca1aa0-34aa-4e8b-a509-50c905bae2a2}' -Recurse -Force");
      }
    }
    if (opts.icons) {
      const map = {
        thisPC: '{20D04FE0-3AEA-1069-A2D8-08002B30309D}',
        userFiles: '{59031a47-3f72-44a7-89c5-5595fe6b30ee}',
        network: '{F02C1A0D-BE21-4350-88B0-7367FC96EF3C}',
        controlPanel: '{5399E694-6CE5-4D6C-8FCE-1D8870FDCBA0}'
      };
      for (const [key, guid] of Object.entries(map)) {
        if (typeof opts.icons[key] === 'boolean') {
          lines.push(`Set-ItemProperty -Path $icoPath -Name '${guid}' -Type DWord -Value ${opts.icons[key] ? 0 : 1}`);
        }
      }
    }

    lines.push(`
Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
public static class Win11Refresh {
    [DllImport("user32.dll", CharSet=CharSet.Unicode)]
    public static extern bool SystemParametersInfoW(uint uiAction, uint uiParam, string pvParam, uint fWinIni);
    [DllImport("user32.dll", CharSet=CharSet.Unicode)]
    public static extern IntPtr SendMessageTimeoutW(IntPtr hWnd, uint Msg, UIntPtr wParam, string lParam, uint fuFlags, uint uTimeout, out UIntPtr lpdwResult);
}
"@
`);

    if (opts.wallpaper && fs.existsSync(opts.wallpaper)) {
      const safeWp = opts.wallpaper.replace(/'/g, "''");
      lines.push(`[Win11Refresh]::SystemParametersInfoW(0x0014, 0, '${safeWp}', 3) | Out-Null`);
    }

    lines.push(`$res = [UIntPtr]::Zero`);
    lines.push(`[Win11Refresh]::SendMessageTimeoutW([IntPtr]0xFFFF, 0x001A, [UIntPtr]::Zero, 'ImmersiveColorSet', 2, 2000, [ref]$res) | Out-Null`);
    lines.push(`[Win11Refresh]::SendMessageTimeoutW([IntPtr]0xFFFF, 0x001A, [UIntPtr]::Zero, 'Policy', 2, 2000, [ref]$res) | Out-Null`);

    if (restartExplorer) {
      lines.push("Stop-Process -Name explorer -Force; Start-Sleep -Milliseconds 400; Start-Process explorer.exe");
    }

    await runPs(lines.join('\n'), 20000);
    return this.getCurrentState();
  }

  async applyPreset(presetId) {
    const all = this.getPresets();
    const preset = all.find((t) => t.id === presetId);
    if (!preset) throw new Error('Tema no encontrado.');

    const wpPath = await this.generateThemeWallpaper(preset);
    return this.applySettings({
      accentHex: preset.accentHex,
      appsLight: preset.appsLight,
      systemLight: preset.systemLight,
      colorPrevalence: preset.colorPrevalence,
      colorOnTitlebar: preset.colorOnTitlebar,
      transparency: preset.transparency,
      taskbarAlign: preset.taskbarAlign,
      wallpaper: wpPath
    }, false);
  }

  async getLockScreenState() {
    const ps = `
$ErrorActionPreference = 'SilentlyContinue'
$pers = Get-ItemProperty -Path 'HKLM:\\SOFTWARE\\Policies\\Microsoft\\Windows\\Personalization'
$sys  = Get-ItemProperty -Path 'HKLM:\\SOFTWARE\\Policies\\Microsoft\\Windows\\System'
$pol  = Get-ItemProperty -Path 'HKLM:\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Policies\\System'
$cdm  = Get-ItemProperty -Path 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\ContentDeliveryManager'
[PSCustomObject]@{
  lockImage = [string]$pers.LockScreenImage
  disableBlur = ([int]$sys.DisableAcrylicBackgroundOnLogon -eq 1)
  hideTips = ([int]$cdm.RotatingLockScreenOverlayEnabled -eq 0)
  noticeCaption = [string]$pol.legalnoticecaption
  noticeText = [string]$pol.legalnoticetext
  hideLastUser = ([int]$pol.dontdisplaylastusername -eq 1)
} | ConvertTo-Json -Compress
`;
    try {
      const out = await runPs(ps, 10000);
      if (out) return JSON.parse(out.replace(/^\uFEFF/, '').trim());
    } catch {}
    return {
      lockImage: '',
      disableBlur: false,
      hideTips: false,
      noticeCaption: '',
      noticeText: '',
      hideLastUser: false
    };
  }

  async applyLockScreenSettings(opts = {}) {
    const esc = (s) => String(s || '').replace(/'/g, "''");
    const psLines = [
      "$ErrorActionPreference = 'SilentlyContinue'",
      "New-Item -Path 'HKLM:\\SOFTWARE\\Policies\\Microsoft\\Windows\\Personalization' -Force | Out-Null",
      "New-Item -Path 'HKLM:\\SOFTWARE\\Policies\\Microsoft\\Windows\\System' -Force | Out-Null",
      "New-Item -Path 'HKLM:\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Policies\\System' -Force | Out-Null"
    ];

    if (opts.resetDefault) {
      psLines.push("Remove-ItemProperty -Path 'HKLM:\\SOFTWARE\\Policies\\Microsoft\\Windows\\Personalization' -Name LockScreenImage");
      psLines.push("Remove-ItemProperty -Path 'HKLM:\\SOFTWARE\\Policies\\Microsoft\\Windows\\System' -Name DisableAcrylicBackgroundOnLogon");
      psLines.push("Set-ItemProperty -Path 'HKLM:\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Policies\\System' -Name legalnoticecaption -Value ''");
      psLines.push("Set-ItemProperty -Path 'HKLM:\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Policies\\System' -Name legalnoticetext -Value ''");
      psLines.push("Set-ItemProperty -Path 'HKLM:\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Policies\\System' -Name dontdisplaylastusername -Type DWord -Value 0");
    } else {
      if (opts.lockImage && fs.existsSync(opts.lockImage)) {
        const ext = path.extname(opts.lockImage) || '.jpg';
        const destDir = 'C:\\ProgramData\\SOSPC-Toolkit';
        const destFile = `${destDir}\\lockscreen${ext}`;
        psLines.push(`New-Item -ItemType Directory -Force -Path '${destDir}' | Out-Null`);
        psLines.push(`Copy-Item -Force '${esc(opts.lockImage)}' '${esc(destFile)}'`);
        psLines.push(`Set-ItemProperty -Path 'HKLM:\\SOFTWARE\\Policies\\Microsoft\\Windows\\Personalization' -Name LockScreenImage -Value '${esc(destFile)}'`);
      } else if (opts.clearLockImage) {
        psLines.push("Remove-ItemProperty -Path 'HKLM:\\SOFTWARE\\Policies\\Microsoft\\Windows\\Personalization' -Name LockScreenImage");
      }

      if (typeof opts.disableBlur === 'boolean') {
        psLines.push(`Set-ItemProperty -Path 'HKLM:\\SOFTWARE\\Policies\\Microsoft\\Windows\\System' -Name DisableAcrylicBackgroundOnLogon -Type DWord -Value ${opts.disableBlur ? 1 : 0}`);
      }
      if (typeof opts.noticeCaption === 'string') {
        psLines.push(`Set-ItemProperty -Path 'HKLM:\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Policies\\System' -Name legalnoticecaption -Value '${esc(opts.noticeCaption.slice(0, 120))}'`);
      }
      if (typeof opts.noticeText === 'string') {
        psLines.push(`Set-ItemProperty -Path 'HKLM:\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Policies\\System' -Name legalnoticetext -Value '${esc(opts.noticeText.slice(0, 600))}'`);
      }
      if (typeof opts.hideLastUser === 'boolean') {
        psLines.push(`Set-ItemProperty -Path 'HKLM:\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Policies\\System' -Name dontdisplaylastusername -Type DWord -Value ${opts.hideLastUser ? 1 : 0}`);
      }
    }

    // Apply HKCU Spotlight/tips toggle directly (non-admin)
    if (typeof opts.hideTips === 'boolean' || opts.resetDefault) {
      const val = opts.resetDefault ? 1 : opts.hideTips ? 0 : 1;
      const hkcuPs = [
        "$cdm = 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\ContentDeliveryManager'",
        `Set-ItemProperty -Path $cdm -Name RotatingLockScreenOverlayEnabled -Type DWord -Value ${val} -ErrorAction SilentlyContinue`,
        `Set-ItemProperty -Path $cdm -Name SubscribedContent-338387Enabled -Type DWord -Value ${val} -ErrorAction SilentlyContinue`
      ].join('\n');
      await runPs(hkcuPs, 8000).catch(() => {});
    }

    // Run HKLM registry update elevated (shows 1 clean UAC prompt if not already Admin)
    const encoded = Buffer.from(psLines.join('\n'), 'utf16le').toString('base64');
    await new Promise((resolve, reject) => {
      const elevatePs = `Start-Process powershell.exe -ArgumentList '-NoProfile -NonInteractive -ExecutionPolicy Bypass -EncodedCommand ${encoded}' -Verb RunAs -Wait -WindowStyle Hidden`;
      execFile(
        'powershell.exe',
        ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', elevatePs],
        { windowsHide: true, timeout: 30000 },
        (err) => {
          if (err) {
            reject(new Error('Se requieren permisos de Administrador (UAC) para personalizar la Pantalla de Cuentas.'));
            return;
          }
          resolve();
        }
      );
    });

    return this.getLockScreenState();
  }

  async restoreBackup() {
    if (!this.hasBackup()) {
      throw new Error('Aún no existe un respaldo original (no se han aplicado cambios todavía).');
    }
    const backup = JSON.parse(fs.readFileSync(this.backupPath, 'utf8'));
    return this.applySettings({
      accentHex: backup.accentHex,
      appsLight: backup.appsLight,
      systemLight: backup.systemLight,
      colorPrevalence: backup.colorPrevalence,
      colorOnTitlebar: backup.colorOnTitlebar,
      transparency: backup.transparency,
      taskbarAlign: backup.taskbarAlign,
      showSeconds: backup.showSeconds,
      classicContextMenu: backup.classicContextMenu,
      wallpaper: backup.wallpaper,
      icons: backup.icons
    }, true);
  }
}

module.exports = { Win11Styler };
