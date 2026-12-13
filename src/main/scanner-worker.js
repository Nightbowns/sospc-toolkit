const { parentPort, workerData } = require('worker_threads');
const fs = require('fs');
const path = require('path');

const CATEGORY_MAP = {
  // Video
  mp4: 'videos', mkv: 'videos', avi: 'videos', mov: 'videos', wmv: 'videos',
  flv: 'videos', webm: 'videos', m4v: 'videos', mpg: 'videos', mpeg: 'videos', ts: 'videos',
  // Images
  jpg: 'images', jpeg: 'images', png: 'images', gif: 'images', webp: 'images',
  bmp: 'images', svg: 'images', ico: 'images', tiff: 'images', tif: 'images',
  psd: 'images', raw: 'images', heic: 'images',
  // Audio
  mp3: 'audio', wav: 'audio', flac: 'audio', aac: 'audio', ogg: 'audio',
  m4a: 'audio', wma: 'audio', opus: 'audio',
  // Archives & Disk Images
  zip: 'archives', rar: 'archives', '7z': 'archives', tar: 'archives', gz: 'archives',
  bz2: 'archives', xz: 'archives', iso: 'archives', img: 'archives', vhd: 'archives', vhdx: 'archives',
  // Installers & Executables
  exe: 'installers', msi: 'installers', msix: 'installers', cab: 'installers',
  apk: 'installers', dmg: 'installers', deb: 'installers',
  // Documents
  pdf: 'documents', doc: 'documents', docx: 'documents', xls: 'documents', xlsx: 'documents',
  ppt: 'documents', pptx: 'documents', txt: 'documents', rtf: 'documents', csv: 'documents',
  odt: 'documents', ods: 'documents', md: 'documents', epub: 'documents',
  // System / Temp / Logs
  tmp: 'system', temp: 'system', log: 'system', bak: 'system', old: 'system',
  dmp: 'system', sys: 'system', dll: 'system', msi_cache: 'system', etl: 'system'
};

function getCategory(filename) {
  const dot = filename.lastIndexOf('.');
  if (dot <= 0 || dot === filename.length - 1) return 'other';
  const ext = filename.slice(dot + 1).toLowerCase();
  return CATEGORY_MAP[ext] || 'other';
}

function getExtension(filename) {
  const dot = filename.lastIndexOf('.');
  if (dot <= 0 || dot === filename.length - 1) return '';
  return filename.slice(dot + 1).toLowerCase();
}

function normalizePath(p) {
  const resolved = path.resolve(p);
  if (resolved.length > 3 && resolved.endsWith(path.sep)) {
    return resolved.slice(0, -1);
  }
  return resolved;
}

const rootPath = normalizePath(workerData.rootPath);
const folders = new Map(); // normalizedPath -> { path, name, parentPath, size, fileCount, dirCount, mtime, subDirs: [], files: [] }
const categories = {
  videos: { size: 0, count: 0 },
  images: { size: 0, count: 0 },
  audio: { size: 0, count: 0 },
  archives: { size: 0, count: 0 },
  installers: { size: 0, count: 0 },
  documents: { size: 0, count: 0 },
  system: { size: 0, count: 0 },
  other: { size: 0, count: 0 }
};

const TOP_FILES_LIMIT = 150;
let topFiles = []; // kept trimmed to largest files
let topMinSize = 0;

let cancelled = false;
let filesScanned = 0;
let dirsScanned = 0;
let accessErrors = 0;
let totalBytes = 0;
let lastProgressSent = 0;
let currentScanPath = rootPath;
const startTime = Date.now();

function maybeAddTopFile(fileInfo) {
  if (topFiles.length < TOP_FILES_LIMIT || fileInfo.size > topMinSize) {
    topFiles.push(fileInfo);
    if (topFiles.length >= TOP_FILES_LIMIT * 2) {
      topFiles.sort((a, b) => b.size - a.size);
      topFiles.length = TOP_FILES_LIMIT;
      topMinSize = topFiles[topFiles.length - 1].size;
    }
  }
}

function finalizeTopFiles() {
  topFiles.sort((a, b) => b.size - a.size);
  if (topFiles.length > TOP_FILES_LIMIT) {
    topFiles.length = TOP_FILES_LIMIT;
  }
  topMinSize = topFiles.length === TOP_FILES_LIMIT ? topFiles[topFiles.length - 1].size : 0;
}

function sendProgress(force = false) {
  const now = Date.now();
  if (!force && now - lastProgressSent < 180) return;
  lastProgressSent = now;
  parentPort.postMessage({
    type: 'progress',
    filesScanned,
    dirsScanned,
    totalBytes,
    accessErrors,
    currentPath: currentScanPath,
    elapsedMs: now - startTime
  });
}

const SECRET_EXTS = new Set([
  'kdbx', 'pfx', 'p12', 'pem', 'key', 'ppk', 'ovpn', 'pst', 'ost', 'rdp', 'jks', 'keystore', 'env'
]);

const SYSTEM_OR_APP_SEGMENTS = [
  '\\windows\\', '\\program files\\', '\\program files (x86)\\', '\\programdata\\',
  '\\$recycle.bin\\', '\\system volume information\\', '\\recovery\\', '\\perflogs\\',
  '\\node_modules\\', '\\.git\\', '\\.cache\\', '\\cache\\', '\\appdata\\local\\temp\\',
  '\\appdata\\local\\packages\\', '\\riot games\\', '\\steamlibrary\\', '\\steamapps\\',
  '\\epic games\\', '\\gog games\\', '\\xboxgames\\', '\\ea games\\', '\\ubisoft\\'
];

const PERSONAL_PATH_HINTS = [
  '\\desktop', '\\escritorio', '\\documents', '\\documentos', '\\pictures', '\\imágenes',
  '\\imagenes', '\\downloads', '\\descargas', '\\videos', '\\music', '\\música',
  '\\onedrive', '\\dropbox', '\\google drive', '\\whatsapp', '\\telegram', '\\fotos',
  '\\photos', '\\respaldo', '\\backup', '\\backups', '\\facturas', '\\contabilidad',
  '\\clientes', '\\personal', '\\privado', '\\scans', '\\escaneos'
];

function isSystemOrAppPath(normPath) {
  const lp = `\\${(normPath || '').toLowerCase()}\\`;
  if (/^\\[a-z]:\\(windows|program files|program files \(x86\)|programdata|\$recycle\.bin|system volume information|riot games|gog games|epic games|xboxgames)\\?$/i.test(lp)) {
    return true;
  }
  return SYSTEM_OR_APP_SEGMENTS.some((seg) => lp.includes(seg));
}

function hasPersonalPathHint(normPath) {
  const lp = (normPath || '').toLowerCase();
  return PERSONAL_PATH_HINTS.some((hint) => lp.includes(hint));
}

function computeFolderSensitivity(node) {
  const p = node.path || '';
  const lp = p.toLowerCase();
  const isSysApp = isSystemOrAppPath(p);
  const isPersonalHint = hasPersonalPathHint(p);
  const isUsersTree = lp.includes('\\users\\') && !lp.includes('\\appdata\\');
  const isRootUsers = /^[a-z]:\\users$/i.test(p);

  const reasons = [];
  let level = 'none'; // none | medium | high

  if (node.secretCount > 0 && !isSysApp) {
    reasons.push(`Claves/respaldos (${node.secretCount})`);
    level = 'high';
  }

  if (!isSysApp && (isPersonalHint || isUsersTree || isRootUsers)) {
    if (node.docCount >= 3 || node.docBytes >= 2 * 1024 * 1024) {
      reasons.push(`Documentos (${node.docCount})`);
      level = 'high';
    }
    if (node.imgCount >= 10 || node.imgBytes >= 20 * 1024 * 1024) {
      reasons.push(`Imágenes/Fotos (${node.imgCount})`);
      level = level === 'high' ? 'high' : 'high';
    }
    if (node.vidCount >= 2 || node.vidBytes >= 100 * 1024 * 1024) {
      reasons.push(`Videos (${node.vidCount})`);
      if (level === 'none') level = 'medium';
    }
    if (isPersonalHint && level === 'none' && node.fileCount > 0) {
      reasons.push('Carpeta personal');
      level = 'medium';
    }
  } else if (!isSysApp && !lp.includes('\\appdata\\')) {
    // Non-system folders on secondary drives or custom root folders
    if (node.docCount >= 15 && node.docBytes >= 5 * 1024 * 1024) {
      reasons.push(`Documentos (${node.docCount})`);
      if (level === 'none') level = 'medium';
    }
    if (node.imgCount >= 40 && node.imgBytes >= 50 * 1024 * 1024) {
      reasons.push(`Imágenes (${node.imgCount})`);
      if (level === 'none') level = 'medium';
    }
  }

  return { level, reasons: reasons.slice(0, 3) };
}

function createFolderNode(dirPath, parentPath) {
  const name = path.basename(dirPath) || dirPath;
  const node = {
    path: dirPath,
    name,
    parentPath,
    size: 0,
    fileCount: 0,
    dirCount: 0,
    mtime: 0,
    docCount: 0,
    docBytes: 0,
    imgCount: 0,
    imgBytes: 0,
    vidCount: 0,
    vidBytes: 0,
    secretCount: 0,
    sensitivity: 'none',
    sensitivityReasons: [],
    subDirs: [],
    files: []
  };
  folders.set(dirPath, node);
  return node;
}

const CONCURRENCY = 48;
let activeWorkers = 0;
const queue = [];
let scanResolve = null;

function enqueue(dirPath, parentPath) {
  queue.push({ dirPath, parentPath });
  pump();
}

function pump() {
  while (activeWorkers < CONCURRENCY && queue.length > 0 && !cancelled) {
    const item = queue.shift();
    activeWorkers++;
    scanDirectory(item.dirPath, item.parentPath)
      .catch(() => {})
      .finally(() => {
        activeWorkers--;
        if (cancelled) {
          queue.length = 0;
        }
        if (activeWorkers === 0 && (queue.length === 0 || cancelled)) {
          if (scanResolve) {
            const r = scanResolve;
            scanResolve = null;
            r();
          }
        } else {
          pump();
        }
      });
  }
}

async function scanDirectory(dirPath, parentPath) {
  if (cancelled) return;
  const node = folders.get(dirPath) || createFolderNode(dirPath, parentPath);
  dirsScanned++;
  currentScanPath = dirPath;
  sendProgress(false);

  let entries;
  try {
    entries = await fs.promises.readdir(dirPath, { withFileTypes: true });
  } catch {
    accessErrors++;
    return;
  }

  for (let i = 0; i < entries.length; i++) {
    if (cancelled) return;
    const entry = entries[i];
    const fullPath = path.join(dirPath, entry.name);

    // Skip symbolic links / junctions to avoid infinite loops and double counting
    if (entry.isSymbolicLink()) continue;

    if (entry.isDirectory()) {
      const normSub = normalizePath(fullPath);
      if (!folders.has(normSub)) {
        createFolderNode(normSub, dirPath);
        node.subDirs.push(normSub);
        enqueue(normSub, dirPath);
      }
    } else if (entry.isFile()) {
      try {
        const stat = await fs.promises.lstat(fullPath);
        if (stat.isSymbolicLink()) continue;
        const size = stat.size || 0;
        const mtime = stat.mtimeMs || 0;
        const category = getCategory(entry.name);
        const ext = getExtension(entry.name);

        node.files.push({
          name: entry.name,
          path: fullPath,
          size,
          mtime,
          category,
          ext
        });
        node.size += size;
        node.fileCount += 1;
        if (mtime > node.mtime) node.mtime = mtime;

        filesScanned++;
        totalBytes += size;
        categories[category].size += size;
        categories[category].count += 1;

        if (size > 0) {
          maybeAddTopFile({
            name: entry.name,
            path: fullPath,
            dir: dirPath,
            size,
            mtime,
            category,
            ext
          });
        }
      } catch {
        accessErrors++;
      }
    }
  }
}

function aggregateBottomUp() {
  // Build post-order traversal iteratively to avoid stack overflow on very deep trees
  const stack = [rootPath];
  const order = [];
  while (stack.length > 0) {
    const p = stack.pop();
    const node = folders.get(p);
    if (!node) continue;
    order.push(node);
    for (let i = 0; i < node.subDirs.length; i++) {
      stack.push(node.subDirs[i]);
    }
  }

  for (let i = order.length - 1; i >= 0; i--) {
    const node = order[i];
    let totalSize = 0;
    let totalFiles = node.files.length;
    let totalDirs = node.subDirs.length;
    let latestMtime = node.mtime;
    let docCount = 0;
    let docBytes = 0;
    let imgCount = 0;
    let imgBytes = 0;
    let vidCount = 0;
    let vidBytes = 0;
    let secretCount = 0;

    for (let f = 0; f < node.files.length; f++) {
      const fl = node.files[f];
      totalSize += fl.size;
      if (fl.category === 'documents') { docCount++; docBytes += fl.size; }
      else if (fl.category === 'images') { imgCount++; imgBytes += fl.size; }
      else if (fl.category === 'videos') { vidCount++; vidBytes += fl.size; }
      if (SECRET_EXTS.has(fl.ext)) secretCount++;
    }
    for (let d = 0; d < node.subDirs.length; d++) {
      const child = folders.get(node.subDirs[d]);
      if (child) {
        totalSize += child.size;
        totalFiles += child.fileCount;
        totalDirs += child.dirCount;
        docCount += child.docCount;
        docBytes += child.docBytes;
        imgCount += child.imgCount;
        imgBytes += child.imgBytes;
        vidCount += child.vidCount;
        vidBytes += child.vidBytes;
        secretCount += child.secretCount;
        if (child.mtime > latestMtime) latestMtime = child.mtime;
      }
    }
    node.size = totalSize;
    node.fileCount = totalFiles;
    node.dirCount = totalDirs;
    node.mtime = latestMtime;
    node.docCount = docCount;
    node.docBytes = docBytes;
    node.imgCount = imgCount;
    node.imgBytes = imgBytes;
    node.vidCount = vidCount;
    node.vidBytes = vidBytes;
    node.secretCount = secretCount;
    const sens = computeFolderSensitivity(node);
    node.sensitivity = sens.level;
    node.sensitivityReasons = sens.reasons;
  }
}

function getFolderInspectPayload(targetPath) {
  const norm = normalizePath(targetPath);
  const node = folders.get(norm);
  if (!node) return null;

  const topSubDirs = [];
  for (let i = 0; i < node.subDirs.length; i++) {
    const c = folders.get(node.subDirs[i]);
    if (c) {
      topSubDirs.push({
        name: c.name,
        size: c.size,
        fileCount: c.fileCount,
        sensitivity: c.sensitivity
      });
    }
  }
  topSubDirs.sort((a, b) => b.size - a.size);

  // Gather extension stats and sample heaviest files from this folder and direct children (fast)
  const extMap = new Map();
  const sampleFiles = [];
  const collectFromNode = (n) => {
    for (let i = 0; i < n.files.length; i++) {
      const f = n.files[i];
      const extKey = f.ext || '(sin ext)';
      const cur = extMap.get(extKey) || { ext: extKey, count: 0, size: 0 };
      cur.count += 1;
      cur.size += f.size;
      extMap.set(extKey, cur);
      sampleFiles.push({ name: f.name, ext: f.ext, size: f.size, category: f.category });
    }
  };

  collectFromNode(node);
  // Sample up to 25 heaviest immediate subfolders so AI sees real content even in parent dirs
  for (let i = 0; i < Math.min(topSubDirs.length, 25); i++) {
    const subNode = folders.get(path.join(node.path, topSubDirs[i].name));
    if (subNode) collectFromNode(subNode);
  }

  sampleFiles.sort((a, b) => b.size - a.size);
  const topExtensions = Array.from(extMap.values())
    .sort((a, b) => b.size - a.size)
    .slice(0, 10);

  return {
    path: node.path,
    name: node.name,
    size: node.size,
    fileCount: node.fileCount,
    dirCount: node.dirCount,
    mtime: node.mtime,
    sensitivity: node.sensitivity,
    sensitivityReasons: node.sensitivityReasons,
    docCount: node.docCount,
    docBytes: node.docBytes,
    imgCount: node.imgCount,
    imgBytes: node.imgBytes,
    vidCount: node.vidCount,
    vidBytes: node.vidBytes,
    secretCount: node.secretCount,
    topSubDirs: topSubDirs.slice(0, 12),
    sampleFiles: sampleFiles.slice(0, 14),
    topExtensions
  };
}

function getChildrenPayload(targetPath) {
  const norm = normalizePath(targetPath);
  const node = folders.get(norm);
  if (!node) return null;

  const rootNode = folders.get(rootPath);
  const rootSize = rootNode ? rootNode.size : 0;
  const parentSize = node.size || 0;

  const items = [];
  for (let i = 0; i < node.subDirs.length; i++) {
    const child = folders.get(node.subDirs[i]);
    if (!child) continue;
    items.push({
      type: 'dir',
      name: child.name,
      path: child.path,
      size: child.size,
      fileCount: child.fileCount,
      dirCount: child.dirCount,
      mtime: child.mtime,
      sensitivity: child.sensitivity || 'none',
      sensitivityReasons: child.sensitivityReasons || [],
      docCount: child.docCount || 0,
      imgCount: child.imgCount || 0,
      secretCount: child.secretCount || 0,
      percentOfParent: parentSize > 0 ? Math.round((child.size / parentSize) * 1000) / 10 : 0,
      percentOfRoot: rootSize > 0 ? Math.round((child.size / rootSize) * 1000) / 10 : 0
    });
  }

  for (let i = 0; i < node.files.length; i++) {
    const f = node.files[i];
    items.push({
      type: 'file',
      name: f.name,
      path: f.path,
      size: f.size,
      mtime: f.mtime,
      category: f.category,
      ext: f.ext,
      percentOfParent: parentSize > 0 ? Math.round((f.size / parentSize) * 1000) / 10 : 0,
      percentOfRoot: rootSize > 0 ? Math.round((f.size / rootSize) * 1000) / 10 : 0
    });
  }

  items.sort((a, b) => b.size - a.size);

  // Build breadcrumbs from rootPath to norm
  const breadcrumbs = [];
  let cursor = node;
  while (cursor) {
    breadcrumbs.unshift({ name: cursor.name, path: cursor.path });
    cursor = cursor.parentPath ? folders.get(cursor.parentPath) : null;
  }

  return {
    path: node.path,
    name: node.name,
    size: node.size,
    fileCount: node.fileCount,
    dirCount: node.dirCount,
    parentPath: node.parentPath,
    breadcrumbs,
    items
  };
}

function searchNodes(query, minSizeBytes = 0, categoryFilter = 'all') {
  const q = (query || '').trim().toLowerCase();
  const matches = [];
  const MAX_RESULTS = 200;

  for (const node of folders.values()) {
    for (let i = 0; i < node.files.length; i++) {
      const f = node.files[i];
      if (f.size < minSizeBytes) continue;
      if (categoryFilter !== 'all' && f.category !== categoryFilter) continue;
      if (q && !f.name.toLowerCase().includes(q) && !f.path.toLowerCase().includes(q)) continue;
      matches.push({
        type: 'file',
        name: f.name,
        path: f.path,
        dir: node.path,
        size: f.size,
        mtime: f.mtime,
        category: f.category,
        ext: f.ext
      });
    }
  }

  matches.sort((a, b) => b.size - a.size);
  return matches.slice(0, MAX_RESULTS);
}

function removeNodeFromTree(targetPath) {
  const norm = normalizePath(targetPath);

  // Case 1: Directory removal
  if (folders.has(norm)) {
    const targetNode = folders.get(norm);
    const removedSize = targetNode.size;
    const removedFiles = targetNode.fileCount;
    const removedDirs = targetNode.dirCount + 1;

    // Collect all nested folder paths and subtract categories
    const stack = [norm];
    const removedPaths = new Set();
    while (stack.length > 0) {
      const p = stack.pop();
      const n = folders.get(p);
      if (!n) continue;
      removedPaths.add(p);
      for (const f of n.files) {
        if (categories[f.category]) {
          categories[f.category].size = Math.max(0, categories[f.category].size - f.size);
          categories[f.category].count = Math.max(0, categories[f.category].count - 1);
        }
      }
      for (const sd of n.subDirs) stack.push(sd);
    }

    // Remove from parent's subDirs
    if (targetNode.parentPath) {
      const parent = folders.get(targetNode.parentPath);
      if (parent) {
        parent.subDirs = parent.subDirs.filter((p) => p !== norm);
      }
    }

    // Subtract size/counts up ancestor chain
    let cursorPath = targetNode.parentPath;
    while (cursorPath) {
      const anc = folders.get(cursorPath);
      if (!anc) break;
      anc.size = Math.max(0, anc.size - removedSize);
      anc.fileCount = Math.max(0, anc.fileCount - removedFiles);
      anc.dirCount = Math.max(0, anc.dirCount - removedDirs);
      cursorPath = anc.parentPath;
    }

    for (const rp of removedPaths) {
      folders.delete(rp);
    }

    totalBytes = Math.max(0, totalBytes - removedSize);
    filesScanned = Math.max(0, filesScanned - removedFiles);
    dirsScanned = Math.max(0, dirsScanned - removedDirs);
    topFiles = topFiles.filter((f) => !removedPaths.has(f.dir));

    return { removedSize, summary: buildSummaryPayload() };
  }

  // Case 2: File removal
  const parentDir = normalizePath(path.dirname(norm));
  const parentNode = folders.get(parentDir);
  if (!parentNode) return { removedSize: 0, summary: buildSummaryPayload() };

  const idx = parentNode.files.findIndex((f) => normalizePath(f.path) === norm);
  if (idx === -1) return { removedSize: 0, summary: buildSummaryPayload() };

  const file = parentNode.files[idx];
  parentNode.files.splice(idx, 1);

  if (categories[file.category]) {
    categories[file.category].size = Math.max(0, categories[file.category].size - file.size);
    categories[file.category].count = Math.max(0, categories[file.category].count - 1);
  }

  let cursor = parentNode;
  while (cursor) {
    cursor.size = Math.max(0, cursor.size - file.size);
    cursor.fileCount = Math.max(0, cursor.fileCount - 1);
    cursor = cursor.parentPath ? folders.get(cursor.parentPath) : null;
  }

  totalBytes = Math.max(0, totalBytes - file.size);
  filesScanned = Math.max(0, filesScanned - 1);
  topFiles = topFiles.filter((f) => normalizePath(f.path) !== norm);

  return { removedSize: file.size, summary: buildSummaryPayload() };
}

function buildSummaryPayload() {
  const rootNode = folders.get(rootPath);
  return {
    rootPath,
    cancelled,
    totalBytes: rootNode ? rootNode.size : totalBytes,
    filesScanned,
    dirsScanned,
    accessErrors,
    elapsedMs: Date.now() - startTime,
    categories,
    topFiles: topFiles.slice(0, 100),
    rootChildren: getChildrenPayload(rootPath)
  };
}

parentPort.on('message', (msg) => {
  if (!msg || !msg.type) return;

  if (msg.type === 'cancel') {
    cancelled = true;
    return;
  }

  if (msg.type === 'getChildren') {
    const data = getChildrenPayload(msg.path);
    parentPort.postMessage({ type: 'response', requestId: msg.requestId, data });
    return;
  }

  if (msg.type === 'inspectFolder') {
    const data = getFolderInspectPayload(msg.path);
    parentPort.postMessage({ type: 'response', requestId: msg.requestId, data });
    return;
  }

  if (msg.type === 'search') {
    const data = searchNodes(msg.query, msg.minSizeBytes, msg.categoryFilter);
    parentPort.postMessage({ type: 'response', requestId: msg.requestId, data });
    return;
  }

  if (msg.type === 'removeNode') {
    const data = removeNodeFromTree(msg.path);
    parentPort.postMessage({ type: 'response', requestId: msg.requestId, data });
    return;
  }
});

async function run() {
  createFolderNode(rootPath, null);
  await new Promise((resolve) => {
    scanResolve = resolve;
    enqueue(rootPath, null);
  });

  aggregateBottomUp();
  finalizeTopFiles();
  sendProgress(true);

  parentPort.postMessage({
    type: 'complete',
    summary: buildSummaryPayload()
  });
}

run().catch((err) => {
  parentPort.postMessage({
    type: 'error',
    message: err && err.message ? err.message : String(err)
  });
});
