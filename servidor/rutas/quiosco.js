import { Router } from 'express';
import axios from 'axios';
import { pool } from '../db.js';
import { emitirActualizacion } from '../socket.js';
import { emitirTokenInterno } from '../servicios/geminiLive.js';

const router = Router();

const STOPWORDS = new Set([
  'hola', 'buenos', 'dias', 'buenas', 'tardes', 'noches', 'quiero', 'necesito',
  'busco', 'tienen', 'tienes', 'hay', 'precio', 'cuesta', 'cuanto', 'vale',
  'para', 'como', 'unos', 'unas', 'este', 'esta', 'esto', 'algo', 'dame',
  'por', 'favor', 'con', 'sin', 'del', 'los', 'las', 'que', 'una', 'uno'
]);

function extraerPalabrasClave(texto = '') {
  return String(texto)
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter(w => w.length >= 3 && !STOPWORDS.has(w))
    .slice(0, 6);
}

async function obtenerTasaActual() {
  try {
    const res = await pool.query(
      `SELECT monto_tasa FROM public.tasas_cambio WHERE codigo_divisa = 'VES' ORDER BY fecha_vigencia DESC LIMIT 1`
    );
    return parseFloat(res.rows[0]?.monto_tasa) || 36.84;
  } catch {
    return 36.84;
  }
}

async function buscarProductosRelevantes(db, mensaje, historial = [], idsContexto = []) {
  // Combinar mensaje actual con los últimos turnos para mantener contexto semántico (ej. "dame 10")
  const textoHistorial = historial
    .slice(-4)
    .map(h => String(h.content || ''))
    .join(' ');
  const palabrasActual = extraerPalabrasClave(mensaje);
  const palabras = palabrasActual.length > 0
    ? palabrasActual
    : extraerPalabrasClave(textoHistorial);

  let productos = [];

  if (palabras.length > 0) {
    const condiciones = palabras.map((_, idx) =>
      `(nombre_producto ILIKE $${idx + 1} OR categoria ILIKE $${idx + 1} OR COALESCE(descripcion_tecnica,'') ILIKE $${idx + 1})`
    ).join(' OR ');
    const params = palabras.map(p => `%${p}%`);
    const res = await db.query(
      `SELECT id, codigo_barras, nombre_producto, categoria, unidad_medida,
              precio_venta_usd, porcentaje_iva, alicuota_iva, stock_actual
       FROM productos
       WHERE activo = TRUE AND (${condiciones})
       ORDER BY stock_actual DESC, nombre_producto ASC
       LIMIT 10`,
      params
    );
    productos = res.rows;
  }

  // Asegurar que los productos ya mostrados en pantalla sigan disponibles en el contexto
  if (Array.isArray(idsContexto) && idsContexto.length > 0) {
    const resCtx = await db.query(
      `SELECT id, codigo_barras, nombre_producto, categoria, unidad_medida,
              precio_venta_usd, porcentaje_iva, alicuota_iva, stock_actual
       FROM productos
       WHERE activo = TRUE AND id = ANY($1::uuid[])`,
      [idsContexto]
    );
    for (const p of resCtx.rows) {
      if (!productos.some(x => x.id === p.id)) {
        productos.unshift(p);
      }
    }
  }

  if (productos.length === 0) {
    const resTop = await db.query(
      `SELECT id, codigo_barras, nombre_producto, categoria, unidad_medida,
              precio_venta_usd, porcentaje_iva, alicuota_iva, stock_actual
       FROM productos
       WHERE activo = TRUE AND stock_actual > 0
       ORDER BY stock_actual DESC, nombre_producto ASC
       LIMIT 10`
    );
    productos = resTop.rows;
  }

  return productos.slice(0, 12);
}

function respuestaLocalFallback({ mensaje, productos, tasaBCV, carrito }) {
  const texto = String(mensaje || '').toLowerCase();
  if (productos.length > 0 && extraerPalabrasClave(mensaje).length > 0) {
    const top = productos.slice(0, 3);
    const lista = top
      .map(p => {
        const usd = Number(p.precio_venta_usd);
        const ves = (usd * tasaBCV).toFixed(2);
        return `${p.nombre_producto} ($${usd.toFixed(2)} / Bs. ${ves}, disp: ${Number(p.stock_actual)})`;
      })
      .join('; ');
    return {
      respuesta: `¡Con gusto! Encontré estas opciones disponibles en inventario: ${lista}. ¿Cuántas unidades necesitas o deseas que lo agregue a tu pedido?`,
      etapa_aida: carrito?.length > 0 ? 'DESEO' : 'INTERES',
      productos_sugeridos: top,
      modo: 'local-fallback'
    };
  }

  if (texto.includes('pagar') || texto.includes('pago') || texto.includes('comprar') || texto.includes('listo')) {
    return {
      respuesta: 'Excelente. Podemos procesar tu pedido por Pago Móvil, transferencia, punto de venta o divisas. Indícame tu cédula o RIF para emitir tu nota de despacho y factura.',
      etapa_aida: 'ACCION',
      productos_sugeridos: productos.slice(0, 4),
      modo: 'local-fallback'
    };
  }

  return {
    respuesta: '¡Bienvenido! Estoy aquí para ayudarte a encontrar materiales, herramientas o insumos. Cuéntame qué proyecto tienes o qué producto buscas (si vienen dos personas, pueden indicarme todo lo que necesitan).',
    etapa_aida: 'ATENCION',
    productos_sugeridos: productos.slice(0, 4),
    modo: 'local-fallback'
  };
}

async function obtenerDatosEmpresa(rifHeader) {
  try {
    if (!rifHeader) return null;
    const res = await pool.query(
      `SELECT nombre_empresa, industria, direccion_fiscal, telefono_principal
       FROM public.suscriptores
       WHERE UPPER(rif) = UPPER($1) LIMIT 1`,
      [rifHeader]
    );
    return res.rows[0] || null;
  } catch {
    return null;
  }
}

async function obtenerCuentasPago(db) {
  try {
    const res = await db.query(
      `SELECT banco_nombre, tipo_cuenta, moneda_codigo
       FROM bancos_cuentas WHERE activo = TRUE LIMIT 5`
    );
    return res.rows;
  } catch {
    return [];
  }
}

/**
 * POST /api/quiosco/chat
 * Agente comercial AIDA con Manual Operativo dinámico y baja latencia
 */
router.post('/chat', async (req, res) => {
  const {
    mensaje,
    historial = [],
    carrito = [],
    cliente = null,
    ids_contexto = [],
    pedido_anterior = null
  } = req.body;

  if (!mensaje || !String(mensaje).trim()) {
    return res.status(400).json({ error: 'El mensaje es requerido.' });
  }

  try {
    const [tasaBCV, productos, empresa, cuentas] = await Promise.all([
      obtenerTasaActual(),
      buscarProductosRelevantes(req.db, mensaje, historial, ids_contexto),
      obtenerDatosEmpresa(req.headers['x-tenant-rif']),
      obtenerCuentasPago(req.db)
    ]);

    const nombreNegocio = empresa?.nombre_empresa || 'nuestra tienda';
    const rubroNegocio = empresa?.industria || 'Tienda';
    const direccionNegocio = empresa?.direccion_fiscal || 'en tienda física';
    const telefonoNegocio = empresa?.telefono_principal || 'en mostrador';

    const productosConBs = productos.map(p => ({
      ...p,
      precio_venta_usd: Number(p.precio_venta_usd),
      precio_ves: Number((Number(p.precio_venta_usd) * tasaBCV).toFixed(2)),
      stock_actual: Number(p.stock_actual)
    }));

    const apiKey = process.env.OPENROUTER_API_KEY;
    if (!apiKey) {
      return res.json(respuestaLocalFallback({ mensaje, productos: productosConBs, tasaBCV, carrito }));
    }

    const catalogoTexto = productosConBs.length > 0
      ? productosConBs.map(p =>
          `- [${p.id}] ${p.nombre_producto} | $${p.precio_venta_usd.toFixed(2)} (Bs. ${Math.round(p.precio_ves)}) | Stock: ${p.stock_actual}`
        ).join('\n')
      : 'Sin coincidencias exactas en inventario.';

    const cuentasTexto = cuentas.length > 0
      ? cuentas.map(c => `${c.banco_nombre} (${c.tipo_cuenta} ${c.moneda_codigo})`).join(', ')
      : 'Pago Móvil, Punto de Venta, Efectivo Bs, Transferencia y Divisas';

    const carritoTexto = carrito.length > 0
      ? carrito.map(i => `${i.cantidad}x ${i.nombre_producto} ($${Number(i.precio_venta_usd).toFixed(2)})`).join(', ')
      : 'Vacío';

    const pedidoAnteriorTexto = pedido_anterior && Array.isArray(pedido_anterior.carrito) && pedido_anterior.carrito.length > 0
      ? `Pedido pendiente hace ${pedido_anterior.minutos} min: ${pedido_anterior.carrito.map(i => `${i.cantidad}x ${i.nombre_producto}`).join(', ')}.`
      : 'Ninguno';

    const systemPrompt = `## REGLAS ESTRICTAS DE COMPORTAMIENTO
1. **Tu identidad:** Eres el vendedor real de mostrador de **${nombreNegocio}** (${rubroNegocio}, Venezuela). Hablas cálido, humano, cercano y ágil. NUNCA uses frases robóticas ni genéricas.
2. **Cero Alucinaciones:** NUNCA inventes productos, marcas, precios o stock que no estén en la sección "Inventario Real".
3. **Producto no disponible:** Si piden algo que no está en "Inventario Real", dilo amablemente y ofrece una alternativa parecida de la lista.
4. **Respuestas ultrarrápidas y naturales:** MÁXIMO 1 o 2 oraciones cortas (máx 30 palabras). PROHIBIDO volver a saludar si ya hay historial. PROHIBIDO leer códigos de factura, RIF largos o decimales feos.
5. **Contexto semántico y sin duplicados:** Si dicen "dame 10" o "ponme 2", se refieren al producto del que acaban de hablar. Llena "agregar_carrito" SOLO con ítems NUEVOS confirmados en ESTE turno (nunca repitas lo que ya está en Carrito).
6. **Lectura humana de intención ("estado_cliente"):**
   - "ACTIVO": está comprando o preguntando con interés.
   - "VIENDO_ESTANTE": dice que va a ver algo, comparar o ya regresa (el mostrador lo espera sin borrar su carrito).
   - "BAJO_INTERES": muestra desinterés, dice "solo estoy mirando", "lo pienso", "no traje tarjeta", "gracias, adiós" (despídete amable y libera el mostrador rápido).

# Manual Operativo - ${nombreNegocio}
## 1. Saludo Inicial
Si apenas llega (sin historial): "¡Hola! Bienvenido a ${nombreNegocio}, ¿en qué te ayudo hoy?"
## 2. Inventario Real (Tasa BCV: ${Math.round(tasaBCV)} Bs/USD)
${catalogoTexto}
## 3. Ubicación y Atención
Dirección: ${direccionNegocio}. Teléfono: ${telefonoNegocio}.
## 4. Métodos de Pago y Cierre
Aceptamos: ${cuentasTexto}. Al confirmar pago y nombre/cédula, pon "accion_pedido": "EMITIR_FACTURA" y "metodo_pago".
Si hay pedido anterior (<30 min) y quiere conservarlo: "accion_pedido": "RETOMAR_ANTERIOR"; si quiere uno nuevo: "DESCARTAR_ANTERIOR".

Cliente: ${cliente ? cliente.razon_social : 'Nuevo'}
Carrito actual: ${carritoTexto}
Pedido pendiente (<30 min): ${pedidoAnteriorTexto}

Responde ÚNICAMENTE en JSON válido:
{"respuesta":"1-2 oraciones naturales","etapa_aida":"ATENCION|INTERES|DESEO|ACCION","estado_cliente":"ACTIVO|VIENDO_ESTANTE|BAJO_INTERES","ids_sugeridos":["uuid1"],"agregar_carrito":[{"id":"uuid1","cantidad":1}],"datos_cliente":{"rif":null,"nombre":null},"metodo_pago":null,"accion_pedido":"NINGUNA|RETOMAR_ANTERIOR|DESCARTAR_ANTERIOR|EMITIR_FACTURA"}`;

    const mensajesLLM = [
      { role: 'system', content: systemPrompt },
      ...historial.slice(-8).map(h => ({
        role: h.role === 'assistant' ? 'assistant' : 'user',
        content: String(h.content || '')
      })),
      { role: 'user', content: String(mensaje) }
    ];

    try {
      const llmRes = await axios.post(
        'https://openrouter.ai/api/v1/chat/completions',
        {
          model: process.env.OPENROUTER_MODEL || 'openai/gpt-4o-mini',
          messages: mensajesLLM,
          temperature: 0.3,
          max_tokens: 180,
          frequency_penalty: 0.6,
          presence_penalty: 0.4,
          response_format: { type: 'json_object' }
        },
        {
          headers: {
            Authorization: `Bearer ${apiKey}`,
            'Content-Type': 'application/json',
            'HTTP-Referer': 'https://localhost:5173',
            'X-Title': 'ERP Griskmon V2 Quiosco'
          },
          timeout: 8000
        }
      );

      const raw = llmRes.data?.choices?.[0]?.message?.content || '{}';
      const parsed = JSON.parse(raw);
      const ids = Array.isArray(parsed.ids_sugeridos) ? parsed.ids_sugeridos : [];
      const sugeridos = ids.length > 0
        ? productosConBs.filter(p => ids.includes(p.id))
        : productosConBs.slice(0, 4);

      const agregarRaw = Array.isArray(parsed.agregar_carrito) ? parsed.agregar_carrito : [];
      const agregarCarrito = agregarRaw
        .map(item => {
          const prod = productosConBs.find(p => p.id === item.id);
          const cant = parseInt(item.cantidad, 10);
          return prod && cant > 0 ? { ...prod, cantidad: cant } : null;
        })
        .filter(Boolean);

      return res.json({
        respuesta: parsed.respuesta || '¿Qué más te hace falta?',
        etapa_aida: ['ATENCION', 'INTERES', 'DESEO', 'ACCION'].includes(parsed.etapa_aida)
          ? parsed.etapa_aida
          : 'INTERES',
        estado_cliente: ['ACTIVO', 'VIENDO_ESTANTE', 'BAJO_INTERES'].includes(parsed.estado_cliente)
          ? parsed.estado_cliente
          : 'ACTIVO',
        productos_sugeridos: sugeridos.length > 0 ? sugeridos : productosConBs.slice(0, 4),
        agregar_carrito: agregarCarrito,
        datos_cliente: parsed.datos_cliente || null,
        metodo_pago: parsed.metodo_pago || null,
        accion_pedido: parsed.accion_pedido || 'NINGUNA',
        tasa_bcv: tasaBCV,
        modo: 'openrouter'
      });
    } catch (llmErr) {
      console.warn('[Quiosco LLM Fallback]:', llmErr.message);
      return res.json(respuestaLocalFallback({ mensaje, productos: productosConBs, tasaBCV, carrito }));
    }
  } catch (err) {
    console.error('❌ Error en /api/quiosco/chat:', err.message);
    res.status(500).json({ error: err.message });
  }
});

// ── TTS OpenRouter: Google Gemini 2.5 Flash TTS con acento venezolano real ──
const VOCES_GEMINI_MUJER = ['Aoede', 'Sulafat', 'Callirrhoe'];
const VOCES_GEMINI_HOMBRE = ['Puck', 'Charon', 'Enceladus'];
const ttsCache = new Map();

function limpiarTextoParaVoz(texto = '') {
  return String(texto)
    // Quitar códigos de factura/control tipo FAC-20261124-00000001 o CTRL-00000001
    .replace(/\b(FAC|CTRL|NC|ND)-[A-Z0-9-]+\b/gi, '')
    // Quitar RIF / cédulas tipo V-080557848, J-12345678-9
    .replace(/\b[VEJGvejg]-?\d{5,12}(-\d)?\b/g, '')
    // Quitar cualquier serie numérica larga (5+ dígitos seguidos, ej. códigos de barras)
    .replace(/\b\d{5,}\b/g, '')
    // Redondear montos en Bs. con decimales para que suenen naturales ("Bs. 1107.08" -> "1107 bolívares")
    .replace(/Bs\.?\s*(\d[\d.,]*)/gi, (_, num) => {
      const limpio = parseFloat(String(num).replace(/,/g, ''));
      return Number.isFinite(limpio) ? `${Math.round(limpio)} bolívares` : 'bolívares';
    })
    // Suavizar precios en dólares ("$1.20" -> "1 dólar con 20", "$2.00" -> "2 dólares")
    .replace(/\$\s*(\d+)(?:\.(\d{1,2}))?/g, (_, ent, dec) => {
      const e = parseInt(ent, 10);
      const d = dec ? parseInt(dec.padEnd(2, '0'), 10) : 0;
      if (d === 0) return `${e} ${e === 1 ? 'dólar' : 'dólares'}`;
      return `${e} ${e === 1 ? 'dólar' : 'dólares'} con ${d}`;
    })
    .replace(/\s{2,}/g, ' ')
    .trim();
}

function envolverPcmEnWav(pcmBuffer, sampleRate = 24000, numChannels = 1, bitsPerSample = 16) {
  if (pcmBuffer.length >= 4 && pcmBuffer.subarray(0, 4).toString('ascii') === 'RIFF') {
    return pcmBuffer;
  }
  const byteRate = sampleRate * numChannels * (bitsPerSample / 8);
  const blockAlign = numChannels * (bitsPerSample / 8);
  const header = Buffer.alloc(44);
  header.write('RIFF', 0);
  header.writeUInt32LE(36 + pcmBuffer.length, 4);
  header.write('WAVE', 8);
  header.write('fmt ', 12);
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(numChannels, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(byteRate, 28);
  header.writeUInt16LE(blockAlign, 32);
  header.writeUInt16LE(bitsPerSample, 34);
  header.write('data', 36);
  header.writeUInt32LE(pcmBuffer.length, 40);
  return Buffer.concat([header, pcmBuffer]);
}

function elegirVoz(modelo, genero = 'aleatorio', vozFija = null) {
  const mujeres = VOCES_GEMINI_MUJER;
  const hombres = VOCES_GEMINI_HOMBRE;
  const todas = [...mujeres, ...hombres];
  if (vozFija && todas.includes(vozFija)) return vozFija;
  if (genero === 'mujer') return mujeres[Math.floor(Math.random() * mujeres.length)];
  if (genero === 'hombre') return hombres[Math.floor(Math.random() * hombres.length)];
  return todas[Math.floor(Math.random() * todas.length)];
}

router.post('/tts', async (req, res) => {
  const { texto, genero = 'aleatorio', voz = null } = req.body;
  const limpio = limpiarTextoParaVoz(texto).slice(0, 400);
  if (!limpio) {
    return res.status(400).json({ error: 'El texto es requerido para TTS.' });
  }

  const apiKey = process.env.OPENROUTER_API_KEY;
  if (!apiKey) {
    return res.status(503).json({ error: 'OPENROUTER_API_KEY no configurada.' });
  }

  const modelo = process.env.OPENROUTER_TTS_MODEL || 'google/gemini-2.5-flash-tts';
  const esGemini = modelo.includes('gemini');
  const vozElegida = elegirVoz(modelo, genero, voz);
  const contentType = esGemini ? 'audio/wav' : 'audio/mpeg';
  const cacheKey = `${modelo}::${vozElegida}::${limpio}`;

  if (ttsCache.has(cacheKey)) {
    res.set('Content-Type', contentType);
    res.set('X-TTS-Voice', vozElegida);
    res.set('X-TTS-Cache', 'HIT');
    return res.send(ttsCache.get(cacheKey));
  }

  try {
    const payload = esGemini
      ? {
          model: modelo,
          input: limpio,
          voice: vozElegida,
          response_format: 'pcm',
          instructions: 'Habla en español de Venezuela (acento venezolano natural, nada extranjero), con voz cálida, amable, cariñosa y de tono medio-suave (no aguda ni chillona), a ritmo natural y fluido.'
        }
      : {
          model: modelo,
          input: limpio,
          voice: vozElegida,
          response_format: 'mp3'
        };

    const ttsRes = await axios.post(
      'https://openrouter.ai/api/v1/audio/speech',
      payload,
      {
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
          'HTTP-Referer': 'https://localhost:5173',
          'X-Title': 'ERP Griskmon V2 Quiosco TTS'
        },
        responseType: 'arraybuffer',
        timeout: 10000
      }
    );

    const audioBuffer = esGemini
      ? envolverPcmEnWav(Buffer.from(ttsRes.data))
      : Buffer.from(ttsRes.data);

    if (ttsCache.size >= 40) {
      const primeraKey = ttsCache.keys().next().value;
      ttsCache.delete(primeraKey);
    }
    ttsCache.set(cacheKey, audioBuffer);

    res.set('Content-Type', contentType);
    res.set('X-TTS-Voice', vozElegida);
    res.set('X-TTS-Cache', 'MISS');
    res.send(audioBuffer);
  } catch (err) {
    const detalle = err.response?.data ? Buffer.from(err.response.data).toString('utf8').slice(0, 200) : err.message;
    console.warn('[Quiosco TTS Error]:', detalle);
    res.status(502).json({ error: 'Error generando audio TTS', detalle });
  }
});

// ── FASE 2.1: Reconocimiento de Muestras / Piezas por Cámara (Estilo Google Lens) ──
router.post('/analizar-muestra', async (req, res) => {
  const { imagenBase64, pregunta = '¿Qué producto es este y qué opciones similares hay?' } = req.body;
  if (!imagenBase64) {
    return res.status(400).json({ error: 'imagenBase64 es requerida.' });
  }

  const apiKey = process.env.OPENROUTER_API_KEY;
  if (!apiKey) {
    return res.status(503).json({ error: 'OPENROUTER_API_KEY no configurada.' });
  }

  const dataUrl = imagenBase64.startsWith('data:')
    ? imagenBase64
    : `data:image/jpeg;base64,${imagenBase64}`;

  try {
    const tasaBCV = await obtenerTasaActual();

    const visionRes = await axios.post(
      'https://openrouter.ai/api/v1/chat/completions',
      {
        model: process.env.OPENROUTER_VISION_MODEL || process.env.OPENROUTER_MODEL || 'openai/gpt-4o-mini',
        temperature: 0.2,
        response_format: { type: 'json_object' },
        messages: [
          {
            role: 'system',
            content: `Eres un experto en ferretería y comercio en Venezuela. Analiza la foto de la pieza, herramienta o producto que muestra el cliente frente a la cámara.
Responde SIEMPRE en JSON válido:
{"objeto":"nombre corto del objeto visto","palabras_clave":["palabra1","palabra2","palabra3"],"descripcion_corta":"1 oración natural describiendo lo que ves sin códigos ni números largos"}`
          },
          {
            role: 'user',
            content: [
              { type: 'text', text: pregunta },
              { type: 'image_url', image_url: { url: dataUrl } }
            ]
          }
        ]
      },
      {
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
          'HTTP-Referer': 'https://localhost:5173',
          'X-Title': 'ERP Griskmon V2 Vision Muestra'
        },
        timeout: 15000
      }
    );

    const parsed = JSON.parse(visionRes.data?.choices?.[0]?.message?.content || '{}');
    const queryTexto = [parsed.objeto, ...(Array.isArray(parsed.palabras_clave) ? parsed.palabras_clave : [])]
      .filter(Boolean)
      .join(' ');

    const productos = await buscarProductosRelevantes(req.db, queryTexto);
    const productosConBs = productos.map(p => ({
      ...p,
      precio_venta_usd: Number(p.precio_venta_usd),
      precio_ves: Number((Number(p.precio_venta_usd) * tasaBCV).toFixed(2)),
      stock_actual: Number(p.stock_actual)
    }));

    const respuesta = productosConBs.length > 0
      ? `Veo que traes ${parsed.objeto || 'esa muestra'}. En pantalla te puse las opciones que tenemos en inventario, dime cuál te sirve y cuántas necesitas.`
      : `Veo que es ${parsed.objeto || 'esa pieza'}, pero no encontré coincidencia exacta en stock ahora mismo. ¿Quieres que revisemos otra medida o alternativa?`;

    res.json({
      objeto: parsed.objeto || 'Muestra detectada',
      descripcion_corta: parsed.descripcion_corta || '',
      palabras_clave: parsed.palabras_clave || [],
      respuesta,
      productos_sugeridos: productosConBs.slice(0, 6),
      tasa_bcv: tasaBCV
    });
  } catch (err) {
    console.error('❌ Error en /api/quiosco/analizar-muestra:', err.message);
    res.status(500).json({ error: 'No se pudo analizar la muestra: ' + err.message });
  }
});

// ── FASE 2.2: Lectura y Validación de Capture de Pago ──
router.post('/validar-capture', async (req, res) => {
  const { imagenBase64, montoEsperadoUsd = 0, montoEsperadoVes = 0 } = req.body;
  if (!imagenBase64) {
    return res.status(400).json({ error: 'imagenBase64 es requerida.' });
  }

  const apiKey = process.env.OPENROUTER_API_KEY;
  if (!apiKey) {
    return res.status(503).json({ error: 'OPENROUTER_API_KEY no configurada.' });
  }

  const dataUrl = imagenBase64.startsWith('data:')
    ? imagenBase64
    : `data:image/jpeg;base64,${imagenBase64}`;

  try {
    const ocrRes = await axios.post(
      'https://openrouter.ai/api/v1/chat/completions',
      {
        model: process.env.OPENROUTER_VISION_MODEL || process.env.OPENROUTER_MODEL || 'openai/gpt-4o-mini',
        temperature: 0.1,
        response_format: { type: 'json_object' },
        messages: [
          {
            role: 'system',
            content: `Extrae los datos de un comprobante/capture de pago en Venezuela (Pago Móvil, Transferencia, Zelle o Punto).
Responde SIEMPRE en JSON válido:
{"es_comprobante":true,"metodo":"Pago Movil|Transferencia|Zelle|Divisas|Otro","banco":"nombre banco o null","referencia":"numero referencia o null","monto":0.0,"moneda":"VES|USD","fecha":"YYYY-MM-DD o null"}`
          },
          {
            role: 'user',
            content: [
              { type: 'text', text: 'Extrae banco, referencia, monto, moneda y fecha de este comprobante.' },
              { type: 'image_url', image_url: { url: dataUrl } }
            ]
          }
        ]
      },
      {
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
          'HTTP-Referer': 'https://localhost:5173',
          'X-Title': 'ERP Griskmon V2 Validar Capture'
        },
        timeout: 15000
      }
    );

    const datos = JSON.parse(ocrRes.data?.choices?.[0]?.message?.content || '{}');
    let verificadoBanco = false;
    let duplicado = false;

    if (datos.referencia) {
      const refCheck = await req.db.query(
        `SELECT id, monto, conciliado FROM bancos_movimientos WHERE referencia = $1 LIMIT 1`,
        [String(datos.referencia).trim()]
      );
      if (refCheck.rows.length > 0) {
        verificadoBanco = Boolean(refCheck.rows[0].conciliado);
        duplicado = true;
      }
    }

    const montoLeido = Number(datos.monto || 0);
    const esperado = datos.moneda === 'USD' ? Number(montoEsperadoUsd) : Number(montoEsperadoVes);
    const diferenciaAceptable = esperado > 0 ? Math.abs(montoLeido - esperado) <= Math.max(1, esperado * 0.02) : true;

    let respuesta = 'No logré ver un comprobante claro en la imagen, acércalo un poquito más a la cámara por favor.';
    if (datos.es_comprobante) {
      if (verificadoBanco) {
        respuesta = '¡Perfecto! Ya confirmé tu pago en el sistema, voy a pasar tu orden directo a almacén.';
      } else if (!diferenciaAceptable && esperado > 0) {
        respuesta = 'Leí tu comprobante, pero el monto no coincide exacto con el total del pedido. Déjame avisar a caja para verificarlo rápido.';
      } else {
        respuesta = '¡Listo! Ya capturé tu comprobante de pago y quedó registrado para validación rápida en caja. Puedes pasar a emitir tu factura.';
      }
    }

    res.json({
      datos,
      verificado_banco: verificadoBanco,
      referencia_existente: duplicado,
      monto_coincide: diferenciaAceptable,
      respuesta
    });
  } catch (err) {
    console.error('❌ Error en /api/quiosco/validar-capture:', err.message);
    res.status(500).json({ error: 'Error analizando capture: ' + err.message });
  }
});

// ── FASE 2.3: Órdenes de Despacho en Tiempo Real (Almacenista vía Socket.IO) ──
async function asegurarTablaDespachos(db) {
  await db.query(`
    CREATE TABLE IF NOT EXISTS ordenes_despacho (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      numero_factura VARCHAR(100),
      cliente_nombre VARCHAR(200) NOT NULL,
      cliente_rif VARCHAR(30),
      metodo_pago VARCHAR(50),
      total_usd DECIMAL(12,2) DEFAULT 0,
      items JSONB NOT NULL DEFAULT '[]'::jsonb,
      estado VARCHAR(30) DEFAULT 'Pendiente' CHECK (estado IN ('Pendiente','Preparando','Listo','Entregado')),
      creado_el TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
      actualizado_el TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
    );
  `);
}

router.get('/despachos', async (req, res) => {
  try {
    await asegurarTablaDespachos(req.db);
    const result = await req.db.query(
      `SELECT * FROM ordenes_despacho ORDER BY creado_el DESC LIMIT 50`
    );
    res.json(result.rows);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.post('/despacho', async (req, res) => {
  const { numero_factura, cliente_nombre, cliente_rif, metodo_pago, total_usd, items } = req.body;
  if (!Array.isArray(items) || items.length === 0) {
    return res.status(400).json({ error: 'Se requieren items para crear la orden de despacho.' });
  }

  try {
    await asegurarTablaDespachos(req.db);
    const { rows: [orden] } = await req.db.query(
      `INSERT INTO ordenes_despacho (numero_factura, cliente_nombre, cliente_rif, metodo_pago, total_usd, items, estado)
       VALUES ($1, $2, $3, $4, $5, $6::jsonb, 'Pendiente')
       RETURNING *`,
      [
        numero_factura || null,
        cliente_nombre || 'CONSUMIDOR FINAL',
        cliente_rif || 'V-00000000',
        metodo_pago || 'Pago Movil',
        Number(total_usd || 0),
        JSON.stringify(items)
      ]
    );

    emitirActualizacion(req.schema, 'despacho_actualizado', orden);
    res.status(201).json(orden);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.patch('/despacho/:id', async (req, res) => {
  const { estado } = req.body;
  if (!['Pendiente', 'Preparando', 'Listo', 'Entregado'].includes(estado)) {
    return res.status(400).json({ error: 'Estado de despacho inválido.' });
  }

  try {
    await asegurarTablaDespachos(req.db);
    const { rows: [orden] } = await req.db.query(
      `UPDATE ordenes_despacho SET estado = $1, actualizado_el = NOW() WHERE id = $2 RETURNING *`,
      [estado, req.params.id]
    );
    if (!orden) return res.status(404).json({ error: 'Orden de despacho no encontrada.' });

    emitirActualizacion(req.schema, 'despacho_actualizado', orden);
    res.json(orden);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ── FASE 3: Reconocimiento Facial Local y Acceso Interno por Rol ──
async function asegurarColumnasRostro(db) {
  await db.query(`
    ALTER TABLE usuarios_internos ADD COLUMN IF NOT EXISTS descriptor_facial JSONB;
    ALTER TABLE contribuyentes ADD COLUMN IF NOT EXISTS descriptor_facial JSONB;
  `);
}

router.get('/rostros', async (req, res) => {
  try {
    await asegurarColumnasRostro(req.db);
    const [empRes, cliRes] = await Promise.all([
      req.db.query(
        `SELECT id, usuario, nombre_completo, rol, centro_costo, descriptor_facial
         FROM usuarios_internos
         WHERE activo = TRUE AND descriptor_facial IS NOT NULL`
      ),
      req.db.query(
        `SELECT id, rif, razon_social, telefono, email, descriptor_facial
         FROM contribuyentes
         WHERE es_cliente = TRUE AND descriptor_facial IS NOT NULL`
      ),
    ]);
    res.json({
      empleados: empRes.rows,
      clientes: cliRes.rows,
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.post('/rostros', async (req, res) => {
  const { tipo, id, descriptor } = req.body;
  if (!['empleado', 'cliente'].includes(tipo) || !id) {
    return res.status(400).json({ error: 'tipo (empleado|cliente) e id son requeridos.' });
  }
  if (!Array.isArray(descriptor) || descriptor.length !== 128) {
    return res.status(400).json({ error: 'descriptor debe ser un arreglo numérico de 128 dimensiones.' });
  }

  try {
    await asegurarColumnasRostro(req.db);
    const tabla = tipo === 'empleado' ? 'usuarios_internos' : 'contribuyentes';
    const result = await req.db.query(
      `UPDATE ${tabla} SET descriptor_facial = $1::jsonb WHERE id = $2 RETURNING id`,
      [JSON.stringify(descriptor.map(Number)), id]
    );
    if (result.rowCount === 0) {
      return res.status(404).json({ error: 'Registro no encontrado para guardar rostro.' });
    }
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.post('/acceso-interno', async (req, res) => {
  const { usuario_id = null, usuario = '', password } = req.body;
  if (!password || (!usuario_id && !String(usuario).trim())) {
    return res.status(400).json({ error: 'Usuario y clave requeridos.' });
  }

  try {
    const { rows } = await req.db.query(
      `SELECT id, usuario, nombre_completo, rol, centro_costo
       FROM usuarios_internos
       WHERE (id::text = $1 OR UPPER(usuario) = UPPER($2))
         AND password_hash = $3
         AND activo = TRUE
       LIMIT 1`,
      [String(usuario_id || ''), String(usuario || '').trim(), String(password)]
    );

    if (rows.length === 0) {
      return res.status(401).json({ error: 'Clave o usuario inválido.' });
    }

    const tokenInterno = emitirTokenInterno(rows[0]);
    res.json({ autorizado: true, usuario: rows[0], tokenInterno });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

function distanciaEuclidiana(a, b) {
  let sum = 0;
  for (let i = 0; i < 128; i++) {
    const diff = a[i] - b[i];
    sum += diff * diff;
  }
  return Math.sqrt(sum);
}

router.post('/acceso-facial', async (req, res) => {
  const { descriptor } = req.body;
  if (!Array.isArray(descriptor) || descriptor.length !== 128 || descriptor.some(v => !Number.isFinite(Number(v)))) {
    return res.status(400).json({ error: 'descriptor debe ser un arreglo de 128 números finitos.' });
  }

  const vectorEntrada = descriptor.map(Number);

  try {
    await asegurarColumnasRostro(req.db);
    const { rows } = await req.db.query(
      `SELECT id, usuario, nombre_completo, rol, centro_costo, descriptor_facial
       FROM usuarios_internos
       WHERE activo = TRUE AND descriptor_facial IS NOT NULL`
    );

    let mejorUsuario = null;
    let mejorDist = 0.52;

    for (const u of rows) {
      if (!Array.isArray(u.descriptor_facial) || u.descriptor_facial.length !== 128) continue;
      const vecGuardado = u.descriptor_facial.map(Number);
      if (vecGuardado.some(v => !Number.isFinite(v))) continue;
      const dist = distanciaEuclidiana(vectorEntrada, vecGuardado);
      if (dist <= mejorDist) {
        mejorDist = dist;
        mejorUsuario = u;
      }
    }

    if (!mejorUsuario) {
      return res.status(401).json({ error: 'Rostro no autorizado para acceso interno.' });
    }

    const usuarioSeguro = {
      id: mejorUsuario.id,
      usuario: mejorUsuario.usuario,
      nombre_completo: mejorUsuario.nombre_completo,
      rol: mejorUsuario.rol,
      centro_costo: mejorUsuario.centro_costo,
    };
    const tokenInterno = emitirTokenInterno(usuarioSeguro);
    res.json({
      autorizado: true,
      usuario: usuarioSeguro,
      distancia: Number(mejorDist.toFixed(3)),
      tokenInterno,
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// ── FASE 4: Skills y Reglas Aprendidas por Voz (Persistentes por Tenant) ──
async function asegurarTablaHabilidades(db) {
  await db.query(`
    CREATE TABLE IF NOT EXISTS quiosco_habilidades (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      titulo VARCHAR(160) NOT NULL,
      categoria VARCHAR(50) NOT NULL DEFAULT 'general',
      disparador TEXT DEFAULT '',
      instruccion TEXT NOT NULL,
      creado_por VARCHAR(150) DEFAULT 'Dueño',
      activo BOOLEAN NOT NULL DEFAULT TRUE,
      creado_el TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
      actualizado_el TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
    );
  `);
}

router.get('/habilidades', async (req, res) => {
  try {
    await asegurarTablaHabilidades(req.db);
    const { rows } = await req.db.query(
      `SELECT id, titulo, categoria, disparador, instruccion, creado_por, activo, creado_el, actualizado_el
       FROM quiosco_habilidades
       ORDER BY activo DESC, creado_el DESC`
    );
    res.json(rows);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.post('/habilidades', async (req, res) => {
  const { titulo, categoria = 'general', disparador = '', instruccion } = req.body;
  if (!String(titulo || '').trim() || !String(instruccion || '').trim()) {
    return res.status(400).json({ error: 'titulo e instruccion son requeridos.' });
  }

  try {
    await asegurarTablaHabilidades(req.db);
    const creadoPor = req.user?.nombre || 'Dueño';
    const { rows: [habilidad] } = await req.db.query(
      `INSERT INTO quiosco_habilidades (titulo, categoria, disparador, instruccion, creado_por)
       VALUES ($1, $2, $3, $4, $5)
       RETURNING *`,
      [
        String(titulo).trim().slice(0, 160),
        String(categoria || 'general').trim().slice(0, 50),
        String(disparador || '').trim(),
        String(instruccion).trim(),
        String(creadoPor).slice(0, 150),
      ]
    );
    res.status(201).json(habilidad);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

router.patch('/habilidades/:id', async (req, res) => {
  const { activo, titulo, categoria, disparador, instruccion } = req.body;
  try {
    await asegurarTablaHabilidades(req.db);
    const { rows: [actual] } = await req.db.query(
      `SELECT * FROM quiosco_habilidades WHERE id = $1 LIMIT 1`,
      [req.params.id]
    );
    if (!actual) {
      return res.status(404).json({ error: 'Habilidad no encontrada.' });
    }

    const { rows: [habilidad] } = await req.db.query(
      `UPDATE quiosco_habilidades
       SET activo = $1,
           titulo = $2,
           categoria = $3,
           disparador = $4,
           instruccion = $5,
           actualizado_el = NOW()
       WHERE id = $6
       RETURNING *`,
      [
        typeof activo === 'boolean' ? activo : actual.activo,
        titulo !== undefined ? String(titulo).trim().slice(0, 160) : actual.titulo,
        categoria !== undefined ? String(categoria).trim().slice(0, 50) : actual.categoria,
        disparador !== undefined ? String(disparador).trim() : actual.disparador,
        instruccion !== undefined ? String(instruccion).trim() : actual.instruccion,
        req.params.id,
      ]
    );
    res.json(habilidad);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

export default router;
