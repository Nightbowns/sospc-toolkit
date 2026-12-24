# 🛠️ SOSPC.cl Toolkit (`v3.4.1-beta`)

> **Suite técnica y asistencia remota para Windows 10 y Windows 11 (x64)** — desarrollada en Chile por **[SOSPC.cl](https://sospc.cl)** con arquitectura híbrida **Electron + Motor Nativo en Rust 🦀**.

[![Versión](https://img.shields.io/badge/Versión-3.4.1--beta-10B981?style=for-the-badge)](https://sospc.cl)
[![Plataforma](https://img.shields.io/badge/Windows-10%20%7C%2011%20(64--bit)-00E5FF?style=for-the-badge&logo=windows)](https://sospc.cl)
[![Motor Nativo](https://img.shields.io/badge/Motor%20Nativo-Rust%201.100-F97316?style=for-the-badge&logo=rust)](./rust)
[![Licencia](https://img.shields.io/badge/Licencia-MIT%20Open%20Source-3B82F6?style=for-the-badge)](./LICENSE)

---

## ✨ Arquitectura Dual (Un solo código base → 2 ediciones claras + Modo Taller Remoto + Actualizador 1-Clic)

A partir de `v3.4.1-beta`, el proyecto compila **dos ediciones independientes** desde el mismo código fuente, con **Modo Taller desbloqueable por el técnico durante la sesión remota**, **21 módulos de limpieza profunda (incluyendo instaladores sobrantes de Edge/Chrome Update, Descargas `.exe/.msi` e interruptor de Hibernación)**, **Personalización de Pantalla de Cuentas (Lock Screen)**, **Gestor de Inicio de Windows**, interfaz limpia ordenada de lo más simple a lo más técnico adaptable a monitores **1024×768** y **actualizador automático en 1 clic**:

| Edición | Ejecutable | Pensada para | Qué incluye |
| :--- | :--- | :--- | :--- |
| 🟢 **SOSPC Asistencia** *(Pública)* | `SOSPC-Asistencia-Portable-3.4.1-beta.exe` | **Clientes** que descargan desde `sospc.cl` | Abre directo en **Soporte Remoto en 3 pasos**, **Diagnóstico Rápido 1-Clic**, **Mi Historial SOSPC** *(login opcional)* y **Actualización 1-Clic**. Sus herramientas de taller permanecen ocultas hasta que tu técnico las active durante el soporte (y se vuelven a ocultar al desconectar). |
| 🛡️ **SOSPC Master** *(Técnica / Red Local)* | `SOSPC-Master-Setup-3.4.1-beta.exe` / `SOSPC-Master-Portable-3.4.1-beta.exe` | **Técnicos y administración de equipos propios** | Suite completa (Instalador `Setup.exe` en `Program Files` o Portable para pendrive): 21 limpiadores profundos + Hibernación, Lock Screen Styler, Inicio de Windows, Soporte Remoto LAN + Internet + botón **🧰 Modo Taller allá**, Control Parental con guía paso a paso y **Clientes e Informes**. |

---

## 📸 Galería Visual de Módulos

### 1. Analizador de Disco Ultrarrápido en Rust (`×19 más rápido`) + Detector de Carpetas Sensibles
Escanea cientos de miles de archivos en fracciones de segundo usando hilos nativos en Rust (`rayon` + metadatos directos `WIN32_FIND_DATAW`), detecta automáticamente carpetas con fotos, documentos, respaldos o llaves privadas (`🔒 Sensible` / `📁 Personal`) e incluye **Inspector con IA** y exportación de **Reporte Técnico HTML**.

![Analizador de Disco en Rust](./docs/screenshots/01-analizador-disco-rust.png)

### 2. Asistencia Remota SOSPC.cl (Cliente Guiado, Red LAN y Centro Técnico Internet)
Permite recibir asistencia remota bajo autorización explícita mediante **Código de 6 números** o **Código Directo por Internet**, con video fluido WebRTC HD, chat integrado, envío de archivos a `Descargas\SOSPC-Soporte`, cambio entre múltiples monitores e inyección nativa Win32 `SendInput` en Rust (sin scripts de PowerShell).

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

## ✅ Qué HACE vs. ❌ Qué NO HACE (`SOSPC Asistencia` Pública)

| ✅ Qué SÍ hace la edición Cliente | ❌ Qué NO hace (Garantía de Seguridad) |
| :--- | :--- |
| **Funciona 100% Portable:** doble clic y listo, sin ensuciar Windows con instaladores. | **NO instala servicios ocultos** ni queda corriendo al cerrar la ventana. |
| **Comparte pantalla solo cuando tú lo autorizas** marcando la casilla y dictando tu código de 6 números. | **NO permite acceso sin permiso:** ves el banner activo y el botón rojo **DESCONECTAR AHORA**. |
| **Diagnóstico Rápido local:** revisa espacio, temperatura SMART, RAM y temporales en tu propio PC. | **NO sube tus archivos personales ni fotos** a ningún servidor externo. |
| **Historial SOSPC opcional:** si eres cliente puedes iniciar sesión para ver fechas de mantención e informes. | **NO exige crear cuenta ni registrarse** para pedir soporte urgente. |
| **Limpieza segura:** solo borra temporales estándar de Windows/navegadores. | **NO contiene activadores piratas, cracks, telemetría publicitaria ni adware.** |

---

## 🛡️ Aviso de Fase Beta (Windows SmartScreen) y Huellas `SHA-256` (`v3.4.1-beta`)

Al tratarse de una **Beta gratuita y de código abierto** sin certificado comercial EV de Microsoft, la primera vez que abras el `.exe` descargado es normal que Windows muestre **Windows SmartScreen**:

1. Haz clic en **«Más información»** (*More info*).
2. Verifica la huella `SHA-256` abajo con PowerShell y presiona **«Ejecutar de todas formas»** (*Run anyway*).

```powershell
Get-FileHash .\SOSPC-Asistencia-Portable-3.4.1-beta.exe -Algorithm SHA256
```

| Archivo (`v3.4.1-beta`) | Tamaño | Huella `SHA-256` |
| :--- | :---: | :--- |
| `SOSPC-Asistencia-Portable-3.4.1-beta.exe` *(Pública Clientes)* | `75.3 MB` | `513FF8DF0FC530787C1B01F0D532D6CB845D5C80D5820DFD16BA5268FB1C01EA` |
| `SOSPC-Master-Portable-3.4.1-beta.exe` *(Suite Técnica Portable)* | `75.3 MB` | `6796944D628A010DBC997B0C210803A7ABE6CC235B4D03C3D1B1A1604532CDEE` |
| `SOSPC-Master-Setup-3.4.1-beta.exe` *(Instalador Windows Master)* | `82.6 MB` | `D7B83B12744CC86D9D0560A67A1331EE5E7F0A6FE432F01BD1D3FEEC58D9F7D4` |

---

## 🦀 Arquitectura del Proyecto y Compilación desde Código Fuente

```text
sospc-toolkit/
├── assets/                 # Íconos y binarios portables (sospc-native.exe, smartctl.exe)
├── docs/screenshots/       # Capturas reales de los módulos de la suite
├── rust/                   # Workspace Cargo en Rust (LTO + Strip, 0 DLLs externas)
│   └── crates/
│       ├── sospc-core/     # Escáner de disco paralelo (Rayon), Escáner LAN /24 y Win32 SendInput
│       └── sospc-native/   # Binario nativo ligero (~615 KB) comunicado por NDJSON
├── scripts/
│   └── build-edition.js    # Empaquetador dual (Asistencia Cliente, Master Portable y Setup NSIS)
├── src/
│   ├── main/               # Proceso principal Electron, puentes IPC seguros, agente LAN y portal
│   └── renderer/           # Interfaz gráfica (Temas Noche / Atardecer / Día / Auto)
└── package.json
```

### Comandos de desarrollo y compilación

```powershell
# 1. Instalar dependencias JS
npm install

# 2. Compilar el motor nativo en Rust (genera assets/bin/sospc-native.exe)
npm run build:rust

# 3. Ejecutar en desarrollo (Master o Cliente)
npm start
npm run start:client

# 4. Compilar ejecutables en dist/
npm run build:client      # SOSPC-Asistencia-Portable-3.4.1-beta.exe (Pública)
npm run build:master      # SOSPC-Master-Portable-3.4.1-beta.exe (Técnico Portable)
npm run build:installer   # SOSPC-Master-Setup-3.4.1-beta.exe (Instalador Windows Master)
npm run build:all         # Compila las 3 versiones de una sola vez
```

---

## 🤝 Soporte y Contacto Oficial

- **Sitio Web Oficial:** [https://sospc.cl](https://sospc.cl)
- **Asistencia Técnica Online:** [https://sospc.cl/soporte-online.php](https://sospc.cl/soporte-online.php)
- **Licencia:** Distribuido bajo licencia abierta [MIT](./LICENSE).
