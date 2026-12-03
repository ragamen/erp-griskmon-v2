import { useState, useEffect, useRef, useCallback } from 'react';
import toast from 'react-hot-toast';
import { QRCodeSVG } from 'qrcode.react';
import { socket, unirseTenantGlobal } from '../socket';
import { GeminiLiveAudioClient } from '../utils/geminiLiveAudio';
import HolographicFace from '../components/HolographicFace';

const BADGE_COCINA = {
  Pendiente: { label: '⏳ En cola', cls: 'bg-slate-800 text-slate-300 border-slate-700' },
  'En Preparacion': { label: '🔥 Cocinando', cls: 'bg-amber-500/20 text-amber-300 border-amber-400/30 animate-pulse' },
  Listo: { label: '🛎️ Listo', cls: 'bg-emerald-500/20 text-emerald-300 border-emerald-400/30' },
  Entregado: { label: '✓ Servido', cls: 'bg-sky-500/20 text-sky-300 border-sky-400/30' },
};

const SERVICIO_MESA_RAPIDO = [
  { id: 'Hielo', icono: '🧊', label: 'Hielo' },
  { id: 'Cubiertos', icono: '🍴', label: 'Cubiertos' },
  { id: 'Servilletas', icono: '🧻', label: 'Servilletas' },
  { id: 'Salsas', icono: '🌶️', label: 'Salsas' },
  { id: 'Agua', icono: '💧', label: 'Agua' },
  { id: 'Llamar Mesonero', icono: '🛎️', label: 'Mesonero' },
];

const EXTRAS_COMIDA_DEFAULT = [
  { nombre: 'Extra queso fundido', precio_usd: 1.0 },
  { nombre: 'Tocineta crocante', precio_usd: 1.5 },
  { nombre: 'Salsa especial de la casa', precio_usd: 0.5 },
  { nombre: 'Sin cebolla', precio_usd: 0 },
  { nombre: 'Salsas aparte', precio_usd: 0 },
];

const EXTRAS_BEBIDA_DEFAULT = [
  { nombre: 'Sin hielo', precio_usd: 0 },
  { nombre: 'Extra hielo y limón', precio_usd: 0 },
  { nombre: 'Tamaño grande', precio_usd: 1.0 },
];

function emojiCategoriaPlato(cat = '', prod = {}) {
  if (prod?.atributos_rubro?.emoji) return prod.atributos_rubro.emoji;
  const c = String(cat || prod?.nombre_producto || '').toLowerCase();
  if (/hamburg|burger/.test(c)) return '🍔';
  if (/pizz/.test(c)) return '🍕';
  if (/parrill|carne|churrasc|pollo|lomo/.test(c)) return '🥩';
  if (/bebid|jugo|refresc|cervez|coctel|caf|agua/.test(c)) return '🥤';
  if (/postre|tort|helad|dulc/.test(c)) return '🍰';
  if (/entrad|teque|empanad|ensalad/.test(c)) return '🥗';
  if (/pasta|risott/.test(c)) return '🍝';
  if (/sushi|marisc|pesc/.test(c)) return '🍣';
  return '🍽️';
}

function extrasParaPlato(prod) {
  const custom = prod?.atributos_rubro?.extras;
  if (Array.isArray(custom) && custom.length > 0) return custom;
  const txt = `${prod?.categoria || ''} ${prod?.nombre_producto || ''}`.toLowerCase();
  if (/bebid|jugo|refresc|cervez|coctel|caf|agua|limonada/.test(txt)) {
    return EXTRAS_BEBIDA_DEFAULT;
  }
  return EXTRAS_COMIDA_DEFAULT;
}

export default function AgenteMovil() {
  const params = new URLSearchParams(window.location.search);
  const rifParam = params.get('rif') || '';
  const puestoId = params.get('puesto') || '';
  const tokenParam = params.get('t') || '';
  const pinParam = params.get('pin') || '';
  const modoParam = params.get('modo') || '';
  const mesaParam = params.get('mesa') || '';
  const habitacionParam = params.get('habitacion') || '';

  const [cargando, setCargando] = useState(true);
  const [errorInit, setErrorInit] = useState('');
  const [config, setConfig] = useState(null);
  const [comandaMesa, setComandaMesa] = useState(null);
  const [tab, setTab] = useState('agente'); // 'agente' | 'carta' | 'cuenta'

  // Seguridad de sesión de mesa (PIN / Token rotativo)
  const [mesaToken, setMesaToken] = useState(tokenParam);
  const [mesaAutorizada, setMesaAutorizada] = useState(false);
  const [mesaExpirada, setMesaExpirada] = useState(false);
  const [pinInput, setPinInput] = useState(pinParam);
  const [validandoPin, setValidandoPin] = useState(false);
  const [mostrarDesbloqueoPin, setMostrarDesbloqueoPin] = useState(false);

  // Delivery / Retiro en Local pre-pagado
  const [tipoEntrega, setTipoEntrega] = useState('Delivery');
  const [deliveryNombre, setDeliveryNombre] = useState('');
  const [deliveryTelefono, setDeliveryTelefono] = useState('');
  const [deliveryDireccion, setDeliveryDireccion] = useState('');
  const [deliveryOrdenActiva, setDeliveryOrdenActiva] = useState(null);
  const fileDeliveryRef = useRef(null);

  // Voz Live sin cámara
  const liveClientRef = useRef(null);
  const [liveConectado, setLiveConectado] = useState(false);
  const [vozActiva, setVozActiva] = useState(false);
  const [generoVoz, setGeneroVoz] = useState('hombre');
  const [micNivel, setMicNivel] = useState(0);
  const [botNivel, setBotNivel] = useState(0);
  const [micDetectandoVoz, setMicDetectandoVoz] = useState(false);
  const [faseTool, setFaseTool] = useState('');

  // Chat y carta delivery
  const [mensajes, setMensajes] = useState([]);
  const [textoInput, setTextoInput] = useState('');
  const [enviandoTexto, setEnviandoTexto] = useState(false);
  const [busqueda, setBusqueda] = useState('');
  const [categoria, setCategoria] = useState('Todas');
  const [carrito, setCarrito] = useState([]);
  const [notasPorId, setNotasPorId] = useState({});
  const [enviandoPedido, setEnviandoPedido] = useState(false);
  const [ultimoPedidoDirecto, setUltimoPedidoDirecto] = useState(null);

  // Modal de personalización de plato (Restaurante estilo App Delivery)
  const [platoEditando, setPlatoEditando] = useState(null);
  const [extrasElegidos, setExtrasElegidos] = useState([]);
  const [notaPlatoModal, setNotaPlatoModal] = useState('');
  const [cantidadPlatoModal, setCantidadPlatoModal] = useState(1);

  // Agregados al servicio de mesa y propina/servicio opcional
  const [enviandoServicio, setEnviandoServicio] = useState('');
  const [servicioPct, setServicioPct] = useState(0);

  // Pago Móvil / Capture
  const [validandoCapture, setValidandoCapture] = useState(false);
  const [resultadoPago, setResultadoPago] = useState(null);
  const fileCaptureRef = useRef(null);

  const marcarSesionMesaExpirada = useCallback((aviso = null) => {
    setMesaAutorizada(false);
    setMesaExpirada(true);
    setComandaMesa(null);
    if (aviso) toast.error(aviso);
  }, []);

  const cargarMesa = useCallback(async (tokenOverride = null) => {
    const tok = tokenOverride ?? mesaToken;
    if (!rifParam || !puestoId || !mesaAutorizada) return;
    try {
      const q = new URLSearchParams();
      if (tok) q.set('t', tok);
      if (pinInput) q.set('pin', pinInput);
      const res = await fetch(`/api/public/agente/${encodeURIComponent(rifParam)}/mesa/${encodeURIComponent(puestoId)}?${q.toString()}`);
      if (res.status === 403) {
        marcarSesionMesaExpirada('Esta mesa fue cerrada. Ahora puedes pedir por Delivery o Retiro en Local.');
        return;
      }
      if (res.ok) {
        const data = await res.json();
        setComandaMesa(data.comandaActiva || null);
      }
    } catch {
      // Silencioso en polling
    }
  }, [rifParam, puestoId, mesaAutorizada, mesaToken, pinInput, marcarSesionMesaExpirada]);

  const cargarDeliveryTracker = useCallback(async (comandaId) => {
    if (!rifParam || !comandaId) return;
    try {
      const res = await fetch(`/api/public/agente/${encodeURIComponent(rifParam)}/delivery/${encodeURIComponent(comandaId)}`);
      if (res.ok) {
        const data = await res.json();
        if (data.comanda) setDeliveryOrdenActiva(data.comanda);
      }
    } catch {
      // Silencioso en polling
    }
  }, [rifParam]);

  const cargarConfig = useCallback(async () => {
    if (!rifParam) {
      setErrorInit('Falta el código de empresa en el enlace QR.');
      setCargando(false);
      return;
    }
    try {
      setCargando(true);
      const q = new URLSearchParams();
      if (puestoId && modoParam !== 'delivery') q.set('puesto', puestoId);
      if (tokenParam) q.set('t', tokenParam);
      if (pinParam) q.set('pin', pinParam);
      if (habitacionParam) q.set('habitacion', habitacionParam);
      const res = await fetch(`/api/public/agente/${encodeURIComponent(rifParam)}/config?${q.toString()}`);
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'No se pudo cargar el agente móvil.');
      setConfig(data);
      setMesaAutorizada(Boolean(data.mesaAutorizada));
      setMesaExpirada(Boolean(data.mesaExpirada));
      setComandaMesa(data.comandaActiva || null);
      if (data.esRestaurante || data.rubro === 'restaurante') {
        setTab('carta');
      }
      unirseTenantGlobal(rifParam);
    } catch (err) {
      setErrorInit(err.message);
    } finally {
      setCargando(false);
    }
  }, [rifParam, puestoId, tokenParam, pinParam, modoParam, habitacionParam]);

  useEffect(() => {
    cargarConfig();
  }, [cargarConfig]);

  const detenerVoz = useCallback(() => {
    socket.emit('quiosco:live:stop');
    if (liveClientRef.current) {
      liveClientRef.current.stopAll();
      liveClientRef.current = null;
    }
    setVozActiva(false);
    setLiveConectado(false);
    setMicNivel(0);
    setBotNivel(0);
    setMicDetectandoVoz(false);
    setFaseTool('');
  }, []);

  useEffect(() => () => detenerVoz(), [detenerVoz]);

  useEffect(() => {
    const onReady = () => {
      setLiveConectado(true);
      const mesaTxt = mesaAutorizada && config?.puesto
        ? `${config.puesto.tipo} ${config.puesto.numero}`
        : '';
      socket.emit('quiosco:live:text', {
        text: mesaTxt
          ? `Acabo de conectarme desde mi teléfono en ${mesaTxt}. Salúdanos breve y amablemente.`
          : habitacionParam
          ? `Acabo de escanear el QR desde la habitación ${habitacionParam}. Salúdame breve.`
          : 'Acabo de escanear el código QR desde mi teléfono. Salúdame breve y dime cómo me ayudas.',
      });
    };

    const onAudioOut = ({ data }) => liveClientRef.current?.playPcm24kBase64(data);
    const onInterrupted = () => liveClientRef.current?.stopPlayback();

    const onTranscript = ({ role, text }) => {
      if (!text) return;
      setMensajes(prev => {
        const ultimo = prev[prev.length - 1];
        if (ultimo && ultimo.role === role && ultimo.liveChunk) {
          return [...prev.slice(0, -1), { ...ultimo, content: `${ultimo.content}${text}` }];
        }
        return [...prev.slice(-15), { role, content: text, liveChunk: true }];
      });
    };

    const onCarrito = ({ item }) => {
      if (!item) return;
      setCarrito(prev => {
        const idx = prev.findIndex(i => i.id === item.id && !(i.extras?.length));
        if (idx >= 0) return prev.map((i, k) => (k === idx ? { ...i, cantidad: item.cantidad } : i));
        return [...prev, { ...item, nota_item: '', extras: [] }];
      });
      toast.success(`Agregado: ${item.cantidad}x ${item.nombre_producto}`);
    };

    const onStatus = ({ phase, label }) => {
      setFaseTool(phase === 'tool' ? (label || 'Procesando...') : '');
    };

    const onMesaActualizada = (data) => {
      if (puestoId && data?.id_puesto === puestoId && (data?.cerrada || data?.pinRotado)) {
        marcarSesionMesaExpirada('Sesión de mesa cerrada. Puedes continuar pidiendo para Delivery o Retiro.');
        return;
      }
      if (mesaAutorizada) cargarMesa();
      if (deliveryOrdenActiva?.id) cargarDeliveryTracker(deliveryOrdenActiva.id);
    };

    const onCocinaEvt = () => {
      if (mesaAutorizada) cargarMesa();
      if (deliveryOrdenActiva?.id) cargarDeliveryTracker(deliveryOrdenActiva.id);
    };

    const onCuentaPedida = () => {
      toast.success('Cuenta solicitada · Mesonero notificado');
      cargarMesa();
      setTab('cuenta');
    };

    const onError = ({ error }) => {
      toast.error(error || 'Error de voz');
      detenerVoz();
    };

    const onClosed = () => {
      setLiveConectado(false);
      setVozActiva(false);
    };

    socket.on('quiosco:live:ready', onReady);
    socket.on('quiosco:live:audio-out', onAudioOut);
    socket.on('quiosco:live:interrupted', onInterrupted);
    socket.on('quiosco:live:transcript', onTranscript);
    socket.on('quiosco:live:carrito', onCarrito);
    socket.on('quiosco:live:status', onStatus);
    socket.on('quiosco:live:mesa_actualizada', onMesaActualizada);
    socket.on('quiosco:live:cuenta_pedida', onCuentaPedida);
    socket.on('quiosco:live:error', onError);
    socket.on('quiosco:live:closed', onClosed);
    socket.on('mesa_actualizada', onMesaActualizada);
    socket.on('cambio_estado_cocina', onCocinaEvt);

    return () => {
      socket.off('quiosco:live:ready', onReady);
      socket.off('quiosco:live:audio-out', onAudioOut);
      socket.off('quiosco:live:interrupted', onInterrupted);
      socket.off('quiosco:live:transcript', onTranscript);
      socket.off('quiosco:live:carrito', onCarrito);
      socket.off('quiosco:live:status', onStatus);
      socket.off('quiosco:live:mesa_actualizada', onMesaActualizada);
      socket.off('quiosco:live:cuenta_pedida', onCuentaPedida);
      socket.off('quiosco:live:error', onError);
      socket.off('quiosco:live:closed', onClosed);
      socket.off('mesa_actualizada', onMesaActualizada);
      socket.off('cambio_estado_cocina', onCocinaEvt);
    };
  }, [config?.puesto, puestoId, mesaAutorizada, deliveryOrdenActiva?.id, habitacionParam, cargarMesa, cargarDeliveryTracker, marcarSesionMesaExpirada, detenerVoz]);

  const desbloquearConPin = async (e) => {
    e.preventDefault();
    if (!pinInput.trim() || !puestoId || validandoPin) return;
    setValidandoPin(true);
    try {
      const res = await fetch(`/api/public/agente/${encodeURIComponent(rifParam)}/validar-pin-mesa`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id_puesto: puestoId, pin: pinInput.trim() }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'PIN inválido');
      setMesaToken(data.mesa_token);
      setMesaAutorizada(true);
      setMesaExpirada(false);
      setMostrarDesbloqueoPin(false);
      setComandaMesa(data.comandaActiva || null);
      setConfig(prev => prev ? { ...prev, puesto: data.puesto, mesaAutorizada: true, modoAcceso: 'mesa' } : prev);
      toast.success(`🔓 Conectado a ${data.puesto.tipo} ${data.puesto.numero}`);
    } catch (err) {
      toast.error(err.message);
    } finally {
      setValidandoPin(false);
    }
  };

  const iniciarVozMovil = async () => {
    if (vozActiva) {
      detenerVoz();
      return;
    }
    detenerVoz();
    setVozActiva(true);

    const client = new GeminiLiveAudioClient({
      gain: 1.8,
      noiseGateThreshold: 0.014,
      onLevel: (nivel, hablando) => {
        setMicNivel(nivel);
        setMicDetectandoVoz(hablando);
      },
      onBotLevel: (nivel) => setBotNivel(nivel),
      onAudioChunk: (base64) => socket.emit('quiosco:live:audio', { data: base64 }),
    });

    try {
      await client.startMic();
      liveClientRef.current = client;
      const mesaValida = Boolean(config?.esRestaurante && puestoId && mesaAutorizada);
      const mesaLabel = mesaValida && config?.puesto
        ? `${config.puesto.tipo} ${config.puesto.numero}`
        : null;
      socket.emit('quiosco:live:start', {
        rif: rifParam,
        genero: generoVoz,
        modoMovil: true,
        puestoId: mesaValida ? puestoId : null,
        mesaLabel,
        mesaToken: mesaValida ? mesaToken : null,
        mesaPin: mesaValida ? pinInput : null,
        habitacion: habitacionParam || null,
      });
    } catch (err) {
      client.stopAll();
      setVozActiva(false);
      toast.error(`Micrófono no disponible (${err.message}). Usa texto o la carta.`);
    }
  };

  const enviarMensajeTexto = async (textoDirecto = null) => {
    const limpio = String(textoDirecto ?? textoInput).trim();
    if (!limpio || enviandoTexto) return;
    if (textoDirecto === null) setTextoInput('');

    setMensajes(prev => [...prev.slice(-15), { role: 'user', content: limpio }]);

    if (liveClientRef.current && liveConectado) {
      socket.emit('quiosco:live:text', { text: limpio });
      return;
    }

    setEnviandoTexto(true);
    try {
      const mesaLabel = mesaAutorizada && config?.puesto ? `${config.puesto.tipo} ${config.puesto.numero}` : null;
      const res = await fetch(`/api/public/agente/${encodeURIComponent(rifParam)}/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mensaje: limpio,
          historial: mensajes.slice(-6),
          mesa: mesaLabel,
          habitacion: habitacionParam || null,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Error enviando mensaje');
      setMensajes(prev => [...prev.slice(-15), { role: 'assistant', content: data.respuesta }]);
    } catch (err) {
      toast.error(err.message);
    } finally {
      setEnviandoTexto(false);
    }
  };

  const abrirPersonalizacionPlato = (prod) => {
    setPlatoEditando(prod);
    setExtrasElegidos([]);
    setNotaPlatoModal('');
    setCantidadPlatoModal(1);
  };

  const toggleExtraModal = (extra) => {
    setExtrasElegidos(prev => {
      const existe = prev.some(e => e.nombre === extra.nombre);
      return existe ? prev.filter(e => e.nombre !== extra.nombre) : [...prev, extra];
    });
  };

  const confirmarPlatoPersonalizado = () => {
    if (!platoEditando) return;
    const extrasPrecio = extrasElegidos.reduce((acc, e) => acc + Number(e.precio_usd || 0), 0);
    const nota = notaPlatoModal.trim();
    const firmaExtras = extrasElegidos.map(e => e.nombre).sort().join(',');

    setCarrito(prev => {
      const idx = prev.findIndex(
        i =>
          i.id === platoEditando.id &&
          (i.nota_item || '') === nota &&
          (i.extras || []).map(e => e.nombre).sort().join(',') === firmaExtras
      );
      if (idx >= 0) {
        return prev.map((i, k) => (k === idx ? { ...i, cantidad: i.cantidad + cantidadPlatoModal } : i));
      }
      return [
        ...prev,
        {
          ...platoEditando,
          precio_venta_usd: Number(platoEditando.precio_venta_usd) + extrasPrecio,
          precio_base_usd: Number(platoEditando.precio_venta_usd),
          extras: extrasElegidos,
          nota_item: nota,
          cantidad: cantidadPlatoModal,
        },
      ];
    });
    toast.success(`+${cantidadPlatoModal} ${platoEditando.nombre_producto}`);
    setPlatoEditando(null);
  };

  const agregarAlCarrito = (prod) => {
    const nota = (notasPorId[prod.id] || '').trim();
    setCarrito(prev => {
      const idx = prev.findIndex(i => i.id === prod.id && (i.nota_item || '') === nota && !(i.extras?.length));
      if (idx >= 0) {
        return prev.map((i, k) => (k === idx ? { ...i, cantidad: i.cantidad + 1 } : i));
      }
      return [...prev, { ...prod, cantidad: 1, nota_item: nota, extras: [] }];
    });
    toast.success(`+ ${prod.nombre_producto}`);
  };

  const cambiarCantidad = (idx, delta) => {
    setCarrito(prev =>
      prev
        .map((i, k) => (k === idx ? { ...i, cantidad: i.cantidad + delta } : i))
        .filter(i => i.cantidad > 0)
    );
  };

  const enviarPedidoMesaOTienda = async () => {
    if (carrito.length === 0 || enviandoPedido) return;
    if (esRestaurante && !mesaAutorizada) {
      // En modo Delivery / fuera de mesa va directo a pagar antes de mandar a cocina
      setTab('cuenta');
      return;
    }

    setEnviandoPedido(true);
    try {
      const puestoEfectivo = esRestaurante && mesaAutorizada && puestoId ? puestoId : null;
      const res = await fetch(`/api/public/agente/${encodeURIComponent(rifParam)}/pedido`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id_puesto: puestoEfectivo,
          mesa_token: puestoEfectivo ? mesaToken : '',
          mesa_pin: puestoEfectivo ? pinInput : '',
          habitacion: habitacionParam || null,
          items: carrito.map(i => ({
            id_producto: i.id,
            cantidad: i.cantidad,
            nota_item: i.nota_item || null,
            extras: i.extras || [],
          })),
        }),
      });
      const data = await res.json();
      if (res.status === 403 && data.codigo === 'MESA_SESION_EXPIRADA') {
        marcarSesionMesaExpirada(data.error);
        setTab('cuenta');
        return;
      }
      if (!res.ok) throw new Error(data.error || 'Error enviando pedido');

      if (puestoEfectivo) {
        setComandaMesa(data.comanda);
        toast.success('🔥 ¡Pedido enviado a cocina!');
      } else {
        setUltimoPedidoDirecto(data.orden);
        toast.success('✅ Pedido enviado al mostrador');
      }
      setCarrito([]);
      setTab('cuenta');
    } catch (err) {
      toast.error(err.message);
    } finally {
      setEnviandoPedido(false);
    }
  };

  const enviarPedidoDeliveryPagado = async ({ imagenBase64 = null, demo_aprobado = false } = {}) => {
    if (carrito.length === 0) {
      toast.error('Agrega platos desde la carta primero.');
      setTab('carta');
      return;
    }
    if (!deliveryNombre.trim() || !deliveryTelefono.trim()) {
      toast.error('Ingresa tu nombre y teléfono para coordinar la entrega.');
      return;
    }
    if (tipoEntrega === 'Delivery' && !deliveryDireccion.trim()) {
      toast.error('Ingresa tu dirección exacta de entrega.');
      return;
    }

    setValidandoCapture(true);
    try {
      const res = await fetch(`/api/public/agente/${encodeURIComponent(rifParam)}/pedido-delivery`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          tipo_entrega: tipoEntrega,
          cliente_nombre: deliveryNombre.trim(),
          cliente_telefono: deliveryTelefono.trim(),
          direccion_entrega: deliveryDireccion.trim(),
          metodo_pago: 'Pago Movil',
          imagenBase64,
          demo_aprobado,
          items: carrito.map(i => ({
            id_producto: i.id,
            cantidad: i.cantidad,
            nota_item: i.nota_item || null,
            extras: i.extras || [],
          })),
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Error enviando pedido Delivery');
      setDeliveryOrdenActiva(data.comanda);
      setCarrito([]);
      toast.success(`✅ Pago validado (${data.pago?.pago_estado}) · ¡Orden enviada a Cocina!`);
    } catch (err) {
      toast.error(err.message);
    } finally {
      setValidandoCapture(false);
    }
  };

  const solicitarServicioMesa = async (item) => {
    if (!config?.esRestaurante || !mesaAutorizada || !puestoId || enviandoServicio) return;
    setEnviandoServicio(item.id);
    try {
      const res = await fetch(`/api/public/agente/${encodeURIComponent(rifParam)}/servicio-mesa`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id_puesto: puestoId,
          mesa_token: mesaToken,
          mesa_pin: pinInput,
          solicitud: item.label,
        }),
      });
      const data = await res.json();
      if (res.status === 403 && data.codigo === 'MESA_SESION_EXPIRADA') {
        marcarSesionMesaExpirada(data.error);
        return;
      }
      if (!res.ok) throw new Error(data.error || 'No se pudo enviar la solicitud');
      toast.success(`${item.icono} Mesonero avisado: ${item.label}`);
    } catch (err) {
      toast.error(err.message);
    } finally {
      setEnviandoServicio('');
    }
  };

  const pedirPosMesonero = async () => {
    if (!config?.esRestaurante || !mesaAutorizada || !puestoId) return;
    try {
      const res = await fetch(`/api/public/agente/${encodeURIComponent(rifParam)}/pedir-cuenta`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id_puesto: puestoId,
          mesa_token: mesaToken,
          mesa_pin: pinInput,
          metodo_pago: 'Punto de Venta',
        }),
      });
      const data = await res.json();
      if (res.status === 403 && data.codigo === 'MESA_SESION_EXPIRADA') {
        marcarSesionMesaExpirada(data.error);
        return;
      }
      if (!res.ok) throw new Error(data.error || 'No se pudo pedir el punto');
      toast.success('💳 ¡Listo! El mesonero va en camino con el Punto de Venta.');
      cargarMesa();
    } catch (err) {
      toast.error(err.message);
    }
  };

  const enviarCaptureMovil = async ({ imagenBase64 = null, demo_aprobado = false } = {}) => {
    setValidandoCapture(true);
    try {
      const puestoEfectivo = config?.esRestaurante && mesaAutorizada && puestoId ? puestoId : null;
      const res = await fetch(`/api/public/agente/${encodeURIComponent(rifParam)}/validar-capture`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          imagenBase64,
          demo_aprobado,
          montoEsperadoUsd: totalFinalCuentaUsd,
          montoEsperadoVes: totalFinalCuentaBs,
          id_puesto: puestoEfectivo,
          mesa_token: puestoEfectivo ? mesaToken : '',
          mesa_pin: puestoEfectivo ? pinInput : '',
          metodo_pago: 'Pago Movil',
        }),
      });
      const data = await res.json();
      if (res.status === 403 && data.codigo === 'MESA_SESION_EXPIRADA') {
        marcarSesionMesaExpirada(data.error);
        return;
      }
      if (!res.ok) throw new Error(data.error || 'Error procesando comprobante');
      setResultadoPago(data);
      toast.success(data.respuesta);
      if (puestoEfectivo) cargarMesa();
    } catch (err) {
      toast.error(err.message);
    } finally {
      setValidandoCapture(false);
    }
  };

  const onFileCapture = (e, esDelivery = false) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const reader = new FileReader();
    reader.onload = async () => {
      const raw = String(reader.result || '');
      const base64 = raw.includes(',') ? raw.split(',')[1] : raw;
      if (base64) {
        if (esDelivery) await enviarPedidoDeliveryPagado({ imagenBase64: base64 });
        else await enviarCaptureMovil({ imagenBase64: base64 });
      }
    };
    reader.readAsDataURL(file);
  };

  if (cargando) {
    return (
      <div className="min-h-screen bg-slate-950 text-sky-200 flex items-center justify-center p-6 text-xs font-black uppercase tracking-widest animate-pulse">
        Conectando Agente Digital...
      </div>
    );
  }

  if (errorInit || !config) {
    return (
      <div className="min-h-screen bg-slate-950 text-white flex items-center justify-center p-6">
        <div className="max-w-sm bg-slate-900 border border-rose-500/30 rounded-3xl p-6 text-center space-y-3">
          <p className="text-2xl">⚠️</p>
          <p className="text-sm font-bold text-rose-300">{errorInit || 'Enlace inválido'}</p>
        </div>
      </div>
    );
  }

  const esRestaurante = Boolean(config.esRestaurante || config.rubro === 'restaurante');
  const enModoMesa = esRestaurante && mesaAutorizada && Boolean(puestoId);
  const enModoDelivery = esRestaurante && !enModoMesa;
  const tasaBCV = Number(config.tasaBCV || 36.84);
  const perfil = config.perfil || {};
  const catalogo = config.catalogo || [];
  const categorias = ['Todas', ...new Set(catalogo.map(c => c.categoria))];
  const catalogoFiltrado = catalogo.filter(p => {
    const q = busqueda.toLowerCase();
    const okTxt = p.nombre_producto.toLowerCase().includes(q) || (p.descripcion_tecnica || '').toLowerCase().includes(q);
    const okCat = categoria === 'Todas' || p.categoria === categoria;
    return okTxt && okCat;
  });

  const carritoUsd = carrito.reduce((acc, i) => acc + Number(i.precio_venta_usd) * i.cantidad, 0);
  const totalUnidadesCarrito = carrito.reduce((acc, i) => acc + i.cantidad, 0);
  const mesaItems = comandaMesa?.items || [];
  const mesaSubtotalUsd = mesaItems.reduce((acc, i) => acc + Number(i.precio_unitario_usd) * Number(i.cantidad), 0);
  const servicioMontoUsd = enModoMesa ? Number(((mesaSubtotalUsd * servicioPct) / 100).toFixed(2)) : 0;
  const totalFinalCuentaUsd = enModoMesa
    ? mesaSubtotalUsd + servicioMontoUsd
    : enModoDelivery
    ? carritoUsd
    : (ultimoPedidoDirecto ? Number(ultimoPedidoDirecto.total_usd) : carritoUsd);
  const totalFinalCuentaBs = totalFinalCuentaUsd * tasaBCV;

  const cuentaPrincipal = (config.cuentasPago || []).find(c => c.moneda_codigo === 'VES') || config.cuentasPago?.[0];
  const ubicacionLabel = enModoMesa && config.puesto
    ? `${config.puesto.tipo} ${config.puesto.numero}`
    : enModoDelivery
    ? '🛵 Delivery / Retiro'
    : habitacionParam
    ? `Hab. ${habitacionParam}`
    : `${perfil.icono || '✨'} ${config.empresa.industria || perfil.nombre || 'Mostrador'}`;

  const ultimoUsuarioMsg = [...mensajes].reverse().find(m => m.role === 'user');
  const ultimoAsistenteMsg = [...mensajes].reverse().find(m => m.role === 'assistant');
  const qrPagoPayload = `PAGO MOVIL | ${config.empresa.nombre_empresa} | RIF: ${config.empresa.rif} | Banco: ${cuentaPrincipal?.banco_nombre || 'Banco de Venezuela'} | Monto: Bs. ${totalFinalCuentaBs.toFixed(2)}`;

  const modalExtrasList = platoEditando ? extrasParaPlato(platoEditando) : [];
  const modalExtrasSum = extrasElegidos.reduce((acc, e) => acc + Number(e.precio_usd || 0), 0);
  const modalTotalUsd = platoEditando
    ? (Number(platoEditando.precio_venta_usd) + modalExtrasSum) * cantidadPlatoModal
    : 0;

  return (
    <div className="h-screen w-screen bg-slate-950 text-white flex justify-center overflow-hidden">
      <div className="w-full max-w-md h-full flex flex-col justify-between bg-slate-950 relative border-x border-white/5">
        <input
          ref={fileCaptureRef}
          type="file"
          accept="image/*"
          capture="environment"
          className="hidden"
          onChange={e => onFileCapture(e, false)}
        />
        <input
          ref={fileDeliveryRef}
          type="file"
          accept="image/*"
          capture="environment"
          className="hidden"
          onChange={e => onFileCapture(e, true)}
        />

        {/* Cabecera Minimalista */}
        <header className="px-4 pt-3.5 pb-3 flex items-center justify-between border-b border-white/10 bg-slate-950/90 backdrop-blur-md shrink-0">
          <div className="min-w-0">
            <p className="text-[10px] font-black uppercase tracking-[0.2em] text-sky-300 truncate">
              {config.empresa.nombre_empresa}
            </p>
            <div className="flex items-center gap-2 mt-0.5">
              <span className={`px-2.5 py-0.5 rounded-full text-[11px] font-bold ${
                enModoDelivery ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-400/30' : 'bg-white/10 text-white'
              }`}>
                {ubicacionLabel}
              </span>
              <span className="text-[10px] font-mono text-emerald-400">BCV {tasaBCV.toFixed(2)}</span>
            </div>
          </div>

          <button
            onClick={() => setGeneroVoz(g => (g === 'hombre' ? 'mujer' : 'hombre'))}
            className="px-3 py-1.5 rounded-full bg-white/5 border border-white/10 text-[11px] font-bold text-slate-200"
          >
            {generoVoz === 'hombre' ? '👨 Voz' : '👩 Voz'}
          </button>
        </header>

        {/* Cuerpo Principal según Tab */}
        <main className="flex-1 overflow-y-auto px-4 py-4">
          {tab === 'agente' && (
            <div className="h-full flex flex-col items-center justify-between gap-4">
              <div className="flex-1 flex flex-col items-center justify-center text-center">
                <div className="scale-90">
                  <HolographicFace
                    genero={generoVoz}
                    botNivel={botNivel}
                    micNivel={micNivel}
                    micDetectandoVoz={micDetectandoVoz}
                    estado={vozActiva ? 'ATENDIENDO' : 'ESPERA'}
                    liveConectado={liveConectado}
                    faseTool={faseTool}
                    onClick={iniciarVozMovil}
                  />
                </div>

                <div className="mt-3 max-w-xs space-y-1.5">
                  {ultimoUsuarioMsg && (
                    <p className="text-xs text-slate-400 italic">&ldquo;{ultimoUsuarioMsg.content}&rdquo;</p>
                  )}
                  <p className="text-sm font-semibold text-slate-100 leading-relaxed">
                    {ultimoAsistenteMsg?.content || perfil.saludo}
                  </p>
                </div>
              </div>

              <div className="w-full space-y-3 shrink-0 pb-1">
                <div className="flex gap-1.5 overflow-x-auto pb-1">
                  {(perfil.sugerencias || []).map((sug, idx) => (
                    <button
                      key={idx}
                      onClick={() => enviarMensajeTexto(sug)}
                      className="shrink-0 px-3 py-1.5 rounded-full bg-white/5 hover:bg-white/10 border border-white/10 text-[11px] text-sky-200 font-semibold"
                    >
                      {sug}
                    </button>
                  ))}
                </div>

                <button
                  onClick={iniciarVozMovil}
                  className={`w-full py-3.5 rounded-2xl text-xs font-black uppercase tracking-wider transition shadow-lg ${
                    vozActiva
                      ? 'bg-rose-500/90 hover:bg-rose-500 text-white'
                      : 'bg-sky-500 hover:bg-sky-400 text-slate-950'
                  }`}
                >
                  {vozActiva
                    ? (liveConectado ? '🎙️ En vivo · Tocar para silenciar' : '⏳ Conectando micrófono...')
                    : '🎙️ Hablar con el Agente'}
                </button>

                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    enviarMensajeTexto();
                  }}
                  className="flex gap-2"
                >
                  <input
                    type="text"
                    value={textoInput}
                    onChange={e => setTextoInput(e.target.value)}
                    placeholder="O escribe aquí tu pedido o pregunta..."
                    className="flex-1 px-3.5 py-2.5 rounded-2xl bg-slate-900 border border-white/10 text-xs text-white placeholder-slate-500 focus:outline-none focus:border-sky-400"
                  />
                  <button
                    type="submit"
                    disabled={enviandoTexto}
                    className="px-4 py-2.5 rounded-2xl bg-white/10 hover:bg-white/20 text-xs font-bold"
                  >
                    {enviandoTexto ? '...' : 'Enviar'}
                  </button>
                </form>
              </div>
            </div>
          )}

          {tab === 'carta' && (
            <div className="space-y-4 pb-28">
              {/* Banner de sesión expirada / fuera de mesa */}
              {esRestaurante && puestoId && !mesaAutorizada && (
                <div className="p-4 rounded-3xl bg-amber-500/10 border border-amber-400/30 space-y-2.5 text-xs">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <p className="text-[10px] font-black uppercase tracking-widest text-amber-300">
                        🔒 {mesaExpirada ? 'Sesión de mesa expirada' : 'Acceso de mesa protegido'}
                      </p>
                      <p className="text-slate-200 leading-snug mt-1">
                        Para evitar pedidos a mesas ajenas al salir del local, la sesión de {config.puesto?.tipo || 'Mesa'} {config.puesto?.numero || ''} cerró. Ya puedes pedir directo para <strong>Delivery o Retiro</strong>.
                      </p>
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2 pt-0.5">
                    <button
                      type="button"
                      onClick={() => setMostrarDesbloqueoPin(v => !v)}
                      className="px-3 py-1.5 rounded-xl bg-white/10 hover:bg-white/15 text-[11px] font-bold text-amber-200"
                    >
                      🔑 ¿Sigues en la mesa? Ingresar PIN
                    </button>
                  </div>
                  {mostrarDesbloqueoPin && (
                    <form onSubmit={desbloquearConPin} className="flex gap-2 pt-1">
                      <input
                        type="text"
                        inputMode="numeric"
                        maxLength={6}
                        value={pinInput}
                        onChange={e => setPinInput(e.target.value)}
                        placeholder="PIN 4 dígitos (pedir al mesonero)"
                        className="flex-1 px-3 py-2 rounded-xl bg-slate-950 border border-white/15 text-xs text-white font-mono"
                        required
                      />
                      <button
                        type="submit"
                        disabled={validandoPin}
                        className="px-3.5 py-2 rounded-xl bg-amber-400 text-slate-950 font-black text-xs"
                      >
                        {validandoPin ? '...' : 'Validar'}
                      </button>
                    </form>
                  )}
                </div>
              )}

              {/* Hero Delivery Banner (exclusivo plantilla Restaurante) */}
              {esRestaurante && (
                <div className="p-4 rounded-3xl bg-gradient-to-br from-amber-500/20 via-slate-900 to-sky-500/15 border border-white/10 space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <div>
                      <span className="text-[10px] font-black uppercase tracking-widest text-amber-300">
                        {enModoMesa ? 'Menú Digital · Pedido a Mesa' : 'Menú Digital · Delivery & Para Llevar'}
                      </span>
                      <h2 className="text-lg font-black text-white leading-tight mt-0.5">
                        {config.empresa.nombre_empresa}
                      </h2>
                    </div>
                    <span className="px-2.5 py-1 rounded-full bg-emerald-500/20 border border-emerald-400/30 text-[10px] font-bold text-emerald-300">
                      ⚡ {enModoMesa ? '15-25 min' : 'Pago previo'}
                    </span>
                  </div>

                  {/* Agregados al Servicio 1-tap SOLO cuando está autenticado en mesa física */}
                  {enModoMesa && (
                    <div className="space-y-1.5 pt-1">
                      <p className="text-[10px] font-black uppercase tracking-wider text-slate-400">
                        Agregados al Servicio en {ubicacionLabel}
                      </p>
                      <div className="flex gap-1.5 overflow-x-auto pb-1">
                        {SERVICIO_MESA_RAPIDO.map(srv => (
                          <button
                            key={srv.id}
                            onClick={() => solicitarServicioMesa(srv)}
                            disabled={enviandoServicio === srv.id}
                            className="shrink-0 px-3 py-1.5 rounded-full bg-slate-950/80 hover:bg-white/10 border border-white/10 text-[11px] font-bold text-slate-100 flex items-center gap-1 disabled:opacity-50"
                          >
                            <span>{srv.icono}</span>
                            <span>{srv.label}</span>
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* Buscador */}
              <div className="relative">
                <input
                  type="text"
                  value={busqueda}
                  onChange={e => setBusqueda(e.target.value)}
                  placeholder={esRestaurante ? '🔍 Buscar hamburguesas, pizzas, bebidas...' : '🔍 Buscar en el catálogo...'}
                  className="w-full px-4 py-3 rounded-2xl bg-slate-900 border border-white/10 text-xs text-white placeholder-slate-500 focus:outline-none focus:border-sky-400"
                />
              </div>

              {/* Categorías */}
              <div className="flex gap-2 overflow-x-auto pb-1">
                {categorias.map(cat => (
                  <button
                    key={cat}
                    onClick={() => setCategoria(cat)}
                    className={`shrink-0 px-3.5 py-1.5 rounded-full text-[11px] font-bold transition ${
                      categoria === cat
                        ? 'bg-sky-500 text-slate-950 shadow-md shadow-sky-500/20'
                        : 'bg-white/5 text-slate-300 border border-white/5'
                    }`}
                  >
                    {esRestaurante && cat !== 'Todas' ? `${emojiCategoriaPlato(cat)} ` : ''}{cat}
                  </button>
                ))}
              </div>

              {/* Tarjetas de Productos / Platos */}
              {esRestaurante ? (
                <div className="space-y-3">
                  {catalogoFiltrado.length === 0 ? (
                    <div className="p-8 rounded-3xl bg-slate-900/70 border border-white/5 text-center text-xs text-slate-400">
                      No encontramos platos con ese filtro.
                    </div>
                  ) : (
                    catalogoFiltrado.map(prod => (
                      <div
                        key={prod.id}
                        onClick={() => abrirPersonalizacionPlato(prod)}
                        className="p-3 rounded-3xl bg-slate-900/90 hover:bg-slate-900 border border-white/10 flex items-center gap-3.5 cursor-pointer transition active:scale-[0.99]"
                      >
                        <div className="w-20 h-20 rounded-2xl bg-gradient-to-br from-amber-500/20 via-rose-500/15 to-sky-500/20 border border-white/10 flex items-center justify-center text-3xl shrink-0">
                          {emojiCategoriaPlato(prod.categoria, prod)}
                        </div>
                        <div className="flex-1 min-w-0 space-y-1">
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-[9px] font-black uppercase tracking-wider text-amber-300 truncate">
                              {prod.categoria}
                            </span>
                            {prod.atributos_rubro?.tiempo_prep && (
                              <span className="text-[9px] text-slate-400 font-semibold shrink-0">
                                ⏱ {prod.atributos_rubro.tiempo_prep}
                              </span>
                            )}
                          </div>
                          <h3 className="text-sm font-extrabold text-white truncate">{prod.nombre_producto}</h3>
                          {prod.descripcion_tecnica && (
                            <p className="text-[11px] text-slate-400 line-clamp-2 leading-snug">
                              {prod.descripcion_tecnica}
                            </p>
                          )}
                          <div className="flex items-center justify-between pt-1">
                            <div>
                              <span className="text-sm font-black text-emerald-400">${prod.precio_venta_usd.toFixed(2)}</span>
                              <span className="text-[10px] font-mono text-slate-400 ml-1.5">
                                Bs. {Math.round(prod.precio_venta_usd * tasaBCV)}
                              </span>
                            </div>
                            <span className="px-3 py-1 rounded-full bg-sky-500 text-slate-950 text-[11px] font-black">
                              + Agregar
                            </span>
                          </div>
                        </div>
                      </div>
                    ))
                  )}
                </div>
              ) : (
                <div className="space-y-2.5">
                  {catalogoFiltrado.map(prod => (
                    <div key={prod.id} className="p-3.5 rounded-2xl bg-slate-900/90 border border-white/10 space-y-2">
                      <div className="flex items-center justify-between gap-3">
                        <div className="min-w-0">
                          <span className="text-[9px] font-black uppercase tracking-wider text-sky-300">{prod.categoria}</span>
                          <p className="text-xs font-bold text-white truncate">{prod.nombre_producto}</p>
                          <p className="text-[11px] font-mono text-emerald-400">
                            ${prod.precio_venta_usd.toFixed(2)} · Bs. {Math.round(prod.precio_venta_usd * tasaBCV)}
                          </p>
                        </div>
                        <button
                          onClick={() => agregarAlCarrito(prod)}
                          className="shrink-0 w-9 h-9 rounded-xl bg-sky-500 hover:bg-sky-400 text-slate-950 font-black text-base"
                        >
                          +
                        </button>
                      </div>
                      <input
                        type="text"
                        value={notasPorId[prod.id] || ''}
                        onChange={e => setNotasPorId(prev => ({ ...prev, [prod.id]: e.target.value }))}
                        placeholder="Nota opcional..."
                        className="w-full px-2.5 py-1.5 rounded-xl bg-slate-950 border border-white/5 text-[11px] text-slate-200 placeholder-slate-600"
                      />
                    </div>
                  ))}
                </div>
              )}

              {/* Atajo flotante para pedir por voz desde la carta */}
              {esRestaurante && (
                <button
                  onClick={() => setTab('agente')}
                  className={`fixed right-4 ${carrito.length > 0 ? 'bottom-52' : 'bottom-20'} z-20 px-4 py-2.5 rounded-full bg-slate-900/95 border border-sky-400/40 text-sky-200 text-xs font-black shadow-xl backdrop-blur-md flex items-center gap-1.5`}
                >
                  <span>🎙️</span>
                  <span>Pedir por Voz</span>
                </button>
              )}

              {/* Barra flotante de Carrito Estilo App Delivery */}
              {carrito.length > 0 && (
                <div className="fixed bottom-16 inset-x-0 max-w-md mx-auto px-4 z-20">
                  <div className="bg-slate-900/95 backdrop-blur-xl border border-emerald-400/35 rounded-3xl p-3.5 shadow-2xl space-y-2.5">
                    <div className="max-h-24 overflow-y-auto space-y-1.5 text-xs">
                      {carrito.map((item, idx) => (
                        <div key={`${item.id}-${idx}`} className="flex items-center justify-between gap-2">
                          <div className="min-w-0">
                            <p className="truncate text-white font-semibold">{item.nombre_producto}</p>
                            {((item.extras && item.extras.length > 0) || item.nota_item) && (
                              <p className="text-[10px] text-amber-300 truncate">
                                {[...(item.extras || []).map(e => e.nombre), item.nota_item].filter(Boolean).join(' · ')}
                              </p>
                            )}
                          </div>
                          <div className="flex items-center gap-1.5 shrink-0">
                            <button onClick={() => cambiarCantidad(idx, -1)} className="w-6 h-6 rounded-lg bg-white/10 font-bold">-</button>
                            <span className="font-mono font-bold">{item.cantidad}</span>
                            <button onClick={() => cambiarCantidad(idx, 1)} className="w-6 h-6 rounded-lg bg-white/10 font-bold">+</button>
                          </div>
                        </div>
                      ))}
                    </div>
                    <button
                      onClick={enviarPedidoMesaOTienda}
                      disabled={enviandoPedido}
                      className="w-full py-3 rounded-2xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 text-xs font-black uppercase tracking-wider flex items-center justify-between px-4"
                    >
                      <span>{totalUnidadesCarrito} {totalUnidadesCarrito === 1 ? 'ítem' : 'ítems'}</span>
                      <span>
                        {enviandoPedido
                          ? 'Enviando...'
                          : enModoDelivery
                          ? '🛵 Pagar y Enviar Pedido'
                          : (perfil.etiquetaPedido || 'Enviar Pedido')}
                      </span>
                      <span className="font-mono">${carritoUsd.toFixed(2)}</span>
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}

          {tab === 'cuenta' && (
            <div className="space-y-4 pb-6 text-xs">
              {enModoMesa ? (
                <>
                  {/* Agregados al Servicio rápidos */}
                  <div className="p-3.5 rounded-3xl bg-slate-900 border border-white/10 space-y-2">
                    <span className="text-[10px] font-black uppercase tracking-widest text-amber-300">
                      Agregados al Servicio · {ubicacionLabel}
                    </span>
                    <div className="flex flex-wrap gap-1.5">
                      {SERVICIO_MESA_RAPIDO.map(srv => (
                        <button
                          key={srv.id}
                          onClick={() => solicitarServicioMesa(srv)}
                          disabled={enviandoServicio === srv.id}
                          className="px-3 py-1.5 rounded-full bg-white/5 hover:bg-white/10 border border-white/10 text-[11px] font-bold text-slate-100"
                        >
                          {srv.icono} {srv.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* Estado de Comanda en Cocina */}
                  <div className="p-4 rounded-3xl bg-slate-900 border border-white/10 space-y-3">
                    <div className="flex items-center justify-between">
                      <span className="text-[10px] font-black uppercase tracking-widest text-sky-300">
                        Consumo de {ubicacionLabel}
                      </span>
                      <button onClick={() => cargarMesa()} className="text-[11px] text-slate-400 hover:text-white">🔄</button>
                    </div>

                    {mesaItems.length === 0 ? (
                      <p className="text-slate-400 py-4 text-center">Aún no han enviado platos desde esta mesa.</p>
                    ) : (
                      <div className="space-y-2">
                        {mesaItems.map(item => {
                          const b = BADGE_COCINA[item.estado_cocina] || BADGE_COCINA.Pendiente;
                          return (
                            <div key={item.id} className="flex items-center justify-between gap-2 p-2.5 rounded-2xl bg-slate-950/70 border border-white/5">
                              <div className="min-w-0">
                                <p className="font-bold text-white truncate">
                                  {item.cantidad} × {item.nombre_producto}
                                </p>
                                {item.nota_item && <p className="text-[10px] text-amber-300 italic">{item.nota_item}</p>}
                                <span className={`inline-block mt-1 px-2 py-0.5 rounded-full text-[10px] font-bold border ${b.cls}`}>
                                  {b.label}
                                </span>
                              </div>
                              <span className="font-mono font-bold text-slate-200 shrink-0">
                                ${(item.precio_unitario_usd * item.cantidad).toFixed(2)}
                              </span>
                            </div>
                          );
                        })}
                      </div>
                    )}

                    {/* Servicio / Propina Sugerida opcional */}
                    {mesaSubtotalUsd > 0 && (
                      <div className="pt-2 border-t border-white/10 space-y-2">
                        <div className="flex items-center justify-between">
                          <span className="text-[10px] font-black uppercase tracking-wider text-slate-400">
                            Servicio de mesa / Propina
                          </span>
                          <div className="flex gap-1">
                            {[0, 10, 15].map(pct => (
                              <button
                                key={pct}
                                onClick={() => setServicioPct(pct)}
                                className={`px-2.5 py-1 rounded-full text-[10px] font-black ${
                                  servicioPct === pct ? 'bg-emerald-500 text-slate-950' : 'bg-white/5 text-slate-300'
                                }`}
                              >
                                {pct === 0 ? '0%' : `${pct}%`}
                              </button>
                            ))}
                          </div>
                        </div>

                        <div className="space-y-1 pt-1">
                          <div className="flex justify-between text-slate-400">
                            <span>Subtotal consumos</span>
                            <span className="font-mono">${mesaSubtotalUsd.toFixed(2)}</span>
                          </div>
                          {servicioMontoUsd > 0 && (
                            <div className="flex justify-between text-emerald-300">
                              <span>Servicio ({servicioPct}%)</span>
                              <span className="font-mono">${servicioMontoUsd.toFixed(2)}</span>
                            </div>
                          )}
                          <div className="flex items-center justify-between pt-1">
                            <span className="font-bold text-slate-200">Total a Pagar</span>
                            <div className="text-right">
                              <div className="text-base font-black text-emerald-400">${totalFinalCuentaUsd.toFixed(2)}</div>
                              <div className="text-[11px] font-mono text-slate-400">Bs. {totalFinalCuentaBs.toFixed(2)}</div>
                            </div>
                          </div>
                        </div>
                      </div>
                    )}

                    {comandaMesa?.pago_estado && (
                      <div className="p-2.5 rounded-xl bg-sky-500/15 border border-sky-400/30 text-sky-200 font-semibold">
                        Estado de pago: {comandaMesa.pago_estado}
                        {comandaMesa.pago_solicitado_metodo ? ` (${comandaMesa.pago_solicitado_metodo})` : ''}
                        {comandaMesa.pago_referencia ? ` · Ref: ${comandaMesa.pago_referencia}` : ''}
                      </div>
                    )}
                  </div>

                  {mesaItems.length > 0 && (
                    <div className="space-y-2.5">
                      <button
                        onClick={pedirPosMesonero}
                        className="w-full py-3 rounded-2xl bg-amber-400 hover:bg-amber-300 text-slate-950 font-black uppercase tracking-wider"
                      >
                        💳 Pedir POS al Mesonero
                      </button>
                    </div>
                  )}

                  {totalFinalCuentaUsd > 0 && (
                    <div className="p-4 rounded-3xl bg-slate-900 border border-sky-300/20 space-y-3">
                      <p className="text-[10px] font-black uppercase tracking-widest text-sky-300">
                        Pagar con Pago Móvil / Transferencia
                      </p>
                      <div className="flex items-center gap-3">
                        <div className="bg-white p-2 rounded-xl shrink-0">
                          <QRCodeSVG value={qrPagoPayload} size={92} />
                        </div>
                        <div className="min-w-0 space-y-1 text-[11px]">
                          <p className="text-white font-bold truncate">{cuentaPrincipal?.banco_nombre || 'Banco de Venezuela'}</p>
                          <p className="text-slate-300 font-mono">RIF: {config.empresa.rif}</p>
                          {cuentaPrincipal?.numero_cuenta && (
                            <p className="text-slate-400 font-mono text-[10px] break-all">{cuentaPrincipal.numero_cuenta}</p>
                          )}
                          <p className="text-emerald-400 font-black">Bs. {totalFinalCuentaBs.toFixed(2)}</p>
                        </div>
                      </div>

                      <div className="grid grid-cols-2 gap-2">
                        <button
                          onClick={() => fileCaptureRef.current?.click()}
                          disabled={validandoCapture}
                          className="py-2.5 rounded-xl bg-sky-500 hover:bg-sky-400 text-slate-950 font-black disabled:opacity-40"
                        >
                          {validandoCapture ? 'Validando...' : '📸 Foto / Capture'}
                        </button>
                        <button
                          onClick={() => enviarCaptureMovil({ demo_aprobado: true })}
                          disabled={validandoCapture}
                          className="py-2.5 rounded-xl bg-emerald-500/20 hover:bg-emerald-500/30 text-emerald-300 border border-emerald-400/30 font-bold disabled:opacity-40"
                        >
                          ⚡ Capture Demo
                        </button>
                      </div>

                      {resultadoPago && (
                        <p className="text-[11px] text-emerald-300 font-semibold">{resultadoPago.respuesta}</p>
                      )}
                    </div>
                  )}
                </>
              ) : enModoDelivery ? (
                <>
                  {/* Tracker en vivo si ya envió un pedido Delivery/Retiro */}
                  {deliveryOrdenActiva && (
                    <div className="p-4 rounded-3xl bg-emerald-500/10 border border-emerald-400/30 space-y-3">
                      <div className="flex items-center justify-between">
                        <span className="text-[10px] font-black uppercase tracking-widest text-emerald-300">
                          {deliveryOrdenActiva.tipo_servicio === 'Retiro' ? '🛍️ Retiro en Local' : '🛵 Delivery en Curso'}
                        </span>
                        <button
                          onClick={() => cargarDeliveryTracker(deliveryOrdenActiva.id)}
                          className="text-[11px] text-slate-300 hover:text-white"
                        >
                          🔄
                        </button>
                      </div>
                      <p className="text-sm font-black text-white">
                        {deliveryOrdenActiva.cliente_nombre} · Ref: {deliveryOrdenActiva.pago_referencia || 'Validado'}
                      </p>
                      <div className="space-y-2">
                        {(deliveryOrdenActiva.items || []).map(item => {
                          const b = BADGE_COCINA[item.estado_cocina] || BADGE_COCINA.Pendiente;
                          return (
                            <div key={item.id} className="flex items-center justify-between gap-2 p-2.5 rounded-2xl bg-slate-950/70 border border-white/5">
                              <div className="min-w-0">
                                <p className="font-bold text-white truncate">{item.cantidad} × {item.nombre_producto}</p>
                                {item.nota_item && <p className="text-[10px] text-amber-300 italic">{item.nota_item}</p>}
                              </div>
                              <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold border ${b.cls}`}>
                                {b.label}
                              </span>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  {/* Checkout Delivery / Retiro con Pago Previo Obligatorio */}
                  {carrito.length > 0 ? (
                    <div className="space-y-3">
                      <div className="p-4 rounded-3xl bg-slate-900 border border-white/10 space-y-3">
                        <p className="text-[10px] font-black uppercase tracking-widest text-emerald-300">
                          Modo de Entrega (Fuera de Mesa)
                        </p>
                        <div className="grid grid-cols-2 gap-2">
                          {[
                            { id: 'Delivery', label: '🛵 Delivery' },
                            { id: 'Retiro', label: '🛍️ Retiro en Local' },
                          ].map(op => (
                            <button
                              key={op.id}
                              type="button"
                              onClick={() => setTipoEntrega(op.id)}
                              className={`py-2.5 rounded-2xl font-black text-xs border ${
                                tipoEntrega === op.id
                                  ? 'bg-emerald-500 text-slate-950 border-emerald-400'
                                  : 'bg-slate-950 text-slate-300 border-white/10'
                              }`}
                            >
                              {op.label}
                            </button>
                          ))}
                        </div>

                        <div className="space-y-2">
                          <input
                            type="text"
                            value={deliveryNombre}
                            onChange={e => setDeliveryNombre(e.target.value)}
                            placeholder="Tu nombre completo *"
                            className="w-full px-3.5 py-2.5 rounded-2xl bg-slate-950 border border-white/10 text-xs text-white"
                          />
                          <input
                            type="tel"
                            value={deliveryTelefono}
                            onChange={e => setDeliveryTelefono(e.target.value)}
                            placeholder="Teléfono / WhatsApp (ej. 0414-0000000) *"
                            className="w-full px-3.5 py-2.5 rounded-2xl bg-slate-950 border border-white/10 text-xs text-white"
                          />
                          {tipoEntrega === 'Delivery' && (
                            <textarea
                              rows={2}
                              value={deliveryDireccion}
                              onChange={e => setDeliveryDireccion(e.target.value)}
                              placeholder="Dirección exacta o punto de referencia *"
                              className="w-full px-3.5 py-2 rounded-2xl bg-slate-950 border border-white/10 text-xs text-white"
                            />
                          )}
                        </div>
                      </div>

                      <div className="p-4 rounded-3xl bg-slate-900 border border-sky-300/20 space-y-3">
                        <p className="text-[10px] font-black uppercase tracking-widest text-sky-300">
                          Pago Previo Obligatorio (Pago Móvil / Transferencia)
                        </p>
                        <div className="flex items-center gap-3">
                          <div className="bg-white p-2 rounded-xl shrink-0">
                            <QRCodeSVG value={qrPagoPayload} size={92} />
                          </div>
                          <div className="min-w-0 space-y-1 text-[11px]">
                            <p className="text-white font-bold truncate">{cuentaPrincipal?.banco_nombre || 'Banco de Venezuela'}</p>
                            <p className="text-slate-300 font-mono">RIF: {config.empresa.rif}</p>
                            {cuentaPrincipal?.numero_cuenta && (
                              <p className="text-slate-400 font-mono text-[10px] break-all">{cuentaPrincipal.numero_cuenta}</p>
                            )}
                            <p className="text-emerald-400 font-black">
                              ${totalFinalCuentaUsd.toFixed(2)} · Bs. {totalFinalCuentaBs.toFixed(2)}
                            </p>
                          </div>
                        </div>

                        <div className="grid grid-cols-2 gap-2">
                          <button
                            onClick={() => fileDeliveryRef.current?.click()}
                            disabled={validandoCapture}
                            className="py-2.5 rounded-xl bg-sky-500 hover:bg-sky-400 text-slate-950 font-black disabled:opacity-40"
                          >
                            {validandoCapture ? 'Validando...' : '📸 Capture y Enviar'}
                          </button>
                          <button
                            onClick={() => enviarPedidoDeliveryPagado({ demo_aprobado: true })}
                            disabled={validandoCapture}
                            className="py-2.5 rounded-xl bg-emerald-500/20 hover:bg-emerald-500/30 text-emerald-300 border border-emerald-400/30 font-bold disabled:opacity-40"
                          >
                            ⚡ Capture Demo
                          </button>
                        </div>
                      </div>
                    </div>
                  ) : !deliveryOrdenActiva ? (
                    <div className="p-6 rounded-3xl bg-slate-900 border border-white/10 text-center space-y-3">
                      <p className="text-2xl">🛵</p>
                      <p className="text-slate-300 font-semibold">
                        Elige tus platos en la pestaña <strong>Carta</strong> para pedir Delivery o Retiro en Local con pago previo.
                      </p>
                      <button
                        onClick={() => setTab('carta')}
                        className="px-4 py-2 rounded-xl bg-emerald-500 text-slate-950 font-black text-xs"
                      >
                        Ver Carta
                      </button>
                    </div>
                  ) : null}
                </>
              ) : (
                <>
                  <div className="p-4 rounded-3xl bg-slate-900 border border-white/10 space-y-2">
                    <p className="text-[10px] font-black uppercase tracking-widest text-sky-300">Resumen de Pedido</p>
                    {ultimoPedidoDirecto ? (
                      <div className="space-y-1">
                        <p className="text-emerald-400 font-bold">✅ Pedido #{ultimoPedidoDirecto.id.slice(0, 6)} enviado ({ultimoPedidoDirecto.estado})</p>
                        <p className="text-slate-300">Total: ${Number(ultimoPedidoDirecto.total_usd).toFixed(2)} · Bs. {(Number(ultimoPedidoDirecto.total_usd) * tasaBCV).toFixed(2)}</p>
                      </div>
                    ) : (
                      <p className="text-slate-400">Agrega artículos desde el catálogo o pídelos por voz.</p>
                    )}
                  </div>

                  {totalFinalCuentaUsd > 0 && (
                    <div className="p-4 rounded-3xl bg-slate-900 border border-sky-300/20 space-y-3">
                      <p className="text-[10px] font-black uppercase tracking-widest text-sky-300">
                        Pagar con Pago Móvil / Transferencia
                      </p>
                      <div className="flex items-center gap-3">
                        <div className="bg-white p-2 rounded-xl shrink-0">
                          <QRCodeSVG value={qrPagoPayload} size={92} />
                        </div>
                        <div className="min-w-0 space-y-1 text-[11px]">
                          <p className="text-white font-bold truncate">{cuentaPrincipal?.banco_nombre || 'Banco de Venezuela'}</p>
                          <p className="text-slate-300 font-mono">RIF: {config.empresa.rif}</p>
                          <p className="text-emerald-400 font-black">Bs. {totalFinalCuentaBs.toFixed(2)}</p>
                        </div>
                      </div>
                      <div className="grid grid-cols-2 gap-2">
                        <button
                          onClick={() => fileCaptureRef.current?.click()}
                          disabled={validandoCapture}
                          className="py-2.5 rounded-xl bg-sky-500 hover:bg-sky-400 text-slate-950 font-black disabled:opacity-40"
                        >
                          {validandoCapture ? 'Validando...' : '📸 Foto / Capture'}
                        </button>
                        <button
                          onClick={() => enviarCaptureMovil({ demo_aprobado: true })}
                          disabled={validandoCapture}
                          className="py-2.5 rounded-xl bg-emerald-500/20 hover:bg-emerald-500/30 text-emerald-300 border border-emerald-400/30 font-bold disabled:opacity-40"
                        >
                          ⚡ Capture Demo
                        </button>
                      </div>
                      {resultadoPago && (
                        <p className="text-[11px] text-emerald-300 font-semibold">{resultadoPago.respuesta}</p>
                      )}
                    </div>
                  )}
                </>
              )}
            </div>
          )}
        </main>

        {/* Bottom-Sheet Modal Personalización de Plato (Estilo App Delivery) */}
        {platoEditando && (
          <div className="fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-sm flex items-end sm:items-center justify-center" onClick={() => setPlatoEditando(null)}>
            <div
              onClick={e => e.stopPropagation()}
              className="w-full max-w-md bg-slate-900 border-t sm:border border-white/15 rounded-t-3xl sm:rounded-3xl p-5 space-y-4 max-h-[85vh] overflow-y-auto shadow-2xl"
            >
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-center gap-3 min-w-0">
                  <div className="w-14 h-14 rounded-2xl bg-gradient-to-br from-amber-500/25 to-sky-500/20 flex items-center justify-center text-3xl shrink-0">
                    {emojiCategoriaPlato(platoEditando.categoria, platoEditando)}
                  </div>
                  <div className="min-w-0">
                    <span className="text-[10px] font-black uppercase tracking-wider text-amber-300">{platoEditando.categoria}</span>
                    <h3 className="text-base font-black text-white truncate">{platoEditando.nombre_producto}</h3>
                    <p className="text-xs font-mono text-emerald-400">Base: ${Number(platoEditando.precio_venta_usd).toFixed(2)}</p>
                  </div>
                </div>
                <button onClick={() => setPlatoEditando(null)} className="w-8 h-8 rounded-full bg-white/10 text-slate-300 font-bold">✕</button>
              </div>

              {platoEditando.descripcion_tecnica && (
                <p className="text-xs text-slate-300 leading-relaxed">{platoEditando.descripcion_tecnica}</p>
              )}

              {/* Modificadores y Agregados */}
              <div className="space-y-2">
                <p className="text-[10px] font-black uppercase tracking-widest text-sky-300">
                  Personaliza / Agregados
                </p>
                <div className="space-y-1.5">
                  {modalExtrasList.map((ex, idx) => {
                    const marcado = extrasElegidos.some(item => item.nombre === ex.nombre);
                    const precioEx = Number(ex.precio_usd || 0);
                    return (
                      <button
                        key={idx}
                        type="button"
                        onClick={() => toggleExtraModal(ex)}
                        className={`w-full px-3.5 py-2.5 rounded-2xl border flex items-center justify-between text-xs font-semibold transition ${
                          marcado
                            ? 'bg-sky-500/20 border-sky-400 text-white'
                            : 'bg-slate-950/70 border-white/10 text-slate-300'
                        }`}
                      >
                        <span className="flex items-center gap-2">
                          <span>{marcado ? '☑️' : '⬜'}</span>
                          <span>{ex.nombre}</span>
                        </span>
                        <span className={`font-mono ${precioEx > 0 ? 'text-emerald-400' : 'text-slate-500'}`}>
                          {precioEx > 0 ? `+$${precioEx.toFixed(2)}` : 'Sin costo'}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Nota para cocina */}
              <div className="space-y-1.5">
                <label className="text-[10px] font-black uppercase tracking-widest text-slate-400">
                  Nota para cocina (opcional)
                </label>
                <input
                  type="text"
                  value={notaPlatoModal}
                  onChange={e => setNotaPlatoModal(e.target.value)}
                  placeholder="Ej. término medio, salsas aparte, sin tomate..."
                  className="w-full px-3.5 py-2.5 rounded-2xl bg-slate-950 border border-white/10 text-xs text-white placeholder-slate-500"
                />
              </div>

              {/* Cantidad y Agregar */}
              <div className="flex items-center gap-3 pt-1">
                <div className="flex items-center gap-2 bg-slate-950 border border-white/10 rounded-2xl px-2.5 py-1.5">
                  <button
                    type="button"
                    onClick={() => setCantidadPlatoModal(q => Math.max(1, q - 1))}
                    className="w-8 h-8 rounded-xl bg-white/10 font-black"
                  >
                    -
                  </button>
                  <span className="w-6 text-center font-mono font-black text-sm">{cantidadPlatoModal}</span>
                  <button
                    type="button"
                    onClick={() => setCantidadPlatoModal(q => q + 1)}
                    className="w-8 h-8 rounded-xl bg-white/10 font-black"
                  >
                    +
                  </button>
                </div>

                <button
                  type="button"
                  onClick={confirmarPlatoPersonalizado}
                  className="flex-1 py-3.5 rounded-2xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 text-xs font-black uppercase tracking-wider"
                >
                  Agregar · ${modalTotalUsd.toFixed(2)}
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Dock Inferior 3 Pestañas */}
        <nav className="grid grid-cols-3 border-t border-white/10 bg-slate-950/95 backdrop-blur-md shrink-0">
          {[
            ...(esRestaurante
              ? [
                  { id: 'carta', label: `🍽️ Carta${totalUnidadesCarrito > 0 ? ` (${totalUnidadesCarrito})` : ''}` },
                  { id: 'cuenta', label: enModoDelivery ? '🛵 Pedido' : '🧾 Mesa' },
                  { id: 'agente', label: '🎙️ Voz / AI' },
                ]
              : [
                  { id: 'agente', label: '✨ Agente' },
                  { id: 'carta', label: `📋 Catálogo${totalUnidadesCarrito > 0 ? ` (${totalUnidadesCarrito})` : ''}` },
                  { id: 'cuenta', label: '🧾 Cuenta' },
                ]),
          ].map(t => (
            <button
              key={t.id}
              onClick={() => setTab(t.id)}
              className={`py-3.5 text-xs font-black transition ${
                tab === t.id ? 'text-sky-300 border-t-2 border-sky-400 bg-white/5' : 'text-slate-400'
              }`}
            >
              {t.label}
            </button>
          ))}
        </nav>
      </div>
    </div>
  );
}
