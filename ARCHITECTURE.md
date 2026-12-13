# SOSPC Toolkit — Arquitectura Técnica y Guía de Desarrollo

Documento de referencia para desarrolladores o agentes IA que continúen el desarrollo de **SOSPC Toolkit** (`sospc.cl`).

## 1. Visión General
**SOSPC Toolkit** es una suite de escritorio **Electron (Windows x64)** diseñada para soporte técnico profesional de **sospc.cl**. Se compila como **ejecutable único portable** (`dist/SOSPC-Toolkit-Portable-<version>.exe`) o como **instalador tradicional NSIS** (`npm run build:installer`), manteniendo la identidad visual **Dark High-Tech & Tech Emerald** (`#070B14`, `#10B981`, `#00E5FF`).

## 2. Estructura de Carpetas
```
sospc-toolkit/
├── package.json                  # Scripts (start, build:portable, build:installer) y config electron-builder
├── README.md                     # Guía rápida de uso y compilación
├── ARCHITECTURE.md               # Este documento técnico de arquitectura
├── CHANGELOG.md                  # Historial de versiones
├── assets/
│   ├── icon.png                  # Ícono 512x512 para ventana y compilación
│   ├── logo.svg                  # Logotipo SOSPC.cl Toolkit
│   └── bin/
│       └── smartctl.exe          # smartmontools 7.5 x64 (desempaquetado vía asarUnpack)
└── src/
    ├── main/                     # Proceso principal Node.js / Electron
    │   ├── main.js               # Ventana frameless, registro de IPC, protección de rutas, reportes HTML
    │   ├── preload.js            # Puente seguro contextBridge -> window.sospc
    │   ├── drives.js             # Enumeración de discos lógicos Windows y resumen de CPU/RAM/OS
    │   ├── scanner-worker.js     # Worker thread concurrente (48 workers) para escaneo de disco + detector sensible
    │   ├── processes.js          # Listado de procesos activos (RAM/CPU/ruta/empresa) + kill seguro
    │   ├── apps.js               # Lectura de registro Uninstall (64/32/HKCU) + desinstalador oficial
    │   ├── ai-analyzer.js        # Motor IA gratuito multi-proveedor (Pollinations, Gemini, Groq, OpenRouter, Ollama + KB local)
    │   ├── remote-server.js      # Servidor WebSocket Modo Admin + Radar LAN UDP + Presencia Cliente + Firewall helper
    │   ├── remote-input.js       # Inyector persistente PowerShell + Win32 user32.dll SendInput (mouse/teclado/Unicode)
    │   ├── monitor.js            # Telemetría en vivo (CPU/RAM/NVIDIA GPU/ACPI Thermal) + SMART profundo con smartctl
    │   ├── styler.js             # Personalización nativa Win11 (Registro + Win32 Wallpaper + Respaldo/Restaurar)
    │   └── repair.js             # Centro de Reparación (SFC, DISM, CHKDSK, Red, Update, %TEMP%) con streaming en vivo
    └── renderer/                 # Interfaz Web (HTML/CSS/JS modular sin bundler)
        ├── index.html            # Shell modular con barra de título custom, sidebar y vistas
        ├── styles.css            # Design System SOSPC Dark High-Tech & Tech Emerald
        ├── app.js                # Analizador de Disco (+ IA carpetas + filtro sensibles), Procesos + IA, Apps + IA, Config IA
        ├── remote.js             # UI Soporte Remoto (Modo Usuario por defecto + Modo Admin con login + Radar LAN Admin)
        ├── monitor.js            # UI Monitor en vivo (sparklines canvas, GPU, sensores, SMART profundo + modal atributos)
        ├── styler.js             # UI Personalización Win11 (galería 6 temas 1-clic + controles + respaldo)
        └── repair.js             # UI Reparación Win (panel visual con barra % en vivo + consola técnica)
```

## 3. Módulos Activos (v2.0.0)
1. **Analizador de Espacio en Disco + IA (`app.js`, `scanner-worker.js`, `ai-analyzer.js`)**:
   - Escaneo concurrente en *worker thread* manteniendo el árbol en memoria para navegación `<1 ms`.
   - Tira horizontal compacta de discos, vista bloqueada al viewport (scroll solo en tabla de archivos).
   - Detección automática de contenido sensible/personal (`🔒 Sensible`, `📁 Personal`) + filtro rápido.
   - Análisis IA por carpeta (`analyzeFolder`) con panel lateral desplegable.
   - Eliminación reversible a la Papelera (`shell.trashItem`) con bloqueo de rutas críticas de Windows + exportación de Reporte HTML.
2. **Administrador de Procesos + IA (`processes.js`, `ai-analyzer.js`)**:
   - Listado de procesos con RAM, CPU, PID, empresa y ruta; protección de procesos críticos (`System`, `csrss`, `lsass`, `dwm`, `svchost`, etc.).
   - Análisis individual o en lote (Top 5) con veredicto (`Esencial`, `Seguro`, `Opcional`, `Sospechoso`) y salto directo a *Apps Instaladas*.
3. **Aplicaciones Instaladas + IA (`apps.js`, `ai-analyzer.js`)**:
   - Lectura de claves `Uninstall` (HKLM 64/32 y HKCU), análisis con IA y lanzamiento del desinstalador oficial.
4. **Soporte Remoto LAN/WAN (`remote-server.js`, `remote-input.js`, `remote.js`)**:
   - **Modo Usuario** por defecto (sin login): campos IP + Puerto (`47820`) + PIN, consentimiento explícito, anuncio pasivo LAN (UDP `47821`) y escucha de invitaciones directas del Admin (UDP `47822`).
   - **Modo Admin** protegido con contraseña local definida por el usuario en su primer ingreso (SHA-256 en `userData/sospc-admin-auth.json`, sin claves por defecto en el repositorio público): Recepción directa por Internet en 1 clic, Sala de Espera por Código de 6 números, Radar LAN, envío de archivos, portapapeles compartido, selector multimonitor, elevación a Administrador con auto-reconexión y control nativo Win32 `SendInput` en Rust (`sospc-native.exe`).
5. **Monitor & SMART (`monitor.js`)**:
   - Gráficos *sparkline* en vivo (CPU %, RAM %), telemetría GPU (`nvidia-smi` + fallback WMI), zonas térmicas ACPI y batería.
   - **Lectura SMART Profunda (Admin)** usando `assets/bin/smartctl.exe` (desempaquetado con `asarUnpack`) con evaluación de salud nivel CrystalDiskInfo y modal de tabla de atributos SMART.
6. **Personalizar Win11 — SOSPC Styler (`styler.js`)**:
   - 6 temas completos 1-clic con fondos `1920×1080` generados localmente vía `.NET System.Drawing`.
   - Ajustes nativos de Registro (acento, claro/oscuro, transparencia Mica, barra izquierda/centro, menú contextual clásico Win10, iconos clásicos del Escritorio).
   - Snapshot automático en `userData/sospc-theme-backup.json` + botón **Restaurar Original**.
7. **Reparación Win (`repair.js`)**:
   - 13 herramientas (`sfc /scannow`, `DISM`, `CHKDSK`, `ipconfig`, `netsh`, Windows Update, `%TEMP%`) + combo DISM+SFC.
   - Panel visual de progreso para clientes (extrae `%` real de SFC/DISM) + consola técnica en vivo + elevación UAC automática y relanzamiento portable seguro vía `process.env.PORTABLE_EXECUTABLE_FILE`.

## 4. Detalles Críticos de Empaquetado (Electron Builder)
En `package.json`:
- `"electronDist": "node_modules/electron/dist"` evita re-descargar 121 MB de Electron en cada compilación.
- `"signAndEditExecutable": false` evita errores de symlinks de `winCodeSign` en Windows sin Modo Desarrollador.
- `"asarUnpack": ["assets/bin/**"]` es **obligatorio** para que `smartctl.exe` pueda ejecutarse desde fuera de `app.asar`.
- Al relanzar la app como Administrador en modo portable, siempre usar `process.env.PORTABLE_EXECUTABLE_FILE || process.execPath`.

## 5. Próximos Módulos Sugeridos (Roadmap)
- **Limpieza Rápida** (temporales de navegadores, Windows Update `SoftwareDistribution`, Prefetch, Papelera con cálculo previo de espacio).
- **Gestor de Inicio de Windows** (lectura/desactivación de claves `Run`/`RunOnce`, carpeta Inicio y tareas programadas).
- **Firma de código / distribución** en `sospc.cl/descargas`.
