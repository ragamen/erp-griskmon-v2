import { useState, useEffect, useRef, useCallback } from 'react';
import toast from 'react-hot-toast';
import { QRCodeSVG } from 'qrcode.react';
import { api } from '../api';
import { useApp } from '../context/useApp';
import { socket } from '../socket';
import { GeminiLiveAudioClient } from '../utils/geminiLiveAudio';
import { useFaceRecognition } from '../hooks/useFaceRecognition';
import HolographicFace from '../components/HolographicFace';

const METODOS_PAGO = [
  'Pago Movil',
  'Transferencia',
  'Zelle',
  'Punto de Venta',
  'Efectivo Bs',
  'Divisas',
];

const ESTADOS_UI = {
  ESPERA:     { label: 'En espera', color: 'bg-slate-400' },
  EMPLEADO:   { label: 'Verificando identidad', color: 'bg-amber-400' },
  ATENDIENDO: { label: 'En vivo', color: 'bg-sky-400' },
  EN_ESTANTE: { label: 'Esperando en tienda', color: 'bg-sky-300' },
  CERRADO:    { label: 'Cerrando', color: 'bg-slate-500' },
};

const STORAGE_ULTIMO_PEDIDO = 'griskmon_quiosco_ultimo_pedido';
const STORAGE_MIC_GAIN = 'griskmon_quiosco_mic_gain';
const STORAGE_MIC_GATE = 'griskmon_quiosco_mic_gate';
const STORAGE_PAGOMOVIL_TEL = 'griskmon_quiosco_pagomovil_tel';
const STORAGE_PAGOMOVIL_BANCO = 'griskmon_quiosco_pagomovil_banco';

const UMBRALES_RUIDO = {
  bajo: 0.007,
  normal: 0.014,
  alto: 0.026,
};
const TREINTA_MIN_MS = 30 * 60 * 1000;

function esMetodoElectronico(metodo = '') {
  return /pago\s*m[oó]vil|transferencia|zelle/i.test(String(metodo));
}

function leerPedidoReciente() {
  try {
    const raw = localStorage.getItem(STORAGE_ULTIMO_PEDIDO);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed?.timestamp || !Array.isArray(parsed.carrito) || parsed.carrito.length === 0) return null;
    const diffMs = Date.now() - parsed.timestamp;
    if (diffMs > TREINTA_MIN_MS) {
      localStorage.removeItem(STORAGE_ULTIMO_PEDIDO);
      return null;
    }
    return { ...parsed, minutos: Math.max(1, Math.round(diffMs / 60000)) };
  } catch {
    return null;
  }
}

export default function Quiosco({ onIrA }) {
  const { tasaBCV, inquilino } = useApp();

  // Máquina de estados única: ESPERA | EMPLEADO | ATENDIENDO | EN_ESTANTE | CERRADO
  const [estadoQuiosco, setEstadoQuiosco] = useState('ESPERA');
  const estadoRef = useRef('ESPERA');

  // Cámara y parámetros de detección
  const stageRef = useRef(null);
  const videoRef = useRef(null);
  const modalVideoRef = useRef(null);
  const inputCaptureFileRef = useRef(null);
  const [camaraActiva, setCamaraActiva] = useState(true);
  const [errorCamara, setErrorCamara] = useState('');
  const [minFacePct, setMinFacePct] = useState(12);
  const [pantallaCompleta, setPantallaCompleta] = useState(false);

  // Rostros enrolados e identidad
  const [rostros, setRostros] = useState({ empleados: [], clientes: [] });
  const [empleadoDetectado, setEmpleadoDetectado] = useState(null);
  const [usuarioAutorizado, setUsuarioAutorizado] = useState(null);
  const autenticandoFacialRef = useRef(false);
  const ultimoFalloFacialRef = useRef(0);

  // Salida protegida del módulo bot (solo usuario habilitado)
  const [modalSalidaAbierto, setModalSalidaAbierto] = useState(false);
  const [usuarioSalidaManual, setUsuarioSalidaManual] = useState('');
  const [claveSalidaManual, setClaveSalidaManual] = useState('');
  const [validandoSalidaManual, setValidandoSalidaManual] = useState(false);
  const saliendoFacialRef = useRef(false);

  // Drawer lateral oculto (null | 'skills' | 'ajustes')
  const [drawerAbierto, setDrawerAbierto] = useState(null);

  // Skills aprendidas por voz
  const [habilidades, setHabilidades] = useState([]);
  const [skillReciente, setSkillReciente] = useState(null);
  const skillTimerRef = useRef(null);
  const [nuevaSkillTitulo, setNuevaSkillTitulo] = useState('');
  const [nuevaSkillCategoria, setNuevaSkillCategoria] = useState('ventas');
  const [nuevaSkillDisparador, setNuevaSkillDisparador] = useState('');
  const [nuevaSkillInstruccion, setNuevaSkillInstruccion] = useState('');
  const [guardandoSkill, setGuardandoSkill] = useState(false);

  // Modal Acceso Interno por clave (respaldo)
  const [modalInternoAbierto, setModalInternoAbierto] = useState(false);
  const [usuarioLoginInterno, setUsuarioLoginInterno] = useState('');
  const [claveInterna, setClaveInterna] = useState('');
  const [validandoInterno, setValidandoInterno] = useState(false);

  // Modal Registrar Rostro
  const [modalRostroAbierto, setModalRostroAbierto] = useState(false);
  const [tipoRegistroRostro, setTipoRegistroRostro] = useState('cliente');
  const [listaUsuarios, setListaUsuarios] = useState([]);
  const [listaClientes, setListaClientes] = useState([]);
  const [idSeleccionadoRostro, setIdSeleccionadoRostro] = useState('');
  const [guardandoRostro, setGuardandoRostro] = useState(false);

  // Datos bancarios para QR Pago Móvil / Transferencia (plantilla del inquilino es solo lectura desde SuperAdmin)
  const [cuentasBancarias, setCuentasBancarias] = useState([]);
  const [lanHost, setLanHost] = useState(window.location.hostname);
  const [modalQrMovil, setModalQrMovil] = useState(false);
  const [pagoMovilBanco, setPagoMovilBanco] = useState(
    () => localStorage.getItem(STORAGE_PAGOMOVIL_BANCO) || 'Banco de Venezuela'
  );
  const [pagoMovilTel, setPagoMovilTel] = useState(
    () => localStorage.getItem(STORAGE_PAGOMOVIL_TEL) || '0412-0000000'
  );

  // Gemini Live (motor único de voz)
  const liveClientRef = useRef(null);
  const [liveConectado, setLiveConectado] = useState(false);
  const [generoVoz, setGeneroVoz] = useState('hombre'); // Hombre por defecto
  const [autoLivePorCamara, setAutoLivePorCamara] = useState(true);
  const [silenciadoManual, setSilenciadoManual] = useState(false);
  const [micGain, setMicGain] = useState(() => {
    const saved = parseFloat(localStorage.getItem(STORAGE_MIC_GAIN));
    return Number.isFinite(saved) ? Math.max(0.6, Math.min(3.5, saved)) : 1.8;
  });
  const [micFiltro, setMicFiltro] = useState(() => {
    const saved = localStorage.getItem(STORAGE_MIC_GATE);
    return UMBRALES_RUIDO[saved] ? saved : 'normal';
  });
  const [micNivel, setMicNivel] = useState(0);
  const [botNivel, setBotNivel] = useState(0);
  const [faseTool, setFaseTool] = useState('');
  const [micDetectandoVoz, setMicDetectandoVoz] = useState(false);

  // Conversación (subtítulos limpios), inventario, pedido y pago minimalista
  const [mensajes, setMensajes] = useState([]);
  const [inputTexto, setInputTexto] = useState('');
  const [enviandoTexto, setEnviandoTexto] = useState(false);
  const [productosSugeridos, setProductosSugeridos] = useState([]);
  const [carrito, setCarrito] = useState([]);
  const [pedidoAnterior, setPedidoAnterior] = useState(() => leerPedidoReciente());
  const [modoPagoActivo, setModoPagoActivo] = useState(false);

  // Datos de facturación y pago
  const [rifCliente, setRifCliente] = useState('');
  const [nombreCliente, setNombreCliente] = useState('');
  const [telefonoCliente, setTelefonoCliente] = useState('');
  const [emailCliente, setEmailCliente] = useState('');
  const [clienteActual, setClienteActual] = useState(null);
  const [metodoPago, setMetodoPago] = useState('Pago Movil');
  const [facturando, setFacturando] = useState(false);
  const [ultimaFactura, setUltimaFactura] = useState(null);
  const [validandoCapture, setValidandoCapture] = useState(false);

  // Timers y refs estables
  const rostroDesdeRef = useRef(null);
  const ausenciaDesdeRef = useRef(null);
  const ultimaInteraccionRef = useRef(Date.now());
  const cierreTimerRef = useRef(null);
  const cierreIntervalRef = useRef(null);
  const cierreIntencionalRef = useRef(false);
  const carritoRef = useRef([]);
  const clienteActualRef = useRef(null);
  const rifRef = useRef('');
  const nombreRef = useRef('');
  const emailClienteRef = useRef('');
  const metodoPagoRef = useRef(metodoPago);
  const modoPagoActivoRef = useRef(false);
  const rostroActualRef = useRef(null);
  const autoLiveRef = useRef(true);
  const generoVozRef = useRef('hombre');
  const micGainRef = useRef(micGain);
  const micFiltroRef = useRef(micFiltro);
  const usuarioAutorizadoRef = useRef(null);
  const micDetectandoVozRef = useRef(false);

  estadoRef.current = estadoQuiosco;
  carritoRef.current = carrito;
  clienteActualRef.current = clienteActual;
  rifRef.current = rifCliente;
  nombreRef.current = nombreCliente;
  emailClienteRef.current = emailCliente;
  metodoPagoRef.current = metodoPago;
  modoPagoActivoRef.current = modoPagoActivo;
  autoLiveRef.current = autoLivePorCamara;
  generoVozRef.current = generoVoz;
  micGainRef.current = micGain;
  micFiltroRef.current = micFiltro;
  usuarioAutorizadoRef.current = usuarioAutorizado;
  micDetectandoVozRef.current = micDetectandoVoz;

  const cargarRostros = useCallback(async () => {
    try {
      const data = await api.quiosco.rostros();
      setRostros({
        empleados: Array.isArray(data?.empleados) ? data.empleados : [],
        clientes: Array.isArray(data?.clientes) ? data.clientes : [],
      });
    } catch {
      // Silencioso si no hay sesión tenant aún
    }
  }, []);

  const cargarHabilidades = useCallback(async () => {
    try {
      const lista = await api.quiosco.habilidades();
      if (Array.isArray(lista)) setHabilidades(lista);
    } catch {
      // Silencioso si no hay sesión tenant aún
    }
  }, []);

  const cargarCuentas = useCallback(async () => {
    try {
      const lista = await api.bancos.cuentas();
      if (Array.isArray(lista)) {
        setCuentasBancarias(lista);
        if (!localStorage.getItem(STORAGE_PAGOMOVIL_BANCO)) {
          const cuentaVes = lista.find(c => c.moneda_codigo === 'VES') || lista[0];
          if (cuentaVes?.banco_nombre) {
            setPagoMovilBanco(cuentaVes.banco_nombre);
          }
        }
      }
    } catch {
      // Silencioso si no hay cuentas aún
    }
  }, []);

  useEffect(() => {
    cargarRostros();
    cargarHabilidades();
    cargarCuentas();
    api.agentePublico.hostLan()
      .then(d => {
        if (d?.lanIp && window.location.hostname === 'localhost') setLanHost(d.lanIp);
      })
      .catch(() => {});
  }, [cargarRostros, cargarHabilidades, cargarCuentas]);

  const { modelosListos, errorModelos, rostroActual, rostroEnModal, cantidadRostros, capturarDescriptor } = useFaceRecognition({
    videoRef,
    camaraActiva,
    minFacePct,
    sesionActiva: estadoQuiosco === 'ATENDIENDO' || estadoQuiosco === 'EN_ESTANTE',
    empleados: rostros.empleados,
    clientes: rostros.clientes,
  });

  rostroActualRef.current = rostroActual;

  useEffect(() => {
    const onFsChange = () => {
      setPantallaCompleta(Boolean(document.fullscreenElement));
    };
    document.addEventListener('fullscreenchange', onFsChange);
    return () => document.removeEventListener('fullscreenchange', onFsChange);
  }, []);

  const togglePantallaCompleta = async () => {
    try {
      if (document.fullscreenElement) {
        await document.exitFullscreen();
      } else if (stageRef.current?.requestFullscreen) {
        await stageRef.current.requestFullscreen();
      }
    } catch {
      // Navegador restringió fullscreen
    }
  };

  // Cámara local
  useEffect(() => {
    if (!camaraActiva) {
      if (videoRef.current?.srcObject) {
        videoRef.current.srcObject.getTracks().forEach(t => t.stop());
        videoRef.current.srcObject = null;
      }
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
        if (videoRef.current) videoRef.current.srcObject = stream;
        if (modalVideoRef.current) modalVideoRef.current.srcObject = stream;
      })
      .catch(err => {
        setErrorCamara(`Sin acceso a cámara: ${err.message}`);
        setCamaraActiva(false);
      });

    return () => {
      cancelado = true;
    };
  }, [camaraActiva]);

  useEffect(() => {
    if (modalRostroAbierto && camaraActiva && modalVideoRef.current && videoRef.current?.srcObject) {
      modalVideoRef.current.srcObject = videoRef.current.srcObject;
    }
  }, [modalRostroAbierto, camaraActiva]);

  useEffect(() => {
    localStorage.setItem(STORAGE_MIC_GAIN, String(micGain));
    liveClientRef.current?.setGain(micGain);
  }, [micGain]);

  useEffect(() => {
    localStorage.setItem(STORAGE_MIC_GATE, micFiltro);
    liveClientRef.current?.setNoiseGate(UMBRALES_RUIDO[micFiltro] || UMBRALES_RUIDO.normal);
  }, [micFiltro]);

  useEffect(() => {
    localStorage.setItem(STORAGE_PAGOMOVIL_BANCO, pagoMovilBanco);
  }, [pagoMovilBanco]);

  useEffect(() => {
    localStorage.setItem(STORAGE_PAGOMOVIL_TEL, pagoMovilTel);
  }, [pagoMovilTel]);

  const mostrarBannerSkill = useCallback((texto) => {
    clearTimeout(skillTimerRef.current);
    setSkillReciente(texto);
    skillTimerRef.current = setTimeout(() => setSkillReciente(null), 6000);
  }, []);

  const detenerLive = useCallback(() => {
    cierreIntencionalRef.current = true;
    clearInterval(cierreIntervalRef.current);
    clearTimeout(cierreTimerRef.current);
    socket.emit('quiosco:live:stop');
    if (liveClientRef.current) {
      liveClientRef.current.stopAll();
      liveClientRef.current = null;
    }
    setLiveConectado(false);
    setSilenciadoManual(false);
    setMicNivel(0);
    setBotNivel(0);
    setFaseTool('');
    setMicDetectandoVoz(false);
  }, []);

  const cerrarSesion = useCallback((silencioso = false) => {
    clearInterval(cierreIntervalRef.current);
    clearTimeout(cierreTimerRef.current);
    detenerLive();

    if (carritoRef.current.length > 0) {
      const snapshot = {
        carrito: carritoRef.current,
        cliente: clienteActualRef.current || (rifRef.current ? { rif: rifRef.current, razon_social: nombreRef.current } : null),
        timestamp: Date.now(),
      };
      localStorage.setItem(STORAGE_ULTIMO_PEDIDO, JSON.stringify(snapshot));
      setPedidoAnterior({ ...snapshot, minutos: 1 });
    }

    rostroDesdeRef.current = null;
    ausenciaDesdeRef.current = null;
    autenticandoFacialRef.current = false;
    setEstadoQuiosco('ESPERA');
    setEmpleadoDetectado(null);
    setUsuarioAutorizado(null);
    setModoPagoActivo(false);
    setCarrito([]);
    setProductosSugeridos([]);
    setClienteActual(null);
    setRifCliente('');
    setNombreCliente('');
    setTelefonoCliente('');
    setEmailCliente('');
    setUltimaFactura(null);
    setMensajes([]);
    if (!silencioso) {
      toast('Mostrador en espera', { icon: '✨' });
    }
  }, [detenerLive]);

  const salirDelModuloBot = useCallback(async () => {
    if (document.fullscreenElement) {
      await document.exitFullscreen().catch(() => {});
    }
    cerrarSesion(true);
    onIrA?.('ventas');
  }, [cerrarSesion, onIrA]);

  const solicitarSalidaBot = async () => {
    if (usuarioAutorizadoRef.current) {
      await salirDelModuloBot();
      return;
    }
    if (rostroActual?.tipo === 'empleado' && Array.isArray(rostroActual.descriptor)) {
      try {
        await api.quiosco.accesoFacial({ descriptor: rostroActual.descriptor });
        toast.success('👋 Identidad verificada · Saliendo del módulo Bot');
        await salirDelModuloBot();
        return;
      } catch {
        // Abrir modal de verificación si la distancia facial no pasó
      }
    }
    setModalSalidaAbierto(true);
  };

  // Si el modal de salida protegida está abierto, reconoce automáticamente al usuario habilitado
  useEffect(() => {
    if (!modalSalidaAbierto || saliendoFacialRef.current) return;
    if (rostroActual?.tipo === 'empleado' && Array.isArray(rostroActual.descriptor)) {
      saliendoFacialRef.current = true;
      api.quiosco.accesoFacial({ descriptor: rostroActual.descriptor })
        .then(async (res) => {
          setModalSalidaAbierto(false);
          toast.success(`👋 Autorizado (${res.usuario?.nombre_completo}) · Cerrando Bot`);
          await salirDelModuloBot();
        })
        .catch(() => {
          // Seguir esperando rostro autorizado o clave
        })
        .finally(() => {
          setTimeout(() => { saliendoFacialRef.current = false; }, 1500);
        });
    }
  }, [modalSalidaAbierto, rostroActual, salirDelModuloBot]);

  const verificarSalidaManual = async (e) => {
    e.preventDefault();
    if (!claveSalidaManual.trim()) return;
    setValidandoSalidaManual(true);
    try {
      const res = await api.quiosco.accesoInterno({
        usuario: usuarioSalidaManual.trim(),
        password: claveSalidaManual,
      });
      setClaveSalidaManual('');
      setModalSalidaAbierto(false);
      toast.success(`👋 Autorizado (${res.usuario?.nombre_completo}) · Cerrando Bot`);
      await salirDelModuloBot();
    } catch (err) {
      toast.error(err.message || 'Usuario o clave inválida');
    } finally {
      setValidandoSalidaManual(false);
    }
  };

  const iniciarLive = useCallback(async ({ cliente = null, interno = null, tokenInterno = null, generoOverride = null } = {}) => {
    const rif = inquilino?.rif;
    if (!rif) {
      toast.error('No hay empresa activa en sesión.');
      return;
    }

    detenerLive();
    cierreIntencionalRef.current = false;
    clearInterval(cierreIntervalRef.current);
    clearTimeout(cierreTimerRef.current);
    ultimaInteraccionRef.current = Date.now();
    ausenciaDesdeRef.current = null;

    if (cliente) {
      setClienteActual(cliente);
      setRifCliente(cliente.rif || '');
      setNombreCliente(cliente.razon_social || '');
      setTelefonoCliente(cliente.telefono || '');
      setEmailCliente(cliente.email || '');
    }

    setUsuarioAutorizado(interno);
    setEstadoQuiosco('ATENDIENDO');

    const client = new GeminiLiveAudioClient({
      gain: micGainRef.current,
      noiseGateThreshold: UMBRALES_RUIDO[micFiltroRef.current] || UMBRALES_RUIDO.normal,
      onLevel: (nivel, hablando) => {
        setMicNivel(nivel);
        setMicDetectandoVoz(hablando);
      },
      onBotLevel: (nivel) => {
        setBotNivel(nivel);
      },
      onAudioChunk: (base64) => {
        socket.emit('quiosco:live:audio', { data: base64 });
      },
    });

    try {
      await client.startMic();
      liveClientRef.current = client;
      const g = generoOverride || generoVozRef.current;
      socket.emit('quiosco:live:start', {
        rif,
        genero: g,
        pedidoAnterior: !interno && carritoRef.current.length === 0 ? leerPedidoReciente() : null,
        clienteReconocido: cliente ? { rif: cliente.rif, razon_social: cliente.razon_social } : null,
        tokenInterno: tokenInterno || null,
      });
    } catch (err) {
      client.stopAll();
      setEstadoQuiosco('ESPERA');
      toast.error(`No se pudo abrir el micrófono: ${err.message}`);
    }
  }, [inquilino?.rif, detenerLive]);

  // Emitir factura fiscal inmutable al SENIAT + orden a Almacén y pasar a modo espera
  const emitirFacturaDirecta = useCallback(async (override = {}) => {
    const itemsActivos = override.carrito || carritoRef.current;
    if (itemsActivos.length === 0) {
      toast.error('Agrega al menos un producto antes de facturar.');
      return;
    }

    const rifFinal = (override.rif || clienteActualRef.current?.rif || rifRef.current || 'V-00000000').trim().toUpperCase();
    const nombreFinal = (override.nombre || clienteActualRef.current?.razon_social || nombreRef.current || 'CONSUMIDOR FINAL').trim();
    const pagoFinal = override.metodo_pago || metodoPagoRef.current;

    setFacturando(true);
    try {
      const res = await api.ventas.emitir({
        id_cliente: clienteActualRef.current?.id || null,
        rif_cliente_manual: rifFinal,
        razon_social_manual: nombreFinal,
        email_manual: emailClienteRef.current.trim() || null,
        metodo_pago: pagoFinal,
        vendedor_asignado: 'Quiosco Live',
        items: itemsActivos.map(i => ({ id_producto: i.id, cantidad: Number(i.cantidad) })),
      });

      setUltimaFactura(res);
      setCarrito([]);
      setModoPagoActivo(false);
      localStorage.removeItem(STORAGE_ULTIMO_PEDIDO);
      setPedidoAnterior(null);

      const nro = res.numero_factura || res.documento?.numero_factura || 'emitida';
      const fallbackTotal = itemsActivos.reduce((acc, i) => acc + Number(i.precio_venta_usd) * Number(i.cantidad), 0);
      const totalEmitido = Number(res.total_final_usd ?? res.venta?.total_final_usd ?? fallbackTotal);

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

      toast.success(`Factura ${nro} emitida al ente fiscal y enviada a Almacén`);

      if (liveClientRef.current) {
        socket.emit('quiosco:live:text', {
          text: `El pago fue confirmado y la factura fiscal por ${totalEmitido.toFixed(2)} dólares en ${pagoFinal} ya fue emitida al ente fiscal y enviada a almacén. Agradece brevemente sin leer números de factura y avísale que si desea algo adicional después será en una factura nueva.`
        });
        if (override.pagoConfirmadoPorCapture || !usuarioAutorizadoRef.current) {
          clearInterval(cierreIntervalRef.current);
          const inicioCierre = Date.now();
          let silencioBotDesde = null;
          cierreIntervalRef.current = setInterval(() => {
            const botHablando = liveClientRef.current?.isBotSpeaking();
            if (botHablando) {
              silencioBotDesde = null;
            } else if (!silencioBotDesde) {
              silencioBotDesde = Date.now();
            }
            const silencioListo = silencioBotDesde && (Date.now() - silencioBotDesde >= 3500);
            const topeSeguridad = Date.now() - inicioCierre >= 20000;
            if (silencioListo || topeSeguridad) {
              clearInterval(cierreIntervalRef.current);
              cerrarSesion(true);
            }
          }, 1000);
        }
      } else {
        setTimeout(() => cerrarSesion(true), 3500);
      }
    } catch (err) {
      toast.error(err.message || 'Error al emitir la factura');
    } finally {
      setFacturando(false);
    }
  }, [cerrarSesion]);

  // Limpieza exclusiva al desmontar el módulo Quiosco
  useEffect(() => {
    return () => detenerLive();
  }, [detenerLive]);

  // Suscripción a eventos Socket.IO de Gemini Live
  useEffect(() => {
    const onReady = ({ voz, modoInterno }) => {
      setLiveConectado(true);
      toast.success(modoInterno ? `👑 Modo Comando (${voz})` : `✨ Asistente en vivo (${voz})`);
      socket.emit('quiosco:live:text', {
        text: modoInterno
          ? 'Acabas de reconocer al dueño o colaborador autorizado por cámara. Salúdalo brevemente con respeto y queda listo para recibir sus instrucciones o enseñanzas.'
          : 'El cliente está frente al mostrador. Salúdalo con calidez y brevedad.'
      });
    };

    const onAudioOut = ({ data }) => {
      liveClientRef.current?.playPcm24kBase64(data);
    };

    const onInterrupted = () => {
      liveClientRef.current?.stopPlayback();
    };

    const onTranscript = ({ role, text }) => {
      if (!text) return;
      ultimaInteraccionRef.current = Date.now();
      setMensajes(prev => {
        const ultimo = prev[prev.length - 1];
        if (ultimo && ultimo.role === role && ultimo.liveChunk) {
          return [...prev.slice(0, -1), { ...ultimo, content: `${ultimo.content}${text}` }];
        }
        return [...prev.slice(-15), { role, content: text, liveChunk: true }];
      });
    };

    const onProductos = ({ productos }) => {
      if (Array.isArray(productos)) setProductosSugeridos(productos);
    };

    const onCarrito = ({ item }) => {
      if (!item) return;
      setCarrito(prev => {
        const idx = prev.findIndex(i => i.id === item.id);
        if (idx >= 0) return prev.map((i, k) => k === idx ? { ...i, cantidad: item.cantidad } : i);
        return [...prev, item];
      });
      toast.success(`Agregado: ${item.cantidad}x ${item.nombre_producto}`);
    };

    const onFacturar = ({ rif, nombre, metodo_pago }) => {
      if (rif) setRifCliente(rif);
      if (nombre) setNombreCliente(nombre);
      const metodoFinal = metodo_pago || metodoPagoRef.current;
      if (metodo_pago) setMetodoPago(metodo_pago);
      if (esMetodoElectronico(metodoFinal)) {
        setModoPagoActivo(true);
        toast('Factura y QR listos · Esperando capture de pago', { icon: '📱' });
      } else {
        emitirFacturaDirecta({ rif, nombre, metodo_pago: metodoFinal });
      }
    };

    const onHabilidad = ({ accion, habilidad }) => {
      cargarHabilidades();
      if (habilidad?.titulo) {
        const etiqueta = accion === 'desactivada'
          ? `Skill desactivada: ${habilidad.titulo}`
          : `Skill aprendida: ${habilidad.titulo}`;
        mostrarBannerSkill(etiqueta);
        toast.success(`🧠 ${etiqueta}`);
      }
    };

    const onHabilidadesLista = ({ habilidades: lista }) => {
      if (Array.isArray(lista)) setHabilidades(lista);
    };

    const onProductoActualizado = ({ producto }) => {
      if (producto?.nombre_producto) {
        toast.success(`💲 ${producto.nombre_producto}: $${Number(producto.precio_venta_usd).toFixed(2)}`);
      }
    };

    const onModoCliente = () => {
      toast('Volviendo a modo mostrador', { icon: '👋' });
      setTimeout(() => cerrarSesion(true), 2200);
    };

    const onStatus = ({ phase, label }) => {
      setFaseTool(phase === 'tool' ? (label || 'Procesando...') : '');
    };

    const onError = ({ error }) => {
      toast.error(error || 'Error en Gemini Live');
      cerrarSesion(true);
    };

    const onClosed = ({ code } = {}) => {
      setLiveConectado(false);
      setFaseTool('');
      if (!cierreIntencionalRef.current && estadoRef.current !== 'ESPERA') {
        if (liveClientRef.current) {
          liveClientRef.current.stopAll();
          liveClientRef.current = null;
        }
        setMicNivel(0);
        setBotNivel(0);
        setMicDetectandoVoz(false);
        setUsuarioAutorizado(null);
        setEstadoQuiosco('ESPERA');
        toast(
          code === 1007 || code === 1008
            ? 'La sesión de voz se cerró — toca el rostro para continuar'
            : 'Sesión de voz finalizada — toca el rostro para continuar',
          { icon: '🎙️' }
        );
      }
    };

    socket.on('quiosco:live:ready', onReady);
    socket.on('quiosco:live:audio-out', onAudioOut);
    socket.on('quiosco:live:interrupted', onInterrupted);
    socket.on('quiosco:live:transcript', onTranscript);
    socket.on('quiosco:live:productos', onProductos);
    socket.on('quiosco:live:carrito', onCarrito);
    socket.on('quiosco:live:facturar', onFacturar);
    socket.on('quiosco:live:habilidad', onHabilidad);
    socket.on('quiosco:live:habilidades', onHabilidadesLista);
    socket.on('quiosco:live:producto_actualizado', onProductoActualizado);
    socket.on('quiosco:live:modo_cliente', onModoCliente);
    socket.on('quiosco:live:status', onStatus);
    socket.on('quiosco:live:error', onError);
    socket.on('quiosco:live:closed', onClosed);

    return () => {
      socket.off('quiosco:live:ready', onReady);
      socket.off('quiosco:live:audio-out', onAudioOut);
      socket.off('quiosco:live:interrupted', onInterrupted);
      socket.off('quiosco:live:transcript', onTranscript);
      socket.off('quiosco:live:productos', onProductos);
      socket.off('quiosco:live:carrito', onCarrito);
      socket.off('quiosco:live:facturar', onFacturar);
      socket.off('quiosco:live:habilidad', onHabilidad);
      socket.off('quiosco:live:habilidades', onHabilidadesLista);
      socket.off('quiosco:live:producto_actualizado', onProductoActualizado);
      socket.off('quiosco:live:modo_cliente', onModoCliente);
      socket.off('quiosco:live:status', onStatus);
      socket.off('quiosco:live:error', onError);
      socket.off('quiosco:live:closed', onClosed);
      clearInterval(cierreIntervalRef.current);
      clearTimeout(cierreTimerRef.current);
      clearTimeout(skillTimerRef.current);
    };
  }, [emitirFacturaDirecta, cerrarSesion, cargarHabilidades, mostrarBannerSkill]);

  // Máquina de estados controlada por reconocimiento facial (estable usando rostroActualRef)
  useEffect(() => {
    if (!camaraActiva || !modelosListos) return;

    const timer = setInterval(async () => {
      const estado = estadoRef.current;
      const rostro = rostroActualRef.current;

      if (rostro) {
        ausenciaDesdeRef.current = null;

        if (estado === 'ESPERA') {
          if (!rostroDesdeRef.current) {
            rostroDesdeRef.current = Date.now();
          } else if (Date.now() - rostroDesdeRef.current >= 900) {
            rostroDesdeRef.current = null;
            if (rostro.tipo === 'empleado') {
              if (
                autenticandoFacialRef.current ||
                Date.now() - ultimoFalloFacialRef.current < 8000 ||
                !Array.isArray(rostro.descriptor)
              ) {
                return;
              }
              autenticandoFacialRef.current = true;
              setEmpleadoDetectado(rostro.persona);
              setEstadoQuiosco('EMPLEADO');
              try {
                const res = await api.quiosco.accesoFacial({ descriptor: rostro.descriptor });
                await iniciarLive({ interno: res.usuario, tokenInterno: res.tokenInterno });
              } catch {
                ultimoFalloFacialRef.current = Date.now();
                setEmpleadoDetectado(null);
                setEstadoQuiosco('ESPERA');
              } finally {
                autenticandoFacialRef.current = false;
              }
            } else if (autoLiveRef.current) {
              iniciarLive({
                cliente: rostro.tipo === 'cliente' ? rostro.persona : null,
              });
            }
          }
        } else if (estado === 'EN_ESTANTE') {
          if (liveClientRef.current) liveClientRef.current.muted = silenciadoManual;
          setEstadoQuiosco('ATENDIENDO');
          ultimaInteraccionRef.current = Date.now();
          toast('Bienvenido de vuelta', { icon: '✨' });
        }
      } else {
        rostroDesdeRef.current = null;

        if (estado === 'EMPLEADO' && !autenticandoFacialRef.current) {
          if (!ausenciaDesdeRef.current) {
            ausenciaDesdeRef.current = Date.now();
          } else if (Date.now() - ausenciaDesdeRef.current >= 4000) {
            setEmpleadoDetectado(null);
            setEstadoQuiosco('ESPERA');
            ausenciaDesdeRef.current = null;
          }
        } else if (estado === 'ATENDIENDO') {
          const hablandoActivo =
            modoPagoActivoRef.current ||
            Boolean(liveClientRef.current?.isBotSpeaking()) ||
            micDetectandoVozRef.current ||
            (Date.now() - ultimaInteraccionRef.current < 15000);
          if (hablandoActivo) {
            ausenciaDesdeRef.current = null;
          } else if (!ausenciaDesdeRef.current) {
            ausenciaDesdeRef.current = Date.now();
          } else if (Date.now() - ausenciaDesdeRef.current >= 12000) {
            if (liveClientRef.current) liveClientRef.current.muted = true;
            setEstadoQuiosco('EN_ESTANTE');
          }
        } else if (estado === 'EN_ESTANTE') {
          const sinVozNiRostro = Date.now() - (ausenciaDesdeRef.current || Date.now());
          const limiteMs = carritoRef.current.length > 0 ? 90000 : 45000;
          if (sinVozNiRostro >= limiteMs) {
            cerrarSesion(true);
          }
        }
      }
    }, 500);

    return () => clearInterval(timer);
  }, [camaraActiva, modelosListos, silenciadoManual, iniciarLive, cerrarSesion]);

  const capturarFrameBase64 = () => {
    const video = videoRef.current;
    if (!video || !camaraActiva || video.readyState < 2) {
      throw new Error('Activa la cámara primero.');
    }
    const tmp = document.createElement('canvas');
    tmp.width = 640;
    tmp.height = 480;
    tmp.getContext('2d').drawImage(video, 0, 0, tmp.width, tmp.height);
    return tmp.toDataURL('image/jpeg', 0.75).split(',')[1];
  };

  const mostrarPieza = () => {
    try {
      const base64 = capturarFrameBase64();
      if (liveClientRef.current) {
        socket.emit('quiosco:live:frame', { data: base64 });
        socket.emit('quiosco:live:text', {
          text: 'El cliente te está mostrando esta pieza o producto en cámara. Identifícalo y busca algo real en el inventario.'
        });
        toast.success('Muestra enviada al asistente');
      } else {
        api.quiosco.analizarMuestra({ imagenBase64: base64 }).then(res => {
          if (Array.isArray(res.productos_similares)) setProductosSugeridos(res.productos_similares);
          setMensajes(prev => [...prev, { role: 'assistant', content: res.respuesta }]);
        }).catch(err => toast.error(err.message));
      }
    } catch (err) {
      toast.error(err.message);
    }
  };

  const totalUSD = carrito.reduce((acc, i) => acc + Number(i.precio_venta_usd) * i.cantidad, 0);
  const igtfUSD = metodoPago === 'Divisas' ? totalUSD * 0.03 : 0;
  const totalFinalUSD = totalUSD + igtfUSD;
  const totalVES = totalFinalUSD * tasaBCV;

  const procesarCapturePago = async (imagenBase64) => {
    setValidandoCapture(true);
    try {
      const res = await api.quiosco.validarCapture({
        imagenBase64,
        montoEsperadoUsd: totalFinalUSD,
        montoEsperadoVes: totalVES,
      });

      if (res.datos?.es_comprobante || res.verificado_banco) {
        toast.success('✅ Capture validado · Emitiendo factura fiscal...');
        if (carritoRef.current.length > 0) {
          await emitirFacturaDirecta({ pagoConfirmadoPorCapture: true });
        } else {
          setMensajes(prev => [...prev, { role: 'assistant', content: res.respuesta }]);
          if (liveClientRef.current) {
            socket.emit('quiosco:live:text', {
              text: `Resultado del capture de pago: ${res.respuesta}`
            });
          }
        }
      } else {
        toast.error('No se vio un comprobante claro. Acércalo más o sube un capture.');
        if (liveClientRef.current) {
          socket.emit('quiosco:live:text', {
            text: 'No logré ver claro el comprobante de pago en cámara. Pídele amablemente que acerque el teléfono o use Subir Capture.'
          });
        }
      }
    } catch (err) {
      toast.error(err.message);
    } finally {
      setValidandoCapture(false);
    }
  };

  const validarCapturePago = async () => {
    try {
      const base64 = capturarFrameBase64();
      await procesarCapturePago(base64);
    } catch (err) {
      toast.error(err.message);
    }
  };

  const subirCaptureEjemplo = (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const reader = new FileReader();
    reader.onload = async () => {
      const result = String(reader.result || '');
      const base64 = result.includes(',') ? result.split(',')[1] : result;
      if (base64) await procesarCapturePago(base64);
    };
    reader.readAsDataURL(file);
  };

  const aprobarCaptureDemo = async () => {
    if (carritoRef.current.length === 0) return;
    toast.success('⚡ Capture ejemplo aprobado · Emitiendo factura fiscal...');
    await emitirFacturaDirecta({ pagoConfirmadoPorCapture: true });
  };

  const enviarTextoManual = async (e) => {
    e.preventDefault();
    const limpio = inputTexto.trim();
    if (!limpio || enviandoTexto) return;

    setInputTexto('');
    ultimaInteraccionRef.current = Date.now();

    if (liveClientRef.current && liveConectado) {
      setMensajes(prev => [...prev, { role: 'user', content: limpio }]);
      socket.emit('quiosco:live:text', { text: limpio });
      return;
    }

    setEnviandoTexto(true);
    setMensajes(prev => [...prev, { role: 'user', content: limpio }]);
    try {
      const resp = await api.quiosco.chat({
        mensaje: limpio,
        historial: mensajes.slice(-6),
        carrito,
        cliente: clienteActual,
      });
      if (Array.isArray(resp.productos_sugeridos)) setProductosSugeridos(resp.productos_sugeridos);
      setMensajes(prev => [...prev, { role: 'assistant', content: resp.respuesta }]);
    } catch (err) {
      toast.error(err.message);
    } finally {
      setEnviandoTexto(false);
    }
  };

  const verificarAccesoInterno = async (e) => {
    e.preventDefault();
    if (!claveInterna.trim()) return;
    setValidandoInterno(true);
    try {
      const res = await api.quiosco.accesoInterno({
        usuario_id: empleadoDetectado?.id || null,
        usuario: usuarioLoginInterno.trim(),
        password: claveInterna,
      });
      setClaveInterna('');
      setModalInternoAbierto(false);
      setDrawerAbierto(null);
      await iniciarLive({ interno: res.usuario, tokenInterno: res.tokenInterno });
    } catch (err) {
      toast.error(err.message || 'Clave inválida');
    } finally {
      setValidandoInterno(false);
    }
  };

  const abrirModalRostro = async () => {
    if (!camaraActiva) setCamaraActiva(true);
    setModalRostroAbierto(true);
    try {
      const [usrs, clis] = await Promise.all([
        api.usuarios.listar().catch(() => []),
        api.contribuyentes.listar().catch(() => []),
      ]);
      setListaUsuarios(Array.isArray(usrs) ? usrs : []);
      setListaClientes(Array.isArray(clis) ? clis : []);
    } catch {
      // Ignorar si alguno falla
    }
  };

  const registrarRostroActual = async (e) => {
    e.preventDefault();
    if (!idSeleccionadoRostro) {
      toast.error('Selecciona a la persona primero.');
      return;
    }
    setGuardandoRostro(true);
    try {
      const descriptor = await capturarDescriptor();
      await api.quiosco.guardarRostro({
        tipo: tipoRegistroRostro,
        id: idSeleccionadoRostro,
        descriptor,
      });
      await cargarRostros();
      setModalRostroAbierto(false);
      setIdSeleccionadoRostro('');
      toast.success('Rostro registrado localmente');
    } catch (err) {
      toast.error(err.message);
    } finally {
      setGuardandoRostro(false);
    }
  };

  const crearSkillManual = async (e) => {
    e.preventDefault();
    if (!nuevaSkillTitulo.trim() || !nuevaSkillInstruccion.trim()) return;
    setGuardandoSkill(true);
    try {
      const creada = await api.quiosco.crearHabilidad({
        titulo: nuevaSkillTitulo.trim(),
        categoria: nuevaSkillCategoria,
        disparador: nuevaSkillDisparador.trim(),
        instruccion: nuevaSkillInstruccion.trim(),
      });
      setHabilidades(prev => [creada, ...prev]);
      setNuevaSkillTitulo('');
      setNuevaSkillDisparador('');
      setNuevaSkillInstruccion('');
      mostrarBannerSkill(`Skill guardada: ${creada.titulo}`);
      toast.success('Skill guardada en PostgreSQL');
    } catch (err) {
      toast.error(err.message);
    } finally {
      setGuardandoSkill(false);
    }
  };

  const toggleSkill = async (skill) => {
    try {
      const updated = await api.quiosco.actualizarHabilidad(skill.id, { activo: !skill.activo });
      setHabilidades(prev => prev.map(h => h.id === skill.id ? updated : h));
      toast.success(updated.activo ? 'Skill activada' : 'Skill pausada');
    } catch (err) {
      toast.error(err.message);
    }
  };

  const retomarPedidoAnterior = () => {
    const reciente = leerPedidoReciente();
    if (!reciente) {
      setPedidoAnterior(null);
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
    if (liveClientRef.current) {
      socket.emit('quiosco:live:text', { text: 'El cliente decidió conservar su pedido anterior. Confírmale los productos y pregunta qué más necesita.' });
    }
  };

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
        toast.success(`Cliente: ${existente.razon_social}`);
        return;
      }
      if (!nombreCliente.trim()) {
        toast('Ingresa el Nombre para registrarlo.', { icon: '📝' });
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
      toast.success(`Registrado: ${nuevo.razon_social}`);
    } catch (err) {
      toast.error(err.message);
    }
  };

  const agregarAlCarrito = (prod) => {
    ultimaInteraccionRef.current = Date.now();
    setCarrito(prev => {
      const existe = prev.find(i => i.id === prod.id);
      if (existe) return prev.map(i => i.id === prod.id ? { ...i, cantidad: i.cantidad + 1 } : i);
      return [...prev, { ...prod, cantidad: 1 }];
    });
  };

  const cambiarCantidad = (id, delta) => {
    ultimaInteraccionRef.current = Date.now();
    setCarrito(prev => prev
      .map(i => i.id === id ? { ...i, cantidad: i.cantidad + delta } : i)
      .filter(i => i.cantidad > 0));
  };

  const badge = ESTADOS_UI[estadoQuiosco] || ESTADOS_UI.ESPERA;
  const ultimoUsuarioMsg = [...mensajes].reverse().find(m => m.role === 'user');
  const ultimoAsistenteMsg = [...mensajes].reverse().find(m => m.role === 'assistant');
  const habilidadesActivasCount = habilidades.filter(h => h.activo).length;
  const mostrarPanelContextual =
    carrito.length > 0 ||
    productosSugeridos.length > 0 ||
    Boolean(ultimaFactura) ||
    Boolean(pedidoAnterior && carrito.length === 0);

  const esModoDueno = Boolean(usuarioAutorizado);
  const nombreSaludoUi = esModoDueno
    ? (/^dueño\b/i.test(String(usuarioAutorizado?.nombre_completo || '').trim())
      ? 'jefe'
      : String(usuarioAutorizado?.nombre_completo || '').trim())
    : '';

  const cuentaPrincipal = cuentasBancarias.find(c => c.moneda_codigo === 'VES') || cuentasBancarias[0];
  const bancoMostrar = pagoMovilBanco || cuentaPrincipal?.banco_nombre || 'Banco de Venezuela';
  const numeroCuentaMostrar = cuentaPrincipal?.numero_cuenta || '0102-0000-00-0000000000';
  const rifEmpresaMostrar = inquilino?.rif || 'V-080557848';
  const qrPayload = `PAGO MOVIL | ${inquilino?.nombre_empresa || 'Griskmon'} | Banco: ${bancoMostrar} | RIF: ${rifEmpresaMostrar} | Tel: ${pagoMovilTel} | Monto: Bs. ${totalVES.toFixed(2)}`;
  const urlAgenteMovil = `${window.location.protocol}//${lanHost}${window.location.port ? `:${window.location.port}` : ''}/?agente=1&rif=${encodeURIComponent(rifEmpresaMostrar)}`;

  return (
    <div
      ref={stageRef}
      className="relative h-screen w-screen bg-slate-950 text-white overflow-hidden flex flex-col justify-between p-4 sm:p-6 select-none"
    >
      {/* Input oculto para subir capture de ejemplo */}
      <input
        ref={inputCaptureFileRef}
        type="file"
        accept="image/*"
        className="hidden"
        onChange={subirCaptureEjemplo}
      />

      {/* Resplandor ambiental azul-grisáceo estilo cine */}
      <div className="pointer-events-none absolute inset-0 overflow-hidden">
        <div
          className={`absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 w-[580px] h-[580px] rounded-full blur-[130px] opacity-25 transition-colors duration-700 ${
            esModoDueno
              ? 'bg-amber-400/70'
              : estadoQuiosco === 'ATENDIENDO'
              ? 'bg-sky-400'
              : 'bg-slate-400'
          }`}
        />
      </div>

      {/* HUD Superior Minimalista con Left Arrow protegido */}
      <header className="relative z-10 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <button
            onClick={solicitarSalidaBot}
            title="Salir del módulo Bot (solo usuario habilitado)"
            className="w-9 h-9 rounded-full bg-white/5 hover:bg-white/15 border border-white/10 backdrop-blur-md flex items-center justify-center text-slate-200 hover:text-white transition"
            aria-label="Volver al ERP"
          >
            <svg viewBox="0 0 24 24" className="w-4 h-4 fill-none stroke-current" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M19 12H5" />
              <path d="M12 19l-7-7 7-7" />
            </svg>
          </button>

          <div className="flex items-center gap-2.5 px-4 py-2 rounded-full bg-white/5 backdrop-blur-md border border-white/10">
            <span className={`w-2 h-2 rounded-full ${esModoDueno ? 'bg-amber-400 animate-pulse' : `${badge.color} ${estadoQuiosco === 'ATENDIENDO' ? 'animate-pulse' : ''}`}`} />
            <span className="text-xs font-bold tracking-wide text-slate-100">
              {inquilino?.nombre_empresa || 'Griskmon Quiosco'}
            </span>
            <span className="text-[11px] text-slate-400">·</span>
            <span className="text-[11px] font-semibold text-sky-200">
              {esModoDueno ? `👑 ${usuarioAutorizado.nombre_completo} (${usuarioAutorizado.rol})` : badge.label}
            </span>
            <span className="hidden sm:inline text-[11px] text-slate-500">·</span>
            <span className="hidden sm:inline text-[11px] font-mono text-emerald-400">
              BCV {tasaBCV.toFixed(2)}
            </span>
          </div>
        </div>

        <div className="flex items-center gap-2">
          {estadoQuiosco !== 'ESPERA' && estadoQuiosco !== 'EMPLEADO' && (
            <>
              <button
                onClick={() => {
                  const next = !silenciadoManual;
                  setSilenciadoManual(next);
                  if (liveClientRef.current) liveClientRef.current.muted = next;
                }}
                title={silenciadoManual ? 'Activar micrófono' : 'Silenciar micrófono'}
                className={`px-3 py-2 rounded-full text-xs font-bold backdrop-blur-md border transition ${
                  silenciadoManual
                    ? 'bg-amber-500 text-slate-950 border-amber-400'
                    : 'bg-white/5 hover:bg-white/10 text-slate-200 border-white/10'
                }`}
              >
                {silenciadoManual ? '🔇' : '🎙️'}
              </button>
              <button
                onClick={mostrarPieza}
                title="Mostrar pieza en cámara"
                className="px-3 py-2 rounded-full text-xs font-bold bg-white/5 hover:bg-white/10 text-amber-200 border border-white/10 backdrop-blur-md transition"
              >
                📸 Pieza
              </button>
              <button
                onClick={validarCapturePago}
                disabled={validandoCapture}
                title="Validar capture de pago con cámara"
                className="px-3 py-2 rounded-full text-xs font-bold bg-white/5 hover:bg-white/10 text-sky-200 border border-white/10 backdrop-blur-md transition disabled:opacity-40"
              >
                {validandoCapture ? '...' : '🧾 Capture'}
              </button>
              <button
                onClick={() => cerrarSesion(false)}
                title="Pasar a modo espera"
                className="px-3 py-2 rounded-full text-xs font-bold bg-rose-500/20 hover:bg-rose-500/40 text-rose-200 border border-rose-500/30 backdrop-blur-md transition"
              >
                🚪 Espera
              </button>
            </>
          )}

          <button
            onClick={() => setModalQrMovil(true)}
            title="Abrir QR para hablar desde el teléfono sin cámara facial"
            className="px-3.5 py-2 rounded-full text-xs font-bold bg-sky-500/15 hover:bg-sky-500/25 text-sky-200 border border-sky-400/30 backdrop-blur-md transition"
          >
            📱 QR Móvil
          </button>

          <button
            onClick={() => setDrawerAbierto(d => d === 'skills' ? null : 'skills')}
            className="px-3.5 py-2 rounded-full text-xs font-bold bg-white/5 hover:bg-white/10 text-slate-100 border border-white/10 backdrop-blur-md transition"
          >
            🧠 {habilidadesActivasCount}
          </button>

          <button
            onClick={togglePantallaCompleta}
            title={pantallaCompleta ? 'Salir de pantalla completa' : 'Pantalla completa'}
            className="px-3 py-2 rounded-full text-xs font-bold bg-white/5 hover:bg-white/10 text-slate-200 border border-white/10 backdrop-blur-md transition"
          >
            {pantallaCompleta ? '🗗' : '⛶'}
          </button>

          <button
            onClick={() => setDrawerAbierto(d => d === 'ajustes' ? null : 'ajustes')}
            title="Ajustes del Quiosco"
            className="px-3 py-2 rounded-full text-xs font-bold bg-white/5 hover:bg-white/10 text-slate-200 border border-white/10 backdrop-blur-md transition"
          >
            ⚙️
          </button>
        </div>
      </header>

      {/* Escenario Central: Rostro Holográfico Humano + Subtítulos Cinematográficos */}
      <main className="relative z-10 flex-1 flex flex-col items-center justify-center text-center py-4 px-4">
        <HolographicFace
          genero={generoVoz}
          botNivel={botNivel}
          micNivel={micNivel}
          micDetectandoVoz={micDetectandoVoz}
          estado={estadoQuiosco}
          liveConectado={liveConectado}
          esModoDueno={esModoDueno}
          faseTool={faseTool}
          onClick={() => {
            if (estadoQuiosco === 'ESPERA' || !liveConectado) {
              iniciarLive({ interno: usuarioAutorizado });
            } else if (estadoQuiosco === 'EN_ESTANTE') {
              if (liveClientRef.current) liveClientRef.current.muted = silenciadoManual;
              setEstadoQuiosco('ATENDIENDO');
              ultimaInteraccionRef.current = Date.now();
              ausenciaDesdeRef.current = null;
              toast('Micrófono reactivado', { icon: '🎙️' });
            }
          }}
        />

        {/* Subtítulos limpios */}
        <div className="mt-5 max-w-2xl space-y-2.5">
          {!ultimoAsistenteMsg && !ultimoUsuarioMsg ? (
            <p className="text-sm sm:text-base font-medium text-slate-300 tracking-wide">
              {esModoDueno
                ? `Hola, ${nombreSaludoUi}. Dime qué orden deseas darme o qué regla quieres enseñarme.`
                : estadoQuiosco === 'ATENDIENDO'
                ? 'Habla con naturalidad, estoy escuchando...'
                : 'Acércate al mostrador o toca el rostro para conversar.'}
            </p>
          ) : (
            <div className="space-y-2">
              {ultimoUsuarioMsg && (
                <p className="text-xs sm:text-sm text-slate-400 italic select-text">
                  &ldquo;{ultimoUsuarioMsg.content}&rdquo;
                </p>
              )}
              {ultimoAsistenteMsg && (
                <p className="text-base sm:text-lg font-semibold text-slate-100 leading-relaxed select-text">
                  {ultimoAsistenteMsg.content}
                </p>
              )}
            </div>
          )}

          {skillReciente && (
            <div className="inline-flex items-center gap-2 px-4 py-1.5 rounded-full bg-amber-400/15 border border-amber-400/35 text-amber-200 text-xs font-bold backdrop-blur-md">
              <span>🧠</span>
              <span>{skillReciente}</span>
            </div>
          )}
        </div>
      </main>

      {/* Pie inferior: Cámara PiP discreta en esquina inferior izquierda */}
      <footer className="relative z-10 flex items-end justify-between gap-4">
        <div
          onClick={() => setCamaraActiva(v => !v)}
          title="Clic para pausar o activar cámara"
          className="cursor-pointer group relative w-36 sm:w-44 aspect-video rounded-2xl bg-slate-900/90 border border-white/10 overflow-hidden shadow-xl"
        >
          <video
            ref={videoRef}
            autoPlay
            playsInline
            muted
            className={`w-full h-full object-cover scale-x-[-1] ${camaraActiva ? 'block' : 'hidden'}`}
          />
          {!camaraActiva && (
            <div className="w-full h-full flex flex-col items-center justify-center text-slate-400 text-[10px] font-bold">
              <span>📷</span>
              <span>Cámara pausada</span>
            </div>
          )}
          <div className="absolute inset-x-0 bottom-0 px-2 py-1 bg-gradient-to-t from-black/80 to-transparent flex items-center justify-between text-[10px] font-bold">
            <span className="truncate text-slate-200">
              {rostroActual
                ? rostroActual.tipo === 'empleado'
                  ? `👔 ${rostroActual.persona.nombre_completo}`
                  : rostroActual.tipo === 'cliente'
                  ? `🙋 ${rostroActual.persona.razon_social}`
                  : `🧑 ${rostroActual.pctAncho}%${cantidadRostros > 1 ? ` · ${cantidadRostros}` : ''}`
                : camaraActiva ? (modelosListos ? '● Visión activa' : 'Cargando...') : 'Off'}
            </span>
          </div>
          {(errorCamara || errorModelos) && (
            <span className="absolute top-1 left-1 px-1.5 py-0.5 rounded bg-rose-600 text-[9px]">Error</span>
          )}
        </div>
      </footer>

      {/* Panel Contextual Flotante (Factura Minimalista + QR + Capture o Carrito) */}
      {mostrarPanelContextual && (
        <div className="relative mt-3 md:mt-0 md:absolute md:right-6 md:top-20 z-20 w-full md:w-[410px] max-h-[75vh] overflow-y-auto bg-slate-900/92 backdrop-blur-2xl border border-sky-200/20 rounded-3xl p-4 shadow-2xl space-y-3 text-xs">
          {pedidoAnterior && carrito.length === 0 && (
            <div className="bg-sky-500/15 border border-sky-400/30 rounded-2xl p-3 flex items-center justify-between gap-2">
              <span className="text-sky-100">
                Pedido previo ({pedidoAnterior.minutos}m): {pedidoAnterior.carrito.map(i => `${i.cantidad}x ${i.nombre_producto}`).join(', ')}
              </span>
              <div className="flex gap-1.5 shrink-0">
                <button onClick={retomarPedidoAnterior} className="px-2.5 py-1 rounded-lg bg-sky-500 text-white font-bold">Retomar</button>
                <button onClick={() => { localStorage.removeItem(STORAGE_ULTIMO_PEDIDO); setPedidoAnterior(null); }} className="px-2 py-1 rounded-lg bg-white/10 text-slate-300">✕</button>
              </div>
            </div>
          )}

          {ultimaFactura && (
            <div className="bg-emerald-500/15 border border-emerald-400/35 rounded-2xl p-3 flex items-center justify-between gap-2">
              <span className="text-emerald-200 font-semibold">
                ✅ Pago aprobado · Factura fiscal emitida ({ultimaFactura.numero_factura || ultimaFactura.documento?.numero_factura}) · ${Number(ultimaFactura.total_final_usd ?? 0).toFixed(2)}
              </span>
              <button onClick={() => setUltimaFactura(null)} className="px-2 py-0.5 rounded bg-white/10 text-slate-200">✕</button>
            </div>
          )}

          {/* Factura Minimalista con QR de Pago Móvil / Transferencia esperando Capture */}
          {modoPagoActivo && carrito.length > 0 ? (
            <div className="space-y-3">
              <div className="flex items-center justify-between border-b border-white/10 pb-2.5">
                <div>
                  <p className="text-[10px] font-black uppercase tracking-[0.2em] text-sky-300">Factura de Pago</p>
                  <p className="text-sm font-bold text-white truncate">{inquilino?.nombre_empresa || 'Griskmon'}</p>
                </div>
                <button
                  onClick={() => setModoPagoActivo(false)}
                  className="px-2.5 py-1 rounded-lg bg-white/5 hover:bg-white/10 text-slate-300 text-[11px]"
                >
                  Editar
                </button>
              </div>

              {/* Resumen mínimo del pedido */}
              <div className="space-y-1 max-h-28 overflow-y-auto pr-1">
                {carrito.map(item => (
                  <div key={item.id} className="flex items-center justify-between text-slate-200">
                    <span className="truncate pr-2">{item.cantidad} × {item.nombre_producto}</span>
                    <span className="font-mono font-semibold text-slate-100">
                      ${(Number(item.precio_venta_usd) * item.cantidad).toFixed(2)}
                    </span>
                  </div>
                ))}
              </div>

              <div className="flex items-center justify-between py-2 px-3 rounded-2xl bg-white/5 border border-white/10">
                <span className="text-slate-300 font-semibold">Total a Pagar</span>
                <div className="text-right">
                  <div className="text-sm font-black text-emerald-400">Bs. {totalVES.toFixed(2)}</div>
                  <div className="text-[10px] font-mono text-slate-400">Ref. ${totalFinalUSD.toFixed(2)}</div>
                </div>
              </div>

              {/* Datos del cliente y método */}
              <form onSubmit={buscarORegistrarCliente} className="grid grid-cols-2 gap-1.5">
                <input
                  type="text"
                  value={rifCliente}
                  onChange={e => setRifCliente(e.target.value)}
                  placeholder="RIF / Cédula"
                  className="px-2.5 py-1.5 rounded-xl bg-white/5 border border-white/10 text-white placeholder-slate-500"
                />
                <input
                  type="text"
                  value={nombreCliente}
                  onChange={e => setNombreCliente(e.target.value)}
                  placeholder="Nombre o Razón Social"
                  className="px-2.5 py-1.5 rounded-xl bg-white/5 border border-white/10 text-white placeholder-slate-500"
                />
              </form>

              <select
                value={metodoPago}
                onChange={e => setMetodoPago(e.target.value)}
                className="w-full px-3 py-2 rounded-xl bg-slate-800 border border-white/10 text-white font-semibold"
              >
                {METODOS_PAGO.map(m => (
                  <option key={m} value={m}>{m === 'Divisas' ? 'Divisas (+3% IGTF)' : m}</option>
                ))}
              </select>

              {/* Bloque QR y Datos Bancarios para Pago Móvil / Transferencia */}
              {esMetodoElectronico(metodoPago) ? (
                <div className="flex items-center gap-3 p-3 rounded-2xl bg-slate-950/75 border border-sky-300/20">
                  <div className="shrink-0 bg-white p-2 rounded-xl shadow">
                    <QRCodeSVG value={qrPayload} size={104} level="M" />
                  </div>
                  <div className="min-w-0 space-y-1 text-[11px]">
                    <p className="text-[10px] font-black uppercase tracking-wider text-sky-300">
                      {metodoPago === 'Transferencia' ? 'Datos Transferencia' : metodoPago === 'Zelle' ? 'Pago Electrónico' : 'Datos Pago Móvil'}
                    </p>
                    <p className="text-slate-200 truncate"><span className="text-slate-400">Banco:</span> {bancoMostrar}</p>
                    <p className="text-slate-200 font-mono"><span className="text-slate-400 font-sans">RIF:</span> {rifEmpresaMostrar}</p>
                    {metodoPago === 'Transferencia' ? (
                      <p className="text-slate-200 font-mono text-[10px] break-all">
                        <span className="text-slate-400 font-sans">Cuenta:</span> {numeroCuentaMostrar}
                      </p>
                    ) : (
                      <p className="text-slate-200 font-mono"><span className="text-slate-400 font-sans">Tel:</span> {pagoMovilTel}</p>
                    )}
                    <p className="text-emerald-400 font-bold">Bs. {totalVES.toFixed(2)}</p>
                  </div>
                </div>
              ) : null}

              {/* Acciones de captura / confirmación */}
              <div className="grid grid-cols-2 gap-2">
                <button
                  onClick={validarCapturePago}
                  disabled={validandoCapture || facturando}
                  className="py-2 rounded-xl bg-sky-500 hover:bg-sky-400 text-slate-950 font-black disabled:opacity-40"
                >
                  {validandoCapture ? 'Leyendo...' : '📸 Capture Cámara'}
                </button>
                <button
                  onClick={() => inputCaptureFileRef.current?.click()}
                  disabled={validandoCapture || facturando}
                  className="py-2 rounded-xl bg-white/10 hover:bg-white/15 text-white font-bold disabled:opacity-40"
                >
                  📎 Subir Capture
                </button>
              </div>

              <button
                onClick={aprobarCaptureDemo}
                disabled={facturando || validandoCapture}
                className="w-full py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-black disabled:opacity-40"
              >
                {facturando ? 'Emitiendo al ente fiscal...' : '⚡ Aprobar Capture Ejemplo y Emitir Factura'}
              </button>
            </div>
          ) : (
            <>
              {productosSugeridos.length > 0 && (
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between text-[10px] font-black uppercase tracking-widest text-slate-400">
                    <span>Productos mostrados</span>
                    <button onClick={() => setProductosSugeridos([])} className="text-slate-500 hover:text-slate-300">Ocultar</button>
                  </div>
                  <div className="space-y-1.5 max-h-36 overflow-y-auto pr-1">
                    {productosSugeridos.map(p => (
                      <div key={p.id} className="flex items-center justify-between gap-2 p-2 rounded-xl bg-white/5 border border-white/5">
                        <div className="min-w-0">
                          <p className="font-bold text-slate-100 truncate">{p.nombre_producto}</p>
                          <p className="text-[10px] text-slate-400">
                            ${Number(p.precio_venta_usd).toFixed(2)} · Bs. {Math.round(Number(p.precio_venta_usd) * tasaBCV)}
                          </p>
                        </div>
                        <button onClick={() => agregarAlCarrito(p)} className="shrink-0 px-2.5 py-1 rounded-lg bg-sky-500 hover:bg-sky-400 text-white font-bold">
                          +
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {carrito.length > 0 && (
                <div className="space-y-2.5 pt-2 border-t border-white/10">
                  <div className="flex items-center justify-between">
                    <span className="text-[10px] font-black uppercase tracking-widest text-slate-400">Pedido activo</span>
                    <span className="font-black text-emerald-400">${totalFinalUSD.toFixed(2)} · Bs. {Math.round(totalVES)}</span>
                  </div>
                  <div className="space-y-1.5 max-h-32 overflow-y-auto">
                    {carrito.map(item => (
                      <div key={item.id} className="flex items-center justify-between bg-white/5 px-2.5 py-1.5 rounded-xl">
                        <span className="truncate pr-2 text-slate-200">{item.nombre_producto}</span>
                        <div className="flex items-center gap-1.5 shrink-0">
                          <button onClick={() => cambiarCantidad(item.id, -1)} className="w-5 h-5 rounded bg-white/10 font-bold">-</button>
                          <span className="w-4 text-center font-bold">{item.cantidad}</span>
                          <button onClick={() => cambiarCantidad(item.id, 1)} className="w-5 h-5 rounded bg-white/10 font-bold">+</button>
                        </div>
                      </div>
                    ))}
                  </div>

                  <form onSubmit={buscarORegistrarCliente} className="grid grid-cols-2 gap-1.5">
                    <input
                      type="text"
                      value={rifCliente}
                      onChange={e => setRifCliente(e.target.value)}
                      placeholder="RIF / Cédula"
                      className="px-2.5 py-1.5 rounded-xl bg-white/5 border border-white/10 text-white placeholder-slate-500"
                    />
                    <input
                      type="text"
                      value={nombreCliente}
                      onChange={e => setNombreCliente(e.target.value)}
                      placeholder="Nombre cliente"
                      className="px-2.5 py-1.5 rounded-xl bg-white/5 border border-white/10 text-white placeholder-slate-500"
                    />
                  </form>

                  <div className="flex gap-2">
                    <button
                      onClick={() => setModoPagoActivo(true)}
                      className="flex-1 py-2 rounded-xl bg-sky-500 hover:bg-sky-400 text-slate-950 font-black"
                    >
                      💳 Factura y QR
                    </button>
                    <button
                      onClick={() => emitirFacturaDirecta()}
                      disabled={facturando}
                      className="px-4 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-black disabled:opacity-40"
                    >
                      {facturando ? '...' : 'Facturar'}
                    </button>
                  </div>
                </div>
              )}
            </>
          )}
        </div>
      )}

      {/* Drawer Oculto: Skills aprendidas + Ajustes */}
      {drawerAbierto && (
        <div className="fixed inset-0 z-40 flex justify-end bg-black/50 backdrop-blur-sm" onClick={() => setDrawerAbierto(null)}>
          <aside
            onClick={e => e.stopPropagation()}
            className="w-full max-w-md h-full bg-slate-900 border-l border-white/10 p-6 overflow-y-auto space-y-5 text-slate-100 shadow-2xl"
          >
            <div className="flex items-center justify-between border-b border-white/10 pb-3">
              <div className="flex gap-2">
                <button
                  onClick={() => setDrawerAbierto('skills')}
                  className={`px-3 py-1.5 rounded-xl text-xs font-bold ${drawerAbierto === 'skills' ? 'bg-amber-400 text-slate-950' : 'bg-white/5 text-slate-300'}`}
                >
                  🧠 Skills ({habilidadesActivasCount})
                </button>
                <button
                  onClick={() => setDrawerAbierto('ajustes')}
                  className={`px-3 py-1.5 rounded-xl text-xs font-bold ${drawerAbierto === 'ajustes' ? 'bg-sky-500 text-white' : 'bg-white/5 text-slate-300'}`}
                >
                  ⚙️ Ajustes
                </button>
              </div>
              <button onClick={() => setDrawerAbierto(null)} className="px-2.5 py-1 rounded-lg bg-white/5 text-slate-400 hover:text-white text-xs">✕</button>
            </div>

            {drawerAbierto === 'skills' ? (
              <div className="space-y-4">
                <p className="text-xs text-slate-400">
                  Cuando la cámara te reconoce como dueño o empleado, puedes decirle en lenguaje natural: &ldquo;Aprende que...&rdquo; y quedará guardado aquí permanentemente.
                </p>

                <form onSubmit={crearSkillManual} className="bg-white/5 border border-white/10 rounded-2xl p-3.5 space-y-2.5 text-xs">
                  <div className="text-[10px] font-black uppercase tracking-wider text-amber-300">Enseñar regla manual</div>
                  <input
                    type="text"
                    value={nuevaSkillTitulo}
                    onChange={e => setNuevaSkillTitulo(e.target.value)}
                    placeholder="Título corto (ej. Descuento al mayor)"
                    className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-white/10 text-white"
                    required
                  />
                  <div className="grid grid-cols-2 gap-2">
                    <select
                      value={nuevaSkillCategoria}
                      onChange={e => setNuevaSkillCategoria(e.target.value)}
                      className="px-3 py-2 rounded-xl bg-slate-950 border border-white/10 text-white"
                    >
                      <option value="ventas">Ventas</option>
                      <option value="pagos">Pagos</option>
                      <option value="garantia">Garantía</option>
                      <option value="horario">Horario</option>
                      <option value="general">General</option>
                    </select>
                    <input
                      type="text"
                      value={nuevaSkillDisparador}
                      onChange={e => setNuevaSkillDisparador(e.target.value)}
                      placeholder="Cuándo aplica (opcional)"
                      className="px-3 py-2 rounded-xl bg-slate-950 border border-white/10 text-white"
                    />
                  </div>
                  <textarea
                    rows={2}
                    value={nuevaSkillInstruccion}
                    onChange={e => setNuevaSkillInstruccion(e.target.value)}
                    placeholder="Instrucción exacta que debe cumplir el asistente..."
                    className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-white/10 text-white"
                    required
                  />
                  <button
                    type="submit"
                    disabled={guardandoSkill}
                    className="w-full py-2 rounded-xl bg-amber-400 hover:bg-amber-300 text-slate-950 font-black"
                  >
                    {guardandoSkill ? 'Guardando...' : '+ Guardar Skill'}
                  </button>
                </form>

                <div className="space-y-2">
                  {habilidades.length === 0 ? (
                    <p className="text-xs text-slate-500 text-center py-4">Aún no hay skills guardadas.</p>
                  ) : (
                    habilidades.map(h => (
                      <div key={h.id} className={`p-3 rounded-2xl border text-xs space-y-1 ${h.activo ? 'bg-white/5 border-white/10' : 'bg-white/[0.02] border-white/5 opacity-55'}`}>
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-bold text-white">{h.titulo}</span>
                          <button
                            onClick={() => toggleSkill(h)}
                            className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${h.activo ? 'bg-emerald-500/20 text-emerald-300' : 'bg-slate-700 text-slate-300'}`}
                          >
                            {h.activo ? 'Activa' : 'Pausada'}
                          </button>
                        </div>
                        <p className="text-[11px] text-slate-300 leading-relaxed">{h.instruccion}</p>
                        <div className="flex items-center justify-between text-[10px] text-slate-500">
                          <span>#{h.categoria}{h.disparador ? ` · ${h.disparador}` : ''}</span>
                          <span>Por {h.creado_por || 'Dueño'}</span>
                        </div>
                      </div>
                    ))
                  )}
                </div>
              </div>
            ) : (
              <div className="space-y-4 text-xs">
                {/* Categoría / Plantilla asignada por SuperAdmin (Solo Lectura) */}
                <div className="p-3.5 rounded-2xl bg-sky-500/10 border border-sky-400/20 flex items-center justify-between gap-2">
                  <div>
                    <span className="text-[10px] font-black uppercase tracking-wider text-sky-300">Plantilla de Negocio Asignada</span>
                    <p className="text-xs font-bold text-white mt-0.5">{inquilino?.industria || 'General'}</p>
                  </div>
                  <span className="px-2.5 py-1 rounded-full bg-white/10 text-[10px] font-mono text-slate-300">Aislado</span>
                </div>

                {/* Voz */}
                <div className="space-y-1.5">
                  <span className="text-[10px] font-black uppercase tracking-wider text-slate-400">Voz y rostro del asistente</span>
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      onClick={() => setGeneroVoz('hombre')}
                      className={`py-2 rounded-xl font-bold ${generoVoz === 'hombre' ? 'bg-sky-600 text-white' : 'bg-white/5 text-slate-300'}`}
                    >
                      👨 Hombre
                    </button>
                    <button
                      onClick={() => setGeneroVoz('mujer')}
                      className={`py-2 rounded-xl font-bold ${generoVoz === 'mujer' ? 'bg-pink-600 text-white' : 'bg-white/5 text-slate-300'}`}
                    >
                      👩 Mujer
                    </button>
                  </div>
                </div>

                {/* Datos de Pago Móvil para QR */}
                <div className="p-3.5 rounded-2xl bg-white/5 border border-white/10 space-y-2">
                  <span className="text-[10px] font-black uppercase tracking-wider text-sky-300">Datos Pago Móvil (QR)</span>
                  <input
                    type="text"
                    value={pagoMovilBanco}
                    onChange={e => setPagoMovilBanco(e.target.value)}
                    placeholder="Banco (ej. Banco de Venezuela)"
                    className="w-full px-3 py-1.5 rounded-xl bg-slate-950 border border-white/10 text-white"
                  />
                  <input
                    type="text"
                    value={pagoMovilTel}
                    onChange={e => setPagoMovilTel(e.target.value)}
                    placeholder="Teléfono Pago Móvil (ej. 0412-0000000)"
                    className="w-full px-3 py-1.5 rounded-xl bg-slate-950 border border-white/10 text-white"
                  />
                </div>

                {/* Auto-Live */}
                <button
                  onClick={() => setAutoLivePorCamara(v => !v)}
                  className={`w-full py-2.5 rounded-xl font-bold border ${
                    autoLivePorCamara
                      ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/40'
                      : 'bg-white/5 text-slate-400 border-white/10'
                  }`}
                >
                  {autoLivePorCamara ? '🤖 Activación automática por cámara: ON' : '🤖 Activación automática por cámara: OFF'}
                </button>

                {/* Micrófono */}
                <div className="p-3.5 rounded-2xl bg-white/5 border border-white/10 space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-[10px] font-black uppercase tracking-wider text-slate-400">
                      Sensibilidad Micrófono ({micGain.toFixed(1)}x)
                    </span>
                    <span className="text-[10px] font-bold text-emerald-400">
                      {micDetectandoVoz ? '🎙️ Voz' : liveConectado ? 'Escuchando' : 'Inactivo'}
                    </span>
                  </div>
                  <div className="h-1.5 w-full bg-slate-800 rounded-full overflow-hidden">
                    <div
                      className={`h-full transition-all duration-100 ${micDetectandoVoz ? 'bg-emerald-400' : 'bg-sky-400'}`}
                      style={{ width: `${micNivel}%` }}
                    />
                  </div>
                  <input
                    type="range"
                    min="0.6"
                    max="3.5"
                    step="0.1"
                    value={micGain}
                    onChange={e => setMicGain(Number(e.target.value))}
                    className="w-full"
                  />
                  <div className="flex items-center justify-between pt-1">
                    <span className="text-[10px] font-bold text-slate-400">Filtro de ruido</span>
                    <div className="flex gap-1">
                      {['bajo', 'normal', 'alto'].map(id => (
                        <button
                          key={id}
                          type="button"
                          onClick={() => setMicFiltro(id)}
                          className={`px-2.5 py-1 rounded-lg text-[10px] font-bold capitalize ${
                            micFiltro === id ? 'bg-white text-slate-950' : 'bg-white/5 text-slate-300'
                          }`}
                        >
                          {id}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>

                {/* Distancia mínima rostro */}
                <label className="block p-3.5 rounded-2xl bg-white/5 border border-white/10">
                  <span className="text-[10px] font-black uppercase tracking-wider text-slate-400">
                    Distancia mínima rostro ({minFacePct}% del ancho)
                  </span>
                  <input
                    type="range"
                    min="8"
                    max="35"
                    value={minFacePct}
                    onChange={e => setMinFacePct(Number(e.target.value))}
                    className="w-full mt-1.5"
                  />
                </label>

                {/* Respaldo por texto */}
                <form onSubmit={enviarTextoManual} className="flex gap-2">
                  <input
                    type="text"
                    value={inputTexto}
                    onChange={e => setInputTexto(e.target.value)}
                    placeholder="Enviar instrucción por texto..."
                    className="flex-1 px-3 py-2 rounded-xl bg-slate-950 border border-white/10 text-white"
                  />
                  <button
                    type="submit"
                    disabled={enviandoTexto}
                    className="px-4 py-2 rounded-xl bg-sky-500 text-white font-bold disabled:opacity-40"
                  >
                    Enviar
                  </button>
                </form>

                {/* Acciones biométricas y acceso manual */}
                <div className="grid grid-cols-2 gap-2 pt-2 border-t border-white/10">
                  <button
                    onClick={() => { setDrawerAbierto(null); abrirModalRostro(); }}
                    className="py-2.5 rounded-xl bg-white/10 hover:bg-white/15 font-bold"
                  >
                    👤 Registrar Rostro
                  </button>
                  <button
                    onClick={() => { setDrawerAbierto(null); setModalInternoAbierto(true); }}
                    className="py-2.5 rounded-xl bg-amber-500/20 hover:bg-amber-500/30 text-amber-300 font-bold"
                  >
                    🔒 Clave Interna
                  </button>
                </div>
              </div>
            )}
          </aside>
        </div>
      )}

      {/* Modal Salida Protegida (Solo usuario habilitado puede cerrar el módulo Bot) */}
      {modalSalidaAbierto && (
        <div className="fixed inset-0 bg-slate-950/80 backdrop-blur-md z-50 flex items-center justify-center p-4">
          <form onSubmit={verificarSalidaManual} className="bg-slate-900 text-white border border-sky-200/20 rounded-3xl p-6 w-full max-w-sm shadow-2xl space-y-4">
            <div className="flex items-center gap-2 text-amber-300">
              <span>🔒</span>
              <h3 className="text-sm font-black uppercase tracking-wider">Salida Protegida del Bot</h3>
            </div>
            <p className="text-xs text-slate-300 leading-relaxed">
              Mira de frente a la cámara para reconocerte como usuario habilitado y cerrar automáticamente el módulo Bot, o ingresa tus credenciales:
            </p>
            <div className="px-3 py-2 rounded-xl bg-sky-500/10 border border-sky-400/25 text-[11px] text-sky-200 font-semibold">
              {rostroActual?.tipo === 'empleado'
                ? `👔 Detectado: ${rostroActual.persona.nombre_completo} · Verificando...`
                : '👁️ Esperando rostro de usuario habilitado en cámara...'}
            </div>
            <input
              type="text"
              value={usuarioSalidaManual}
              onChange={e => setUsuarioSalidaManual(e.target.value)}
              placeholder="Usuario o RIF (ej. V-080557848)"
              className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-white/10 text-xs text-white"
              required
            />
            <input
              type="password"
              value={claveSalidaManual}
              onChange={e => setClaveSalidaManual(e.target.value)}
              placeholder="Contraseña"
              className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-white/10 text-xs text-white"
              required
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setModalSalidaAbierto(false)}
                className="px-4 py-2 rounded-xl bg-white/10 text-slate-200 text-xs font-bold"
              >
                Cancelar
              </button>
              <button
                type="submit"
                disabled={validandoSalidaManual}
                className="px-4 py-2 rounded-xl bg-sky-500 text-slate-950 text-xs font-black"
              >
                {validandoSalidaManual ? 'Verificando...' : 'Salir del Bot'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Modal Acceso Interno por Clave (Respaldo) */}
      {modalInternoAbierto && (
        <div className="fixed inset-0 bg-slate-950/75 backdrop-blur-sm z-50 flex items-center justify-center p-4">
          <form onSubmit={verificarAccesoInterno} className="bg-white text-slate-900 rounded-3xl p-6 w-full max-w-sm shadow-2xl space-y-4">
            <h3 className="text-sm font-black uppercase tracking-wider text-slate-800">🔒 Acceso Interno por Rol</h3>
            <p className="text-xs text-slate-500">
              Respaldo manual por usuario y clave para activar comandos administrativos o enseñar skills.
            </p>
            <input
              type="text"
              value={usuarioLoginInterno}
              onChange={e => setUsuarioLoginInterno(e.target.value)}
              placeholder="Usuario o RIF (ej. V-080557848)"
              className="w-full px-3 py-2 rounded-xl bg-slate-50 border border-slate-200 text-xs"
              required
            />
            <input
              type="password"
              value={claveInterna}
              onChange={e => setClaveInterna(e.target.value)}
              placeholder="Contraseña"
              className="w-full px-3 py-2 rounded-xl bg-slate-50 border border-slate-200 text-xs"
              required
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setModalInternoAbierto(false)}
                className="px-4 py-2 rounded-xl bg-slate-100 text-slate-700 text-xs font-bold"
              >
                Cancelar
              </button>
              <button
                type="submit"
                disabled={validandoInterno}
                className="px-4 py-2 rounded-xl bg-slate-900 text-white text-xs font-bold"
              >
                {validandoInterno ? 'Validando...' : 'Autorizar'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Modal Registrar Rostro */}
      {modalRostroAbierto && (
        <div className="fixed inset-0 bg-slate-950/75 backdrop-blur-sm z-50 flex items-center justify-center p-4">
          <form onSubmit={registrarRostroActual} className="bg-white text-slate-900 rounded-3xl p-6 w-full max-w-md shadow-2xl space-y-4">
            <h3 className="text-sm font-black uppercase tracking-wider text-slate-800">👤 Registrar Rostro en Cámara</h3>
            <p className="text-xs text-slate-500">
              Mira de frente a la cámara. El descriptor matemático se guarda localmente en PostgreSQL (no se guardan fotos).
            </p>

            <div className="relative bg-slate-900 rounded-2xl overflow-hidden aspect-video flex items-center justify-center border border-slate-200">
              <video
                ref={modalVideoRef}
                autoPlay
                playsInline
                muted
                className="w-full h-full object-cover scale-x-[-1]"
              />
              <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
                <div className={`w-36 h-44 rounded-full border-2 border-dashed transition-colors ${
                  rostroEnModal ? 'border-emerald-400' : 'border-amber-300/80'
                }`} />
              </div>
              <span className={`absolute bottom-2 px-3 py-1 rounded-full text-[11px] font-bold shadow ${
                rostroEnModal
                  ? 'bg-emerald-600/90 text-white'
                  : 'bg-amber-500/90 text-slate-950'
              }`}>
                {rostroEnModal ? '✅ Rostro detectado — listo para guardar' : '🔍 Mira de frente a la cámara (evita contraluz)'}
              </span>
            </div>

            <div className="flex gap-2 text-xs font-bold">
              <button
                type="button"
                onClick={() => { setTipoRegistroRostro('cliente'); setIdSeleccionadoRostro(''); }}
                className={`flex-1 py-2 rounded-xl border ${tipoRegistroRostro === 'cliente' ? 'bg-sky-600 text-white border-sky-600' : 'bg-slate-50 text-slate-600'}`}
              >
                Cliente Habitual
              </button>
              <button
                type="button"
                onClick={() => { setTipoRegistroRostro('empleado'); setIdSeleccionadoRostro(''); }}
                className={`flex-1 py-2 rounded-xl border ${tipoRegistroRostro === 'empleado' ? 'bg-amber-600 text-white border-amber-600' : 'bg-slate-50 text-slate-600'}`}
              >
                Dueño / Empleado
              </button>
            </div>

            <select
              value={idSeleccionadoRostro}
              onChange={e => setIdSeleccionadoRostro(e.target.value)}
              className="w-full px-3 py-2 rounded-xl bg-slate-50 border border-slate-200 text-xs"
              required
            >
              <option value="">-- Selecciona {tipoRegistroRostro === 'empleado' ? 'usuario interno' : 'cliente'} --</option>
              {(tipoRegistroRostro === 'empleado' ? listaUsuarios : listaClientes).map(p => (
                <option key={p.id} value={p.id}>
                  {tipoRegistroRostro === 'empleado' ? `${p.nombre_completo} (${p.rol})` : `${p.razon_social} (${p.rif})`}
                </option>
              ))}
            </select>

            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setModalRostroAbierto(false)}
                className="px-4 py-2 rounded-xl bg-slate-100 text-slate-700 text-xs font-bold"
              >
                Cancelar
              </button>
              <button
                type="submit"
                disabled={guardandoRostro}
                className="px-4 py-2 rounded-xl bg-emerald-600 text-white text-xs font-bold"
              >
                {guardandoRostro ? 'Capturando...' : '📸 Capturar y Guardar'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Modal QR para Agente Digital Móvil (sin cámara facial) */}
      {modalQrMovil && (
        <div className="fixed inset-0 bg-slate-950/80 backdrop-blur-md z-50 flex items-center justify-center p-4" onClick={() => setModalQrMovil(false)}>
          <div onClick={e => e.stopPropagation()} className="bg-slate-900 border border-sky-200/20 text-white rounded-3xl p-6 w-full max-w-sm shadow-2xl space-y-4 text-center">
            <h3 className="text-sm font-black uppercase tracking-wider text-sky-300">📱 Agente Digital Móvil (QR)</h3>
            <p className="text-xs text-slate-300 leading-relaxed">
              Escanea este código QR desde cualquier teléfono para hablar o chatear con el asistente de <strong className="text-white uppercase">{inquilino?.industria || 'General'}</strong> sin usar reconocimiento facial.
            </p>
            <div className="inline-block bg-white p-3.5 rounded-2xl shadow-xl">
              <QRCodeSVG value={urlAgenteMovil} size={190} />
            </div>
            <p className="text-[10px] font-mono text-slate-400 break-all bg-slate-950 p-2 rounded-xl border border-white/5">
              {urlAgenteMovil}
            </p>
            <div className="flex gap-2">
              <a
                href={urlAgenteMovil}
                target="_blank"
                rel="noreferrer"
                className="flex-1 py-2.5 rounded-xl bg-sky-500 hover:bg-sky-400 text-slate-950 text-xs font-black"
              >
                🔗 Probar Agente Móvil
              </a>
              <button
                type="button"
                onClick={() => setModalQrMovil(false)}
                className="px-4 py-2.5 rounded-xl bg-white/10 text-slate-200 text-xs font-bold"
              >
                Cerrar
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
