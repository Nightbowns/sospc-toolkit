const os = require('os');
const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');

const HOME = os.homedir();
const LOCAL = process.env.LOCALAPPDATA || path.join(HOME, 'AppData', 'Local');
const ROAMING = process.env.APPDATA || path.join(HOME, 'AppData', 'Roaming');
const TEMP = process.env.TEMP || path.join(LOCAL, 'Temp');

function existingPaths(list) {
  return list.filter((p) => {
    try {
      return p && fs.existsSync(p);
    } catch {
      return false;
    }
  });
}

function getFirefoxCachePaths() {
  const base = path.join(LOCAL, 'Mozilla', 'Firefox', 'Profiles');
  if (!fs.existsSync(base)) return [];
  const out = [];
  try {
    for (const ent of fs.readdirSync(base, { withFileTypes: true })) {
      if (!ent.isDirectory()) continue;
      const c2 = path.join(base, ent.name, 'cache2', 'entries');
      if (fs.existsSync(c2)) out.push(c2);
    }
  } catch {}
  return out;
}

function getCleanerTargets() {
  return [
    // ===== WINDOWS & SISTEMA =====
    {
      id: 'win-user-temp',
      group: 'windows',
      title: 'Temporales de Usuario (%TEMP%)',
      desc: 'Archivos temporales de instaladores y aplicaciones del usuario actual.',
      safeDefault: true,
      paths: existingPaths([TEMP])
    },
    {
      id: 'win-sys-temp',
      group: 'windows',
      title: 'Temporales de Windows (C:\\Windows\\Temp)',
      desc: 'Temporales del sistema operativo (algunos requieren Modo Administrador).',
      safeDefault: true,
      paths: existingPaths(['C:\\Windows\\Temp'])
    },
    {
      id: 'win-update-cache',
      group: 'windows',
      title: 'Caché de Descargas Windows Update',
      desc: 'Instaladores ya descargados en SoftwareDistribution\\Download (seguro limpiar; requiere Admin).',
      safeDefault: true,
      paths: existingPaths(['C:\\Windows\\SoftwareDistribution\\Download'])
    },
    {
      id: 'win-delivery-opt',
      group: 'windows',
      title: 'Optimización de Distribución (DeliveryOptimization)',
      desc: 'Caché P2P de actualizaciones de Windows (suele liberar 1 a 4 GB; requiere Admin).',
      safeDefault: true,
      paths: existingPaths([
        'C:\\Windows\\SoftwareDistribution\\DeliveryOptimization',
        'C:\\Windows\\ServiceProfiles\\NetworkService\\AppData\\Local\\Microsoft\\Windows\\DeliveryOptimization\\Cache'
      ])
    },
    {
      id: 'win-thumbcache',
      group: 'windows',
      title: 'Caché de Miniaturas de Windows (Thumbcache)',
      desc: 'Miniaturas de fotos/videos del Explorador (Windows las regenera automáticamente).',
      safeDefault: true,
      special: 'thumbcache',
      paths: existingPaths([path.join(LOCAL, 'Microsoft', 'Windows', 'Explorer')])
    },
    {
      id: 'win-browser-update-installers',
      group: 'windows',
      title: 'Instaladores Sobrantes de Edge / Chrome Update',
      desc: 'Instaladores viejos descargados en EdgeUpdate\\Download e Install (suele liberar 1 a 2 GB en SSD chicos; requiere Admin).',
      safeDefault: true,
      paths: existingPaths([
        'C:\\Program Files (x86)\\Microsoft\\EdgeUpdate\\Download',
        'C:\\Program Files (x86)\\Microsoft\\EdgeUpdate\\Install',
        'C:\\Program Files (x86)\\Google\\Update\\Download',
        'C:\\Program Files (x86)\\Google\\Update\\Install',
        'C:\\Program Files (x86)\\Google\\GoogleUpdater\\crx_cache',
        'C:\\Program Files\\Google\\Update\\Download'
      ])
    },
    {
      id: 'user-downloads-installers',
      group: 'apps',
      title: 'Instaladores en Descargas (.exe / .msi)',
      desc: 'Solo archivos instaladores (.exe, .msi, .msix) en tu carpeta Descargas (nunca toca fotos, PDFs ni documentos).',
      safeDefault: false,
      special: 'downloads-installers',
      paths: existingPaths([path.join(HOME, 'Downloads')])
    },
    {
      id: 'win-winsxs-dism',
      group: 'windows',
      title: 'Limpieza Profunda WinSxS (Actualizaciones Antiguas)',
      desc: 'Ejecuta DISM /StartComponentCleanup: libera entre 2 y 10 GB en discos pequeños (requiere Admin, tarda 1–3 min).',
      safeDefault: false,
      special: 'winsxs',
      paths: []
    },
    {
      id: 'win-gpu-shader',
      group: 'windows',
      title: 'Caché de Shaders GPU (DirectX / NVIDIA)',
      desc: 'Caché compilada de DirectX y NVIDIA que se regenera automáticamente.',
      safeDefault: true,
      paths: existingPaths([
        path.join(LOCAL, 'D3DSCache'),
        path.join(LOCAL, 'NVIDIA', 'DXCache'),
        path.join(LOCAL, 'NVIDIA', 'GLCache'),
        path.join(LOCAL, 'AMD', 'DxCache')
      ])
    },
    {
      id: 'win-crash-dumps',
      group: 'windows',
      title: 'Volcados de Error (CrashDumps)',
      desc: 'Archivos .dmp grandes generados cuando un programa se cierra inesperadamente.',
      safeDefault: true,
      paths: existingPaths([
        path.join(LOCAL, 'CrashDumps'),
        'C:\\Windows\\Minidump'
      ])
    },
    {
      id: 'win-recycle-bin',
      group: 'windows',
      title: 'Papelera de Reciclaje de Windows',
      desc: 'Vacía permanentemente los archivos ya enviados a la Papelera en todas las unidades.',
      safeDefault: false,
      special: 'recycle-bin',
      paths: []
    },

    // ===== NAVEGADORES (SOLO CACHÉ — NUNCA CONTRASEÑAS NI SESIONES) =====
    {
      id: 'browser-chrome',
      group: 'browsers',
      title: 'Caché de Google Chrome',
      desc: 'Solo archivos temporales web y GPUCache (no toca contraseñas, historial ni sesiones).',
      safeDefault: true,
      paths: existingPaths([
        path.join(LOCAL, 'Google', 'Chrome', 'User Data', 'Default', 'Cache'),
        path.join(LOCAL, 'Google', 'Chrome', 'User Data', 'Default', 'Code Cache'),
        path.join(LOCAL, 'Google', 'Chrome', 'User Data', 'Default', 'GPUCache')
      ])
    },
    {
      id: 'browser-edge',
      group: 'browsers',
      title: 'Caché de Microsoft Edge',
      desc: 'Solo caché de navegación y GPUCache (mantiene intactas tus contraseñas y favoritos).',
      safeDefault: true,
      paths: existingPaths([
        path.join(LOCAL, 'Microsoft', 'Edge', 'User Data', 'Default', 'Cache'),
        path.join(LOCAL, 'Microsoft', 'Edge', 'User Data', 'Default', 'Code Cache'),
        path.join(LOCAL, 'Microsoft', 'Edge', 'User Data', 'Default', 'GPUCache')
      ])
    },
    {
      id: 'browser-brave',
      group: 'browsers',
      title: 'Caché de Brave Browser',
      desc: 'Solo archivos temporales web y Code Cache.',
      safeDefault: true,
      paths: existingPaths([
        path.join(LOCAL, 'BraveSoftware', 'Brave-Browser', 'User Data', 'Default', 'Cache'),
        path.join(LOCAL, 'BraveSoftware', 'Brave-Browser', 'User Data', 'Default', 'Code Cache'),
        path.join(LOCAL, 'BraveSoftware', 'Brave-Browser', 'User Data', 'Default', 'GPUCache')
      ])
    },
    {
      id: 'browser-firefox',
      group: 'browsers',
      title: 'Caché de Mozilla Firefox',
      desc: 'Solo caché web de perfiles Firefox (mantiene intactos marcadores, claves y sesiones).',
      safeDefault: true,
      paths: getFirefoxCachePaths()
    },
    {
      id: 'browser-opera',
      group: 'browsers',
      title: 'Caché de Opera / Opera GX',
      desc: 'Solo archivos temporales web y GPUCache de Opera / Opera GX.',
      safeDefault: true,
      paths: existingPaths([
        path.join(LOCAL, 'Opera Software', 'Opera GX Stable', 'Cache'),
        path.join(LOCAL, 'Opera Software', 'Opera GX Stable', 'Code Cache'),
        path.join(LOCAL, 'Opera Software', 'Opera GX Stable', 'GPUCache'),
        path.join(LOCAL, 'Opera Software', 'Opera Stable', 'Cache'),
        path.join(LOCAL, 'Opera Software', 'Opera Stable', 'Code Cache'),
        path.join(LOCAL, 'Opera Software', 'Opera Stable', 'GPUCache')
      ])
    },

    // ===== APPS DE ESCRITORIO =====
    {
      id: 'apps-chat-media',
      group: 'apps',
      title: 'Caché de Discord / Teams / Spotify',
      desc: 'Imágenes, caché web y temporales de apps Electron de uso diario.',
      safeDefault: true,
      paths: existingPaths([
        path.join(ROAMING, 'discord', 'Cache'),
        path.join(ROAMING, 'discord', 'Code Cache'),
        path.join(ROAMING, 'discord', 'GPUCache'),
        path.join(ROAMING, 'Microsoft', 'Teams', 'Cache'),
        path.join(ROAMING, 'Microsoft', 'Teams', 'GPUCache'),
        path.join(LOCAL, 'Spotify', 'Data')
      ])
    },

    // ===== DEV, DOCKER & IA (ANTIGRAVITY / VS CODE / NPM / PIP) =====
    {
      id: 'ai-antigravity',
      group: 'dev',
      title: 'Caché y Logs de Antigravity / Gemini',
      desc: 'Limpia solo cachés de Chromium, logs y grabaciones temporales (NO borra tus skills, MCP ni configuraciones).',
      safeDefault: true,
      paths: existingPaths([
        path.join(ROAMING, 'Antigravity', 'Cache'),
        path.join(ROAMING, 'Antigravity', 'CachedData'),
        path.join(ROAMING, 'Antigravity', 'Code Cache'),
        path.join(ROAMING, 'Antigravity', 'GPUCache'),
        path.join(ROAMING, 'Antigravity', 'logs'),
        path.join(HOME, '.gemini', 'antigravity', 'browser_recordings'),
        path.join(HOME, '.gemini', 'antigravity', 'code_tracker')
      ])
    },
    {
      id: 'dev-vscode',
      group: 'dev',
      title: 'Caché de VS Code / Cursor',
      desc: 'Caché de Electron, CachedData y logs antiguos de editores de código.',
      safeDefault: true,
      paths: existingPaths([
        path.join(ROAMING, 'Code', 'Cache'),
        path.join(ROAMING, 'Code', 'CachedData'),
        path.join(ROAMING, 'Code', 'Code Cache'),
        path.join(ROAMING, 'Code', 'GPUCache'),
        path.join(ROAMING, 'Code', 'logs'),
        path.join(ROAMING, 'Cursor', 'Cache'),
        path.join(ROAMING, 'Cursor', 'CachedData'),
        path.join(ROAMING, 'Cursor', 'Code Cache')
      ])
    },
    {
      id: 'dev-pkg-caches',
      group: 'dev',
      title: 'Caché de Paquetes (npm / pip / Electron)',
      desc: 'Descargas en caché de npm, Python pip, Electron y electron-builder (se vuelven a bajar si se necesitan).',
      safeDefault: true,
      paths: existingPaths([
        path.join(LOCAL, 'npm-cache'),
        path.join(ROAMING, 'npm-cache'),
        path.join(LOCAL, 'pip', 'Cache'),
        path.join(LOCAL, 'electron', 'Cache'),
        path.join(LOCAL, 'electron-builder', 'Cache')
      ])
    },
    {
      id: 'dev-docker',
      group: 'dev',
      title: 'Docker: Build Cache e Imágenes sin usar',
      desc: 'Ejecuta "docker builder prune -f" y "docker image prune -f". NUNCA borra volúmenes ni bases de datos.',
      safeDefault: false,
      special: 'docker',
      paths: []
    }
  ];
}

async function measureDirAsync(dirPath) {
  let bytes = 0;
  let files = 0;
  const stack = [dirPath];

  while (stack.length > 0) {
    const curr = stack.pop();
    let entries;
    try {
      entries = await fs.promises.readdir(curr, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const ent of entries) {
      if (ent.isSymbolicLink()) continue;
      const full = path.join(curr, ent.name);
      if (ent.isDirectory()) {
        stack.push(full);
      } else if (ent.isFile()) {
        try {
          const st = await fs.promises.lstat(full);
          bytes += st.size || 0;
          files++;
        } catch {}
      }
    }
  }
  return { bytes, files };
}

function measureRecycleBin() {
  return new Promise((resolve) => {
    const ps = `
$shell = New-Object -ComObject Shell.Application
$bin = $shell.Namespace(10)
$bytes = 0; $count = 0
foreach ($item in $bin.Items()) { $bytes += [double]$item.Size; $count++ }
[PSCustomObject]@{ bytes = $bytes; files = $count } | ConvertTo-Json -Compress
`;
    execFile(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', ps],
      { windowsHide: true, timeout: 8000 },
      (err, stdout) => {
        if (err || !stdout || !stdout.trim()) {
          resolve({ bytes: 0, files: 0 });
          return;
        }
        try {
          const d = JSON.parse(stdout.trim());
          resolve({ bytes: Number(d.bytes) || 0, files: Number(d.files) || 0 });
        } catch {
          resolve({ bytes: 0, files: 0 });
        }
      }
    );
  });
}

function parseDockerSizeToBytes(str) {
  if (!str) return 0;
  const m = String(str).trim().match(/([\d.]+)\s*(B|kB|KB|MB|GB|TB)/i);
  if (!m) return 0;
  const val = parseFloat(m[1]) || 0;
  const unit = m[2].toUpperCase();
  const mult = { B: 1, KB: 1024, MB: 1024 ** 2, GB: 1024 ** 3, TB: 1024 ** 4 };
  return Math.round(val * (mult[unit] || 1));
}

function measureDockerReclaimable() {
  return new Promise((resolve) => {
    execFile(
      'docker',
      ['system', 'df', '--format', '{{json .}}'],
      { windowsHide: true, timeout: 7000 },
      (err, stdout) => {
        if (err || !stdout || !stdout.trim()) {
          resolve({ available: false, bytes: 0, files: 0, note: 'Docker no está activo o no instalado' });
          return;
        }
        try {
          let totalReclaimable = 0;
          const details = [];
          const lines = stdout.trim().split(/\r?\n/);
          for (const line of lines) {
            const obj = JSON.parse(line);
            // Skip Volumes — we never prune volumes automatically
            if (/volume/i.test(obj.Type || '')) continue;
            const b = parseDockerSizeToBytes(obj.Reclaimable);
            totalReclaimable += b;
            if (b > 0) details.push(`${obj.Type}: ${obj.Reclaimable}`);
          }
          resolve({
            available: true,
            bytes: totalReclaimable,
            files: details.length,
            note: details.length ? details.join(' • ') : 'Docker limpio (0 B recuperables)'
          });
        } catch {
          resolve({ available: false, bytes: 0, files: 0, note: 'No se pudo leer docker system df' });
        }
      }
    );
  });
}

async function measureDownloadsInstallers(dirPath) {
  let bytes = 0;
  let files = 0;
  try {
    const entries = await fs.promises.readdir(dirPath, { withFileTypes: true });
    for (const ent of entries) {
      if (!ent.isFile() || !/\.(exe|msi|msix|msp)$/i.test(ent.name)) continue;
      try {
        const st = await fs.promises.lstat(path.join(dirPath, ent.name));
        bytes += st.size || 0;
        files++;
      } catch {}
    }
  } catch {}
  return { bytes, files };
}

async function cleanDownloadsInstallers(dirPath) {
  let freedBytes = 0;
  let deletedCount = 0;
  let skippedCount = 0;
  try {
    const entries = await fs.promises.readdir(dirPath, { withFileTypes: true });
    for (const ent of entries) {
      if (!ent.isFile() || !/\.(exe|msi|msix|msp)$/i.test(ent.name)) continue;
      const full = path.join(dirPath, ent.name);
      try {
        const st = await fs.promises.lstat(full);
        await fs.promises.unlink(full);
        freedBytes += st.size || 0;
        deletedCount++;
      } catch {
        skippedCount++;
      }
    }
  } catch {}
  return { freedBytes, deletedCount, skippedCount };
}

async function measureThumbCache(dirPath) {
  let bytes = 0;
  let files = 0;
  try {
    const entries = await fs.promises.readdir(dirPath, { withFileTypes: true });
    for (const ent of entries) {
      if (!ent.isFile() || !/^(thumbcache|iconcache)_.*\.db$/i.test(ent.name)) continue;
      try {
        const st = await fs.promises.lstat(path.join(dirPath, ent.name));
        bytes += st.size || 0;
        files++;
      } catch {}
    }
  } catch {}
  return { bytes, files };
}

async function cleanThumbCache(dirPath) {
  let freedBytes = 0;
  let deletedCount = 0;
  let skippedCount = 0;
  try {
    const entries = await fs.promises.readdir(dirPath, { withFileTypes: true });
    for (const ent of entries) {
      if (!ent.isFile() || !/^(thumbcache|iconcache)_.*\.db$/i.test(ent.name)) continue;
      const full = path.join(dirPath, ent.name);
      try {
        const st = await fs.promises.lstat(full);
        await fs.promises.unlink(full);
        freedBytes += st.size || 0;
        deletedCount++;
      } catch {
        skippedCount++;
      }
    }
  } catch {}
  return { freedBytes, deletedCount, skippedCount };
}

function runDismWinSxSCleanup() {
  return new Promise((resolve, reject) => {
    execFile(
      'dism.exe',
      ['/Online', '/Cleanup-Image', '/StartComponentCleanup'],
      { windowsHide: true, timeout: 600000 },
      (err, stdout) => {
        if (err) {
          reject(new Error('Limpieza WinSxS requiere ejecutar SOSPC como Administrador.'));
          return;
        }
        resolve({ ok: true, log: String(stdout || '').trim() });
      }
    );
  });
}

function getHibernationStatus() {
  const hiberPath = 'C:\\hiberfil.sys';
  try {
    const st = fs.lstatSync(hiberPath);
    if (st && st.size > 0) {
      return { enabled: true, sizeBytes: st.size };
    }
  } catch {}
  try {
    const { execFileSync } = require('child_process');
    const out = execFileSync(
      'powershell.exe',
      [
        '-NoProfile',
        '-NonInteractive',
        '-Command',
        "$f = Get-Item 'C:\\hiberfil.sys' -Force -ErrorAction SilentlyContinue; if ($f) { $f.Length } else { 0 }"
      ],
      { windowsHide: true, timeout: 4000 }
    )
      .toString('utf8')
      .trim();
    const bytes = parseInt(out, 10) || 0;
    if (bytes > 0) return { enabled: true, sizeBytes: bytes };
  } catch {}
  return { enabled: false, sizeBytes: 0 };
}

function setHibernationEnabled(enabled) {
  return new Promise((resolve, reject) => {
    const mode = enabled ? 'on' : 'off';
    const ps = `Start-Process powercfg.exe -ArgumentList '/h ${mode}' -Verb RunAs -Wait -WindowStyle Hidden`;
    execFile(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', ps],
      { windowsHide: true, timeout: 25000 },
      (err) => {
        if (err) {
          reject(new Error('Se requieren permisos de Administrador (UAC) para cambiar la Hibernación.'));
          return;
        }
        resolve(getHibernationStatus());
      }
    );
  });
}

async function scanTempCategories() {
  const targets = getCleanerTargets();
  const results = await Promise.all(
    targets.map(async (t) => {
      if (t.special === 'recycle-bin') {
        const m = await measureRecycleBin();
        return { ...t, sizeBytes: m.bytes, fileCount: m.files, available: true };
      }
      if (t.special === 'docker') {
        const d = await measureDockerReclaimable();
        return {
          ...t,
          sizeBytes: d.bytes,
          fileCount: d.files,
          available: d.available,
          extraNote: d.note
        };
      }
      if (t.special === 'thumbcache') {
        const m = t.paths.length ? await measureThumbCache(t.paths[0]) : { bytes: 0, files: 0 };
        return { ...t, sizeBytes: m.bytes, fileCount: m.files, available: t.paths.length > 0 };
      }
      if (t.special === 'downloads-installers') {
        const m = t.paths.length ? await measureDownloadsInstallers(t.paths[0]) : { bytes: 0, files: 0 };
        return { ...t, sizeBytes: m.bytes, fileCount: m.files, available: t.paths.length > 0 };
      }
      if (t.special === 'winsxs') {
        return {
          ...t,
          sizeBytes: 1,
          fileCount: 0,
          available: true,
          extraNote: 'Opcional (Admin) — ejecuta DISM /StartComponentCleanup para liberar 2 a 10 GB'
        };
      }
      let sizeBytes = 0;
      let fileCount = 0;
      for (const p of t.paths) {
        const m = await measureDirAsync(p);
        sizeBytes += m.bytes;
        fileCount += m.files;
      }
      return {
        ...t,
        sizeBytes,
        fileCount,
        available: t.paths.length > 0
      };
    })
  );

  // Sort heaviest first inside each group, keep total
  const totalBytes = results.reduce((acc, r) => acc + (r.special === 'winsxs' ? 0 : r.sizeBytes || 0), 0);
  return { totalBytes, items: results, hibernation: getHibernationStatus() };
}

async function cleanDirectoryContents(dirPath) {
  let freedBytes = 0;
  let deletedCount = 0;
  let skippedCount = 0;

  let entries;
  try {
    entries = await fs.promises.readdir(dirPath, { withFileTypes: true });
  } catch {
    return { freedBytes: 0, deletedCount: 0, skippedCount: 1 };
  }

  for (const ent of entries) {
    if (ent.isSymbolicLink()) continue;
    const full = path.join(dirPath, ent.name);
    try {
      if (ent.isDirectory()) {
        const before = await measureDirAsync(full);
        await fs.promises.rm(full, { recursive: true, force: true, maxRetries: 1 });
        freedBytes += before.bytes;
        deletedCount += Math.max(1, before.files);
      } else {
        const st = await fs.promises.lstat(full);
        await fs.promises.unlink(full);
        freedBytes += st.size || 0;
        deletedCount++;
      }
    } catch {
      skippedCount++;
    }
  }

  return { freedBytes, deletedCount, skippedCount };
}

function emptyRecycleBin() {
  return new Promise((resolve) => {
    execFile(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', 'Clear-RecycleBin -Force -ErrorAction SilentlyContinue'],
      { windowsHide: true, timeout: 15000 },
      () => resolve({ ok: true })
    );
  });
}

function pruneDockerSafe() {
  return new Promise((resolve) => {
    const cmd = 'docker container prune -f & docker image prune -f & docker builder prune -f';
    execFile(
      'cmd.exe',
      ['/c', cmd],
      { windowsHide: true, timeout: 120000 },
      (err, stdout) => {
        resolve({ ok: !err, log: (stdout || '').trim() });
      }
    );
  });
}

function stopEdgeUpdateLocks() {
  return new Promise((resolve) => {
    const ps =
      `Stop-Service -Name edgeupdate,edgeupdatem,gupdate,gupdatem -Force -ErrorAction SilentlyContinue; ` +
      `Stop-Process -Name MicrosoftEdgeUpdate,GoogleUpdate -Force -ErrorAction SilentlyContinue`;
    execFile(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', ps],
      { windowsHide: true, timeout: 10000 },
      () => resolve()
    );
  });
}

function stopWinUpdateServices() {
  return new Promise((resolve) => {
    const ps = `Stop-Service -Name wuauserv,bits,DoSvc -Force -ErrorAction SilentlyContinue`;
    execFile(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', ps],
      { windowsHide: true, timeout: 15000 },
      () => resolve()
    );
  });
}

function startWinUpdateServices() {
  return new Promise((resolve) => {
    const ps = `Start-Service -Name wuauserv -ErrorAction SilentlyContinue`;
    execFile(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', ps],
      { windowsHide: true, timeout: 10000 },
      () => resolve()
    );
  });
}

async function cleanSelectedCategories(selectedIds = [], onProgress) {
  const targets = getCleanerTargets().filter((t) => selectedIds.includes(t.id));
  let totalFreed = 0;
  let totalDeleted = 0;
  let totalSkipped = 0;
  const details = [];

  const needsWinUpdateStop = targets.some(
    (t) => t.id === 'win-update-cache' || t.id === 'win-delivery-opt'
  );
  const needsEdgeUpdateStop = targets.some((t) => t.id === 'win-browser-update-installers');

  if (needsEdgeUpdateStop) {
    onProgress?.({ index: 0, total: targets.length, title: 'Liberando bloqueo de EdgeUpdate / ChromeUpdate...' });
    await stopEdgeUpdateLocks();
  }
  if (needsWinUpdateStop) {
    onProgress?.({ index: 0, total: targets.length, title: 'Pausando Windows Update temporalmente...' });
    await stopWinUpdateServices();
  }

  try {
    for (let i = 0; i < targets.length; i++) {
      const t = targets[i];
      onProgress?.({
        index: i + 1,
        total: targets.length,
        title: t.title
      });

      if (t.special === 'recycle-bin') {
        const before = await measureRecycleBin();
        await emptyRecycleBin();
        totalFreed += before.bytes;
        totalDeleted += before.files;
        details.push({ id: t.id, title: t.title, freedBytes: before.bytes });
        continue;
      }

      if (t.special === 'docker') {
        const before = await measureDockerReclaimable();
        if (before.available) {
          await pruneDockerSafe();
          const after = await measureDockerReclaimable();
          const diff = Math.max(0, before.bytes - after.bytes);
          totalFreed += diff;
          details.push({ id: t.id, title: t.title, freedBytes: diff });
        }
        continue;
      }

      if (t.special === 'thumbcache') {
        let itemFreed = 0;
        for (const p of t.paths) {
          const res = await cleanThumbCache(p);
          itemFreed += res.freedBytes;
          totalDeleted += res.deletedCount;
          totalSkipped += res.skippedCount;
        }
        totalFreed += itemFreed;
        details.push({ id: t.id, title: t.title, freedBytes: itemFreed });
        continue;
      }

      if (t.special === 'downloads-installers') {
        let itemFreed = 0;
        for (const p of t.paths) {
          const res = await cleanDownloadsInstallers(p);
          itemFreed += res.freedBytes;
          totalDeleted += res.deletedCount;
          totalSkipped += res.skippedCount;
        }
        totalFreed += itemFreed;
        details.push({ id: t.id, title: t.title, freedBytes: itemFreed });
        continue;
      }

      if (t.special === 'winsxs') {
        await runDismWinSxSCleanup();
        details.push({ id: t.id, title: t.title, freedBytes: 0 });
        continue;
      }

      let itemFreed = 0;
      for (const p of t.paths) {
        const res = await cleanDirectoryContents(p);
        itemFreed += res.freedBytes;
        totalDeleted += res.deletedCount;
        totalSkipped += res.skippedCount;
      }
      totalFreed += itemFreed;
      details.push({ id: t.id, title: t.title, freedBytes: itemFreed });
    }
  } finally {
    if (needsWinUpdateStop) {
      await startWinUpdateServices();
    }
  }

  return {
    totalFreed,
    totalDeleted,
    totalSkipped,
    details
  };
}

module.exports = {
  scanTempCategories,
  cleanSelectedCategories,
  getHibernationStatus,
  setHibernationEnabled
};
