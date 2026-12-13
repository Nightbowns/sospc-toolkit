const os = require('os');
const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');

let prevCpuTimes = null;

function readCpuTimes() {
  const cpus = os.cpus() || [];
  let idle = 0;
  let total = 0;
  for (const c of cpus) {
    idle += c.times.idle;
    total += c.times.user + c.times.nice + c.times.sys + c.times.idle + c.times.irq;
  }
  return { idle, total };
}

function getLiveCpuAndRam() {
  const curr = readCpuTimes();
  let cpuPercent = 0;
  if (prevCpuTimes) {
    const idleDiff = curr.idle - prevCpuTimes.idle;
    const totalDiff = curr.total - prevCpuTimes.total;
    if (totalDiff > 0) {
      cpuPercent = Math.max(0, Math.min(100, Math.round((1 - idleDiff / totalDiff) * 1000) / 10));
    }
  }
  prevCpuTimes = curr;

  const totalMem = os.totalmem();
  const freeMem = os.freemem();
  const usedMem = totalMem - freeMem;
  const ramPercent = totalMem > 0 ? Math.round((usedMem / totalMem) * 1000) / 10 : 0;

  return {
    cpuPercent,
    ramPercent,
    usedMem,
    totalMem,
    freeMem,
    uptimeSeconds: os.uptime()
  };
}

function queryNvidiaGpu() {
  return new Promise((resolve) => {
    execFile(
      'nvidia-smi',
      [
        '--query-gpu=name,temperature.gpu,utilization.gpu,memory.used,memory.total,fan.speed,power.draw',
        '--format=csv,noheader,nounits'
      ],
      { windowsHide: true, timeout: 4000 },
      (err, stdout) => {
        if (err || !stdout || !stdout.trim()) {
          resolve(null);
          return;
        }
        try {
          const line = stdout.trim().split(/\r?\n/)[0];
          const parts = line.split(',').map((s) => s.trim());
          const num = (v) => {
            const n = Number(v);
            return Number.isFinite(n) ? n : null;
          };
          resolve({
            vendor: 'NVIDIA',
            name: parts[0] || 'NVIDIA GPU',
            tempC: num(parts[1]),
            utilPercent: num(parts[2]),
            vramUsedMB: num(parts[3]),
            vramTotalMB: num(parts[4]),
            fanPercent: num(parts[5]),
            powerWatts: num(parts[6])
          });
        } catch {
          resolve(null);
        }
      }
    );
  });
}

function queryFallbackGpu() {
  return new Promise((resolve) => {
    const ps = [
      "[Console]::OutputEncoding = [System.Text.Encoding]::UTF8",
      "$g = Get-CimInstance Win32_VideoController | Select-Object -First 1 Name, AdapterRAM, DriverVersion",
      "if ($g) { [PSCustomObject]@{ name = [string]$g.Name; vramTotalMB = if ($g.AdapterRAM) { [math]::Round([double]$g.AdapterRAM / 1MB, 0) } else { $null }; driver = [string]$g.DriverVersion } | ConvertTo-Json -Compress }"
    ].join('\n');
    execFile(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', ps],
      { windowsHide: true, timeout: 6000 },
      (err, stdout) => {
        if (err || !stdout || !stdout.trim()) {
          resolve(null);
          return;
        }
        try {
          const d = JSON.parse(stdout.trim());
          resolve({
            vendor: 'Generic',
            name: d.name || 'GPU Windows',
            tempC: null,
            utilPercent: null,
            vramUsedMB: null,
            vramTotalMB: d.vramTotalMB,
            fanPercent: null,
            powerWatts: null,
            driver: d.driver || ''
          });
        } catch {
          resolve(null);
        }
      }
    );
  });
}

let cachedFallbackGpu = undefined;

async function getLiveTelemetry() {
  const base = getLiveCpuAndRam();
  let gpu = await queryNvidiaGpu();
  if (!gpu) {
    if (cachedFallbackGpu === undefined) {
      cachedFallbackGpu = await queryFallbackGpu();
    }
    gpu = cachedFallbackGpu;
  }
  return { ...base, gpu };
}

function getSmartDisksAndSensors() {
  return new Promise((resolve) => {
    const ps = [
      "[Console]::OutputEncoding = [System.Text.Encoding]::UTF8",
      "$ErrorActionPreference = 'SilentlyContinue'",
      "$isAdmin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)",
      "$disks = @(Get-PhysicalDisk | ForEach-Object {",
      "  $rel = $_ | Get-StorageReliabilityCounter -ErrorAction SilentlyContinue",
      "  [PSCustomObject]@{",
      "    friendlyName = [string]$_.FriendlyName",
      "    serial = [string]$_.SerialNumber",
      "    mediaType = [string]$_.MediaType",
      "    busType = [string]$_.BusType",
      "    healthStatus = [string]$_.HealthStatus",
      "    operationalStatus = [string]$_.OperationalStatus",
      "    sizeBytes = [double]$_.Size",
      "    tempC = if ($rel -and $null -ne $rel.Temperature -and $rel.Temperature -gt 0) { [int]$rel.Temperature } else { $null }",
      "    wearPercent = if ($rel -and $null -ne $rel.Wear) { [int]$rel.Wear } else { $null }",
      "    powerOnHours = if ($rel -and $null -ne $rel.PowerOnHours) { [int]$rel.PowerOnHours } else { $null }",
      "    readErrors = if ($rel -and $null -ne $rel.ReadErrorsUncorrected) { [int]$rel.ReadErrorsUncorrected } else { $null }",
      "    writeErrors = if ($rel -and $null -ne $rel.WriteErrorsUncorrected) { [int]$rel.WriteErrorsUncorrected } else { $null }",
      "  }",
      "})",
      "$thermals = @(Get-CimInstance -Namespace root/cimv2 -ClassName Win32_PerfFormattedData_Counters_ThermalZoneInformation | ForEach-Object {",
      "  $c = if ($_.HighPrecisionTemperature) { [math]::Round(($_.HighPrecisionTemperature / 10) - 273.15, 1) } elseif ($_.Temperature) { [math]::Round($_.Temperature - 273.15, 1) } else { $null }",
      "  if ($null -ne $c -and $c -gt 0 -and $c -lt 130) { [PSCustomObject]@{ name = [string]$_.Name; tempC = $c } }",
      "})",
      "$bat = Get-CimInstance Win32_Battery | Select-Object -First 1 EstimatedChargeRemaining, BatteryStatus, Name",
      "$battery = if ($bat) { [PSCustomObject]@{ name = [string]$bat.Name; percent = [int]$bat.EstimatedChargeRemaining; charging = ($bat.BatteryStatus -eq 2 -or $bat.BatteryStatus -eq 6) } } else { $null }",
      "[PSCustomObject]@{ isAdmin = $isAdmin; disks = $disks; thermals = $thermals; battery = $battery } | ConvertTo-Json -Depth 4 -Compress"
    ].join('\n');

    execFile(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', ps],
      { windowsHide: true, timeout: 15000, maxBuffer: 5 * 1024 * 1024 },
      (err, stdout) => {
        if (err || !stdout || !stdout.trim()) {
          resolve({ isAdmin: false, disks: [], thermals: [], battery: null });
          return;
        }
        try {
          const parsed = JSON.parse(stdout.trim());
          resolve({
            isAdmin: Boolean(parsed.isAdmin),
            disks: Array.isArray(parsed.disks) ? parsed.disks : (parsed.disks ? [parsed.disks] : []),
            thermals: Array.isArray(parsed.thermals) ? parsed.thermals : (parsed.thermals ? [parsed.thermals] : []),
            battery: parsed.battery || null
          });
        } catch {
          resolve({ isAdmin: false, disks: [], thermals: [], battery: null });
        }
      }
    );
  });
}

function getSmartctlPath() {
  let p = path.join(__dirname, '..', '..', 'assets', 'bin', 'smartctl.exe');
  if (p.includes('app.asar')) {
    p = p.replace('app.asar', 'app.asar.unpacked');
  }
  return p;
}

function parseSmartDeviceJson(raw) {
  const model = raw.model_name || raw.scsi_model_name || raw.device?.name || 'Disco Físico';
  const serial = raw.serial_number || '';
  const firmware = raw.firmware_version || '';
  const sizeBytes = raw.user_capacity?.bytes || 0;
  const protocol = raw.device?.protocol || raw.device?.type || '';
  const isNvme = /nvme/i.test(protocol) || Boolean(raw.nvme_smart_health_information_log);
  const rotation = raw.rotation_rate;
  const mediaType = isNvme ? 'NVMe' : (rotation === 0 ? 'SSD' : (rotation > 0 ? 'HDD' : 'Disco'));

  const smartPassed = raw.smart_status?.passed;
  let tempC = raw.temperature?.current ?? null;
  let powerOnHours = raw.power_on_time?.hours ?? null;
  let powerCycles = raw.power_cycle_count ?? null;
  let healthPercent = null;
  let totalErrors = 0;
  const reasons = [];
  const attributes = [];

  // NVMe SMART Log
  if (raw.nvme_smart_health_information_log) {
    const nv = raw.nvme_smart_health_information_log;
    if (nv.temperature != null) tempC = nv.temperature;
    if (nv.power_on_hours != null) powerOnHours = nv.power_on_hours;
    if (nv.power_cycles != null) powerCycles = nv.power_cycles;
    if (nv.percentage_used != null) {
      healthPercent = Math.max(0, Math.min(100, 100 - nv.percentage_used));
    }
    if (nv.media_errors != null) totalErrors += nv.media_errors;
    if (nv.critical_warning > 0) reasons.push(`Alerta crítica NVMe (0x${nv.critical_warning.toString(16)})`);
    if (nv.available_spare != null && nv.available_spare_threshold != null && nv.available_spare <= nv.available_spare_threshold) {
      reasons.push(`Bloques de reserva bajos (${nv.available_spare}%)`);
    }

    const nvRows = [
      ['01', 'Alerta Crítica', nv.critical_warning],
      ['02', 'Temperatura', `${nv.temperature ?? '—'} °C`],
      ['03', 'Reserva Disponible', `${nv.available_spare ?? '—'}%`],
      ['04', 'Umbral de Reserva', `${nv.available_spare_threshold ?? '—'}%`],
      ['05', 'Porcentaje Usado (Desgaste)', `${nv.percentage_used ?? '—'}%`],
      ['0C', 'Ciclos de Encendido', nv.power_cycles],
      ['0D', 'Horas de Encendido', nv.power_on_hours],
      ['0E', 'Apagados Inseguros', nv.unsafe_shutdowns],
      ['0F', 'Errores de Medio / Integridad', nv.media_errors]
    ];
    for (const [id, name, val] of nvRows) {
      attributes.push({
        idHex: id,
        name,
        value: '—',
        worst: '—',
        thresh: '—',
        raw: String(val ?? '—'),
        status: (id === '01' && nv.critical_warning > 0) || (id === '0F' && nv.media_errors > 0) ? 'bad' : 'ok'
      });
    }
  }

  // ATA SMART Attributes Table (SATA / RAID)
  let hasThresholdBreach = false;
  let hasWarningAttr = false;
  const LIFE_IDS = new Set([231, 233, 202, 169, 245, 232]); // E7, E9, CA, A9, F5, E8
  const CRIT_SECTOR_IDS = new Set([5, 196, 197, 198]);     // 05, C4, C5, C6
  const FAIL_COUNT_IDS = new Set([175, 176, 181, 182, 187, 188]); // AF, B0, B5, B6, BB, BC

  if (raw.ata_smart_attributes?.table) {
    for (const attr of raw.ata_smart_attributes.table) {
      const id = attr.id;
      const idHex = id.toString(16).toUpperCase().padStart(2, '0');
      const val = attr.value;
      const worst = attr.worst;
      const thresh = attr.thresh;
      const rawVal = attr.raw?.value ?? 0;
      const rawStr = attr.raw?.string || String(rawVal);

      if (id === 194 || id === 190) {
        const t = rawVal & 0xFF;
        if (t > 0 && t < 110 && tempC == null) tempC = t;
      }
      if (id === 9 && powerOnHours == null) {
        powerOnHours = rawVal & 0xFFFFFFFF;
      }
      if (id === 12 && powerCycles == null) {
        powerCycles = rawVal;
      }
      if (LIFE_IDS.has(id) && healthPercent == null && val >= 0 && val <= 100) {
        // On some controllers rawVal is remaining life or val is remaining life
        healthPercent = val;
      }

      let attrStatus = 'ok';
      if (thresh > 0 && val <= thresh) {
        attrStatus = 'bad';
        hasThresholdBreach = true;
        reasons.push(`Atributo ${idHex} (${attr.name}) bajo umbral (${val} <= ${thresh})`);
      } else if (CRIT_SECTOR_IDS.has(id) && rawVal > 0) {
        attrStatus = rawVal >= 10 ? 'bad' : 'warn';
        hasWarningAttr = true;
        totalErrors += rawVal;
        reasons.push(`${attr.name}: ${rawVal}`);
      } else if (FAIL_COUNT_IDS.has(id) && rawVal > 0) {
        attrStatus = 'warn';
        hasWarningAttr = true;
        totalErrors += 1;
        reasons.push(`${attr.name} (${idHex}): ${rawStr}`);
      }

      attributes.push({
        idHex,
        name: attr.name || `Attr_${idHex}`,
        value: val,
        worst,
        thresh,
        raw: rawStr,
        status: attrStatus
      });
    }
  }

  // Final CrystalDiskInfo-style Health Verdict
  let healthLevel = 'ok'; // ok | warn | bad
  let healthLabel = 'Bueno';

  if (
    smartPassed === false ||
    hasThresholdBreach ||
    (healthPercent !== null && healthPercent <= 5) ||
    (raw.nvme_smart_health_information_log?.critical_warning > 0)
  ) {
    healthLevel = 'bad';
    healthLabel = healthPercent !== null ? `Malo (${healthPercent}%)` : 'Malo (Crítico)';
    if (smartPassed === false) reasons.unshift('SMART Status: FAILED');
  } else if (
    hasWarningAttr ||
    (healthPercent !== null && healthPercent <= 20) ||
    (tempC !== null && tempC >= 60)
  ) {
    healthLevel = 'warn';
    healthLabel = healthPercent !== null ? `Riesgo (${healthPercent}%)` : 'Riesgo / Precaución';
  } else {
    healthLevel = 'ok';
    healthLabel = healthPercent !== null ? `Bueno (${healthPercent}%)` : 'Bueno';
  }

  return {
    device: raw.device?.name || '',
    friendlyName: model,
    serial,
    firmware,
    mediaType,
    busType: protocol.toUpperCase() || 'SMART',
    sizeBytes,
    healthStatus: healthLabel,
    healthLevel,
    healthPercent,
    tempC,
    wearPercent: healthPercent !== null ? (100 - healthPercent) : null,
    powerOnHours,
    powerCycles,
    readErrors: totalErrors,
    writeErrors: 0,
    reasons,
    attributes,
    deepSmart: true
  };
}

function getDeepSmartReport() {
  return new Promise((resolve, reject) => {
    const smartctl = getSmartctlPath();
    if (!fs.existsSync(smartctl)) {
      reject(new Error(`No se encontró smartctl.exe en ${smartctl}`));
      return;
    }

    const stamp = Date.now();
    const scriptPath = path.join(os.tmpdir(), `sospc-smart-${stamp}.ps1`);
    const outPath = path.join(os.tmpdir(), `sospc-smart-${stamp}.json`);

    const workerPs = `
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$ErrorActionPreference = 'SilentlyContinue'
$smartctl = '${smartctl.replace(/'/g, "''")}'
$outFile = '${outPath.replace(/'/g, "''")}'
$scanRaw = & $smartctl --scan --json=c 2>$null | Out-String
$scan = $null
try { $scan = $scanRaw | ConvertFrom-Json } catch {}
$results = @()
if ($scan -and $scan.devices) {
  foreach ($dev in $scan.devices) {
    $dName = $dev.name
    $dType = $dev.type
    $jsonStr = & $smartctl -a --json=c $dName 2>$null | Out-String
    $parsed = $null
    try { $parsed = $jsonStr | ConvertFrom-Json } catch {}
    $hasSmart = $parsed -and ($parsed.ata_smart_attributes -or $parsed.nvme_smart_health_information_log -or $null -ne $parsed.smart_status)
    if (-not $hasSmart -and $dType -ne 'nvme') {
      $jsonStr2 = & $smartctl -d sat -a --json=c $dName 2>$null | Out-String
      try {
        $p2 = $jsonStr2 | ConvertFrom-Json
        if ($p2 -and ($p2.ata_smart_attributes -or $null -ne $p2.smart_status)) { $parsed = $p2 }
      } catch {}
    }
    if ($parsed) { $results += $parsed }
  }
}
$results | ConvertTo-Json -Depth 12 -Compress | Set-Content -Path $outFile -Encoding UTF8
`;

    fs.writeFileSync(scriptPath, workerPs, 'utf8');

    const cleanup = () => {
      try { fs.unlinkSync(scriptPath); } catch {}
      try { fs.unlinkSync(outPath); } catch {}
    };

    const runElevated = `
$isAdmin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
if ($isAdmin) {
  & powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -File '${scriptPath.replace(/'/g, "''")}'
} else {
  Start-Process powershell.exe -ArgumentList '-NoProfile -NonInteractive -ExecutionPolicy Bypass -File "${scriptPath.replace(/"/g, '\\"')}"' -Verb RunAs -Wait -WindowStyle Hidden
}
`;

    execFile(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', runElevated],
      { windowsHide: true, timeout: 45000 },
      (err) => {
        if (err || !fs.existsSync(outPath)) {
          cleanup();
          reject(new Error('Lectura SMART profunda cancelada o sin permisos de Administrador.'));
          return;
        }
        try {
          const text = fs.readFileSync(outPath, 'utf8').replace(/^\uFEFF/, '').trim();
          cleanup();
          if (!text) {
            resolve({ disks: [], deepSmart: true });
            return;
          }
          const rawParsed = JSON.parse(text);
          const rawList = Array.isArray(rawParsed) ? rawParsed : [rawParsed];
          const disks = rawList.map(parseSmartDeviceJson);
          resolve({ disks, deepSmart: true });
        } catch (parseErr) {
          cleanup();
          reject(new Error(`Error leyendo resultado SMART: ${parseErr.message}`));
        }
      }
    );
  });
}

module.exports = {
  getLiveTelemetry,
  getSmartDisksAndSensors,
  getDeepSmartReport
};
