const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const { EventEmitter } = require('events');
const { Worker } = require('worker_threads');

const BIN_NAME = process.platform === 'win32' ? 'sospc-native.exe' : 'sospc-native';

function resolveNativeBinary() {
  const candidates = [];

  if (process.resourcesPath) {
    candidates.push(path.join(process.resourcesPath, 'app.asar.unpacked', 'assets', 'bin', BIN_NAME));
    candidates.push(path.join(process.resourcesPath, 'assets', 'bin', BIN_NAME));
  }

  candidates.push(path.join(__dirname, '..', '..', 'assets', 'bin', BIN_NAME));
  candidates.push(path.join(__dirname, '..', '..', 'rust', 'target', 'release', BIN_NAME));

  for (const candidate of candidates) {
    try {
      if (fs.existsSync(candidate)) {
        return candidate;
      }
    } catch {}
  }
  return null;
}

class RustScannerProcess extends EventEmitter {
  constructor(binPath, rootPath) {
    super();
    this.engine = 'rust';
    this.terminated = false;
    this._hasEmittedMessage = false;
    this._stdoutBuf = '';

    this.proc = spawn(binPath, ['scan', rootPath], {
      windowsHide: true,
      stdio: ['pipe', 'pipe', 'pipe']
    });

    this.proc.stdout.setEncoding('utf8');
    this.proc.stdout.on('data', (chunk) => {
      if (this.terminated) return;
      this._stdoutBuf += chunk;
      let nlIdx;
      while ((nlIdx = this._stdoutBuf.indexOf('\n')) !== -1) {
        const line = this._stdoutBuf.slice(0, nlIdx).trim();
        this._stdoutBuf = this._stdoutBuf.slice(nlIdx + 1);
        if (!line) continue;
        try {
          const msg = JSON.parse(line);
          this._hasEmittedMessage = true;
          this.emit('message', msg);
        } catch {}
      }
    });

    this.proc.on('error', (err) => {
      if (this.terminated) return;
      this.emit('error', err);
    });

    this.proc.on('exit', (code) => {
      if (this.terminated) return;
      if (code !== 0 && code !== null && !this._hasEmittedMessage) {
        this.emit('error', new Error(`Motor nativo Rust finalizó con código ${code}`));
      }
    });
  }

  postMessage(payload) {
    if (this.terminated || !this.proc || !this.proc.stdin || !this.proc.stdin.writable) return;
    try {
      this.proc.stdin.write(JSON.stringify(payload) + '\n');
    } catch {}
  }

  terminate() {
    if (this.terminated) return;
    this.terminated = true;
    try {
      if (this.proc && this.proc.stdin) {
        this.proc.stdin.end();
      }
    } catch {}
    try {
      if (this.proc && !this.proc.killed) {
        this.proc.kill();
      }
    } catch {}
    this.proc = null;
    this._stdoutBuf = '';
  }
}

function createJsFallbackWorker(rootPath) {
  const workerPath = path.join(__dirname, 'scanner-worker.js');
  const worker = new Worker(workerPath, {
    workerData: { rootPath }
  });
  worker.engine = 'js';
  return worker;
}

function createDiskScanner(rootPath) {
  const binPath = resolveNativeBinary();
  if (binPath) {
    try {
      return new RustScannerProcess(binPath, rootPath);
    } catch {
      return createJsFallbackWorker(rootPath);
    }
  }
  return createJsFallbackWorker(rootPath);
}

function runRustLanScan(localIp) {
  return new Promise((resolve, reject) => {
    const binPath = resolveNativeBinary();
    if (!binPath) {
      reject(new Error('Binario nativo sospc-native.exe no disponible.'));
      return;
    }
    const { execFile } = require('child_process');
    execFile(
      binPath,
      ['lan-scan', String(localIp || '').trim()],
      { windowsHide: true, timeout: 20000, maxBuffer: 4 * 1024 * 1024 },
      (err, stdout, stderr) => {
        if (err) {
          reject(new Error((stderr || err.message || 'Error al escanear la red LAN').trim()));
          return;
        }
        try {
          resolve(JSON.parse(stdout));
        } catch (parseErr) {
          reject(new Error('Respuesta inválida del escáner LAN en Rust.'));
        }
      }
    );
  });
}

module.exports = {
  resolveNativeBinary,
  createDiskScanner,
  runRustLanScan
};
