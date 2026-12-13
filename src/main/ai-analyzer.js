const fs = require('fs');
const path = require('path');

const DEFAULT_CONFIG = {
  provider: 'pollinations', // pollinations | gemini | groq | openrouter | ollama
  apiKey: '',
  model: 'openai',
  ollamaUrl: 'http://localhost:11434'
};

// Local fallback knowledge base when offline or if a free endpoint rate-limits
const LOCAL_PROCESS_KB = {
  explorer: {
    verdict: 'esencial',
    riskLevel: 'bajo',
    summary: 'Interfaz gráfica principal de Windows (Escritorio, barra de tareas y Explorador de archivos).',
    whatItDoes: 'Controla el escritorio, la barra de tareas, el menú Inicio y las ventanas de carpetas.',
    associatedSoftware: 'Microsoft Windows',
    recommendation: 'mantener',
    recommendationText: 'Mantener siempre activo. Si se cierra, desaparecerá la barra de tareas temporalmente.'
  },
  svchost: {
    verdict: 'esencial',
    riskLevel: 'bajo',
    summary: 'Host genérico de servicios internos de Windows.',
    whatItDoes: 'Agrupa y ejecuta servicios del sistema operativo (red, audio, actualizaciones, firewall). Es normal ver varias instancias.',
    associatedSoftware: 'Microsoft Windows',
    recommendation: 'mantener',
    recommendationText: 'No finalizar. Solo revisar si su ruta NO está en C:\\Windows\\System32.'
  },
  msmpeng: {
    verdict: 'esencial',
    riskLevel: 'bajo',
    summary: 'Motor antivirus oficial de Windows Defender.',
    whatItDoes: 'Analiza archivos y procesos en tiempo real para proteger el equipo contra malware.',
    associatedSoftware: 'Microsoft Defender Antivirus',
    recommendation: 'mantener',
    recommendationText: 'Mantener activo para la seguridad del equipo del cliente.'
  },
  dwm: {
    verdict: 'esencial',
    riskLevel: 'bajo',
    summary: 'Administrador de ventanas de escritorio (Desktop Window Manager).',
    whatItDoes: 'Renderiza efectos visuales, transparencias y composición de ventanas usando la GPU.',
    associatedSoftware: 'Microsoft Windows',
    recommendation: 'mantener',
    recommendationText: 'Proceso crítico de Windows. No cerrar.'
  },
  chrome: {
    verdict: 'seguro',
    riskLevel: 'bajo',
    summary: 'Navegador web Google Chrome.',
    whatItDoes: 'Abre pestañas, extensiones y procesos de renderizado web. Suele crear múltiples procesos y consumir bastante RAM.',
    associatedSoftware: 'Google Chrome',
    recommendation: 'cerrar',
    recommendationText: 'Seguro. Puedes cerrarlo si está consumiendo demasiada RAM y el usuario no lo necesita ahora.'
  },
  msedge: {
    verdict: 'seguro',
    riskLevel: 'bajo',
    summary: 'Navegador web Microsoft Edge.',
    whatItDoes: 'Navegador integrado de Windows; a veces queda en segundo plano para inicio rápido.',
    associatedSoftware: 'Microsoft Edge',
    recommendation: 'cerrar',
    recommendationText: 'Seguro. Si consume RAM sin estar abierto, se puede cerrar o desactivar el inicio rápido en Edge.'
  },
  onedrive: {
    verdict: 'opcional',
    riskLevel: 'bajo',
    summary: 'Cliente de sincronización en la nube Microsoft OneDrive.',
    whatItDoes: 'Sincroniza Escritorio, Documentos e Imágenes con la nube de Microsoft en segundo plano.',
    associatedSoftware: 'Microsoft OneDrive',
    recommendation: 'mantener',
    recommendationText: 'Opcional. Si el cliente no usa OneDrive, puedes cerrarlo o desactivarlo del inicio de Windows.'
  },
  teams: {
    verdict: 'opcional',
    riskLevel: 'bajo',
    summary: 'Microsoft Teams (comunicación y videollamadas).',
    whatItDoes: 'Se mantiene en segundo plano para recibir mensajes y llamadas; suele consumir bastante memoria RAM.',
    associatedSoftware: 'Microsoft Teams',
    recommendation: 'cerrar',
    recommendationText: 'Opcional si el cliente no lo utiliza diariamente.'
  }
};

class AIAnalyzer {
  constructor(userDataDir) {
    this.configPath = path.join(userDataDir, 'sospc-ai-config.json');
    this.config = this.loadConfig();
    this.cache = new Map();
  }

  loadConfig() {
    try {
      if (fs.existsSync(this.configPath)) {
        const raw = JSON.parse(fs.readFileSync(this.configPath, 'utf8'));
        return { ...DEFAULT_CONFIG, ...raw };
      }
    } catch {}
    return { ...DEFAULT_CONFIG };
  }

  saveConfig(nextConfig) {
    this.config = {
      ...DEFAULT_CONFIG,
      ...this.config,
      ...nextConfig
    };
    try {
      fs.mkdirSync(path.dirname(this.configPath), { recursive: true });
      fs.writeFileSync(this.configPath, JSON.stringify(this.config, null, 2), 'utf8');
    } catch {}
    this.cache.clear();
    return this.getPublicConfig();
  }

  getPublicConfig() {
    return {
      provider: this.config.provider,
      model: this.config.model,
      ollamaUrl: this.config.ollamaUrl,
      hasApiKey: Boolean(this.config.apiKey && this.config.apiKey.trim()),
      apiKeyMasked: this.config.apiKey
        ? `${this.config.apiKey.slice(0, 4)}••••${this.config.apiKey.slice(-4)}`
        : ''
    };
  }

  extractJson(text) {
    if (!text) return null;
    const cleaned = text.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '');
    const firstBrace = cleaned.indexOf('{');
    const lastBrace = cleaned.lastIndexOf('}');
    if (firstBrace === -1 || lastBrace === -1) return null;
    try {
      return JSON.parse(cleaned.slice(firstBrace, lastBrace + 1));
    } catch {
      return null;
    }
  }

  normalizeResult(raw, sourceLabel) {
    const validVerdicts = ['esencial', 'seguro', 'opcional', 'sospechoso'];
    const validRecs = ['mantener', 'cerrar', 'desinstalar', 'revisar'];
    const verdict = validVerdicts.includes((raw?.verdict || '').toLowerCase())
      ? raw.verdict.toLowerCase()
      : 'opcional';
    const recommendation = validRecs.includes((raw?.recommendation || '').toLowerCase())
      ? raw.recommendation.toLowerCase()
      : 'revisar';

    return {
      verdict,
      riskLevel: ['bajo', 'medio', 'alto'].includes((raw?.riskLevel || '').toLowerCase())
        ? raw.riskLevel.toLowerCase()
        : (verdict === 'sospechoso' ? 'alto' : 'bajo'),
      summary: raw?.summary || 'Sin resumen disponible.',
      whatItDoes: raw?.whatItDoes || 'No se pudo obtener una descripción detallada.',
      associatedSoftware: raw?.associatedSoftware || 'Desconocido',
      recommendation,
      recommendationText: raw?.recommendationText || 'Revisa si el usuario utiliza este elemento antes de eliminarlo.',
      source: sourceLabel
    };
  }

  async callProvider(systemPrompt, userPrompt) {
    const { provider, apiKey, model, ollamaUrl } = this.config;

    if (provider === 'pollinations') {
      const res = await fetch('https://text.pollinations.ai/openai', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: model || 'openai',
          messages: [
            { role: 'system', content: systemPrompt },
            { role: 'user', content: userPrompt }
          ],
          temperature: 0.2
        }),
        signal: AbortSignal.timeout(25000)
      });
      if (!res.ok) throw new Error(`Pollinations HTTP ${res.status}`);
      const data = await res.json();
      return {
        text: data?.choices?.[0]?.message?.content || '',
        source: 'IA Gratis (Pollinations)'
      };
    }

    if (provider === 'gemini') {
      if (!apiKey) throw new Error('Falta configurar tu API Key gratuita de Google Gemini.');
      const targetModel = model || 'gemini-2.0-flash';
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(targetModel)}:generateContent?key=${encodeURIComponent(apiKey.trim())}`;
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [{ parts: [{ text: `${systemPrompt}\n\n${userPrompt}` }] }],
          generationConfig: { temperature: 0.2, responseMimeType: 'application/json' }
        }),
        signal: AbortSignal.timeout(25000)
      });
      if (!res.ok) throw new Error(`Gemini HTTP ${res.status}`);
      const data = await res.json();
      return {
        text: data?.candidates?.[0]?.content?.parts?.[0]?.text || '',
        source: `Google Gemini (${targetModel})`
      };
    }

    if (provider === 'groq') {
      if (!apiKey) throw new Error('Falta configurar tu API Key gratuita de Groq.');
      const targetModel = model || 'llama-3.3-70b-versatile';
      const res = await fetch('https://api.groq.com/openai/v1/chat/completions', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${apiKey.trim()}`
        },
        body: JSON.stringify({
          model: targetModel,
          messages: [
            { role: 'system', content: systemPrompt },
            { role: 'user', content: userPrompt }
          ],
          temperature: 0.2,
          response_format: { type: 'json_object' }
        }),
        signal: AbortSignal.timeout(25000)
      });
      if (!res.ok) throw new Error(`Groq HTTP ${res.status}`);
      const data = await res.json();
      return {
        text: data?.choices?.[0]?.message?.content || '',
        source: `Groq (${targetModel})`
      };
    }

    if (provider === 'openrouter') {
      if (!apiKey) throw new Error('Falta configurar tu API Key de OpenRouter.');
      const targetModel = model || 'meta-llama/llama-3.3-70b-instruct:free';
      const res = await fetch('https://openrouter.ai/api/v1/chat/completions', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${apiKey.trim()}`,
          'HTTP-Referer': 'https://sospc.cl',
          'X-Title': 'SOSPC Toolkit'
        },
        body: JSON.stringify({
          model: targetModel,
          messages: [
            { role: 'system', content: systemPrompt },
            { role: 'user', content: userPrompt }
          ],
          temperature: 0.2
        }),
        signal: AbortSignal.timeout(25000)
      });
      if (!res.ok) throw new Error(`OpenRouter HTTP ${res.status}`);
      const data = await res.json();
      return {
        text: data?.choices?.[0]?.message?.content || '',
        source: `OpenRouter (${targetModel})`
      };
    }

    if (provider === 'ollama') {
      const base = (ollamaUrl || 'http://localhost:11434').replace(/\/$/, '');
      const targetModel = model || 'llama3.2';
      const res = await fetch(`${base}/api/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: targetModel,
          stream: false,
          format: 'json',
          messages: [
            { role: 'system', content: systemPrompt },
            { role: 'user', content: userPrompt }
          ]
        }),
        signal: AbortSignal.timeout(30000)
      });
      if (!res.ok) throw new Error(`Ollama HTTP ${res.status}`);
      const data = await res.json();
      return {
        text: data?.message?.content || '',
        source: `Ollama Local (${targetModel})`
      };
    }

    throw new Error(`Proveedor de IA no soportado: ${provider}`);
  }

  localFallbackProcess(proc) {
    const key = (proc.name || '').toLowerCase().replace(/\.exe$/i, '');
    if (LOCAL_PROCESS_KB[key]) {
      return { ...LOCAL_PROCESS_KB[key], source: 'Base Local SOSPC (Respaldo)' };
    }
    const p = (proc.path || '').toLowerCase();
    const isWinDir = p.startsWith('c:\\windows\\');
    const isSuspiciousPath = p.includes('\\appdata\\local\\temp\\') || p.includes('\\users\\public\\');
    return {
      verdict: isSuspiciousPath ? 'sospechoso' : isWinDir ? 'esencial' : 'opcional',
      riskLevel: isSuspiciousPath ? 'alto' : 'bajo',
      summary: proc.description || `Proceso ejecutable ${proc.exeName || proc.name}.`,
      whatItDoes: isWinDir
        ? 'Se ejecuta desde la carpeta del sistema Windows. Probablemente es un componente del sistema o driver.'
        : isSuspiciousPath
          ? 'Se ejecuta desde una carpeta temporal o pública, ubicación inusual para software legítimo.'
          : `Pertenece a ${proc.company || 'un software de terceros'}. Revisa si el usuario lo utiliza.`,
      associatedSoftware: proc.company || proc.name || 'Desconocido',
      recommendation: isSuspiciousPath ? 'revisar' : isWinDir ? 'mantener' : 'cerrar',
      recommendationText: isSuspiciousPath
        ? 'Recomendado verificar ubicación y analizar con antivirus.'
        : isWinDir
          ? 'No cerrar salvo que sea estrictamente necesario.'
          : 'Puedes cerrarlo si consume mucha RAM y no se está usando.',
      source: 'Base Local SOSPC (Sin conexión a IA)'
    };
  }

  localFallbackApp(app) {
    const pub = (app.publisher || '').toLowerCase();
    const name = (app.name || '').toLowerCase();
    const isMs = pub.includes('microsoft') || name.includes('visual c++') || name.includes('.net');
    const isDriver = pub.includes('nvidia') || pub.includes('amd') || pub.includes('intel') || pub.includes('realtek');
    return {
      verdict: isMs || isDriver ? 'esencial' : 'opcional',
      riskLevel: 'bajo',
      summary: `${app.name} (${app.publisher || 'Editor desconocido'}).`,
      whatItDoes: isMs
        ? 'Componente o runtime de Microsoft requerido por múltiples programas de Windows.'
        : isDriver
          ? 'Controlador o utilidad de hardware del equipo.'
          : 'Aplicación instalada por el usuario o preinstalada por el fabricante.',
      associatedSoftware: app.publisher || app.name,
      recommendation: isMs || isDriver ? 'mantener' : 'revisar',
      recommendationText: isMs || isDriver
        ? 'Mantener instalado para evitar fallos en otros programas o hardware.'
        : 'Si el cliente ya no utiliza este programa, se puede desinstalar para liberar espacio.',
      source: 'Base Local SOSPC (Sin conexión a IA)'
    };
  }

  async analyzeProcess(proc) {
    const cacheKey = `proc:${(proc.name || '').toLowerCase()}|${(proc.path || '').toLowerCase()}`;
    if (this.cache.has(cacheKey)) {
      return this.cache.get(cacheKey);
    }

    const systemPrompt = [
      'Eres un técnico experto en soporte Windows y ciberseguridad de SOSPC.cl.',
      'Responde SIEMPRE en español claro, conciso y práctico para técnicos y clientes.',
      'Devuelve EXCLUSIVAMENTE un objeto JSON válido (sin texto adicional) con estas claves exactas:',
      '{',
      '  "verdict": "esencial" | "seguro" | "opcional" | "sospechoso",',
      '  "riskLevel": "bajo" | "medio" | "alto",',
      '  "summary": "Resumen en 1 frase de qué es este proceso",',
      '  "whatItDoes": "Explicación clara en 2 frases de qué hace en el PC y por qué consume recursos",',
      '  "associatedSoftware": "Nombre del programa o componente que lo controla",',
      '  "recommendation": "mantener" | "cerrar" | "desinstalar" | "revisar",',
      '  "recommendationText": "Consejo práctico en 1 frase sobre si cerrarlo, mantenerlo o desinstalar su software"',
      '}'
    ].join('\n');

    const ramMB = proc.ramBytes ? (proc.ramBytes / (1024 * 1024)).toFixed(1) : '0';
    const userPrompt = [
      'Analiza este proceso de Windows:',
      `- Nombre: ${proc.exeName || proc.name}`,
      `- PID: ${proc.pid}`,
      `- RAM actual: ${ramMB} MB`,
      `- Hilos: ${proc.threads || 0}`,
      `- Descripción: ${proc.description || 'Sin descripción'}`,
      `- Empresa/Editor: ${proc.company || 'Desconocido'}`,
      `- Ruta del ejecutable: ${proc.path || 'No accesible / Sistema'}`,
      `- Título de ventana: ${proc.windowTitle || 'Ninguno'}`
    ].join('\n');

    try {
      const { text, source } = await this.callProvider(systemPrompt, userPrompt);
      const parsed = this.extractJson(text);
      if (!parsed) throw new Error('Respuesta IA sin JSON válido');
      const result = this.normalizeResult(parsed, source);
      this.cache.set(cacheKey, result);
      return result;
    } catch (err) {
      const fb = this.localFallbackProcess(proc);
      fb.fallbackReason = err.message;
      return fb;
    }
  }

  async analyzeApp(appInfo) {
    const cacheKey = `app:${(appInfo.name || '').toLowerCase()}|${(appInfo.publisher || '').toLowerCase()}`;
    if (this.cache.has(cacheKey)) {
      return this.cache.get(cacheKey);
    }

    const systemPrompt = [
      'Eres un técnico experto en soporte Windows y optimización de PC de SOSPC.cl.',
      'Responde SIEMPRE en español claro, conciso y útil para decidir si un programa instalado es necesario, prescindible (bloatware) o sospechoso.',
      'Devuelve EXCLUSIVAMENTE un objeto JSON válido (sin texto adicional) con estas claves exactas:',
      '{',
      '  "verdict": "esencial" | "seguro" | "opcional" | "sospechoso",',
      '  "riskLevel": "bajo" | "medio" | "alto",',
      '  "summary": "Qué es esta aplicación en 1 frase",',
      '  "whatItDoes": "Para qué sirve y si suele consumir recursos en segundo plano (2 frases)",',
      '  "associatedSoftware": "Fabricante o suite a la que pertenece",',
      '  "recommendation": "mantener" | "desinstalar" | "revisar",',
      '  "recommendationText": "Recomendación directa: si conviene mantenerla o desinstalarla y por qué"',
      '}'
    ].join('\n');

    const sizeMB = appInfo.sizeBytes ? (appInfo.sizeBytes / (1024 * 1024)).toFixed(1) + ' MB' : 'Desconocido';
    const userPrompt = [
      'Analiza esta aplicación instalada en Windows:',
      `- Nombre: ${appInfo.name}`,
      `- Editor/Fabricante: ${appInfo.publisher || 'Desconocido'}`,
      `- Versión: ${appInfo.version || 'N/A'}`,
      `- Tamaño estimado: ${sizeMB}`,
      `- Ubicación: ${appInfo.installLocation || 'No especificada'}`,
      `- Ámbito: ${appInfo.scope || 'Sistema'}`
    ].join('\n');

    try {
      const { text, source } = await this.callProvider(systemPrompt, userPrompt);
      const parsed = this.extractJson(text);
      if (!parsed) throw new Error('Respuesta IA sin JSON válido');
      const result = this.normalizeResult(parsed, source);
      this.cache.set(cacheKey, result);
      return result;
    } catch (err) {
      const fb = this.localFallbackApp(appInfo);
      fb.fallbackReason = err.message;
      return fb;
    }
  }

  normalizeFolderResult(raw, folderInfo, sourceLabel) {
    const validCats = ['sistema', 'app', 'personal', 'limpiable', 'revisar'];
    const validSens = ['alta', 'media', 'baja'];
    const validClean = ['si', 'parcial', 'no'];

    const category = validCats.includes((raw?.category || '').toLowerCase())
      ? raw.category.toLowerCase()
      : (folderInfo.sensitivity === 'high' ? 'personal' : 'revisar');

    let sensitivity = validSens.includes((raw?.sensitivity || '').toLowerCase())
      ? raw.sensitivity.toLowerCase()
      : (folderInfo.sensitivity === 'high' ? 'alta' : folderInfo.sensitivity === 'medium' ? 'media' : 'baja');

    // Never downgrade local high-sensitivity detection (personal docs/photos/keys)
    if (folderInfo.sensitivity === 'high' && sensitivity === 'baja') {
      sensitivity = 'alta';
    }

    const canClean = validClean.includes((raw?.canClean || '').toLowerCase())
      ? raw.canClean.toLowerCase()
      : (category === 'limpiable' ? 'si' : category === 'sistema' || sensitivity === 'alta' ? 'no' : 'parcial');

    return {
      category,
      sensitivity,
      sensitivityNote: raw?.sensitivityNote || (folderInfo.sensitivityReasons?.length
        ? `Detectado localmente: ${folderInfo.sensitivityReasons.join(', ')}.`
        : 'Sin indicios fuertes de archivos personales directos.'),
      contentType: raw?.contentType || 'Contenido mixto de aplicación o sistema.',
      associatedApps: raw?.associatedApps || 'Windows / Aplicación no determinada',
      summary: raw?.summary || `Carpeta ${folderInfo.name} (${folderInfo.fileCount || 0} archivos).`,
      canClean,
      recommendationText: raw?.recommendationText || 'Revisa sus subcarpetas antes de eliminar o mover archivos.',
      source: sourceLabel
    };
  }

  localFallbackFolder(folderInfo) {
    const p = (folderInfo.path || '').toLowerCase();
    const name = (folderInfo.name || '').toLowerCase();

    if (p.includes('\\windows\\softwaredistribution') || name === 'temp' || p.includes('\\appdata\\local\\temp')) {
      return this.normalizeFolderResult({
        category: 'limpiable',
        sensitivity: 'baja',
        sensitivityNote: 'Solo archivos temporales o caché de Windows/apps.',
        contentType: 'Archivos temporales, caché y descargas residuales de actualizaciones.',
        associatedApps: 'Microsoft Windows / Windows Update',
        summary: 'Carpeta de temporales o caché que suele crecer con el tiempo sin afectar datos personales.',
        canClean: 'si',
        recommendationText: 'Seguro de limpiar (preferentemente con Liberador de Espacio o deteniendo Windows Update si es SoftwareDistribution).'
      }, folderInfo, 'Base Local SOSPC (Respaldo)');
    }

    if (/^[a-z]:\\windows($|\\)/.test(p)) {
      return this.normalizeFolderResult({
        category: 'sistema',
        sensitivity: 'baja',
        sensitivityNote: 'Carpeta crítica del sistema operativo.',
        contentType: 'Archivos binarios, librerías, drivers y componentes del núcleo de Windows.',
        associatedApps: 'Microsoft Windows',
        summary: 'Directorio esencial de Windows. Su modificación manual puede impedir el arranque del equipo.',
        canClean: 'no',
        recommendationText: 'No borrar manualmente. Para reducir tamaño usa DISM /StartComponentCleanup o el Liberador de espacio en disco.'
      }, folderInfo, 'Base Local SOSPC (Respaldo)');
    }

    if (/^[a-z]:\\program files( \(x86\))?($|\\)/.test(p) || /^[a-z]:\\programdata($|\\)/.test(p)) {
      return this.normalizeFolderResult({
        category: 'app',
        sensitivity: 'baja',
        sensitivityNote: 'Archivos de programas instalados (puede incluir cachés grandes).',
        contentType: 'Ejecutables, librerías y datos compartidos de software instalado.',
        associatedApps: folderInfo.name,
        summary: `Almacena archivos de instalación o datos internos de ${folderInfo.name}.`,
        canClean: 'parcial',
        recommendationText: 'Para liberar espacio, desinstala la aplicación desde "Apps Instaladas" en vez de borrar la carpeta a mano.'
      }, folderInfo, 'Base Local SOSPC (Respaldo)');
    }

    if (name.includes('riot') || name.includes('steam') || name.includes('gog') || name.includes('epic')) {
      return this.normalizeFolderResult({
        category: 'app',
        sensitivity: 'baja',
        sensitivityNote: 'Biblioteca de videojuegos (sin documentos personales críticos, salvo partidas locales).',
        contentType: 'Instalación de videojuegos, texturas y paquetes multimedia.',
        associatedApps: folderInfo.name,
        summary: `Biblioteca de juegos correspondiente a ${folderInfo.name}. Suele ocupar decenas de GB.`,
        canClean: 'parcial',
        recommendationText: 'Si necesitas espacio, desinstala juegos que no uses desde su launcher oficial o muévelos a otro disco.'
      }, folderInfo, 'Base Local SOSPC (Respaldo)');
    }

    if (folderInfo.sensitivity === 'high' || p.includes('\\users\\')) {
      return this.normalizeFolderResult({
        category: 'personal',
        sensitivity: folderInfo.sensitivity === 'high' ? 'alta' : 'media',
        sensitivityNote: folderInfo.sensitivityReasons?.length
          ? `Contiene material sensible/personal: ${folderInfo.sensitivityReasons.join(', ')}.`
          : 'Ubicación dentro del perfil de usuario (puede contener documentos, fotos o configuraciones).',
        contentType: 'Perfil de usuario, documentos, imágenes, descargas o respaldos personales.',
        associatedApps: 'Perfil de Usuario Windows / Aplicaciones del usuario',
        summary: 'Carpeta perteneciente al usuario con alta probabilidad de contener información personal irreemplazable.',
        canClean: 'no',
        recommendationText: 'Respaldar antes de tocar. Revisar específicamente subcarpetas de Descargas o AppData\\Local\\Temp si buscas liberar espacio.'
      }, folderInfo, 'Base Local SOSPC (Respaldo)');
    }

    return this.normalizeFolderResult({
      category: 'revisar',
      sensitivity: folderInfo.sensitivity === 'medium' ? 'media' : 'baja',
      contentType: 'Archivos de proyecto, respaldo o datos de terceros.',
      associatedApps: folderInfo.name || 'Software de terceros / Usuario',
      summary: `Carpeta ${folderInfo.name} con ${folderInfo.fileCount || 0} archivos distribuidos en ${folderInfo.dirCount || 0} subcarpetas.`,
      canClean: 'parcial',
      recommendationText: 'Inspecciona las subcarpetas y archivos más pesados antes de mover o enviar a la papelera.'
    }, folderInfo, 'Base Local SOSPC (Sin conexión a IA)');
  }

  async analyzeFolder(folderInfo) {
    const cacheKey = `folder:${(folderInfo.path || '').toLowerCase()}|${folderInfo.size || 0}|${folderInfo.fileCount || 0}`;
    if (this.cache.has(cacheKey)) {
      return this.cache.get(cacheKey);
    }

    const fmtSize = (b) => {
      if (!b || b <= 0) return '0 B';
      const u = ['B', 'KB', 'MB', 'GB', 'TB'];
      const i = Math.min(Math.floor(Math.log(b) / Math.log(1024)), u.length - 1);
      return `${(b / Math.pow(1024, i)).toFixed(i >= 2 ? 2 : 1)} ${u[i]}`;
    };

    const systemPrompt = [
      'Eres un ingeniero de soporte técnico senior en Windows de SOSPC.cl ayudando a otro técnico a diagnosticar uso de disco.',
      'Responde SIEMPRE en español técnico claro, directo y práctico.',
      'Debes identificar: (1) qué tipo de contenido almacena la carpeta, (2) a qué app(s) o componente de Windows corresponde, (3) si contiene contenido sensible/personal (documentos, fotos, respaldos, claves) y (4) qué acción técnica conviene tomar.',
      'Devuelve EXCLUSIVAMENTE un objeto JSON válido con estas claves exactas:',
      '{',
      '  "category": "sistema" | "app" | "personal" | "limpiable" | "revisar",',
      '  "sensitivity": "alta" | "media" | "baja",',
      '  "sensitivityNote": "1 frase indicando si contiene documentos personales, fotos, perfiles, claves o si es técnico/no sensible",',
      '  "contentType": "Tipo de contenido que guarda esta carpeta (1 frase concisa)",',
      '  "associatedApps": "Aplicación(es), juego(s) o componente de Windows al que corresponde",',
      '  "summary": "Diagnóstico técnico en 2 frases explicando qué es y por qué ocupa ese espacio",',
      '  "canClean": "si" | "parcial" | "no",',
      '  "recommendationText": "Recomendación técnica concreta para el soporte (respaldar, limpiar subcarpeta, desinstalar app, mover a otro disco o no tocar)"',
      '}'
    ].join('\n');

    const subDirsStr = (folderInfo.topSubDirs || [])
      .slice(0, 10)
      .map((d) => `${d.name} (${fmtSize(d.size)}, ${d.fileCount} arch.)`)
      .join('; ') || 'Ninguna';

    const filesStr = (folderInfo.sampleFiles || [])
      .slice(0, 12)
      .map((f) => `${f.name} (${fmtSize(f.size)})`)
      .join('; ') || 'Ninguno';

    const extsStr = (folderInfo.topExtensions || [])
      .slice(0, 8)
      .map((e) => `.${e.ext}: ${e.count} (${fmtSize(e.size)})`)
      .join(', ') || 'Ninguna';

    const userPrompt = [
      'Analiza esta carpeta de Windows:',
      `- Ruta completa: ${folderInfo.path}`,
      `- Tamaño total: ${fmtSize(folderInfo.size)} (${folderInfo.fileCount || 0} archivos, ${folderInfo.dirCount || 0} subcarpetas)`,
      `- Señales locales de sensibilidad: ${folderInfo.sensitivity || 'none'} (${(folderInfo.sensitivityReasons || []).join(', ') || 'ninguna'})`,
      `- Conteo sensible: ${folderInfo.docCount || 0} docs (${fmtSize(folderInfo.docBytes)}), ${folderInfo.imgCount || 0} imágenes (${fmtSize(folderInfo.imgBytes)}), ${folderInfo.vidCount || 0} videos (${fmtSize(folderInfo.vidBytes)}), ${folderInfo.secretCount || 0} archivos de claves/respaldo`,
      `- Subcarpetas más pesadas: ${subDirsStr}`,
      `- Extensiones dominantes: ${extsStr}`,
      `- Muestra de archivos más pesados: ${filesStr}`
    ].join('\n');

    try {
      const { text, source } = await this.callProvider(systemPrompt, userPrompt);
      const parsed = this.extractJson(text);
      if (!parsed) throw new Error('Respuesta IA sin JSON válido');
      const result = this.normalizeFolderResult(parsed, folderInfo, source);
      this.cache.set(cacheKey, result);
      return result;
    } catch (err) {
      const fb = this.localFallbackFolder(folderInfo);
      fb.fallbackReason = err.message;
      return fb;
    }
  }
}

module.exports = { AIAnalyzer };
