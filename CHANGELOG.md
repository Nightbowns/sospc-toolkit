# Changelog — SOSPC Toolkit

## v2.9.0-beta (2026-12-13) — Beta Pública Open Source + Motor Nativo Rust
- **Motor Nativo en Rust (`rust/crates/sospc-core` y `sospc-native.exe`, ~615 KB, 0 DLLs externas)**:
  - **Analizador de Disco ×19 más rápido:** recorrido paralelo con `rayon` y lectura directa de metadatos Windows (`WIN32_FIND_DATAW`), manteniendo detector de carpetas sensibles e Inspector con IA.
  - **Control Remoto Win32 `SendInput` en Rust:** reemplaza por completo la inyección vía PowerShell/C#, agregando conciencia de escalado DPI (`SetProcessDPIAware`) y coordenadas físicas exactas para múltiples monitores.
- **Soporte Remoto Profesional por Internet (Sin abrir puertos en el router)**:
  - **Túnel Directo a Tu PC en 1 Clic + Video Fluido HD (WebRTC H.264 P2P):** recibe clientes desde cualquier proveedor de Internet (incluso detrás de CGNAT) directo hacia la máquina del técnico.
  - **Código de Asistencia de 6 números + Herramientas Pro:** cambio de pantalla multimonitor en vivo, transferencia de archivos a `Descargas\SOSPC-Soporte`, sincronización de portapapeles, atajos de diagnóstico de Windows y elevación a Administrador con auto-reconexión en 3 segundos.
- **Seguridad para Repositorio Público:** eliminadas credenciales fijas del código fuente; configuración de contraseña local en primer uso y almacenamiento local de tokens privados en `%APPDATA%`.

## v2.8.0 (2026-12-11)
- **Temas Circadianos de la Interfaz (`🌙 Noche / 🌅 Atardecer / ☀️ Día / 🕒 Auto`)**:
  - Traído el sistema de temas oficial de `sospc.cl` a toda la interfaz de **SOSPC Toolkit** con botón rápido en la barra superior y persistencia automática.
- **Fix Consola de Reparación (`v2.7.1`)**: Manejo real de retorno de carro (`\r`) para que el progreso en vivo de `SFC` y `DISM` actualice limpiamente la última línea.

## v2.7.0 (2026-12-11)
- **SOSPC Styler v2 (`styler.js`)**:
  - Ampliado de 6 a **20 temas completos integrados** (con fondos `1920×1080` generados offline en 4 estilos: *Cyber Grid*, *Ondas Aurora*, *Orbes Neón* y *Colinas Retro XP*), organizados por categorías (*Cyber/Tech*, *Gaming/Neón*, *Retro/XP*, *Minimal/Claro*, *Naturaleza*).
  - **Creador de Temas Propios (`+ Crear Nuevo Tema`)**: diseña y guarda tus propios temas (colores, patrón o imagen propia, modo claro/oscuro, barra izquierda/centro) con vista previa en vivo y gestión en **⭐ Mis Temas**.

## v2.6.0 (2026-12-11)
- **Chat en Vivo durante Sesión Remota (WebSocket directo)**:
  - Chat bidireccional integrado en Modo Usuario y Modo Admin (drawer lateral con contador de no leídos + 3 botones rápidos de técnico: *Pedir Sí UAC*, *Aviso Reinicio*, *Prueba ahora*).
- **Chat Previo "Técnico En Línea" por Internet (`sospc.cl/api/toolkit-chat.php`)**:
  - Nuevo endpoint PHP listo para subir en `server-api/toolkit-chat.php` (sin MySQL, JSON con `flock()`).
  - Botón **🟢 Ponerse En Línea (Chat)** en Modo Admin con bandeja de clientes y envío en 1 clic de invitación de Control Remoto al chat del cliente (`⚡ Conectar Pantalla Ahora`), más botón directo a WhatsApp/Soporte `sospc.cl` cuando estás desconectado.

## v2.5.0 (2026-12-11)
- **SOSPC Pro Gaming HUD (`widget.html`, `main.js`)**:
  - Nivel de ventana máximo `'screen-saver'` para mantenerse encima de juegos en modo *Sin Bordes (Borderless)* como League of Legends (100% seguro con Riot Vanguard).
  - **🎮 Modo Juego (Click-Through)** con atajo global **`Ctrl + Shift + H`** para que los clics pasen directo al juego.
  - **4 Diseños en 1 clic:** *Arcos Pro* (con mini gráfico en vivo), *Gaming Strip*, *Vertical Riva* y *Píldora Mini*.
  - **Personalización persistente (`⚙`):** 5 temas neón (*SOSPC Emerald*, *ROG Crimson*, *Cyber Cyan*, *Hyper Violet*, *Solar Gold*) y slider de opacidad (`35%–100%`).

## v2.4.0 (2026-12-11)
- **Vigilante en Tiempo Real estilo HWiNFO64 (`monitor.js` + `widget.html`)**:
  - Supervisa continuamente umbrales de **CPU**, **RAM**, **Temperatura/VRAM GPU**, **Sensores térmicos ACPI**, **Espacio crítico en disco (`≥ 90%`)** y **Salud SMART de discos físicos**.
  - Resalta automáticamente tarjetas y el **Widget Flotante** en **Ámbar (Alerta)** o **Rojo pulsante (Crítico)**, registra los **picos máximos** de la sesión (`CPU / RAM / GPU °C`) y mantiene un historial de anomalías con hora exacta.

## v2.3.0 (2026-12-11)
- **Nuevo Widget Flotante de Escritorio (SOSPC HUD — estilo Vista/Win7 Gadget modernizado)**:
  - Ventana transparente, arrastrable a cualquier punto del escritorio y con botón **⚡ Widget** directo en la barra superior y en *Monitor & SMART*.
  - Medidores circulares SVG en vivo para **CPU %**, **RAM %** y **GPU °C** (+ uso GPU y ventilador), modo **Mini Barra** ultra compacto, pin **Siempre visible (*Always on Top*)** y control de opacidad.

## v2.2.0 (2026-12-11)
- **Nuevo módulo activo: Limpieza Rápida de Temporales y Cachés (`cleaner.js`)**:
  - Analiza y calcula GB recuperables antes de borrar en 14 categorías: Windows (`%TEMP%`, `Windows\Temp`, Windows Update `Download`, Shaders GPU, CrashDumps, Papelera), Navegadores (Chrome, Edge, Brave — solo caché, nunca contraseñas), Apps (Discord/Teams/Spotify) y Dev/IA (**Antigravity/Gemini cachés y logs**, VS Code/Cursor, cachés `npm`/`pip`/`electron`, y **Docker** Build Cache e imágenes huérfanas sin tocar volúmenes).
  - Limpieza en 1 clic con progreso en vivo, omisión segura de archivos en uso y contador de GB liberados.

## v2.1.0 (2026-12-11)
- **Reparación Win Inteligente**:
  - Layout en pantalla dividida fija (herramientas a la izquierda; barra visual de progreso + consola técnica siempre visibles a la derecha).
  - Decodificación automática UTF-16LE / UTF-8 para salida limpia en español de `SFC` y `DISM`.
  - Detector proactivo de **Reinicio Pendiente** (`CBS\RebootPending` / `WindowsUpdate\RebootRequired`) con botones directos **Windows Update** y **🔄 Reiniciar Windows** (con modal de confirmación previa).
  - Intérprete determinista integrado para traducir resultados de `SFC`, `DISM`, `CHKDSK` y `Netsh` a mensajes claros en español con acciones contextuales en 1 clic.

## v2.0.0 (2026-12-10)
- **Reparación Win (v2)**: Panel visual de progreso amigable para clientes (barra de carga con extracción de `%` real en `SFC`/`DISM`, cronómetro, estado en vivo y auto-scroll).
- **Fix Modo Admin / Portable**: Corrección de `app:relaunchAdmin` usando `process.env.PORTABLE_EXECUTABLE_FILE`, mejora en argumentos UAC de `repair.js` y avisos claros cuando un comando falla por falta de privilegios de Administrador.
- **Compilación**: Nuevo script `npm run build:installer` (NSIS) adicional a `npm run build:portable`, y limpieza de binarios antiguos en `dist/`.
- **Documentación**: Creación de `ARCHITECTURE.md`, `CHANGELOG.md` y actualización de `README.md`.

## v1.9.0 (2026-12-10)
- Nuevo módulo **Reparación Win (`CMD`)**: `sfc /scannow`, `DISM` (`CheckHealth`, `ScanHealth`, `RestoreHealth`, `StartComponentCleanup`, combo `DISM+SFC`), `CHKDSK` (`/scan` y `/f /r`), reparación de red (`flushdns`, `renew`, `winsock`/`ip reset`), reinicio de Windows Update y limpieza de `%TEMP%` con consola en vivo.

## v1.8.0 (2026-12-10)
- Nuevo módulo **Personalizar Win11 (SOSPC Styler)**: 6 temas completos 1-clic con fondos HD generados localmente, ajustes nativos de Windows 11 (colores, barra izquierda/centro, menú contextual clásico, iconos del Escritorio) y respaldo/restauración automática.

## v1.7.0 (2026-12-07)
- Mejoras del **Analizador de Disco**: layout sin scroll externo, tira horizontal compacta de discos, detección automática de carpetas sensibles/personales (`🔒 Sensible`, `📁 Personal`) y análisis IA por carpeta (`analyzeFolder`).

## v1.6.0 (2026-12-04)
- Integración de **`smartctl.exe` v7.5 (x64)** empaquetado vía `asarUnpack` para lectura SMART profunda nivel CrystalDiskInfo (temperatura real, vida restante %, horas, alertas y tabla completa de atributos SMART).

## v1.5.0 (2026-12-03)
- Nuevo módulo **Monitor & SMART** en vivo: gráficos *sparkline* de CPU y RAM, telemetría GPU (`nvidia-smi` + fallback WMI), zonas térmicas ACPI, batería y tabla de discos físicos.

## v1.2.0 – v1.4.0 (2026-12-03)
- Nuevo módulo **Soporte Remoto** (Modo Usuario por defecto + Modo Admin con login técnico, Radar LAN exclusivo de Admin con invitación 1-clic al cliente, asistente de Firewall de Windows e inyector Win32 `SendInput`).

## v1.1.0 (2026-12-03)
- Módulos **Procesos + IA** y **Apps Instaladas + IA** con motor de IA gratuito multi-proveedor (`Pollinations.ai` sin API Key por defecto + Gemini/Groq/OpenRouter/Ollama).

## v1.0.0 (2026-12-03)
- Lanzamiento inicial con **Analizador de Espacio en Disco** concurrente, Papelera segura, bloqueo de rutas críticas y exportación de Reporte HTML con marca `sospc.cl`.
