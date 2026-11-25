import { Router } from 'express';
import axios from 'axios';
import { pool } from '../db.js';
import { emitirActualizacion } from '../socket.js';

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

/**
 * POST /api/quiosco/chat
 * Agente comercial AIDA para mostrador inteligente (soporta 1 o 2 clientes en sesión)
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
    const [tasaBCV, productos] = await Promise.all([
      obtenerTasaActual(),
      buscarProductosRelevantes(req.db, mensaje, historial, ids_contexto)
    ]);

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
          `- [${p.id}] ${p.nombre_producto} | Cat: ${p.categoria || 'General'} | $${p.precio_venta_usd.toFixed(2)} (Bs. ${p.precio_ves.toFixed(2)}) | Stock: ${p.stock_actual} ${p.unidad_medida}`
        ).join('\n')
      : 'No hay coincidencias exactas en el catálogo activo.';

    const carritoTexto = carrito.length > 0
      ? carrito.map(i => `${i.cantidad}x ${i.nombre_producto} ($${Number(i.precio_venta_usd).toFixed(2)} c/u)`).join(', ')
      : 'Vacío';

    const pedidoAnteriorTexto = pedido_anterior && Array.isArray(pedido_anterior.carrito) && pedido_anterior.carrito.length > 0
      ? `Hay un pedido pendiente de hace ${pedido_anterior.minutos} min: ${pedido_anterior.carrito.map(i => `${i.cantidad}x ${i.nombre_producto}`).join(', ')}.`
      : 'Ninguno';

    const systemPrompt = `Eres un vendedor real de mostrador en Venezuela (amable, natural, cercano y directo, como una persona atendiendo en persona, NUNCA como un robot).
Reglas obligatorias:
1. Habla natural y coloquial pero respetuoso ("¡Claro que sí!", "Te queda en...", "¿Cómo vas a cancelar?"). PROHIBIDO usar frases robóticas ("¡Excelente elección!", "Procederemos a...", "¿Podrías especificar...?", "Como asistente...").
2. MÁXIMO 2 oraciones cortas. PROHIBIDO volver a saludar si ya hay historial. PROHIBIDO repetir precios o productos que ya dijiste antes.
3. Contexto semántico: si el cliente dice "dame 10", "ponme 2", "sí, esas", se refiere al producto del que acaban de hablar.
4. Carrito SIN DUPLICADOS: llena "agregar_carrito" ÚNICAMENTE con productos NUEVOS que el cliente acaba de pedir en ESTE mensaje. Si un producto YA está en "Carrito actual", NO lo vuelvas a meter en "agregar_carrito" a menos que pida unidades adicionales explícitamente.
5. Pedido anterior (<30 min): si existe un pedido pendiente anterior y el cliente dice que quiere conservarlo/retomarlo, pon "accion_pedido": "RETOMAR_ANTERIOR". Si dice que quiere uno nuevo o no es suyo, pon "DESCARTAR_ANTERIOR".
6. Facturación: cuando ya haya carrito, el cliente dé su nombre/cédula o RIF y confirme forma de pago (Pago Movil, Punto de Venta, Divisas, Transferencia, Efectivo Bs), pon "accion_pedido": "EMITIR_FACTURA" y llena "metodo_pago".
7. PROHIBIDO leer o escribir series de números largas en "respuesta": nunca digas códigos de factura, códigos de barras, números de RIF/cédula ni decimales largos. Di precios de forma natural y corta (ej. "un dólar con veinte" o "mil ciento diez bolívares").
8. Usa SOLO productos y precios reales de abajo. Tasa BCV: Bs. ${tasaBCV.toFixed(2)}/USD.
9. Responde SIEMPRE en JSON válido:
{"respuesta":"máximo 2 oraciones naturales","etapa_aida":"ATENCION|INTERES|DESEO|ACCION","ids_sugeridos":["uuid1"],"agregar_carrito":[{"id":"uuid1","cantidad":1}],"datos_cliente":{"rif":null,"nombre":null},"metodo_pago":null,"accion_pedido":"NINGUNA|RETOMAR_ANTERIOR|DESCARTAR_ANTERIOR|EMITIR_FACTURA"}

Cliente actual: ${cliente ? `${cliente.razon_social} (${cliente.rif})` : 'No identificado'}
Carrito actual: ${carritoTexto}
Pedido pendiente (<30 min): ${pedidoAnteriorTexto}
Inventario coincidente:
${catalogoTexto}`;

    const mensajesLLM = [
      { role: 'system', content: systemPrompt },
      ...historial.slice(-10).map(h => ({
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
          temperature: 0.35,
          frequency_penalty: 0.65,
          presence_penalty: 0.45,
          response_format: { type: 'json_object' }
        },
        {
          headers: {
            Authorization: `Bearer ${apiKey}`,
            'Content-Type': 'application/json',
            'HTTP-Referer': 'https://localhost:5173',
            'X-Title': 'ERP Griskmon V2 Quiosco'
          },
          timeout: 12000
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

// ── TTS OpenRouter en español natural (Deepgram Aura-2 -es por defecto) ──
const VOCES_AURA_MUJER = ['aura-2-selena-es', 'aura-2-olivia-es', 'aura-2-gloria-es'];
const VOCES_AURA_HOMBRE = ['aura-2-javier-es', 'aura-2-luciano-es', 'aura-2-nestor-es'];
const VOCES_GEMINI_MUJER = ['Aoede', 'Kore', 'Sulafat', 'Leda', 'Callirrhoe'];
const VOCES_GEMINI_HOMBRE = ['Puck', 'Achird', 'Fenrir', 'Enceladus', 'Charon'];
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
  const esGemini = modelo.includes('gemini');
  const mujeres = esGemini ? VOCES_GEMINI_MUJER : VOCES_AURA_MUJER;
  const hombres = esGemini ? VOCES_GEMINI_HOMBRE : VOCES_AURA_HOMBRE;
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

  const modelo = process.env.OPENROUTER_TTS_MODEL || 'deepgram/aura-2';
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
          instructions: 'Habla en español de Venezuela natural, cálido, cariñoso y a ritmo ágil (no lento).'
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
        timeout: 7000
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

export default router;
