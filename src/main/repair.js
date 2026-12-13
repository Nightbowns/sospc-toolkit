const os = require('os');
const fs = require('fs');
const path = require('path');
const { spawn, execFile } = require('child_process');

const REPAIR_TOOLS = [
  // Integridad del Sistema
  {
    id: 'sfc-scannow',
    category: 'system',
    title: 'SFC /SCANNOW',
    badge: 'Sistema',
    requiresAdmin: true,
    desc: 'Escanea todos los archivos protegidos de Windows y reemplaza automáticamente los dañados.',
    command: 'sfc /scannow'
  },
  {
    id: 'dism-check',
    category: 'system',
    title: 'DISM CheckHealth',
    badge: 'Rápido',
    requiresAdmin: true,
    desc: 'Comprobación rápida para saber si Windows ya marcó corrupción en la imagen del sistema.',
    command: 'DISM /Online /Cleanup-Image /CheckHealth'
  },
  {
    id: 'dism-scan',
    category: 'system',
    title: 'DISM ScanHealth',
    badge: 'Profundo',
    requiresAdmin: true,
    desc: 'Analiza en profundidad el almacén de componentes de Windows en busca de daños.',
    command: 'DISM /Online /Cleanup-Image /ScanHealth'
  },
  {
    id: 'dism-restore',
    category: 'system',
    title: 'DISM RestoreHealth',
    badge: 'Repara',
    requiresAdmin: true,
    desc: 'Repara la imagen de Windows descargando archivos sanos desde Windows Update.',
    command: 'DISM /Online /Cleanup-Image /RestoreHealth'
  },
  {
    id: 'combo-dism-sfc',
    category: 'system',
    title: 'Combo: DISM + SFC',
    badge: '1-Clic',
    requiresAdmin: true,
    desc: 'Ejecuta DISM /RestoreHealth seguido automáticamente por sfc /scannow (reparación completa).',
    command: 'echo [1/2] Ejecutando DISM RestoreHealth... && DISM /Online /Cleanup-Image /RestoreHealth && echo. && echo [2/2] Ejecutando SFC /scannow... && sfc /scannow'
  },
  {
    id: 'dism-cleanup',
    category: 'system',
    title: 'DISM Limpiar WinSxS',
    badge: 'Espacio',
    requiresAdmin: true,
    desc: 'Elimina versiones obsoletas de componentes de Windows Update para recuperar espacio seguro.',
    command: 'DISM /Online /Cleanup-Image /StartComponentCleanup'
  },

  // Discos (CHKDSK)
  {
    id: 'chkdsk-scan',
    category: 'disk',
    title: 'CHKDSK /scan (En vivo)',
    badge: 'Seguro',
    requiresAdmin: true,
    needsDrive: true,
    desc: 'Escanea errores del sistema de archivos NTFS en línea sin desmontar ni reiniciar el PC.',
    command: 'chkdsk {DRIVE} /scan'
  },
  {
    id: 'chkdsk-schedule',
    category: 'disk',
    title: 'CHKDSK /f /r (Reparar)',
    badge: 'Profundo',
    requiresAdmin: true,
    needsDrive: true,
    desc: 'Repara errores y sectores defectuosos. Si la unidad está en uso (ej. C:), programa el análisis para el próximo reinicio.',
    command: 'echo S | chkdsk {DRIVE} /f /r'
  },

  // Red y Conectividad
  {
    id: 'net-flushdns',
    category: 'network',
    title: 'Limpiar Caché DNS',
    badge: 'Instantáneo',
    requiresAdmin: true,
    desc: 'Vacía la caché de resolución DNS (ipconfig /flushdns) para corregir páginas que no cargan.',
    command: 'ipconfig /flushdns'
  },
  {
    id: 'net-renew',
    category: 'network',
    title: 'Renovar IP (DHCP)',
    badge: 'Red',
    requiresAdmin: true,
    desc: 'Libera y solicita una nueva dirección IP al router (ipconfig /release y /renew).',
    command: 'ipconfig /release && ipconfig /renew'
  },
  {
    id: 'net-reset-stack',
    category: 'network',
    title: 'Resetear Pila de Red',
    badge: 'Winsock + IP',
    requiresAdmin: true,
    desc: 'Restablece Winsock y TCP/IP (ideal cuando el PC conecta al Wi-Fi pero dice "Sin Internet").',
    command: 'netsh winsock reset && netsh int ip reset && ipconfig /flushdns'
  },

  // Mantenimiento y Windows Update
  {
    id: 'wu-restart',
    category: 'maintenance',
    title: 'Reiniciar Windows Update',
    badge: 'Servicios',
    requiresAdmin: true,
    desc: 'Detiene y vuelve a iniciar los servicios wuauserv, bits y cryptsvc para destrabar actualizaciones.',
    command: 'net stop wuauserv & net stop bits & net stop cryptsvc & net start cryptsvc & net start bits & net start wuauserv'
  },
  {
    id: 'temp-clean',
    category: 'maintenance',
    title: 'Limpiar %TEMP% Usuario',
    badge: 'Limpieza',
    requiresAdmin: false,
    desc: 'Elimina archivos temporales del usuario actual que no estén en uso para liberar espacio.',
    command: 'powershell -NoProfile -Command "$p=$env:TEMP; $before=(Get-ChildItem $p -Recurse -Force -ErrorAction SilentlyContinue | Measure-Object Length -Sum).Sum; Get-ChildItem $p -Force -ErrorAction SilentlyContinue | Remove-Item -Recurse -Force -ErrorAction SilentlyContinue; $after=(Get-ChildItem $p -Recurse -Force -ErrorAction SilentlyContinue | Measure-Object Length -Sum).Sum; $freed=[math]::Max(0,($before-$after)/1MB); Write-Output (\'Limpieza completada en \' + $p + \' — Liberado aprox: \' + [math]::Round($freed,2) + \' MB\')"'
  }
];

function checkPendingReboot() {
  return new Promise((resolve) => {
    const ps = [
      "$cbs = Test-Path 'HKLM:\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Component Based Servicing\\RebootPending'",
      "$wu  = Test-Path 'HKLM:\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\WindowsUpdate\\Auto Update\\RebootRequired'",
      "($cbs -or $wu)"
    ].join('; ');
    execFile(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', ps],
      { windowsHide: true, timeout: 5000 },
      (err, stdout) => {
        if (err) {
          resolve(false);
          return;
        }
        resolve((stdout || '').trim().toLowerCase() === 'true');
      }
    );
  });
}

function restartWindowsNow() {
  return new Promise((resolve, reject) => {
    execFile(
      'shutdown.exe',
      ['/r', '/t', '5', '/c', 'SOSPC Toolkit: Reiniciando Windows para completar actualizaciones y reparaciones pendientes.'],
      { windowsHide: true, timeout: 6000 },
      (err) => {
        if (err) {
          reject(new Error('No se pudo programar el reinicio de Windows.'));
          return;
        }
        resolve({ scheduled: true, seconds: 5 });
      }
    );
  });
}

function checkIsAdmin() {
  return new Promise((resolve) => {
    execFile(
      'powershell.exe',
      [
        '-NoProfile',
        '-NonInteractive',
        '-ExecutionPolicy',
        'Bypass',
        '-Command',
        "([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)"
      ],
      { windowsHide: true, timeout: 5000 },
      (err, stdout) => {
        if (err) {
          resolve(false);
          return;
        }
        resolve((stdout || '').trim().toLowerCase() === 'true');
      }
    );
  });
}

class RepairRunner {
  constructor(callbacks = {}) {
    this.callbacks = callbacks;
    this.activeChild = null;
    this.tailTimer = null;
    this.running = false;
  }

  getCatalog() {
    return REPAIR_TOOLS;
  }

  stop() {
    if (this.tailTimer) {
      clearInterval(this.tailTimer);
      this.tailTimer = null;
    }
    if (this.activeChild) {
      try {
        spawn('taskkill', ['/PID', String(this.activeChild.pid), '/T', '/F'], { windowsHide: true });
      } catch {}
      this.activeChild = null;
    }
    if (this.running) {
      this.running = false;
      this.callbacks.onOutput?.('\n[SOSPC] Ejecución detenida por el técnico.\n');
      this.callbacks.onDone?.({ code: -1, cancelled: true });
    }
  }

  async runTool({ toolId, drive = 'C:' }) {
    if (this.running) {
      throw new Error('Ya hay un comando de reparación ejecutándose. Espera a que termine o detenlo primero.');
    }

    const tool = REPAIR_TOOLS.find((t) => t.id === toolId);
    if (!tool) throw new Error('Herramienta de reparación no encontrada.');

    const safeDrive = /^[A-Za-z]:$/.test(String(drive || '').trim())
      ? String(drive).trim().toUpperCase()
      : 'C:';
    const finalCmd = tool.command.replace(/\{DRIVE\}/g, safeDrive);

    const isAdmin = await checkIsAdmin();
    this.running = true;

    this.callbacks.onOutput?.(`\n============================================================\n`);
    this.callbacks.onOutput?.(`[SOSPC] Iniciando: ${tool.title}\n`);
    this.callbacks.onOutput?.(`[CMD]   ${finalCmd}\n`);
    this.callbacks.onOutput?.(`============================================================\n`);

    // Direct execution when already Admin or when tool doesn't require Admin
    if (!tool.requiresAdmin || isAdmin) {
      return this.runDirect(finalCmd);
    }

    // Elevated execution via UAC with live temp log tailing
    return this.runElevatedWithTail(finalCmd);
  }

  decodeOutput(buf) {
    if (!buf || !buf.length) return '';
    let nullOdd = 0;
    const sampleLen = Math.min(buf.length, 64);
    for (let i = 1; i < sampleLen; i += 2) {
      if (buf[i] === 0) nullOdd++;
    }
    if (sampleLen >= 4 && nullOdd >= Math.floor(sampleLen / 4)) {
      return buf.toString('utf16le').replace(/\uFEFF/g, '');
    }
    return buf.toString('utf8').replace(/\u0000/g, '');
  }

  runDirect(cmdStr) {
    const child = spawn('cmd.exe', ['/c', `chcp 65001 >nul & ${cmdStr}`], {
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe']
    });
    this.activeChild = child;

    const handleChunk = (buf) => {
      const text = this.decodeOutput(buf);
      if (text) this.callbacks.onOutput?.(text);
    };

    child.stdout.on('data', handleChunk);
    child.stderr.on('data', handleChunk);

    child.on('close', (code) => {
      this.activeChild = null;
      if (!this.running) return;
      this.running = false;
      this.callbacks.onOutput?.(`\n[SOSPC] Comando finalizado (código ${code ?? 0}).\n`);
      this.callbacks.onDone?.({ code: code ?? 0, cancelled: false });
    });

    child.on('error', (err) => {
      this.activeChild = null;
      if (!this.running) return;
      this.running = false;
      this.callbacks.onOutput?.(`\n[ERROR] ${err.message}\n`);
      this.callbacks.onDone?.({ code: 1, cancelled: false });
    });

    return { started: true, elevated: false };
  }

  runElevatedWithTail(cmdStr) {
    const stamp = Date.now();
    const batPath = path.join(os.tmpdir(), `sospc-repair-${stamp}.bat`);
    const logPath = path.join(os.tmpdir(), `sospc-repair-${stamp}.log`);

    const batContent = [
      '@echo off',
      'chcp 65001 >nul',
      `(${cmdStr}) > "${logPath}" 2>&1`,
      'exit /b %ERRORLEVEL%'
    ].join('\r\n');

    fs.writeFileSync(batPath, batContent, 'utf8');
    fs.writeFileSync(logPath, '', 'utf8');

    this.callbacks.onOutput?.('[SOSPC] Solicitando permisos de Administrador (UAC) para ejecutar...\n');

    let readOffset = 0;
    const flushLog = () => {
      try {
        const stat = fs.statSync(logPath);
        if (stat.size > readOffset) {
          const fd = fs.openSync(logPath, 'r');
          const len = stat.size - readOffset;
          const buf = Buffer.alloc(len);
          fs.readSync(fd, buf, 0, len, readOffset);
          fs.closeSync(fd);
          readOffset = stat.size;
          const text = this.decodeOutput(buf);
          if (text) this.callbacks.onOutput?.(text);
        }
      } catch {}
    };

    this.tailTimer = setInterval(flushLog, 300);

    const ps = `$p = Start-Process -FilePath 'cmd.exe' -ArgumentList @('/c', '${batPath.replace(/'/g, "''")}') -Verb RunAs -PassThru -WindowStyle Hidden; $p.WaitForExit(); exit $p.ExitCode`;
    const child = spawn(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', ps],
      { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] }
    );
    this.activeChild = child;

    child.on('close', (code) => {
      if (this.tailTimer) {
        clearInterval(this.tailTimer);
        this.tailTimer = null;
      }
      flushLog();
      try { fs.unlinkSync(batPath); } catch {}
      try { fs.unlinkSync(logPath); } catch {}
      this.activeChild = null;
      if (!this.running) return;
      this.running = false;
      const needsAdminHint = (code !== 0 && readOffset === 0);
      if (needsAdminHint) {
        this.callbacks.onOutput?.('\n[SOSPC] El permiso de Administrador (UAC) fue cancelado o bloqueado. Usa "Relanzar como Admin" arriba para ejecutar sin interrupciones.\n');
      } else {
        this.callbacks.onOutput?.(`\n[SOSPC] Comando elevado finalizado (código ${code ?? 0}).\n`);
      }
      this.callbacks.onDone?.({ code: code ?? 0, cancelled: false, uacDenied: needsAdminHint });
    });

    return { started: true, elevated: true };
  }
}

module.exports = {
  RepairRunner,
  checkIsAdmin,
  checkPendingReboot,
  restartWindowsNow
};
