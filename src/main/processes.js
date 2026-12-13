const { execFile } = require('child_process');

// Critical Windows processes that must NEVER be force-killed
const CRITICAL_PROCESSES = new Set([
  'system',
  'idle',
  'registry',
  'memory compression',
  'smss',
  'csrss',
  'wininit',
  'services',
  'lsass',
  'lsaiso',
  'winlogon',
  'fontdrvhost',
  'dwm',
  'svchost',
  'ntoskrnl',
  'sihost',
  'taskhostw',
  'ctfmon',
  'audiodg',
  'securityhealthservice',
  'msmpeng'
]);

function isCriticalProcess(name) {
  if (!name) return true;
  const clean = name.toLowerCase().replace(/\.exe$/i, '').trim();
  return CRITICAL_PROCESSES.has(clean);
}

/**
 * Returns running Windows processes with PID, RAM, CPU time, threads,
 * executable path, publisher, and description.
 */
function getRunningProcesses() {
  return new Promise((resolve, reject) => {
    const psScript = [
      "[Console]::OutputEncoding = [System.Text.Encoding]::UTF8",
      "$ErrorActionPreference = 'SilentlyContinue'",
      "$cim = @{}",
      "Get-CimInstance Win32_Process | ForEach-Object { $cim[$_.ProcessId] = $_ }",
      "$list = Get-Process | ForEach-Object {",
      "  $p = $_",
      "  $c = $cim[$p.Id]",
      "  $exePath = ''",
      "  $desc = ''",
      "  $company = ''",
      "  if ($c -and $c.ExecutablePath) { $exePath = $c.ExecutablePath }",
      "  if (-not $exePath) { try { $exePath = $p.MainModule.FileName } catch {} }",
      "  try { $desc = $p.FileVersionInfo.FileDescription } catch {}",
      "  try { $company = $p.FileVersionInfo.CompanyName } catch {}",
      "  [PSCustomObject]@{",
      "    pid = [int]$p.Id",
      "    name = [string]$p.ProcessName",
      "    ramBytes = [double]$p.WorkingSet64",
      "    cpuSeconds = if ($null -ne $p.CPU) { [math]::Round([double]$p.CPU, 1) } else { 0 }",
      "    threads = if ($p.Threads) { [int]$p.Threads.Count } else { 0 }",
      "    path = [string]$exePath",
      "    description = [string]$desc",
      "    company = [string]$company",
      "    windowTitle = [string]$p.MainWindowTitle",
      "  }",
      "} | Sort-Object -Property ramBytes -Descending",
      "$list | ConvertTo-Json -Compress"
    ].join('\n');

    execFile(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', psScript],
      { windowsHide: true, timeout: 15000, maxBuffer: 10 * 1024 * 1024 },
      (err, stdout) => {
        if (err || !stdout || !stdout.trim()) {
          resolve([]);
          return;
        }
        try {
          const parsed = JSON.parse(stdout.trim());
          const rawList = Array.isArray(parsed) ? parsed : [parsed];
          const enriched = rawList.map((p) => ({
            ...p,
            exeName: p.name ? `${p.name}.exe` : '',
            isCritical: isCriticalProcess(p.name)
          }));
          resolve(enriched);
        } catch (parseErr) {
          reject(parseErr);
        }
      }
    );
  });
}

function killProcess(pid, name) {
  return new Promise((resolve, reject) => {
    const numPid = Number(pid);
    if (!Number.isInteger(numPid) || numPid <= 4) {
      reject(new Error('PID inválido o proceso reservado del sistema.'));
      return;
    }
    if (isCriticalProcess(name)) {
      reject(new Error(`"${name}" es un proceso crítico de Windows y está protegido por SOSPC Toolkit.`));
      return;
    }

    execFile(
      'taskkill.exe',
      ['/PID', String(numPid), '/F'],
      { windowsHide: true, timeout: 8000 },
      (err, stdout, stderr) => {
        if (err) {
          const msg = (stderr || stdout || err.message || '').trim();
          reject(new Error(msg || 'No se pudo finalizar el proceso (puede requerir permisos de Administrador).'));
          return;
        }
        resolve({ killed: true, pid: numPid });
      }
    );
  });
}

module.exports = {
  getRunningProcesses,
  killProcess,
  isCriticalProcess
};
