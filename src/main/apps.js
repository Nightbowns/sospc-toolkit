const { execFile, spawn } = require('child_process');

/**
 * Lists installed Windows applications from HKLM (64-bit & 32-bit) and HKCU Uninstall keys.
 */
function getInstalledApps() {
  return new Promise((resolve, reject) => {
    const psScript = [
      "[Console]::OutputEncoding = [System.Text.Encoding]::UTF8",
      "$ErrorActionPreference = 'SilentlyContinue'",
      "$roots = @(",
      "  @{ Path = 'HKLM:\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*'; Scope = 'Sistema (64-bit)' },",
      "  @{ Path = 'HKLM:\\Software\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*'; Scope = 'Sistema (32-bit)' },",
      "  @{ Path = 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\*'; Scope = 'Usuario' }",
      ")",
      "$seen = @{}",
      "$apps = foreach ($r in $roots) {",
      "  Get-ItemProperty $r.Path | Where-Object {",
      "    $_.DisplayName -and (-not $_.SystemComponent -or $_.SystemComponent -eq 0) -and (-not $_.ParentKeyName)",
      "  } | ForEach-Object {",
      "    $key = ($_.DisplayName.Trim().ToLower() + '|' + ([string]$_.DisplayVersion).Trim().ToLower())",
      "    if (-not $seen.ContainsKey($key)) {",
      "      $seen[$key] = $true",
      "      [PSCustomObject]@{",
      "        name = [string]$_.DisplayName.Trim()",
      "        publisher = if ($_.Publisher) { [string]$_.Publisher.Trim() } else { 'Desconocido' }",
      "        version = if ($_.DisplayVersion) { [string]$_.DisplayVersion.Trim() } else { '' }",
      "        sizeBytes = if ($_.EstimatedSize) { [double]$_.EstimatedSize * 1024 } else { 0 }",
      "        installDate = if ($_.InstallDate) { [string]$_.InstallDate } else { '' }",
      "        installLocation = if ($_.InstallLocation) { [string]$_.InstallLocation } else { '' }",
      "        uninstallString = if ($_.UninstallString) { [string]$_.UninstallString } else { '' }",
      "        scope = $r.Scope",
      "      }",
      "    }",
      "  }",
      "}",
      "$apps | Sort-Object -Property name | ConvertTo-Json -Compress"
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
          const list = Array.isArray(parsed) ? parsed : [parsed];
          const normalized = list.map((app, idx) => ({
            id: `app_${idx}`,
            ...app,
            hasUninstaller: Boolean(app.uninstallString && app.uninstallString.trim())
          }));
          resolve(normalized);
        } catch (parseErr) {
          reject(parseErr);
        }
      }
    );
  });
}

/**
 * Launches the official Windows uninstaller string for the selected application.
 */
function launchUninstaller(uninstallString) {
  return new Promise((resolve, reject) => {
    const cmd = (uninstallString || '').trim();
    if (!cmd) {
      reject(new Error('Esta aplicación no expone un desinstalador estándar en el registro.'));
      return;
    }

    try {
      // Launch detached via cmd /c so quoted paths, arguments, and MsiExec /I -> /X work cleanly
      let finalCmd = cmd;
      if (/msiexec(\.exe)?/i.test(finalCmd) && /\s\/I\b/i.test(finalCmd)) {
        finalCmd = finalCmd.replace(/\s\/I\b/i, ' /X');
      }

      const child = spawn('cmd.exe', ['/c', finalCmd], {
        detached: true,
        stdio: 'ignore',
        windowsHide: false
      });
      child.unref();
      resolve({ launched: true });
    } catch (err) {
      reject(new Error(`No se pudo iniciar el desinstalador: ${err.message}`));
    }
  });
}

module.exports = {
  getInstalledApps,
  launchUninstaller
};
