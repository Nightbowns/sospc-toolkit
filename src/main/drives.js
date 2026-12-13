const { execFile } = require('child_process');
const os = require('os');

/**
 * Enumerates logical Windows drives (Local Disk, Removable, Network)
 * with total, free, and used space using PowerShell Get-CimInstance.
 */
function getWindowsDrives() {
  return new Promise((resolve) => {
    const psScript = [
      "[Console]::OutputEncoding = [System.Text.Encoding]::UTF8",
      "$drives = Get-CimInstance -ClassName Win32_LogicalDisk | Where-Object { $_.Size -gt 0 } | ForEach-Object {",
      "  [PSCustomObject]@{",
      "    letter = $_.DeviceID",
      "    path = $_.DeviceID + '\\'",
      "    label = if ($_.VolumeName) { $_.VolumeName } else { 'Disco Local' }",
      "    fileSystem = if ($_.FileSystem) { $_.FileSystem } else { 'Desconocido' }",
      "    driveType = [int]$_.DriveType",
      "    totalBytes = [double]$_.Size",
      "    freeBytes = [double]$_.FreeSpace",
      "    usedBytes = [double]($_.Size - $_.FreeSpace)",
      "  }",
      "}",
      "$drives | ConvertTo-Json -Compress"
    ].join('\n');

    execFile(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', psScript],
      { windowsHide: true, timeout: 10000, maxBuffer: 1024 * 1024 },
      (err, stdout) => {
        if (err || !stdout || !stdout.trim()) {
          resolve([]);
          return;
        }
        try {
          const parsed = JSON.parse(stdout.trim());
          const list = Array.isArray(parsed) ? parsed : [parsed];
          const typeMap = {
            2: 'Extraíble',
            3: 'Disco Local',
            4: 'Unidad de Red',
            5: 'Óptica',
            6: 'RAM Disk'
          };
          const normalized = list.map((d) => ({
            ...d,
            driveTypeLabel: typeMap[d.driveType] || 'Unidad',
            usedPercent: d.totalBytes > 0 ? Math.round((d.usedBytes / d.totalBytes) * 1000) / 10 : 0
          }));
          resolve(normalized);
        } catch {
          resolve([]);
        }
      }
    );
  });
}

function getSystemSummary() {
  const cpus = os.cpus() || [];
  const totalMem = os.totalmem();
  const freeMem = os.freemem();
  const usedMem = totalMem - freeMem;

  return {
    hostname: os.hostname(),
    username: os.userInfo().username,
    platform: `${os.type()} ${os.release()} (${os.arch()})`,
    cpuModel: cpus[0] ? cpus[0].model.trim() : 'Desconocido',
    cpuCores: cpus.length,
    totalMem,
    freeMem,
    usedMem,
    memUsedPercent: totalMem > 0 ? Math.round((usedMem / totalMem) * 1000) / 10 : 0,
    uptimeSeconds: os.uptime()
  };
}

module.exports = {
  getWindowsDrives,
  getSystemSummary
};
