(() => {
  const $ = (id) => document.getElementById(id);

  const cpuHistory = new Array(32).fill(0);
  const ramHistory = new Array(32).fill(0);
  let pollTimer = null;
  let isSystemViewActive = false;

  // HWiNFO-style Watchdog State
  let peaks = { cpu: 0, ram: 0, gpuTemp: null };
  let highCpuStreak = 0;
  let staticAlerts = []; // Disk SMART / Low Drive Space / Thermal alerts
  let liveAlerts = [];   // Live CPU / RAM / GPU alerts
  const alertHistory = new Map(); // id -> { level, text, time }

  function nowTimeStr() {
    return new Date().toLocaleTimeString('es-CL', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
  }

  function setCardAlert(cardId, level) {
    const el = $(cardId);
    if (!el) return;
    el.classList.remove('alert-warn', 'alert-crit');
    if (level === 'warn') el.classList.add('alert-warn');
    if (level === 'crit') el.classList.add('alert-crit');
  }

  function renderWatchdog() {
    const combined = [...liveAlerts, ...staticAlerts];
    for (const a of combined) {
      alertHistory.set(a.id, { ...a, time: nowTimeStr() });
    }

    const panel = $('watchdogPanel');
    const listEl = $('watchdogAlertsList');
    const headline = $('watchdogHeadline');
    if (!panel || !listEl || !headline) return;

    const peaksStr = `Picos — CPU: ${peaks.cpu.toFixed(0)}% • RAM: ${peaks.ram.toFixed(0)}% • GPU: ${peaks.gpuTemp != null ? `${peaks.gpuTemp}°C` : '—'}`;
    $('watchdogPeaks').textContent = peaksStr;

    const hasCrit = combined.some((a) => a.level === 'crit');
    const hasWarn = combined.some((a) => a.level === 'warn');

    panel.classList.remove('ok', 'warn', 'crit');
    if (hasCrit) {
      panel.classList.add('crit');
      headline.textContent = `🚨 ${combined.length} anomalía(s) detectada(s) — parámetro(s) en estado CRÍTICO`;
    } else if (hasWarn) {
      panel.classList.add('warn');
      headline.textContent = `⚠️ ${combined.length} parámetro(s) fuera de rango óptimo`;
    } else {
      panel.classList.add('ok');
      headline.textContent = '✓ Vigilante HWiNFO activo: todos los parámetros en rango normal';
    }

    if (!combined.length && alertHistory.size === 0) {
      listEl.classList.add('hidden');
      return;
    }

    const displayList = combined.length ? combined : Array.from(alertHistory.values());
    listEl.classList.remove('hidden');
    listEl.innerHTML = displayList
      .map((a) => `
        <div class="wa-row ${a.level === 'crit' ? 'crit' : ''}">
          <span><strong>${a.level === 'crit' ? 'CRÍTICO' : 'ALERTA'}:</strong> ${escapeHtml(a.text)}</span>
          <span class="wa-time">${escapeHtml(a.time || nowTimeStr())}</span>
        </div>
      `)
      .join('');
  }

  function formatBytes(bytes) {
    if (!bytes || bytes <= 0) return '0 B';
    const units = ['B', 'KB', 'MB', 'GB', 'TB'];
    const i = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
    return `${(bytes / Math.pow(1024, i)).toFixed(i >= 2 ? 2 : 1)} ${units[i]}`;
  }

  function formatUptime(sec) {
    const d = Math.floor(sec / 86400);
    const h = Math.floor((sec % 86400) / 3600);
    const m = Math.floor((sec % 3600) / 60);
    return d > 0 ? `${d}d ${h}h ${m}m` : `${h}h ${m}m`;
  }

  function escapeHtml(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function tempClass(c) {
    if (c == null) return '';
    if (c >= 80) return 'temp-hot';
    if (c >= 65) return 'temp-warm';
    return 'temp-cool';
  }

  function drawSparkline(canvasId, data, strokeColor, fillColor) {
    const canvas = $(canvasId);
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    const w = canvas.width;
    const h = canvas.height;
    ctx.clearRect(0, 0, w, h);

    // Subtle grid line at 50%
    ctx.strokeStyle = 'rgba(255,255,255,0.06)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(0, h / 2);
    ctx.lineTo(w, h / 2);
    ctx.stroke();

    const step = w / (data.length - 1);
    ctx.beginPath();
    data.forEach((val, idx) => {
      const x = idx * step;
      const y = h - (Math.max(0, Math.min(100, val)) / 100) * (h - 6) - 3;
      if (idx === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    });
    ctx.strokeStyle = strokeColor;
    ctx.lineWidth = 2;
    ctx.stroke();

    ctx.lineTo(w, h);
    ctx.lineTo(0, h);
    ctx.closePath();
    ctx.fillStyle = fillColor;
    ctx.fill();
  }

  async function pollLiveTelemetry() {
    try {
      const data = await window.sospc.getLiveTelemetry();
      cpuHistory.push(data.cpuPercent || 0);
      if (cpuHistory.length > 32) cpuHistory.shift();
      ramHistory.push(data.ramPercent || 0);
      if (ramHistory.length > 32) ramHistory.shift();

      $('monCpuVal').textContent = `${data.cpuPercent.toFixed(1)}%`;
      $('monRamVal').textContent = `${data.ramPercent.toFixed(1)}%`;
      $('monRamSub').textContent = `${formatBytes(data.usedMem)} usados / ${formatBytes(data.totalMem)} totales (${formatBytes(data.freeMem)} libres)`;
      $('monUptimeVal').textContent = `Up ${formatUptime(data.uptimeSeconds)}`;

      drawSparkline('cpuSparkCanvas', cpuHistory, '#00E5FF', 'rgba(0, 229, 255, 0.14)');
      drawSparkline('ramSparkCanvas', ramHistory, '#10B981', 'rgba(16, 185, 129, 0.14)');

      const cpu = data.cpuPercent || 0;
      const ram = data.ramPercent || 0;
      if (cpu > peaks.cpu) peaks.cpu = cpu;
      if (ram > peaks.ram) peaks.ram = ram;

      // Evaluate live CPU / RAM / GPU thresholds
      liveAlerts = [];
      if (cpu >= 92) highCpuStreak++;
      else highCpuStreak = 0;

      if (highCpuStreak >= 2) {
        setCardAlert('cardMonCpu', 'crit');
        liveAlerts.push({ id: 'cpu-crit', level: 'crit', text: `CPU saturada al ${cpu.toFixed(1)}% de forma sostenida (revisa Procesos + IA)` });
      } else if (cpu >= 85) {
        setCardAlert('cardMonCpu', 'warn');
        liveAlerts.push({ id: 'cpu-warn', level: 'warn', text: `Uso elevado de CPU (${cpu.toFixed(1)}%)` });
      } else {
        setCardAlert('cardMonCpu', null);
      }

      if (ram >= 92) {
        setCardAlert('cardMonRam', 'crit');
        liveAlerts.push({ id: 'ram-crit', level: 'crit', text: `Memoria RAM crítica al ${ram.toFixed(1)}% (${formatBytes(data.freeMem)} libres)` });
      } else if (ram >= 85) {
        setCardAlert('cardMonRam', 'warn');
        liveAlerts.push({ id: 'ram-warn', level: 'warn', text: `Memoria RAM alta (${ram.toFixed(1)}%)` });
      } else {
        setCardAlert('cardMonRam', null);
      }

      let gpuAlert = null;
      if (data.gpu) {
        const g = data.gpu;
        if (g.tempC != null) {
          if (peaks.gpuTemp == null || g.tempC > peaks.gpuTemp) peaks.gpuTemp = g.tempC;
          if (g.tempC >= 85) {
            gpuAlert = 'crit';
            liveAlerts.push({ id: 'gpu-temp', level: 'crit', text: `Temperatura GPU crítica: ${g.tempC} °C (${g.name}) — revisar pasta térmica/ventilación` });
          } else if (g.tempC >= 75) {
            gpuAlert = 'warn';
            liveAlerts.push({ id: 'gpu-temp', level: 'warn', text: `Temperatura GPU elevada: ${g.tempC} °C (${g.name})` });
          }
        }
        if (g.vramUsedMB != null && g.vramTotalMB > 0) {
          const vPct = (g.vramUsedMB / g.vramTotalMB) * 100;
          if (vPct >= 92) {
            gpuAlert = gpuAlert || 'warn';
            liveAlerts.push({ id: 'gpu-vram', level: 'warn', text: `VRAM casi llena (${vPct.toFixed(0)}%)` });
          }
        }
      }
      setCardAlert('cardMonGpu', gpuAlert);
      renderWatchdog();

      if (data.gpu) {
        const g = data.gpu;
        const tEl = $('monGpuTemp');
        if (g.tempC != null) {
          tEl.textContent = `${g.tempC} °C`;
          tEl.className = `mon-big ${tempClass(g.tempC)}`;
        } else {
          tEl.textContent = 'N/D';
          tEl.className = 'mon-big small-big';
        }

        const rows = [
          `<div class="gpu-stat-row"><span>Modelo</span><strong>${escapeHtml(g.name)}</strong></div>`
        ];
        if (g.utilPercent != null) {
          rows.push(`<div class="gpu-stat-row"><span>Uso GPU</span><strong>${g.utilPercent}%</strong></div>`);
        }
        if (g.vramUsedMB != null && g.vramTotalMB != null) {
          rows.push(`<div class="gpu-stat-row"><span>VRAM</span><strong>${(g.vramUsedMB / 1024).toFixed(2)} / ${(g.vramTotalMB / 1024).toFixed(1)} GB</strong></div>`);
        } else if (g.vramTotalMB != null) {
          rows.push(`<div class="gpu-stat-row"><span>VRAM Total</span><strong>${(g.vramTotalMB / 1024).toFixed(1)} GB</strong></div>`);
        }
        if (g.fanPercent != null) {
          rows.push(`<div class="gpu-stat-row"><span>Ventilador${g.powerWatts != null ? ' / Consumo' : ''}</span><strong>${g.fanPercent}%${g.powerWatts != null ? ` • ${g.powerWatts} W` : ''}</strong></div>`);
        }
        $('monGpuDetails').innerHTML = rows.join('');
      } else {
        $('monGpuTemp').textContent = 'N/D';
        $('monGpuDetails').innerHTML = '<span style="color:#64748B">No se detectó telemetría GPU.</span>';
      }
    } catch {}
  }

  async function loadSmartAndSensors() {
    try {
      const [sys, smart, drives] = await Promise.all([
        window.sospc.getSystemSummary(),
        window.sospc.getSmartHealth(),
        window.sospc.getDrives()
      ]);

      // Evaluate static anomalies (Thermal zones + Low Disk Space)
      staticAlerts = [];
      let thermAlert = null;
      for (const tz of smart.thermals || []) {
        if (tz.tempC >= 82) {
          thermAlert = 'crit';
          staticAlerts.push({ id: `tz-${tz.name}`, level: 'crit', text: `Sensor térmico ${tz.name} en temperatura crítica (${tz.tempC} °C)` });
        } else if (tz.tempC >= 70) {
          thermAlert = thermAlert || 'warn';
          staticAlerts.push({ id: `tz-${tz.name}`, level: 'warn', text: `Sensor térmico ${tz.name} elevado (${tz.tempC} °C)` });
        }
      }
      setCardAlert('cardMonThermal', thermAlert);

      for (const dr of drives || []) {
        if (dr.usedPercent >= 95) {
          staticAlerts.push({ id: `drv-${dr.letter}`, level: 'crit', text: `Disco ${dr.letter} casi lleno (${dr.usedPercent}% usado — solo ${formatBytes(dr.freeBytes)} libres)` });
        } else if (dr.usedPercent >= 90) {
          staticAlerts.push({ id: `drv-${dr.letter}`, level: 'warn', text: `Poco espacio en unidad ${dr.letter} (${dr.usedPercent}% usado)` });
        }
      }
      renderWatchdog();

      $('monCpuSub').textContent = `${sys.cpuModel} (${sys.cpuCores} núcleos)`;

      // Thermal zones + Battery
      const sensorRows = [];
      for (const tz of smart.thermals || []) {
        sensorRows.push(
          `<div class="thermal-row"><span>Sensor ${escapeHtml(tz.name)}</span><strong class="${tempClass(tz.tempC)}">${tz.tempC} °C</strong></div>`
        );
      }
      if (smart.battery) {
        const b = smart.battery;
        sensorRows.push(
          `<div class="thermal-row"><span>Batería (${b.charging ? 'Cargando' : 'En batería'})</span><strong class="emerald">${b.percent}%</strong></div>`
        );
      }
      if (!sensorRows.length) {
        sensorRows.push('<div class="thermal-row"><span>Sensores ACPI</span><strong>No expuestos por placa base</strong></div>');
      }
      $('monThermalList').innerHTML = sensorRows.join('');

      // Disks SMART table
      renderSmartDisksTable(smart.disks || [], false, smart.isAdmin);
    } catch {}
  }

  let lastRenderedDisks = [];

  function renderSmartDisksTable(disks, isDeep, isAdmin) {
    lastRenderedDisks = disks;

    // Feed SMART disk anomalies directly into HWiNFO Watchdog
    staticAlerts = staticAlerts.filter((a) => !a.id.startsWith('smart-'));
    for (const d of disks) {
      if (d.healthLevel === 'bad' || /unhealthy|bad|malo/i.test(d.healthStatus || '')) {
        staticAlerts.push({
          id: `smart-${d.friendlyName}-${d.serial || ''}`,
          level: 'crit',
          text: `Disco SMART MALO: ${d.friendlyName} (${d.healthStatus}) — ¡respaldar datos urgente!`
        });
      } else if (d.healthLevel === 'warn' || (d.tempC != null && d.tempC >= 55)) {
        staticAlerts.push({
          id: `smart-${d.friendlyName}-${d.serial || ''}`,
          level: 'warn',
          text: `Disco SMART en precaución: ${d.friendlyName} (${d.healthStatus}${d.tempC ? ` • ${d.tempC} °C` : ''})`
        });
      }
    }
    renderWatchdog();
    $('smartDiskCount').textContent = `${disks.length} disco${disks.length === 1 ? '' : 's'} físico${disks.length === 1 ? '' : 's'}${isDeep ? ' (SMART Profundo)' : ''}`;
    $('smartAdminHint').textContent = isDeep
      ? 'Lectura SMART profunda completada con smartctl (atributos reales ATA/NVMe).'
      : isAdmin
        ? 'Vista rápida de Windows — presiona "Leer SMART Profundo" para inspeccionar atributos reales estilo CrystalDiskInfo.'
        : 'Vista básica de Windows (puede mostrar Healthy incluso en discos desgastados). Usa "Leer SMART Profundo (Admin)" para diagnóstico real.';

    const tbody = $('smartDisksBody');
    if (!disks.length) {
      tbody.innerHTML = '<tr><td colspan="9" class="empty-cell">No se detectaron discos físicos.</td></tr>';
      return;
    }

    tbody.innerHTML = disks
      .map((d, idx) => {
        let badge;
        if (d.healthLevel === 'bad') {
          badge = `<span class="health-bad">${escapeHtml(d.healthStatus || 'Malo')}</span>`;
        } else if (d.healthLevel === 'warn') {
          badge = `<span class="health-warn">${escapeHtml(d.healthStatus || 'Riesgo')}</span>`;
        } else if (d.healthLevel === 'ok') {
          badge = `<span class="health-ok">${escapeHtml(d.healthStatus || 'Bueno')}</span>`;
        } else {
          const hs = (d.healthStatus || 'Unknown').toLowerCase();
          badge = hs === 'healthy'
            ? '<span class="health-ok">Básico: Healthy</span>'
            : hs === 'warning'
              ? '<span class="health-warn">Advertencia</span>'
              : `<span class="health-bad">${escapeHtml(d.healthStatus || 'Revisar')}</span>`;
        }

        const totalErr = (d.readErrors || 0) + (d.writeErrors || 0);
        const errText = d.readErrors == null && d.writeErrors == null ? '—' : totalErr;
        const reasonLine = (d.reasons && d.reasons.length)
          ? `<div class="disk-reason-line">⚠ ${escapeHtml(d.reasons[0])}</div>`
          : '';
        const attrBtn = (d.attributes && d.attributes.length)
          ? `<button class="btn btn-ghost btn-sm" data-smart-idx="${idx}">Atributos (${d.attributes.length})</button>`
          : '<span style="color:#64748B;font-size:11px">—</span>';

        return `
          <tr>
            <td>
              <div class="item-text">
                <div class="item-name">${escapeHtml(d.friendlyName || 'Disco')}</div>
                ${d.serial ? `<div class="item-subpath">S/N: ${escapeHtml(d.serial.trim())}${d.firmware ? ` • FW ${escapeHtml(d.firmware)}` : ''}</div>` : ''}
                ${reasonLine}
              </div>
            </td>
            <td class="mono">${escapeHtml(d.mediaType || '—')} / ${escapeHtml(d.busType || '—')}</td>
            <td class="size-cell">${d.sizeBytes > 0 ? formatBytes(d.sizeBytes) : '—'}</td>
            <td>${badge}</td>
            <td class="mono ${tempClass(d.tempC)}">${d.tempC != null ? `${d.tempC} °C` : '—'}</td>
            <td class="mono">${d.wearPercent != null ? `${d.wearPercent}%` : '—'}</td>
            <td class="mono">${d.powerOnHours != null ? `${d.powerOnHours.toLocaleString('es-CL')} h` : '—'}</td>
            <td class="mono">${errText}</td>
            <td>${attrBtn}</td>
          </tr>
        `;
      })
      .join('');

    tbody.querySelectorAll('[data-smart-idx]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const disk = lastRenderedDisks[Number(btn.dataset.smartIdx)];
        if (disk) openSmartAttributesModal(disk);
      });
    });
  }

  function openSmartAttributesModal(disk) {
    $('smartModalTitle').textContent = `${disk.friendlyName} — ${disk.healthStatus}`;
    $('smartModalSub').textContent = `S/N: ${disk.serial || '—'} • ${disk.mediaType}/${disk.busType} • Temp: ${disk.tempC != null ? disk.tempC + ' °C' : '—'} • Horas: ${disk.powerOnHours != null ? disk.powerOnHours + ' h' : '—'}`;
    const reasonsBox = $('smartModalReasons');
    if (disk.reasons && disk.reasons.length) {
      reasonsBox.innerHTML = `<strong>Alertas detectadas:</strong> ${disk.reasons.map((r) => escapeHtml(r)).join(' • ')}`;
      reasonsBox.classList.remove('hidden');
    } else {
      reasonsBox.classList.add('hidden');
    }

    $('smartModalBody').innerHTML = (disk.attributes || [])
      .map((a) => {
        const rowCls = a.status === 'bad' ? 'attr-row-bad' : a.status === 'warn' ? 'attr-row-warn' : '';
        return `
          <tr class="${rowCls}">
            <td class="mono">${escapeHtml(a.idHex)}</td>
            <td>${escapeHtml(a.name)}</td>
            <td class="mono">${escapeHtml(a.value)}</td>
            <td class="mono">${escapeHtml(a.worst)}</td>
            <td class="mono">${escapeHtml(a.thresh)}</td>
            <td class="mono">${escapeHtml(a.raw)}</td>
          </tr>
        `;
      })
      .join('');

    $('smartAttrModal').classList.remove('hidden');
  }

  const closeSmartBtn = $('btnCloseSmartModal');
  if (closeSmartBtn) {
    closeSmartBtn.addEventListener('click', () => $('smartAttrModal').classList.add('hidden'));
  }

  const deepBtn = $('btnDeepSmart');
  if (deepBtn) {
    deepBtn.addEventListener('click', async () => {
      deepBtn.disabled = true;
      deepBtn.textContent = 'Leyendo SMART (UAC)...';
      try {
        const res = await window.sospc.getDeepSmartHealth();
        if (res && res.disks && res.disks.length) {
          renderSmartDisksTable(res.disks, true, true);
        } else {
          $('smartAdminHint').textContent = 'smartctl no devolvió discos (verifica permisos de Administrador).';
        }
      } catch (err) {
        $('smartAdminHint').textContent = err.message || 'No se pudo completar la lectura SMART profunda.';
      } finally {
        deepBtn.disabled = false;
        deepBtn.textContent = '🛡️ Leer SMART Profundo (Admin)';
      }
    });
  }

  function startMonitorPolling() {
    if (pollTimer) return;
    pollLiveTelemetry();
    pollTimer = setInterval(() => {
      if (isSystemViewActive) pollLiveTelemetry();
    }, 2000);
  }

  function stopMonitorPolling() {
    if (pollTimer) {
      clearInterval(pollTimer);
      pollTimer = null;
    }
  }

  document.querySelectorAll('.nav-item').forEach((btn) => {
    btn.addEventListener('click', () => {
      isSystemViewActive = btn.dataset.view === 'system';
      if (isSystemViewActive) {
        loadSmartAndSensors();
        startMonitorPolling();
      } else {
        stopMonitorPolling();
      }
    });
  });

  const refreshBtn = $('btnRefreshSystem');
  if (refreshBtn) {
    refreshBtn.addEventListener('click', () => {
      pollLiveTelemetry();
      loadSmartAndSensors();
    });
  }

  const resetWatchdogBtn = $('btnResetWatchdog');
  if (resetWatchdogBtn) {
    resetWatchdogBtn.addEventListener('click', () => {
      peaks = { cpu: 0, ram: 0, gpuTemp: null };
      alertHistory.clear();
      renderWatchdog();
    });
  }

  // Floating Desktop Widget Toggle (Titlebar + Monitor Header)
  const titlebarWidgetBtn = $('btnTitlebarWidget');
  const monitorWidgetBtn = $('btnMonitorWidget');

  function syncWidgetButtons(isOpen) {
    if (titlebarWidgetBtn) {
      titlebarWidgetBtn.classList.toggle('active', Boolean(isOpen));
      titlebarWidgetBtn.textContent = isOpen ? '⚡ Widget ON' : '⚡ Widget';
    }
    if (monitorWidgetBtn) {
      monitorWidgetBtn.textContent = isOpen ? '⚡ Ocultar Widget' : '⚡ Widget Flotante';
    }
  }

  async function handleWidgetToggle() {
    try {
      const res = await window.sospc.widgetToggle();
      syncWidgetButtons(res?.open);
    } catch {}
  }

  if (titlebarWidgetBtn) titlebarWidgetBtn.addEventListener('click', handleWidgetToggle);
  if (monitorWidgetBtn) monitorWidgetBtn.addEventListener('click', handleWidgetToggle);
  if (window.sospc.onWidgetState) {
    window.sospc.onWidgetState((state) => syncWidgetButtons(state?.open));
  }
})();
