const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');

const HIGH_IMPACT_RX =
  /steam|discord|teams|onedrive|spotify|epicgames|adobe|creative cloud|chrome|msedge|firefox|skype|zoom|slack|dropbox|riot|battle\.net|wallpaper|corsair|razer|logi|nvidia.*broadcast|armoury/i;
const CRITICAL_RX =
  /securityhealth|windowsdefender|sospc_toolkit_resident|ctfmon|realtek|igfx|nvbackend/i;

function classifyImpact(name, command) {
  const hay = `${name || ''} ${command || ''}`;
  if (CRITICAL_RX.test(hay)) return { impact: 'Bajo', critical: true };
  if (HIGH_IMPACT_RX.test(hay)) return { impact: 'Alto', critical: false };
  if (/update|helper|tray|sync|cloud|launcher/i.test(hay)) return { impact: 'Medio', critical: false };
  return { impact: 'Bajo', critical: false };
}

function extractExePath(command) {
  const raw = String(command || '').trim();
  if (!raw) return '';
  const quoted = raw.match(/^"([^"]+)"/);
  if (quoted) return quoted[1];
  const exeMatch = raw.match(/^([^\s]+?\.(?:exe|bat|cmd|vbs|lnk|msc))/i);
  if (exeMatch) return exeMatch[1];
  return raw.split(/\s+/)[0] || '';
}

function runPowerShellJson(script, timeoutMs = 15000) {
  return new Promise((resolve, reject) => {
    const encoded = Buffer.from(script, 'utf16le').toString('base64');
    execFile(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', encoded],
      { windowsHide: true, timeout: timeoutMs, maxBuffer: 8 * 1024 * 1024 },
      (err, stdout, stderr) => {
        if (err) {
          reject(new Error((stderr || err.message || 'Error ejecutando consulta de inicio').trim()));
          return;
        }
        const raw = String(stdout || '').replace(/^\uFEFF/, '').trim();
        if (!raw) {
          resolve([]);
          return;
        }
        try {
          resolve(JSON.parse(raw));
        } catch {
          reject(new Error('No se pudo leer la lista de inicio de Windows.'));
        }
      }
    );
  });
}

async function getStartupItems() {
  const ps = `
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$items = New-Object System.Collections.ArrayList

function Get-ApprovedState([string]$approvedPath, [string]$valName) {
  try {
    if (-not (Test-Path $approvedPath)) { return $true }
    $props = Get-ItemProperty -Path $approvedPath -Name $valName -ErrorAction SilentlyContinue
    if ($null -eq $props) { return $true }
    $bytes = $props.$valName
    if ($bytes -and $bytes.Length -ge 1) {
      # Even first byte (0x02, 0x06) = Enabled; Odd first byte (0x03, 0x07) = Disabled in Windows Task Manager
      return (($bytes[0] % 2) -eq 0)
    }
  } catch {}
  return $true
}

$regSources = @(
  @{ Scope = 'HKCU_RUN'; Label = 'Usuario Actual (Registro)'; Path = 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Run'; Approved = 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\StartupApproved\\Run' },
  @{ Scope = 'HKLM_RUN'; Label = 'Todos los Usuarios (Registro)'; Path = 'HKLM:\\Software\\Microsoft\\Windows\\CurrentVersion\\Run'; Approved = 'HKLM:\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\StartupApproved\\Run' },
  @{ Scope = 'HKLM_RUN32'; Label = 'Sistema 32-bit (Registro)'; Path = 'HKLM:\\Software\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\Run'; Approved = 'HKLM:\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\StartupApproved\\Run32' }
)

foreach ($src in $regSources) {
  if (Test-Path $src.Path) {
    $regItem = Get-Item -Path $src.Path -ErrorAction SilentlyContinue
    if ($regItem) {
      foreach ($name in $regItem.GetValueNames()) {
        if ([string]::IsNullOrWhiteSpace($name)) { continue }
        $cmd = [string]$regItem.GetValue($name)
        $enabled = Get-ApprovedState $src.Approved $name
        [void]$items.Add([PSCustomObject]@{
          name = $name
          command = $cmd
          scope = $src.Scope
          scopeLabel = $src.Label
          kind = 'registry'
          enabled = $enabled
          filePath = ''
        })
      }
    }
  }
}

$folderSources = @(
  @{ Scope = 'USER_FOLDER'; Label = 'Carpeta Inicio Usuario'; Dir = [Environment]::GetFolderPath('Startup'); Approved = 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\StartupApproved\\StartupFolder' },
  @{ Scope = 'COMMON_FOLDER'; Label = 'Carpeta Inicio Común'; Dir = [Environment]::GetFolderPath('CommonStartup'); Approved = 'HKLM:\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\StartupApproved\\StartupFolder' }
)

foreach ($fsrc in $folderSources) {
  if ($fsrc.Dir -and (Test-Path $fsrc.Dir)) {
    Get-ChildItem -Path $fsrc.Dir -File -ErrorAction SilentlyContinue | Where-Object { $_.Name -ne 'desktop.ini' } | ForEach-Object {
      $enabled = Get-ApprovedState $fsrc.Approved $_.Name
      [void]$items.Add([PSCustomObject]@{
        name = $_.Name
        command = $_.FullName
        scope = $fsrc.Scope
        scopeLabel = $fsrc.Label
        kind = 'folder'
        enabled = $enabled
        filePath = $_.FullName
      })
    }
  }
}

ConvertTo-Json -InputObject @($items) -Depth 4 -Compress
`;

  const rawList = await runPowerShellJson(ps);
  const arr = Array.isArray(rawList) ? rawList : rawList ? [rawList] : [];

  return arr.map((it) => {
    const exePath = it.filePath || extractExePath(it.command);
    const { impact, critical } = classifyImpact(it.name, it.command);
    return {
      id: `${it.scope}::${it.name}`,
      name: it.name,
      command: it.command || '',
      exePath,
      exists: exePath ? fs.existsSync(exePath) : true,
      scope: it.scope,
      scopeLabel: it.scopeLabel,
      kind: it.kind,
      enabled: Boolean(it.enabled),
      impact,
      critical
    };
  });
}

async function toggleStartupItem({ name, scope, enabled }) {
  if (!name || !scope) {
    throw new Error('Elemento de inicio inválido.');
  }

  const APPROVED_MAP = {
    HKCU_RUN: 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\StartupApproved\\Run',
    HKLM_RUN: 'HKLM:\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\StartupApproved\\Run',
    HKLM_RUN32: 'HKLM:\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\StartupApproved\\Run32',
    USER_FOLDER: 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\StartupApproved\\StartupFolder',
    COMMON_FOLDER: 'HKLM:\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\StartupApproved\\StartupFolder'
  };

  const approvedPath = APPROVED_MAP[scope];
  if (!approvedPath) {
    throw new Error('Origen de inicio no soportado.');
  }

  const safeName = String(name).replace(/'/g, "''");
  const firstByte = enabled ? '2' : '3';
  const ps = `
$ErrorActionPreference = 'Stop'
$p = '${approvedPath}'
if (-not (Test-Path $p)) {
  New-Item -Path $p -Force | Out-Null
}
[byte[]]$val = @(${firstByte},0,0,0,0,0,0,0,0,0,0,0)
Set-ItemProperty -Path $p -Name '${safeName}' -Value $val -Type Binary
Write-Output '{"ok":true}'
`;

  try {
    await runPowerShellJson(ps, 10000);
    return { ok: true, name, scope, enabled: Boolean(enabled) };
  } catch (err) {
    if (/HKLM:/i.test(approvedPath)) {
      throw new Error(
        'Este programa inicia para todos los usuarios (HKLM). Abre SOSPC como Administrador para cambiarlo.'
      );
    }
    throw new Error(err.message || 'No se pudo modificar el estado de inicio.');
  }
}

module.exports = {
  getStartupItems,
  toggleStartupItem
};
