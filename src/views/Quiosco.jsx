import { useState, useEffect, useRef, useCallback } from 'react';
import toast from 'react-hot-toast';
import { api } from '../api';
import { useApp } from '../context/useApp';

const ETAPAS_AIDA = [
  { id: 'ATENCION', label: 'Atención', desc: 'Saludo natural' },
  { id: 'INTERES', label: 'Interés', desc: 'Precios y stock' },
  { id: 'DESEO', label: 'Deseo', desc: 'Armar pedido' },
  { id: 'ACCION', label: 'Acción', desc: 'Pago y factura' },
];

const METODOS_PAGO = [
  'Pago Movil',
  'Punto de Venta',
  'Efectivo Bs',
  'Transferencia',
  'Divisas',
  'Zelle',
];

const VOCES_GEMINI = {
  mujer: ['aura-2-selena-es', 'aura-2-olivia-es', 'aura-2-gloria-es'],
  hombre: ['aura-2-javier-es', 'aura-2-luciano-es', 'aura-2-nestor-es'],
};

function sortearVozGemini(modo = 'aleatorio') {
  if (modo === 'mujer') return VOCES_GEMINI.mujer[Math.floor(Math.random() * VOCES_GEMINI.mujer.length)];
  if (modo === 'hombre') return VOCES_GEMINI.hombre[Math.floor(Math.random() * VOCES_GEMINI.hombre.length)];
  const todas = [...VOCES_GEMINI.mujer, ...VOCES_GEMINI.hombre];
  return todas[Math.floor(Math.random() * todas.length)];
}

const STORAGE_ULTIMO_PEDIDO = 'griskmon_quiosco_ultimo_pedido';
const TREINTA_MIN_MS = 30 * 60 * 1000;

function leerPedidoReciente() {
  try {
    const raw = localStorage.getItem(STORAGE_ULTIMO_PEDIDO);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed?.timestamp || !Array.isArray(parsed.carrito) || parsed.carrito.length === 0) {
      return null;
    }
    const diffMs = Date.now() - parsed.timestamp;
    if (diffMs > TREINTA_MIN_MS) {
      localStorage.removeItem(STORAGE_ULTIMO_PEDIDO);
      return null;
    }
    return {
      ...parsed,
      minutos: Math.max(1, Math.round(diffMs / 60000)),
    };
  } catch {
    return null;
  }
}

export default function Quiosco() {
  const { tasaBCV, inquilino } = useApp();

  // Cámara y detección en segundo plano (siempre lista para llegadas)
  const videoRef = useRef(null);
  const canvasRef = useRef(null);
  const prevFrameRef = useRef(null);
  const presenciaDesdeRef = useRef(null);
  const ausenciaDesdeRef = useRef(null);
  const ultimaInteraccionRef = useRef(Date.now());
  const yaSaludoRef = useRef(false);
  const ultimoSaludoRef = useRef(0);
  const hablandoHastaRef = useRef(0);

  const [camaraActiva, setCamaraActiva] = useState(true); // Activa en segundo plano por defecto
  const [errorCamara, setErrorCamara] = useState('');
  const [personaDetectada, setPersonaDetectada] = useState(false);
  const [umbralProximidad, setUmbralProximidad] = useState(14);
  const [segundosRetiro, setSegundosRetiro] = useState(20);

  // Voz (STT + TTS) — micrófono activo por defecto y alta sensibilidad
  const recognitionRef = useRef(null);
  const silenceTimerRef = useRef(null);
  const bufferVozRef = useRef('');
  const ultimoInterimRef = useRef('');
  const microfonoDeseadoRef = useRef(true);
  const pausadoPorTTSRef = useRef(false);
  const enviarMensajeRef = useRef(null);
  const sesionActivaRef = useRef(false);
  const retirarClienteRef = useRef(null);
  const camaraActivaRef = useRef(true);
  const ultimaPresenciaVistaRef = useRef(0);

  const audioActualRef = useRef(null);
  const ttsAbortRef = useRef(null);
  const vozSesionRef = useRef(sortearVozGemini('aleatorio'));
  const [vozActiva, setVozActiva] = useState(true);
  const [modoGeneroVoz, setModoGeneroVoz] = useState('aleatorio'); // aleatorio | mujer | hombre
  const [vozGeminiSesion, setVozGeminiSesion] = useState(() => vozSesionRef.current);
  const [vocesDisponibles, setVocesDisponibles] = useState([]);
  const [vozSeleccionada, setVozSeleccionada] = useState('');
  const [escuchando, setEscuchando] = useState(false);
  const [transcripcionParcial, setTranscripcionParcial] = useState('');

  // Conversación AIDA, pedido y memoria de 30 minutos
  const [etapaAida, setEtapaAida] = useState('ATENCION');
  const [mensajes, setMensajes] = useState([
    {
      role: 'assistant',
      content: `¡Hola! Bienvenido a ${inquilino?.nombre_empresa || 'Griskmon'}. ¿Qué andas buscando hoy?`
    }
  ]);
  const [inputTexto, setInputTexto] = useState('');
  const [enviando, setEnviando] = useState(false);
  const [productosSugeridos, setProductosSugeridos] = useState([]);
  const [carrito, setCarrito] = useState([]);
  const [pedidoAnterior, setPedidoAnterior] = useState(() => leerPedidoReciente());

  // Cliente y facturación directa
  const [rifCliente, setRifCliente] = useState('');
  const [nombreCliente, setNombreCliente] = useState('');
  const [telefonoCliente, setTelefonoCliente] = useState('');
  const [emailCliente, setEmailCliente] = useState('');
  const [clienteActual, setClienteActual] = useState(null);
  const [metodoPago, setMetodoPago] = useState('Pago Movil');
  const [facturando, setFacturando] = useState(false);
  const [ultimaFactura, setUltimaFactura] = useState(null);
  const [analizandoImagen, setAnalizandoImagen] = useState(false);
  const [resultadoCapture, setResultadoCapture] = useState(null);
  const fileCaptureRef = useRef(null);

  // Cargar voces disponibles priorizando español latino (es-VE / es-CO / es-419 / es-MX)
  useEffect(() => {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
    const cargarVoces = () => {
      const todas = window.speechSynthesis.getVoices().filter(v => v.lang.toLowerCase().startsWith('es'));
      setVocesDisponibles(todas);
      if (todas.length > 0) {
        const prioridades = ['es-ve', 'es-co', 'es-419', 'es-mx', 'es-us', 'es'];
        const mejor = prioridades
          .map(p => todas.find(v => v.lang.toLowerCase().startsWith(p)))
          .find(Boolean) || todas[0];
        setVozSeleccionada(prev => prev || mejor.name);
      }
    };
    cargarVoces();
    window.speechSynthesis.onvoiceschanged = cargarVoces;
    return () => {
      window.speechSynthesis.onvoiceschanged = null;
    };
  }, []);

  const iniciarReconocimiento = useCallback(() => {
    const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SpeechRecognition || !microfonoDeseadoRef.current) return;

    try {
      if (recognitionRef.current) {
        recognitionRef.current.onend = null;
        recognitionRef.current.abort();
      }
    } catch {
      // ignore
    }

    const rec = new SpeechRecognition();
    rec.lang = 'es-VE';
    rec.continuous = true;
    rec.interimResults = true;

    rec.onresult = (event) => {
      if (pausadoPorTTSRef.current || Date.now() < hablandoHastaRef.current || window.speechSynthesis?.speaking) {
        bufferVozRef.current = '';
        ultimoInterimRef.current = '';
        setTranscripcionParcial('');
        return;
      }

      // Regla de enfoque: si la cámara está activa y NO hay persona enfocada frente al mostrador,
      // ignorar cualquier voz de personas hablando al lado o en los pasillos.
      const hayPersonaEnfocada = (Date.now() - ultimaPresenciaVistaRef.current) < 6000;
      if (camaraActivaRef.current && !hayPersonaEnfocada) {
        bufferVozRef.current = '';
        ultimoInterimRef.current = '';
        setTranscripcionParcial('');
        return;
      }

      ultimaInteraccionRef.current = Date.now();
      let interim = '';
      let finalChunk = '';
      for (let i = event.resultIndex; i < event.results.length; i++) {
        const transcript = event.results[i][0].transcript;
        if (event.results[i].isFinal) {
          finalChunk += transcript + ' ';
        } else {
          interim += transcript;
        }
      }

      if (finalChunk) {
        bufferVozRef.current = `${bufferVozRef.current} ${finalChunk}`.trim();
      }
      ultimoInterimRef.current = interim.trim();
      const textoVisible = `${bufferVozRef.current} ${ultimoInterimRef.current}`.trim();
      setTranscripcionParcial(textoVisible);

      clearTimeout(silenceTimerRef.current);
      // Mayor sensibilidad: responde tras 750ms de pausa
      silenceTimerRef.current = setTimeout(() => {
        const frase = (bufferVozRef.current || ultimoInterimRef.current).trim();
        if (frase.length >= 2 && !pausadoPorTTSRef.current && Date.now() >= hablandoHastaRef.current) {
          bufferVozRef.current = '';
          ultimoInterimRef.current = '';
          setTranscripcionParcial('');
          enviarMensajeRef.current?.(frase);
        }
      }, 750);
    };

    rec.onerror = (e) => {
      if (e.error === 'no-speech' || e.error === 'aborted') return;
      if (!pausadoPorTTSRef.current) setEscuchando(false);
    };

    rec.onend = () => {
      if (microfonoDeseadoRef.current && !pausadoPorTTSRef.current) {
        setTimeout(() => iniciarReconocimiento(), 200);
      } else if (!pausadoPorTTSRef.current) {
        setEscuchando(false);
      }
    };

    recognitionRef.current = rec;
    try {
      rec.start();
      setEscuchando(true);
    } catch {
      setEscuchando(false);
    }
  }, []);

  const hablar = useCallback(async (texto, vozForzada = null) => {
    if (!vozActiva || typeof window === 'undefined') return;

    // Cancelar cualquier petición TTS previa en vuelo para que NUNCA se solapen dos voces
    if (ttsAbortRef.current) {
      try { ttsAbortRef.current.abort(); } catch { /* ignore */ }
      ttsAbortRef.current = null;
    }

    const detenerMicParaHablar = () => {
      pausadoPorTTSRef.current = true;
      hablandoHastaRef.current = Date.now() + 20000;
      bufferVozRef.current = '';
      ultimoInterimRef.current = '';
      setTranscripcionParcial('');
      clearTimeout(silenceTimerRef.current);

      if (audioActualRef.current) {
        try {
          audioActualRef.current.pause();
          audioActualRef.current = null;
        } catch { /* ignore */ }
      }
      if ('speechSynthesis' in window) {
        window.speechSynthesis.cancel();
      }
      if (recognitionRef.current) {
        try {
          recognitionRef.current.onend = null;
          recognitionRef.current.abort();
        } catch { /* ignore */ }
      }
    };

    const reanudarMic = () => {
      pausadoPorTTSRef.current = false;
      hablandoHastaRef.current = Date.now() + 350;
      bufferVozRef.current = '';
      ultimoInterimRef.current = '';
      setTranscripcionParcial('');
      if (microfonoDeseadoRef.current) {
        setTimeout(() => iniciarReconocimiento(), 350);
      }
    };

    const vozAUsar = vozForzada || vozSesionRef.current;

    // 1. TTS rápido vía OpenRouter (Qwen3 TTS ~0.4s)
    try {
      const inq = JSON.parse(sessionStorage.getItem('griskmon_inquilino') || '{}');
      const ctrl = new AbortController();
      ttsAbortRef.current = ctrl;
      const tId = setTimeout(() => ctrl.abort(), 6500);
      const res = await fetch('/api/quiosco/tts', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(inq?.rif ? { 'x-tenant-rif': inq.rif } : {}),
        },
        body: JSON.stringify({
          texto,
          genero: modoGeneroVoz,
          voz: vozAUsar,
        }),
        signal: ctrl.signal,
      });
      clearTimeout(tId);
      if (ttsAbortRef.current === ctrl) ttsAbortRef.current = null;

      if (res.ok) {
        const blob = await res.blob();
        const url = URL.createObjectURL(blob);
        const audio = new Audio(url);
        audio.playbackRate = 1.08; // Ágil y natural
        audioActualRef.current = audio;

        detenerMicParaHablar();
        audio.onended = () => {
          URL.revokeObjectURL(url);
          audioActualRef.current = null;
          reanudarMic();
        };
        audio.onerror = () => {
          URL.revokeObjectURL(url);
          audioActualRef.current = null;
          reanudarMic();
        };
        await audio.play();
        return;
      }
    } catch (e) {
      if (e?.name === 'AbortError' && ttsAbortRef.current !== null) return;
      // Fallback silencioso a voz del navegador
    }

    // 2. Fallback a voz del navegador si OpenRouter TTS no responde a tiempo
    if (!('speechSynthesis' in window)) {
      reanudarMic();
      return;
    }
    detenerMicParaHablar();
    try {
      const utter = new SpeechSynthesisUtterance(texto);
      const vozObj = vocesDisponibles.find(v => v.name === vozSeleccionada);
      if (vozObj) {
        utter.voice = vozObj;
        utter.lang = vozObj.lang;
      } else {
        utter.lang = 'es-VE';
      }
      utter.rate = 1.08;
      utter.onend = reanudarMic;
      utter.onerror = reanudarMic;
      window.speechSynthesis.speak(utter);
    } catch {
      reanudarMic();
    }
  }, [vozActiva, modoGeneroVoz, vozGeminiSesion, vocesDisponibles, vozSeleccionada, iniciarReconocimiento]);

  // Emitir factura real contra POST /api/ventas
  const emitirFacturaDirecta = useCallback(async (override = {}) => {
    const itemsActivos = override.carrito || carrito;
    if (itemsActivos.length === 0) {
      toast.error('Agrega al menos un producto antes de facturar.');
      return;
    }

    const rifFinal = (override.rif || clienteActual?.rif || rifCliente || 'V-00000000').trim().toUpperCase();
    const nombreFinal = (override.nombre || clienteActual?.razon_social || nombreCliente || 'CONSUMIDOR FINAL').trim();
    const pagoFinal = override.metodo_pago || metodoPago;

    setFacturando(true);
    try {
      const payload = {
        id_cliente: clienteActual?.id || null,
        rif_cliente_manual: rifFinal,
        razon_social_manual: nombreFinal,
        email_manual: emailCliente.trim() || null,
        metodo_pago: pagoFinal,
        vendedor_asignado: 'Quiosco Bot AIDA',
        items: itemsActivos.map(i => ({
          id_producto: i.id,
          cantidad: Number(i.cantidad),
        })),
      };

      const res = await api.ventas.emitir(payload);
      setUltimaFactura(res);
      setCarrito([]);
      localStorage.removeItem(STORAGE_ULTIMO_PEDIDO);
      setPedidoAnterior(null);
      setEtapaAida('ACCION');

      const nro = res.numero_factura || res.documento?.numero_factura || 'emitida';
      const fallbackTotal = itemsActivos.reduce((acc, i) => acc + Number(i.precio_venta_usd) * Number(i.cantidad), 0);
      const totalEmitido = Number(res.total_final_usd ?? res.venta?.total_final_usd ?? fallbackTotal);

      // Enviar orden automática al Almacenista en tiempo real (Socket.IO)
      api.quiosco.crearDespacho({
        numero_factura: nro,
        cliente_nombre: nombreFinal,
        cliente_rif: rifFinal,
        metodo_pago: pagoFinal,
        total_usd: totalEmitido,
        items: itemsActivos.map(i => ({
          id_producto: i.id,
          nombre_producto: i.nombre_producto,
          cantidad: Number(i.cantidad),
        })),
      }).catch(() => {});

      // En voz NO mencionar series largas de factura/control; solo mostrarlas en pantalla
      const msgVoz = `¡Listo! Ya te emití tu factura por $${totalEmitido.toFixed(2)} por ${pagoFinal} y avisé a almacén. Puedes pasar a retirar tu pedido.`;
      setMensajes(prev => [...prev, { role: 'assistant', content: `${msgVoz} (${nro})` }]);
      hablar(msgVoz);
      toast.success(`Factura ${nro} emitida y enviada a Almacén`);
    } catch (err) {
      toast.error(err.message || 'Error al emitir la factura');
    } finally {
      setFacturando(false);
    }
  }, [carrito, clienteActual, rifCliente, nombreCliente, emailCliente, metodoPago, hablar]);

  // Retirar cliente: guarda pedido en memoria 30 min y limpia el carrito activo
  const retirarCliente = useCallback((silencioso = false) => {
    if (carrito.length > 0) {
      const snapshot = {
        carrito,
        cliente: clienteActual || (rifCliente ? { rif: rifCliente, razon_social: nombreCliente } : null),
        timestamp: Date.now(),
      };
      localStorage.setItem(STORAGE_ULTIMO_PEDIDO, JSON.stringify(snapshot));
      setPedidoAnterior({ ...snapshot, minutos: 1 });
    }
    yaSaludoRef.current = false;
    ausenciaDesdeRef.current = null;
    setEtapaAida('ATENCION');
    setCarrito([]);
    setProductosSugeridos([]);
    setClienteActual(null);
    setRifCliente('');
    setNombreCliente('');
    setTelefonoCliente('');
    setEmailCliente('');
    setUltimaFactura(null);
    setMensajes([
      {
        role: 'assistant',
        content: `En espera en mostrador (${inquilino?.nombre_empresa || 'Griskmon'}). Cuando llegue un cliente lo saludaré automáticamente.`
      }
    ]);
    if (!silencioso) {
      toast('Cliente retirado: carrito limpiado (guardado por 30 min si tenía ítems)', { icon: '👋' });
    }
  }, [carrito, clienteActual, rifCliente, nombreCliente, inquilino?.nombre_empresa]);

  const retomarPedidoAnterior = useCallback(() => {
    const reciente = leerPedidoReciente();
    if (!reciente) {
      setPedidoAnterior(null);
      toast.error('El pedido anterior ya expiró (más de 30 min).');
      return;
    }
    setCarrito(reciente.carrito);
    if (reciente.cliente) {
      setClienteActual(reciente.cliente.id ? reciente.cliente : null);
      setRifCliente(reciente.cliente.rif || '');
      setNombreCliente(reciente.cliente.razon_social || '');
    }
    localStorage.removeItem(STORAGE_ULTIMO_PEDIDO);
    setPedidoAnterior(null);
    setEtapaAida('DESEO');
    const msg = `¡Perfecto! Te recuperé el pedido de ${reciente.carrito.map(i => `${i.cantidad} ${i.nombre_producto}`).join(', ')}. ¿Le agregamos algo más o pasamos a facturar?`;
    setMensajes(prev => [...prev, { role: 'assistant', content: msg }]);
    hablar(msg);
  }, [hablar]);

  const descartarPedidoAnterior = useCallback(() => {
    localStorage.removeItem(STORAGE_ULTIMO_PEDIDO);
    setPedidoAnterior(null);
    toast.success('Empezamos un pedido nuevo');
  }, []);

  // Capturar fotograma HD de la cámara para muestras o captures
  const capturarFrameCamara = useCallback(() => {
    const video = videoRef.current;
    if (!video || video.readyState < 2) return null;
    const temp = document.createElement('canvas');
    temp.width = video.videoWidth || 640;
    temp.height = video.videoHeight || 480;
    const ctx = temp.getContext('2d');
    ctx.drawImage(video, 0, 0, temp.width, temp.height);
    return temp.toDataURL('image/jpeg', 0.85);
  }, []);

  const escanearMuestra = useCallback(async (pregunta = '¿Qué pieza o producto es este?') => {
    if (analizandoImagen) return;
    const img = capturarFrameCamara();
    if (!img) {
      toast.error('Activa la cámara para escanear una muestra.');
      return;
    }
    setAnalizandoImagen(true);
    setMensajes(prev => [...prev, { role: 'user', content: '🔍 [Mostró muestra a la cámara]' }]);
    try {
      const resp = await api.quiosco.analizarMuestra({ imagenBase64: img, pregunta });
      if (Array.isArray(resp.productos_sugeridos)) {
        setProductosSugeridos(resp.productos_sugeridos);
      }
      setEtapaAida('INTERES');
      setMensajes(prev => [...prev, { role: 'assistant', content: resp.respuesta }]);
      hablar(resp.respuesta);
      toast.success(`Detectado: ${resp.objeto}`);
    } catch (err) {
      toast.error(err.message || 'No se pudo analizar la muestra');
    } finally {
      setAnalizandoImagen(false);
    }
  }, [analizandoImagen, capturarFrameCamara, hablar]);

  const validarCapturePago = useCallback(async (imagenBase64Override = null) => {
    if (analizandoImagen) return;
    const img = imagenBase64Override || capturarFrameCamara();
    if (!img) {
      toast.error('Activa la cámara o sube una foto del comprobante.');
      return;
    }
    setAnalizandoImagen(true);
    setMensajes(prev => [...prev, { role: 'user', content: '📲 [Mostró capture de pago]' }]);
    try {
      const totalUsdCalc = carrito.reduce((acc, i) => acc + Number(i.precio_venta_usd) * i.cantidad, 0);
      const totalVesCalc = totalUsdCalc * tasaBCV;
      const resp = await api.quiosco.validarCapture({
        imagenBase64: img,
        montoEsperadoUsd: totalUsdCalc,
        montoEsperadoVes: totalVesCalc,
      });
      setResultadoCapture(resp);
      if (resp.datos?.metodo && METODOS_PAGO.includes(resp.datos.metodo)) {
        setMetodoPago(resp.datos.metodo);
      }
      setEtapaAida('ACCION');
      setMensajes(prev => [...prev, { role: 'assistant', content: resp.respuesta }]);
      hablar(resp.respuesta);
    } catch (err) {
      toast.error(err.message || 'No se pudo validar el comprobante');
    } finally {
      setAnalizandoImagen(false);
    }
  }, [analizandoImagen, capturarFrameCamara, carrito, tasaBCV, hablar]);

  const enviarMensajeAIDA = useCallback(async (texto) => {
    const limpio = String(texto || '').trim();
    if (!limpio || enviando) return;

    // Disparador por voz para escanear muestra física ("mira esto", "tienes como este", "escanea")
    if (/(mira esto|como est[ea]|tienes de est[eo]|escanea|muestra)/i.test(limpio) && camaraActivaRef.current) {
      await escanearMuestra(limpio);
      return;
    }

    ultimaInteraccionRef.current = Date.now();
    setMensajes(prev => [...prev, { role: 'user', content: limpio }]);
    setInputTexto('');
    setEnviando(true);

    try {
      const reciente = leerPedidoReciente();
      const resp = await api.quiosco.chat({
        mensaje: limpio,
        historial: mensajes.slice(-8),
        carrito,
        cliente: clienteActual,
        ids_contexto: productosSugeridos.map(p => p.id),
        pedido_anterior: carrito.length === 0 ? reciente : null,
      });

      setEtapaAida(resp.etapa_aida || 'INTERES');
      if (Array.isArray(resp.productos_sugeridos)) {
        setProductosSugeridos(resp.productos_sugeridos);
      }

      let carritoActualizado = carrito;
      if (resp.accion_pedido === 'RETOMAR_ANTERIOR' && reciente) {
        carritoActualizado = reciente.carrito;
        setCarrito(reciente.carrito);
        localStorage.removeItem(STORAGE_ULTIMO_PEDIDO);
        setPedidoAnterior(null);
      } else if (resp.accion_pedido === 'DESCARTAR_ANTERIOR') {
        localStorage.removeItem(STORAGE_ULTIMO_PEDIDO);
        setPedidoAnterior(null);
      }

      if (Array.isArray(resp.agregar_carrito) && resp.agregar_carrito.length > 0) {
        const siguiente = [...carritoActualizado];
        for (const nuevo of resp.agregar_carrito) {
          const idx = siguiente.findIndex(i => i.id === nuevo.id);
          if (idx >= 0) {
            // Evitar duplicar si el LLM repitió exactamente la misma cantidad que ya estaba
            if (siguiente[idx].cantidad !== nuevo.cantidad) {
              siguiente[idx] = { ...siguiente[idx], cantidad: nuevo.cantidad };
            }
          } else {
            siguiente.push(nuevo);
          }
        }
        carritoActualizado = siguiente;
        setCarrito(siguiente);
      }

      if (resp.datos_cliente?.rif) setRifCliente(resp.datos_cliente.rif);
      if (resp.datos_cliente?.nombre) setNombreCliente(resp.datos_cliente.nombre);
      if (resp.metodo_pago && METODOS_PAGO.includes(resp.metodo_pago)) {
        setMetodoPago(resp.metodo_pago);
      }

      setMensajes(prev => [...prev, { role: 'assistant', content: resp.respuesta }]);
      hablar(resp.respuesta);

      if (resp.accion_pedido === 'EMITIR_FACTURA' && carritoActualizado.length > 0) {
        await emitirFacturaDirecta({
          carrito: carritoActualizado,
          rif: resp.datos_cliente?.rif,
          nombre: resp.datos_cliente?.nombre,
          metodo_pago: resp.metodo_pago,
        });
      }
    } catch (err) {
      toast.error(err.message || 'No se pudo consultar al asistente');
    } finally {
      setEnviando(false);
    }
  }, [enviando, mensajes, carrito, clienteActual, productosSugeridos, hablar, emitirFacturaDirecta]);

  enviarMensajeRef.current = enviarMensajeAIDA;
  sesionActivaRef.current = mensajes.length > 1 || carrito.length > 0;
  retirarClienteRef.current = retirarCliente;
  camaraActivaRef.current = camaraActiva;

  const toggleMicrofono = useCallback(() => {
    const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SpeechRecognition) {
      toast.error('Tu navegador no soporta reconocimiento de voz (usa Chrome o Edge).');
      return;
    }

    if (microfonoDeseadoRef.current) {
      microfonoDeseadoRef.current = false;
      clearTimeout(silenceTimerRef.current);
      if (recognitionRef.current) {
        recognitionRef.current.onend = null;
        recognitionRef.current.abort();
      }
      setEscuchando(false);
      return;
    }

    microfonoDeseadoRef.current = true;
    iniciarReconocimiento();
  }, [iniciarReconocimiento]);

  const dispararSaludo = useCallback((manual = false) => {
    const ahora = Date.now();
    if (!manual && (yaSaludoRef.current || sesionActivaRef.current || ahora - ultimoSaludoRef.current < 15000)) {
      return;
    }
    yaSaludoRef.current = true;
    ultimoSaludoRef.current = ahora;
    ultimaInteraccionRef.current = ahora;
    ultimaPresenciaVistaRef.current = ahora;
    // Sortear UNA sola voz fija (hombre o mujer) para toda la visita de este cliente
    const nuevaVoz = sortearVozGemini(modoGeneroVoz);
    vozSesionRef.current = nuevaVoz;
    setVozGeminiSesion(nuevaVoz);

    const reciente = leerPedidoReciente();
    setPedidoAnterior(reciente);

    let saludo = `¡Hola! Bienvenido a ${inquilino?.nombre_empresa || 'la tienda'}. ¿Qué andas buscando hoy?`;
    if (reciente) {
      const resumen = reciente.carrito.map(i => `${i.cantidad} ${i.nombre_producto}`).join(', ');
      saludo = `¡Hola! Bienvenido de vuelta. Hace ${reciente.minutos} min quedó pendiente un pedido de ${resumen}. ¿Quieres retomarlo o hacemos uno nuevo?`;
    }

    setEtapaAida('ATENCION');
    setMensajes([{ role: 'assistant', content: saludo }]);
    hablar(saludo, nuevaVoz);
    toast.success('Cliente detectado en mostrador');
  }, [inquilino?.nombre_empresa, hablar]);

  // Activar micrófono automáticamente al entrar (sin abrir stream paralelo que reste sensibilidad en Windows)
  useEffect(() => {
    if (microfonoDeseadoRef.current) {
      iniciarReconocimiento();
    }
    return () => {
      clearTimeout(silenceTimerRef.current);
      if (recognitionRef.current) {
        recognitionRef.current.onend = null;
        try { recognitionRef.current.abort(); } catch { /* ignore */ }
      }
    };
  }, [iniciarReconocimiento]);

  // Cámara activa en segundo plano
  useEffect(() => {
    if (!camaraActiva) {
      if (videoRef.current?.srcObject) {
        videoRef.current.srcObject.getTracks().forEach(t => t.stop());
        videoRef.current.srcObject = null;
      }
      setPersonaDetectada(false);
      return;
    }

    let cancelado = false;
    navigator.mediaDevices.getUserMedia({ video: { facingMode: 'user', width: 640, height: 480 } })
      .then(stream => {
        if (cancelado) {
          stream.getTracks().forEach(t => t.stop());
          return;
        }
        setErrorCamara('');
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
        }
      })
      .catch(err => {
        setErrorCamara(`Cámara en espera sin permiso: ${err.message}`);
        setCamaraActiva(false);
      });

    return () => {
      cancelado = true;
    };
  }, [camaraActiva]);

  // Detector continuo de llegadas y retiro automático de cliente
  useEffect(() => {
    if (!camaraActiva) return;
    const detectorNativo = 'FaceDetector' in window ? new window.FaceDetector({ fastMode: true, maxDetectedFaces: 3 }) : null;

    const timer = setInterval(async () => {
      const video = videoRef.current;
      const canvas = canvasRef.current;
      if (!video || !canvas || video.readyState < 2) return;

      let hayRostroCercano = false;

      if (detectorNativo) {
        try {
          const faces = await detectorNativo.detect(video);
          hayRostroCercano = faces.some(f => (f.boundingBox.width / video.videoWidth) * 100 >= umbralProximidad);
        } catch {
          // fallback
        }
      }

      if (!detectorNativo) {
        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        const w = 80;
        const h = 60;
        canvas.width = w;
        canvas.height = h;
        ctx.drawImage(video, 0, 0, w, h);
        const frame = ctx.getImageData(20, 10, 40, 40).data;

        if (prevFrameRef.current) {
          let diffCount = 0;
          const totalPixels = frame.length / 4;
          for (let i = 0; i < frame.length; i += 4) {
            const delta = Math.abs(frame[i] - prevFrameRef.current[i])
              + Math.abs(frame[i + 1] - prevFrameRef.current[i + 1])
              + Math.abs(frame[i + 2] - prevFrameRef.current[i + 2]);
            if (delta > 45) diffCount++;
          }
          hayRostroCercano = (diffCount / totalPixels) * 100 >= umbralProximidad;
        }
        prevFrameRef.current = new Uint8ClampedArray(frame);
      }

      setPersonaDetectada(hayRostroCercano);

      if (hayRostroCercano) {
        ultimaPresenciaVistaRef.current = Date.now();
        ausenciaDesdeRef.current = null;
        if (!presenciaDesdeRef.current) {
          presenciaDesdeRef.current = Date.now();
        } else if (Date.now() - presenciaDesdeRef.current >= 1200) {
          dispararSaludo(false);
          presenciaDesdeRef.current = null;
        }
      } else {
        presenciaDesdeRef.current = null;
        if (yaSaludoRef.current || sesionActivaRef.current) {
          if (!ausenciaDesdeRef.current) {
            ausenciaDesdeRef.current = Date.now();
          } else {
            const sinMovimiento = Date.now() - ausenciaDesdeRef.current >= segundosRetiro * 1000;
            const sinInteraccion = Date.now() - ultimaInteraccionRef.current >= segundosRetiro * 1000;
            if (sinMovimiento && sinInteraccion) {
              retirarClienteRef.current?.(true);
            }
          }
        }
      }
    }, 400);

    return () => clearInterval(timer);
  }, [camaraActiva, umbralProximidad, segundosRetiro, dispararSaludo]);

  const agregarAlCarrito = (prod) => {
    ultimaInteraccionRef.current = Date.now();
    setCarrito(prev => {
      const existe = prev.find(i => i.id === prod.id);
      if (existe) {
        return prev.map(i => i.id === prod.id ? { ...i, cantidad: i.cantidad + 1 } : i);
      }
      return [...prev, { ...prod, cantidad: 1 }];
    });
    setEtapaAida('DESEO');
    toast.success(`Agregado: ${prod.nombre_producto}`);
  };

  const cambiarCantidad = (id, delta) => {
    ultimaInteraccionRef.current = Date.now();
    setCarrito(prev => prev
      .map(i => i.id === id ? { ...i, cantidad: i.cantidad + delta } : i)
      .filter(i => i.cantidad > 0));
  };

  const totalUSD = carrito.reduce((acc, i) => acc + Number(i.precio_venta_usd) * i.cantidad, 0);
  const igtfUSD = metodoPago === 'Divisas' ? totalUSD * 0.03 : 0;
  const totalFinalUSD = totalUSD + igtfUSD;
  const totalVES = totalFinalUSD * tasaBCV;

  const buscarORegistrarCliente = async (e) => {
    e.preventDefault();
    if (!rifCliente.trim()) return;
    try {
      const existente = await api.contribuyentes.buscarPorRif(rifCliente.trim());
      if (existente) {
        setClienteActual(existente);
        setNombreCliente(existente.razon_social);
        setTelefonoCliente(existente.telefono || '');
        setEmailCliente(existente.email || '');
        toast.success(`Cliente encontrado: ${existente.razon_social}`);
        return;
      }
      if (!nombreCliente.trim()) {
        toast('Cliente nuevo: escribe el nombre para registrarlo.', { icon: '📝' });
        return;
      }
      const nuevo = await api.contribuyentes.crear({
        rif: rifCliente.trim().toUpperCase(),
        razon_social: nombreCliente.trim(),
        telefono: telefonoCliente.trim() || null,
        email: emailCliente.trim() || null,
        es_cliente: true,
      });
      setClienteActual(nuevo);
      toast.success(`Cliente registrado: ${nuevo.razon_social}`);
    } catch (err) {
      toast.error(err.message);
    }
  };

  return (
    <div className="space-y-6 animate-fadeIn">
      {/* Encabezado */}
      <div className="flex flex-wrap items-center justify-between gap-4 bg-slate-900 text-white p-6 rounded-3xl shadow-xl">
        <div>
          <span className="text-[10px] font-black uppercase tracking-[0.2em] text-sky-400">
            Mostrador Inteligente · Vigilancia Activa
          </span>
          <h1 className="text-2xl font-black tracking-tight mt-1">
            Quiosco Comercial AIDA
          </h1>
          <p className="text-xs text-slate-400 mt-1">
            Tasa BCV: <span className="text-emerald-400 font-bold">Bs. {tasaBCV.toFixed(2)} / USD</span>
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            onClick={() => setCamaraActiva(v => !v)}
            className={`px-3.5 py-2 rounded-xl text-xs font-bold transition-all ${
              camaraActiva ? 'bg-emerald-600 hover:bg-emerald-500 text-white' : 'bg-slate-700 hover:bg-slate-600 text-white'
            }`}
          >
            {camaraActiva ? '🟢 Cámara Activa' : '📷 Activar Cámara'}
          </button>
          <button
            onClick={toggleMicrofono}
            className={`px-3.5 py-2 rounded-xl text-xs font-bold transition-all ${
              escuchando ? 'bg-amber-500 text-slate-950 animate-pulse' : 'bg-slate-800 hover:bg-slate-700 text-white'
            }`}
          >
            {escuchando ? '🎙️ Escuchando...' : '🎤 Hablar'}
          </button>
          <button
            onClick={() => setVozActiva(v => !v)}
            className="px-3 py-2 rounded-xl text-xs font-bold bg-slate-800 hover:bg-slate-700 text-slate-200"
          >
            {vozActiva ? '🔊 Voz ON' : '🔇 Voz OFF'}
          </button>
          <select
            value={modoGeneroVoz}
            onChange={e => {
              const nuevoModo = e.target.value;
              setModoGeneroVoz(nuevoModo);
              const v = sortearVozGemini(nuevoModo);
              vozSesionRef.current = v;
              setVozGeminiSesion(v);
            }}
            className="px-2.5 py-2 rounded-xl text-[11px] font-bold bg-slate-800 text-slate-200 border border-slate-700"
            title={`Voz actual: ${vozGeminiSesion}`}
          >
            <option value="aleatorio">🎲 Voz H/M ({vozGeminiSesion})</option>
            <option value="mujer">👩 Voz Mujer ({VOCES_GEMINI.mujer.includes(vozGeminiSesion) ? vozGeminiSesion : 'Auto'})</option>
            <option value="hombre">👨 Voz Hombre ({VOCES_GEMINI.hombre.includes(vozGeminiSesion) ? vozGeminiSesion : 'Auto'})</option>
          </select>
          <button
            onClick={() => dispararSaludo(true)}
            className="px-3 py-2 rounded-xl text-xs font-bold bg-sky-600 hover:bg-sky-500 text-white"
          >
            👋 Llegó Cliente
          </button>
          <button
            onClick={() => retirarCliente(false)}
            className="px-3 py-2 rounded-xl text-xs font-bold bg-rose-600 hover:bg-rose-500 text-white"
          >
            🚪 Se Retiró
          </button>
        </div>
      </div>

      {/* Aviso de pedido pendiente (<30 min) */}
      {pedidoAnterior && carrito.length === 0 && (
        <div className="bg-amber-50 border border-amber-200 rounded-2xl p-4 flex flex-wrap items-center justify-between gap-3">
          <div className="text-xs text-amber-900">
            <span className="font-black uppercase tracking-wider text-amber-700">Pedido reciente (hace {pedidoAnterior.minutos} min): </span>
            {pedidoAnterior.carrito.map(i => `${i.cantidad}x ${i.nombre_producto}`).join(', ')}
          </div>
          <div className="flex gap-2">
            <button
              onClick={retomarPedidoAnterior}
              className="px-3 py-1.5 rounded-xl bg-amber-600 hover:bg-amber-500 text-white text-xs font-bold"
            >
              Conservar pedido
            </button>
            <button
              onClick={descartarPedidoAnterior}
              className="px-3 py-1.5 rounded-xl bg-white border border-amber-300 text-amber-800 text-xs font-bold"
            >
              Crear nuevo
            </button>
          </div>
        </div>
      )}

      {/* Confirmación de factura emitida */}
      {ultimaFactura && (
        <div className="bg-emerald-50 border border-emerald-200 rounded-2xl p-4 flex flex-wrap items-center justify-between gap-3">
          <div className="text-xs text-emerald-900">
            <span className="font-black uppercase tracking-wider text-emerald-700">✅ Factura Emitida: </span>
            {ultimaFactura.numero_factura || ultimaFactura.documento?.numero_factura} · Control: {ultimaFactura.numero_control || ultimaFactura.documento?.numero_control || 'Generado'} · Total: ${Number(ultimaFactura.total_final_usd ?? ultimaFactura.venta?.total_final_usd ?? 0).toFixed(2)} (Bs. {Number(ultimaFactura.total_final_ves ?? ultimaFactura.venta?.total_final_ves ?? 0).toFixed(2)})
          </div>
          <button
            onClick={() => setUltimaFactura(null)}
            className="px-3 py-1 rounded-lg bg-emerald-600 text-white text-[11px] font-bold"
          >
            Cerrar
          </button>
        </div>
      )}

      {/* Barra AIDA */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        {ETAPAS_AIDA.map(et => {
          const activa = etapaAida === et.id;
          return (
            <div
              key={et.id}
              className={`p-3.5 rounded-2xl border transition-all ${
                activa ? 'bg-sky-600 text-white border-sky-500 shadow-lg' : 'bg-white text-slate-600 border-slate-200'
              }`}
            >
              <div className="text-[10px] font-black uppercase tracking-widest opacity-80">AIDA</div>
              <div className="text-sm font-black mt-0.5">{et.label}</div>
              <div className="text-[11px] opacity-80">{et.desc}</div>
            </div>
          );
        })}
      </div>

      {/* Cuerpo principal */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Columna Izquierda: Cámara + Catálogo */}
        <div className="lg:col-span-5 space-y-6">
          <div className="bg-white rounded-3xl p-5 shadow-sm border border-slate-200 space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="text-xs font-black uppercase tracking-widest text-slate-500">
                Visión en Segundo Plano
              </h2>
              <span className={`px-2.5 py-1 rounded-full text-[10px] font-black uppercase ${
                personaDetectada ? 'bg-emerald-100 text-emerald-700' : 'bg-slate-100 text-slate-500'
              }`}>
                {personaDetectada ? 'Cliente en Mostrador' : 'En Espera'}
              </span>
            </div>

            <div className="relative bg-slate-900 rounded-2xl overflow-hidden aspect-video flex items-center justify-center">
              <video
                ref={videoRef}
                autoPlay
                playsInline
                muted
                className={`w-full h-full object-cover ${camaraActiva ? 'block' : 'hidden'}`}
              />
              <canvas ref={canvasRef} className="hidden" />
              {!camaraActiva && (
                <div className="text-center p-6 text-slate-400">
                  <p className="text-3xl mb-2">📷</p>
                  <p className="text-xs font-bold">Cámara pausada</p>
                </div>
              )}
            </div>

            {errorCamara && <p className="text-xs text-rose-600 font-semibold">{errorCamara}</p>}

            <div className="grid grid-cols-2 gap-2">
              <button
                onClick={() => escanearMuestra()}
                disabled={!camaraActiva || analizandoImagen}
                className="py-2 rounded-xl bg-sky-600 hover:bg-sky-500 text-white text-xs font-bold disabled:opacity-40"
              >
                {analizandoImagen ? 'Analizando...' : '🔍 Escanear Muestra'}
              </button>
              <button
                onClick={() => validarCapturePago()}
                disabled={!camaraActiva || analizandoImagen}
                className="py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-bold disabled:opacity-40"
              >
                📲 Validar Capture
              </button>
            </div>

            <div className="flex items-center justify-between text-[11px] text-slate-500">
              <span>¿Comprobante en archivo?</span>
              <input
                ref={fileCaptureRef}
                type="file"
                accept="image/*"
                className="hidden"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (!file) return;
                  const reader = new FileReader();
                  reader.onload = () => validarCapturePago(String(reader.result));
                  reader.readAsDataURL(file);
                  e.target.value = '';
                }}
              />
              <button
                onClick={() => fileCaptureRef.current?.click()}
                className="underline font-bold text-indigo-600 hover:text-indigo-500"
              >
                Subir foto de capture
              </button>
            </div>

            {resultadoCapture?.datos && (
              <div className={`p-3 rounded-2xl border text-xs ${
                resultadoCapture.verificado_banco
                  ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                  : 'bg-amber-50 border-amber-200 text-amber-900'
              }`}>
                <div className="font-black uppercase text-[10px] tracking-wider">
                  {resultadoCapture.verificado_banco ? '✅ Conciliado en Banco' : '⏳ Leído · Pendiente Conciliación'}
                </div>
                <div className="mt-1">
                  {resultadoCapture.datos.banco || 'Banco'} · Ref: <strong>{resultadoCapture.datos.referencia || 'N/A'}</strong> · {resultadoCapture.datos.moneda} {resultadoCapture.datos.monto}
                </div>
              </div>
            )}

            <div className="grid grid-cols-2 gap-3 text-xs">
              <label className="block">
                <span className="text-[10px] font-black uppercase tracking-wider text-slate-500">
                  Sensibilidad ({umbralProximidad}%)
                </span>
                <input
                  type="range"
                  min="5"
                  max="40"
                  value={umbralProximidad}
                  onChange={e => setUmbralProximidad(Number(e.target.value))}
                  className="w-full mt-1"
                />
              </label>
              <label className="block">
                <span className="text-[10px] font-black uppercase tracking-wider text-slate-500">
                  Auto-retiro ({segundosRetiro}s)
                </span>
                <input
                  type="range"
                  min="10"
                  max="60"
                  value={segundosRetiro}
                  onChange={e => setSegundosRetiro(Number(e.target.value))}
                  className="w-full mt-1"
                />
              </label>
            </div>
          </div>

          <div className="bg-white rounded-3xl p-5 shadow-sm border border-slate-200 space-y-3">
            <h2 className="text-xs font-black uppercase tracking-widest text-slate-500">
              Productos en Inventario
            </h2>
            {productosSugeridos.length === 0 ? (
              <p className="text-xs text-slate-400">
                Cuando el cliente pregunte por un producto aparecerán aquí los precios reales y el stock.
              </p>
            ) : (
              <div className="space-y-2 max-h-72 overflow-y-auto pr-1">
                {productosSugeridos.map(p => (
                  <div
                    key={p.id}
                    className="flex items-center justify-between gap-3 p-3 rounded-2xl bg-slate-50 border border-slate-100"
                  >
                    <div className="min-w-0">
                      <p className="text-xs font-bold text-slate-800 truncate">{p.nombre_producto}</p>
                      <p className="text-[11px] text-slate-500">
                        ${Number(p.precio_venta_usd).toFixed(2)} · Bs. {(Number(p.precio_venta_usd) * tasaBCV).toFixed(2)} · Stock: {Number(p.stock_actual)}
                      </p>
                    </div>
                    <button
                      onClick={() => agregarAlCarrito(p)}
                      className="shrink-0 px-3 py-1.5 rounded-xl bg-sky-600 hover:bg-sky-500 text-white text-[11px] font-bold"
                    >
                      + Pedido
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* Columna Derecha: Chat + Pedido + Facturación Directa */}
        <div className="lg:col-span-7 space-y-6">
          <div className="bg-white rounded-3xl p-5 shadow-sm border border-slate-200 flex flex-col h-[360px]">
            <div className="flex items-center justify-between pb-3 border-b border-slate-100">
              <h2 className="text-xs font-black uppercase tracking-widest text-slate-500">
                Conversación Natural
              </h2>
              {transcripcionParcial && (
                <span className="text-[11px] text-amber-600 font-semibold truncate max-w-xs">
                  🎙️ {transcripcionParcial}
                </span>
              )}
            </div>

            <div className="flex-1 overflow-y-auto py-4 space-y-3">
              {mensajes.map((m, idx) => (
                <div key={idx} className={`flex ${m.role === 'user' ? 'justify-end' : 'justify-start'}`}>
                  <div
                    className={`max-w-[82%] px-4 py-2.5 rounded-2xl text-xs leading-relaxed ${
                      m.role === 'user'
                        ? 'bg-slate-900 text-white rounded-br-sm'
                        : 'bg-sky-50 text-slate-800 border border-sky-100 rounded-bl-sm'
                    }`}
                  >
                    {m.content}
                  </div>
                </div>
              ))}
              {enviando && <div className="text-xs text-slate-400 italic">Revisando inventario...</div>}
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                enviarMensajeAIDA(inputTexto);
              }}
              className="flex gap-2 pt-3 border-t border-slate-100"
            >
              <input
                type="text"
                value={inputTexto}
                onChange={e => setInputTexto(e.target.value)}
                placeholder="Escribe o habla con el vendedor..."
                className="flex-1 px-4 py-2.5 rounded-xl bg-slate-50 border border-slate-200 text-xs focus:outline-none focus:ring-2 focus:ring-sky-500"
              />
              <button
                type="submit"
                disabled={enviando}
                className="px-5 py-2.5 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold disabled:opacity-50"
              >
                Enviar
              </button>
            </form>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            {/* Carrito y Facturación Directa */}
            <div className="bg-white rounded-3xl p-5 shadow-sm border border-slate-200 space-y-3">
              <div className="flex items-center justify-between">
                <h2 className="text-xs font-black uppercase tracking-widest text-slate-500">
                  Pedido Actual
                </h2>
                <span className="text-xs font-black text-emerald-600">
                  ${totalFinalUSD.toFixed(2)} / Bs. {totalVES.toFixed(2)}
                </span>
              </div>

              {carrito.length === 0 ? (
                <p className="text-xs text-slate-400">Carrito vacío.</p>
              ) : (
                <div className="space-y-2 max-h-40 overflow-y-auto">
                  {carrito.map(item => (
                    <div key={item.id} className="flex items-center justify-between text-xs bg-slate-50 p-2.5 rounded-xl">
                      <span className="font-semibold text-slate-700 truncate pr-2">{item.nombre_producto}</span>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <button onClick={() => cambiarCantidad(item.id, -1)} className="w-6 h-6 rounded-lg bg-slate-200 font-bold">-</button>
                        <span className="w-5 text-center font-bold">{item.cantidad}</span>
                        <button onClick={() => cambiarCantidad(item.id, 1)} className="w-6 h-6 rounded-lg bg-slate-200 font-bold">+</button>
                      </div>
                    </div>
                  ))}
                </div>
              )}

              <div className="space-y-2 pt-2 border-t border-slate-100">
                <select
                  value={metodoPago}
                  onChange={e => setMetodoPago(e.target.value)}
                  className="w-full px-3 py-2 rounded-xl bg-slate-50 border border-slate-200 text-xs font-semibold"
                >
                  {METODOS_PAGO.map(m => (
                    <option key={m} value={m}>
                      {m === 'Divisas' ? 'Divisas (+3% IGTF)' : m}
                    </option>
                  ))}
                </select>
                <button
                  onClick={() => emitirFacturaDirecta()}
                  disabled={carrito.length === 0 || facturando}
                  className="w-full py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold disabled:opacity-40"
                >
                  {facturando ? 'Emitiendo factura...' : '🧾 Emitir Factura Fiscal'}
                </button>
              </div>
            </div>

            {/* Datos de Facturación */}
            <form onSubmit={buscarORegistrarCliente} className="bg-white rounded-3xl p-5 shadow-sm border border-slate-200 space-y-2.5">
              <h2 className="text-xs font-black uppercase tracking-widest text-slate-500">
                Datos de Facturación
              </h2>
              <input
                type="text"
                value={rifCliente}
                onChange={e => setRifCliente(e.target.value)}
                placeholder="RIF / Cédula (ej. V-12345678)"
                className="w-full px-3 py-2 rounded-xl bg-slate-50 border border-slate-200 text-xs"
              />
              <input
                type="text"
                value={nombreCliente}
                onChange={e => setNombreCliente(e.target.value)}
                placeholder="Nombre / Razón Social"
                className="w-full px-3 py-2 rounded-xl bg-slate-50 border border-slate-200 text-xs"
              />
              <div className="grid grid-cols-2 gap-2">
                <input
                  type="text"
                  value={telefonoCliente}
                  onChange={e => setTelefonoCliente(e.target.value)}
                  placeholder="WhatsApp / Tel."
                  className="w-full px-3 py-2 rounded-xl bg-slate-50 border border-slate-200 text-xs"
                />
                <input
                  type="email"
                  value={emailCliente}
                  onChange={e => setEmailCliente(e.target.value)}
                  placeholder="Correo"
                  className="w-full px-3 py-2 rounded-xl bg-slate-50 border border-slate-200 text-xs"
                />
              </div>
              <button
                type="submit"
                className="w-full py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold"
              >
                {clienteActual ? `✓ ${clienteActual.razon_social}` : 'Buscar / Registrar Cliente'}
              </button>
            </form>
          </div>
        </div>
      </div>
    </div>
  );
}
