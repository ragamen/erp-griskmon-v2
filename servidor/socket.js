import crypto from 'crypto';
import { procesadorImagen } from './servicios/procesadorImagen.js';
import { ragVector } from './servicios/ragVector.js';
import { registrarEventosGeminiLive } from './servicios/geminiLive.js';

let io = null;
// Salas de escaneo activas: Map<roomId, { tenantRif, createdAt, pcSocketId }>
const salasEscaneo = new Map();

export const initSocket = async (httpServer) => {
  try {
    const { Server } = await import('socket.io');
    io = new Server(httpServer, {
      cors: {
        origin: "*",
        methods: ["GET", "POST", "PATCH", "PUT", "DELETE"]
      }
    });
    
    io.on('connection', (socket) => {
      registrarEventosGeminiLive(socket);

      // ── Tenant rooms (existing) ─────────────────────────────
      socket.on('unirse_tenant', (rif) => {
        if (!rif) return;
        const schema = rif === 'ADMIN' ? 'public' : 'emp_' + rif.replace(/[^a-zA-Z0-9]/g, '').toLowerCase();
        socket.join(schema);
      });

      // ── Escaneo Remoto: PC crea sala ────────────────────────
      socket.on('crear_sala_escaneo', ({ tenantRif }, callback) => {
        const roomId = `scan_${crypto.randomBytes(6).toString('hex')}`;
        salasEscaneo.set(roomId, {
          tenantRif,
          createdAt: Date.now(),
          pcSocketId: socket.id,
        });
        socket.join(roomId);
        console.log(`[SCAN] Sala creada: ${roomId} por PC ${socket.id}`);
        if (callback) callback({ roomId });
      });

      // ── Escaneo Remoto: Móvil se une a sala ─────────────────
      socket.on('unirse_sala_escaneo', ({ roomId }, callback) => {
        const sala = salasEscaneo.get(roomId);
        if (!sala) {
          if (callback) callback({ error: 'Sala no encontrada o expirada' });
          return;
        }
        socket.join(roomId);
        // Notificar a la PC que el móvil se conectó
        io.to(sala.pcSocketId).emit('movil_conectado', {
          roomId,
          mobileId: socket.id,
          timestamp: Date.now(),
        });
        console.log(`[SCAN] Móvil ${socket.id} unido a sala ${roomId}`);
        if (callback) callback({ ok: true, tenantRif: sala.tenantRif });
      });

      // ── Escaneo Remoto: Móvil envía SKU ─────────────────────
      socket.on('nuevo_sku_recibido', ({ roomId, sku }) => {
        const sala = salasEscaneo.get(roomId);
        if (!sala) return;
        // Enviar a la PC (y a cualquier otro suscriptor en la sala)
        socket.to(roomId).emit('nuevo_sku_recibido', {
          sku,
          mobileId: socket.id,
          timestamp: Date.now(),
        });
        console.log(`[SCAN] SKU recibido en sala ${roomId}: ${sku}`);
        console.log(`[SCAN] SKU recibido en sala ${roomId}: ${sku}`);
      });

      // ── Escaneo Remoto: Procesar Factura por IA ─────────────────────
      socket.on('procesar_factura_ocr', async ({ roomId, base64Image }) => {
        const sala = salasEscaneo.get(roomId);
        if (!sala) return;
        
        try {
          const apiKey = process.env.OPENROUTER_API_KEY;
          if (!apiKey) {
            io.to(sala.pcSocketId).emit('factura_analizada_error', { error: 'OPENROUTER_API_KEY no configurada en el backend.' });
            socket.emit('procesar_factura_error', { error: 'Falta API Key en servidor.' });
            return;
          }

          // Notificar a la PC que estamos procesando
          io.to(sala.pcSocketId).emit('factura_analizando', { mobileId: socket.id });

          const prompt = `Extrae los datos de esta factura comercial. Responde ÚNICAMENTE con un JSON válido, sin usar markdown ni comillas invertidas, con esta estructura estricta:
{
  "rif_proveedor": "J-123456789 (o null, busca algo como RIF, RUT, NIF)",
  "razon_social_proveedor": "Nombre Comercial o Razón Social (o null)",
  "numero_factura": "00000123 (o null)",
  "productos": [
    {
      "nombre": "Nombre del producto",
      "cantidad": 1.0,
      "precio_unitario": 10.50
    }
  ]
}`;

          // Extraer mime type base64 si es necesario, OpenRouter lo acepta completo
          const controller = new AbortController();
          const timeoutId = setTimeout(() => controller.abort(), 30000); // 30 segundos máximo

          // SIMULACIÓN: Paso 1 - Limpiar fondo e imagen antes de enviar a la IA
          const imagenLimpia = await procesadorImagen.limpiarFondoFactura(base64Image);

          const response = await fetch("https://openrouter.ai/api/v1/chat/completions", {
            method: "POST",
            signal: controller.signal,
            headers: {
              "Authorization": `Bearer ${apiKey}`,
              "HTTP-Referer": "https://griskmon.app",
              "X-Title": "Griskmon ERP",
              "Content-Type": "application/json"
            },
            body: JSON.stringify({
              "model": "google/gemma-4-26b-a4b-it",
              "messages": [
                {
                  "role": "user",
                  "content": [
                    { "type": "text", "text": prompt },
                    {
                      "type": "image_url",
                      "image_url": { "url": imagenLimpia }
                    }
                  ]
                }
              ]
            })
          });

          clearTimeout(timeoutId);

          if (!response.ok) {
            const errorTxt = await response.text();
            throw new Error(`OpenRouter HTTP ${response.status}: ${errorTxt}`);
          }

          const data = await response.json();
          let contenido = data.choices?.[0]?.message?.content || '{}';
          
          let facturaData;
          try {
            // Limpiar posibles bloques markdown
            contenido = contenido.replace(/```json/gi, '').replace(/```/g, '').trim();
            facturaData = JSON.parse(contenido);
          } catch (e) {
            throw new Error('La IA no devolvió un JSON válido.');
          }

          // SIMULACIÓN: Paso 2 - Ingesta en la Base de Datos Vectorial (RAG)
          // Se asume que schema = 'emp_' + sala.tenantRif
          const tenantSchema = sala.tenantRif === 'ADMIN' ? 'public' : 'emp_' + sala.tenantRif.replace(/[^a-zA-Z0-9]/g, '').toLowerCase();
          await ragVector.guardarEmbeddingsFactura(
            null, // Aquí iría la db real (req.db no existe en socket, habría que pasarla por el context)
            tenantSchema,
            facturaData,
            "https://aws-s3.griskmon.com/bucket/foto_factura_limpia.jpg" // URL simulada
          );

          io.to(sala.pcSocketId).emit('factura_analizada', {
            factura: facturaData,
            mobileId: socket.id
          });
          
          socket.emit('procesar_factura_exito'); // Notificar al celular

        } catch (error) {
          console.error('[SCAN] Error OCR OpenRouter:', error);
          const msg = error.name === 'AbortError' ? 'La Inteligencia Artificial tardó demasiado en responder (Timeout de 30s).' : error.message;
          io.to(sala.pcSocketId).emit('factura_analizada_error', { error: msg });
          socket.emit('procesar_factura_error', { error: msg });
        }
      });

      // ── Escaneo Directo desde PC ────────────────────────────
      socket.on('procesar_factura_pc_ocr', async ({ tenantRif, base64Image }) => {
        try {
          const apiKey = process.env.OPENROUTER_API_KEY;
          if (!apiKey) {
            socket.emit('factura_analizada_error', { error: 'OPENROUTER_API_KEY no configurada en el backend.' });
            return;
          }

          socket.emit('factura_analizando');

          const prompt = `Extrae los datos de esta factura comercial. Responde ÚNICAMENTE con un JSON válido, sin usar markdown ni comillas invertidas, con esta estructura estricta:
{
  "rif_proveedor": "J-123456789 (o null, busca algo como RIF, RUT, NIF)",
  "razon_social_proveedor": "Nombre Comercial o Razón Social (o null)",
  "numero_factura": "00000123 (o null)",
  "productos": [
    {
      "nombre": "Nombre del producto",
      "cantidad": 1.0,
      "precio_unitario": 10.50
    }
  ]
}`;

          const controller = new AbortController();
          const timeoutId = setTimeout(() => controller.abort(), 30000);

          const imagenLimpia = await procesadorImagen.limpiarFondoFactura(base64Image);

          const response = await fetch("https://openrouter.ai/api/v1/chat/completions", {
            method: "POST",
            signal: controller.signal,
            headers: {
              "Authorization": `Bearer ${apiKey}`,
              "HTTP-Referer": "https://griskmon.app",
              "X-Title": "Griskmon ERP",
              "Content-Type": "application/json"
            },
            body: JSON.stringify({
              "model": "google/gemma-4-26b-a4b-it",
              "messages": [
                {
                  "role": "user",
                  "content": [
                    { "type": "text", "text": prompt },
                    {
                      "type": "image_url",
                      "image_url": { "url": imagenLimpia }
                    }
                  ]
                }
              ]
            })
          });

          clearTimeout(timeoutId);

          if (!response.ok) {
            const errorTxt = await response.text();
            throw new Error(`OpenRouter HTTP ${response.status}: ${errorTxt}`);
          }

          const data = await response.json();
          let contenido = data.choices?.[0]?.message?.content || '{}';
          
          let facturaData;
          try {
            contenido = contenido.replace(/```json/gi, '').replace(/```/g, '').trim();
            facturaData = JSON.parse(contenido);
          } catch (e) {
            throw new Error('La IA no devolvió un JSON válido.');
          }

          const tenantSchema = tenantRif === 'ADMIN' ? 'public' : 'emp_' + tenantRif.replace(/[^a-zA-Z0-9]/g, '').toLowerCase();
          await ragVector.guardarEmbeddingsFactura(
            null,
            tenantSchema,
            facturaData,
            "https://aws-s3.griskmon.com/bucket/foto_factura_limpia_pc.jpg"
          );

          socket.emit('factura_analizada', {
            factura: facturaData,
            mobileId: 'PC'
          });

        } catch (error) {
          console.error('[SCAN PC] Error OCR OpenRouter:', error);
          const msg = error.name === 'AbortError' ? 'La Inteligencia Artificial tardó demasiado en responder (Timeout de 30s).' : error.message;
          socket.emit('factura_analizada_error', { error: msg });
        }
      });

      // ── Cerrar sala al desconectarse ────────────────────────
      socket.on('cerrar_sala_escaneo', ({ roomId }) => {
        salasEscaneo.delete(roomId);
        io.to(roomId).emit('sala_cerrada', { roomId });
        console.log(`[SCAN] Sala cerrada: ${roomId}`);
      });

      socket.on('disconnect', () => {
        // Limpiar salas huérfanas donde esta PC era dueña
        for (const [roomId, sala] of salasEscaneo.entries()) {
          if (sala.pcSocketId === socket.id) {
            io.to(roomId).emit('sala_cerrada', { roomId, razon: 'PC desconectada' });
            salasEscaneo.delete(roomId);
          }
        }
      });
    });

    // Limpiar salas expiradas cada 30 minutos
    setInterval(() => {
      const ahora = Date.now();
      for (const [roomId, sala] of salasEscaneo.entries()) {
        if (ahora - sala.createdAt > 8 * 60 * 60 * 1000) { // 8 horas max
          salasEscaneo.delete(roomId);
        }
      }
    }, 30 * 60 * 1000);

    console.log('[SOCKET] WebSockets listos en el servidor');
  } catch (e) {
    console.log('[SOCKET] Advertencia: socket.io no inicializado', e.message);
  }
};

export const emitirActualizacion = (schema, evento, datos) => {
  if (io) {
    io.to(schema).emit(evento, datos);
  }
};

export const getIO = () => io;

