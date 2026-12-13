# 🛠️ SOSPC.cl Toolkit Portable (`v2.9.0-beta`)

> **Suite técnica portable de diagnóstico, mantenimiento preventivo y asistencia remota para Windows 10 y Windows 11 (x64)** — desarrollada en Chile por **[SOSPC.cl](https://sospc.cl)** con arquitectura híbrida **Electron + Motor Nativo en Rust 🦀**.

[![Versión](https://img.shields.io/badge/Versión-2.9.0--beta-10B981?style=for-the-badge)](https://sospc.cl)
[![Plataforma](https://img.shields.io/badge/Windows-10%20%7C%2011%20(64--bit)-00E5FF?style=for-the-badge&logo=windows)](https://sospc.cl)
[![Motor Nativo](https://img.shields.io/badge/Motor%20Nativo-Rust%201.100-F97316?style=for-the-badge&logo=rust)](./rust)
[![Licencia](https://img.shields.io/badge/Licencia-MIT%20Open%20Source-3B82F6?style=for-the-badge)](./LICENSE)

---

## ✨ ¿Qué es SOSPC Toolkit?

**SOSPC Toolkit** nació como nuestra herramienta interna de taller y soporte remoto para diagnosticar equipos Windows de forma rápida, limpia y explicada en **español claro** (sin programas invasivos ni publicidad).

En esta **edición Beta Pública (`v2.9.0-beta`)** publicamos **únicamente el código fuente completo de la aplicación de escritorio** para que cualquier usuario, cliente o ingeniero pueda auditar exactamente cómo funciona por dentro antes de ejecutarla en su equipo.

---

## 📸 Galería Visual de Módulos

### 1. Analizador de Disco Ultrarrápido en Rust (`×19 más rápido`) + Detector de Carpetas Sensibles
Escanea cientos de miles de archivos en fracciones de segundo usando hilos nativos en Rust (`rayon` + metadatos directos `WIN32_FIND_DATAW`), detecta automáticamente carpetas con fotos, documentos, respaldos o llaves privadas (`🔒 Sensible` / `📁 Personal`) e incluye **Inspector con IA** y exportación de **Reporte Técnico HTML**.

![Analizador de Disco en Rust](./docs/screenshots/01-analizador-disco-rust.png)

### 2. Asistencia Remota SOSPC.cl (Modo Cliente y Centro de Control Técnico)
Permite recibir asistencia remota bajo autorización explícita mediante **Código de 6 números** o **Código Directo por Internet**, con video fluido HD, chat integrado, envío de archivos a `Descargas\SOSPC-Soporte`, cambio entre múltiples monitores e inyección nativa Win32 `SendInput` en Rust (sin scripts de PowerShell).

| Vista Usuario (Cliente) | Vista Técnico (Modo Admin Local) |
| :---: | :---: |
| ![Soporte Remoto Cliente](./docs/screenshots/02-soporte-remoto-cliente.png) | ![Soporte Remoto Técnico](./docs/screenshots/03-soporte-remoto-tecnico.png) |

### 3. Monitor de Hardware en Vivo, Salud SMART Profunda y HUD Gamer (`Ctrl + Shift + H`)
Lectura de carga de CPU, memoria RAM, temperaturas, estado real de unidades SSD/NVMe/HDD mediante **SMART** (`smartctl`) y widget flotante *click-through* para monitorear rendimiento dentro de juegos a pantalla completa.

![Monitor y Salud SMART](./docs/screenshots/04-monitor-salud-smart.png)

### 4. Centro de Reparación Oficial de Windows + Personalización Windows 11
Ejecución guiada en tiempo real de herramientas oficiales de Microsoft (`SFC /scannow`, `DISM /RestoreHealth`, `CHKDSK`, restablecimiento de red Winsock/DNS), limpiador rápido de cachés temporales y personalizador visual de Windows 11 con copia de seguridad.

| Centro de Reparación Windows | Personalizador Windows 11 Styler |
| :---: | :---: |
| ![Centro de Reparación Windows](./docs/screenshots/05-centro-reparacion-windows.png) | ![Windows 11 Styler](./docs/screenshots/06-personalizacion-win11-styler.png) |

---

## ✅ Qué HACE vs. ❌ Qué NO HACE (Compromiso de Transparencia)

| ✅ Qué SÍ hace la aplicación | ❌ Qué NO hace (Garantía de Seguridad) |
| :--- | :--- |
| **Funciona 100% Portable:** doble clic y listo, sin ensuciar el registro con instaladores. | **NO instala servicios ocultos** ni queda corriendo en segundo plano cuando cierras la ventana. |
| **Escanea tu disco localmente en Rust** a máxima velocidad para mostrarte qué ocupa espacio. | **NO sube tus archivos ni tus rutas personales a ningún servidor** (el análisis ocurre 100% en tu PC). |
| **Protege tus datos antes de limpiar:** bloquea carpetas críticas de Windows y usa la Papelera de Reciclaje. | **NO borra `C:\Windows`, `Program Files` ni tus documentos personales** por accidente. |
| **Comparte pantalla solo cuando tú lo autorizas** marcando la casilla y compartiendo tu código temporal. | **NO permite acceso remoto desatendido ni oculto:** siempre ves el banner activo y el botón rojo **DESCONECTAR AHORA**. |
| **Repara Windows con comandos legítimos de Microsoft** (`SFC`, `DISM`, `netsh`, `ipconfig`). | **NO contiene activadores piratas, cracks, telemetría publicitaria ni adware.** |

---

## 🛡️ Aviso Importante de Fase Beta (Windows SmartScreen) y Huella `SHA-256`

Al tratarse de una **Beta gratuita y de código abierto** que aún no utiliza un certificado comercial EV de Microsoft, la primera vez que abras el `.exe` descargado es normal que Windows muestre una ventana azul preventiva (**Windows SmartScreen**):

1. Haz clic en **«Más información»** (*More info*).
2. Verifica que el archivo provenga de **`sospc.cl`** o de la sección oficial **[Releases](https://github.com/Nightbowns/sospc-toolkit/releases)** de este repositorio y presiona **«Ejecutar de todas formas»** (*Run anyway*).

### Verificación criptográfica del ejecutable (`v2.9.0-beta`)
Puedes comprobar en PowerShell que tu archivo `.exe` no ha sido alterado con:

```powershell
Get-FileHash .\SOSPC-Toolkit-Portable-2.9.0-beta.exe -Algorithm SHA256
```

- **Archivo:** `SOSPC-Toolkit-Portable-2.9.0-beta.exe` (~75,2 MB — Portable x64)
- **SHA-256:** `8850EAAD2431002565D71FC93BAEA559057D386F135029388D0F5847AD3A4AFC`

---

## 🦀 Arquitectura del Proyecto y Compilación desde Código Fuente

El proyecto combina una interfaz rápida en HTML/CSS/JS sobre Electron con un núcleo nativo compilado en **Rust** (`rust/crates/sospc-core` y `rust/crates/sospc-native`):

```text
sospc-toolkit/
├── assets/                 # Íconos y binarios portables (sospc-native.exe, smartctl.exe)
├── docs/screenshots/       # Capturas reales de los módulos de la suite
├── rust/                   # Workspace Cargo en Rust (LTO + Strip, 0 DLLs externas)
│   └── crates/
│       ├── sospc-core/     # Escáner de disco paralelo (Rayon) + Inyector Win32 SendInput DPI-aware
│       └── sospc-native/   # Binario nativo ligero (~615 KB) comunicado por NDJSON
├── src/
│   ├── main/               # Proceso principal Electron, puentes IPC seguros y telemetría
│   └── renderer/           # Interfaz gráfica (Temas Noche / Atardecer / Día)
└── package.json
```

### Requisitos para compilar tú mismo
- **Windows 10 / 11 (x64)**
- **Node.js 20+** y `npm`
- **Rust Toolchain (`cargo` / `rustc`)**

```powershell
# 1. Instalar dependencias JS
npm install

# 2. Compilar el motor nativo en Rust (genera assets/bin/sospc-native.exe)
npm run build:rust

# 3. Ejecutar en modo desarrollo
npm start

# 4. Generar el ejecutable portable único en dist/
npm run build:portable
```

---

## 🤝 Soporte y Contacto Oficial

- **Sitio Web Oficial:** [https://sospc.cl](https://sospc.cl)
- **Asistencia Técnica Online:** [https://sospc.cl/soporte-online.php](https://sospc.cl/soporte-online.php)
- **Licencia:** Distribuido bajo licencia abierta [MIT](./LICENSE).
