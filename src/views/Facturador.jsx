import React, { useState, useEffect, useRef, useCallback } from 'react';
import { useApp } from '../context/useApp';
import { api } from '../api';
import { calcularResumenFiscal, formatearMonto } from '../motor/MotorFiscal';
import { Toaster, toast } from 'react-hot-toast';
import { GENERADOR_HKA } from '../impresora/DriverHKA';
import EscanerBarcode from '../components/EscanerBarcode';
import EmparejadorPC from '../components/EmparejadorPC';
import { socket } from '../socket';

export default function Facturador({ onIrA }) {
  const { tasaBCV, usuario, inquilino } = useApp();
  
  // Datos del Cliente (Universal)
  const [cliente, setCliente] = useState({
    rif: 'V-00000000-0',
    razon_social: 'CONSUMIDOR FINAL',
    direccion_fiscal: '',
    email_fiscal: ''
  });

  // Renglones del POS
  const [items, setItems] = useState([]);
  const [metodoPago, setMetodoPago] = useState('Bolívares');
  const [busqueda, setBusqueda] = useState('');
  const [productosEncontrados, setProductosEncontrados] = useState([]);
  const [facturaEmitida, setFacturaEmitida] = useState(null);
  const [cargando, setCargando] = useState(false);
  const [canalFiscal, setCanalFiscal] = useState('digital');
  
  // Cola local de contingencia
  const [colaContingencia, setColaContingencia] = useState([]);

  // ─── VARIABLES POR INDUSTRIA ───
  const industria = inquilino?.industria || 'General';

  // A. Alimentos & Bebidas (Restaurante/Bar)
  const [puestos, setPuestos] = useState([]);
  const [puestoSeleccionado, setPuestoSeleccionado] = useState(null);
  const [mesero, setMesero] = useState('');
  const [comandaActiva, setComandaActiva] = useState(null);
  // Modal modificador
  const [modificadorTarget, setModificadorTarget] = useState(null);
  const [notaItemText, setNotaItemText] = useState('');
  const [modificadoresExtra, setModificadoresExtra] = useState([]);

  // B. Delivery / Comidas Domicilio
  const [direccionDespacho, setDireccionDespacho] = useState('');
  const [referenciaDespacho, setReferenciaDespacho] = useState('');
  const [telefonoCliente, setTelefonoCliente] = useState('');
  const [plataformaOrigen, setPlataformaOrigen] = useState('Directo');
  const [montoDeliveryUsd, setMontoDeliveryUsd] = useState('0.00');
  const [repartidor, setRepartidor] = useState('');

  // C. Farmacias (Salud)
  const [recetaVerificada, setRecetaVerificada] = useState(false);
  const [cedulaMedico, setCedulaMedico] = useState('');

  // D. Alojamiento (Hotelería)
  const [habitaciones, setHabitaciones] = useState([]);
  const [habitacionSeleccionada, setHabitacionSeleccionada] = useState('');
  const [checkinDate, setCheckinDate] = useState('');
  const [checkoutDate, setCheckoutDate] = useState('');
  const [acompanantes, setAcompanantes] = useState([]);
  const [nuevoAcomNombre, setNuevoAcomNombre] = useState('');
  const [nuevoAcomCedula, setNuevoAcomCedula] = useState('');
  const [cargarAlFolio, setCargarAlFolio] = useState(false);

  // E. Comercio General
  const [vendedorAsignado, setVendedorAsignado] = useState('');
  const [cantidadDecimal, setCantidadDecimal] = useState('1');

  useEffect(() => {
    // Cargar cola de contingencia local
    api.ventas.contingencia().then(setColaContingencia).catch(() => {});
    
    // Cargas dinámicas por sector
    if (industria === 'Restaurante' || industria === 'Bar') {
      cargarPuestosRestaurante();
    } else if (industria === 'Hoteleria') {
      cargarHabitacionesHoteleria();
    }
  }, [industria]);

  // Cargar mesas / barras
  const cargarPuestosRestaurante = async () => {
    try {
      const data = await api.barrack.puestos();
      setPuestos(data || []);
    } catch (e) {
      console.error(e);
    }
  };

  // Cargar habitaciones
  const cargarHabitacionesHoteleria = async () => {
    try {
      const data = await api.hoteleria.habitaciones();
      setHabitaciones(data.filter(h => h.estado === 'Disponible') || []);
    } catch (e) {
      console.error(e);
    }
  };

  // Cargar comanda al seleccionar mesa
  const handleSeleccionarPuesto = async (puesto) => {
    setPuestoSeleccionado(puesto);
    setItems([]);
    setComandaActiva(null);
    if (puesto.estado === 'Ocupado' || puesto.estado === 'Cuenta Pedida') {
      try {
        const comanda = await api.barrack.comandaActiva(puesto.id);
        if (comanda) {
          setComandaActiva(comanda);
          setMesero(comanda.mesero);
          // Mapear items de la comanda
          setItems(comanda.items.map(i => ({
            id: i.id_producto,
            nombre_producto: i.nombre_producto,
            precio_venta_usd: parseFloat(i.precio_unitario_usd),
            alicuota_iva: i.categoria === 'Licores' ? 'LUJO' : 'GENERAL',
            porcentaje_iva: i.categoria === 'Licores' ? 22 : 16,
            cantidad: i.cantidad,
            nota_item: i.nota_item || '',
            unidad_medida: 'UNIDAD'
          })));
        }
      } catch (err) {
        toast.error('Error al cargar la comanda de la mesa.');
      }
    }
  };

  const agregarItem = (prod) => {
    const qty = parseFloat(cantidadDecimal) || 1;
    
    // Regla fiscal automática de Licores -> alícuota Lujo (22%)
    const esLicor = prod.categoria === 'Licores' || prod.categoria === 'Bebidas Alcoholicas';
    const finalAlicuota = esLicor ? 'LUJO' : prod.alicuota_iva;
    const finalPorcentaje = esLicor ? 22.00 : parseFloat(prod.porcentaje_iva || 16.00);

    setItems(prev => {
      const existente = prev.find(i => i.id === prod.id);
      if (existente) {
        return prev.map(i => i.id === prod.id ? { ...i, cantidad: i.cantidad + qty } : i);
      }
      return [...prev, {
        id: prod.id,
        nombre_producto: prod.nombre_producto,
        precio_venta_usd: parseFloat(prod.precio_venta_usd),
        alicuota_iva: finalAlicuota,
        porcentaje_iva: finalPorcentaje,
        cantidad: qty,
        unidad_medida: prod.unidad_medida,
        atributos_rubro: prod.atributos_rubro || {},
        serial_garantia: '',
        oem: prod.atributos_rubro?.codigo_reemplazo_oem || ''
      }];
    });
    setBusqueda('');
    setProductosEncontrados([]);
    setCantidadDecimal('1');
  };

  const debounceRef = useRef(null);
  const [escanerAbierto, setEscanerAbierto] = useState(false);
  const [emparejadorAbierto, setEmparejadorAbierto] = useState(false);

  const buscarProductos = useCallback((query) => {
    setBusqueda(query);
    if (query.length < 2) { setProductosEncontrados([]); return; }
    if (debounceRef.current) clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(async () => {
      try {
        const data = await api.productos.buscar(query);
        setProductosEncontrados(data || []);
      } catch {
        setProductosEncontrados([]);
      }
    }, 300);
  }, []);

  const handleCodigoEscaneado = useCallback(async (codigo) => {
    toast.success(`Código detectado: ${codigo}`);
    setBusqueda(codigo);
    try {
      // Primero intentar por barcode exacto
      const prod = await api.productos.porBarcode(codigo);
      if (prod) {
        agregarItem(prod);
        return;
      }
    } catch { /* no encontrado por barcode, intentar búsqueda textual */ }
    try {
      const data = await api.productos.buscar(codigo);
      if (data?.length === 1) {
        agregarItem(data[0]);
      } else if (data?.length > 1) {
        setProductosEncontrados(data);
      } else {
        toast.error(`No se encontró producto con código: ${codigo}`);
      }
    } catch {
      toast.error('Error buscando producto por código.');
    }
  }, []);

  // Suscribirse al evento del WebSocket para escaneos remotos
  useEffect(() => {
    socket.on('nuevo_sku_recibido', (data) => {
      if (data && data.sku) {
        handleCodigoEscaneado(data.sku);
      }
    });
    
    return () => {
      socket.off('nuevo_sku_recibido');
    };
  }, [handleCodigoEscaneado]);

  const resumen = calcularResumenFiscal(items, metodoPago, tasaBCV);

  // Agregar el costo del flete (delivery) en el cálculo final si aplica
  const deliveryFlete = parseFloat(montoDeliveryUsd) || 0;
  const subtotalConDelivery = resumen.subtotal_usd + deliveryFlete;
  const ivaTotalConDelivery = resumen.monto_iva_usd;
  const igtfTotalConDelivery = resumen.aplica_igtf ? parseFloat(((subtotalConDelivery + ivaTotalConDelivery) * 0.03).toFixed(2)) : 0;
  const totalConDeliveryUsd = subtotalConDelivery + ivaTotalConDelivery + igtfTotalConDelivery;
  const totalConDeliveryVes = totalConDeliveryUsd * tasaBCV;

  // Botón rápido Consumidor Final
  const setConsumidorFinal = () => {
    setCliente({
      rif: 'V-00000000-0',
      razon_social: 'CONSUMIDOR FINAL',
      direccion_fiscal: 'Caracas, Venezuela',
      email_fiscal: ''
    });
    toast.success('Cliente establecido como Consumidor Final Genérico.');
  };

  // Validador de Receta en Farmacias
  const checkRecetaRequerida = () => {
    return items.some(i => i.atributos_rubro?.requiere_receta === true);
  };

  // Enviar a Comanda / Cocina (Restaurante / Bar)
  const handleEnviarComanda = async () => {
    if (!puestoSeleccionado) {
      toast.error('Debe seleccionar una mesa o puesto de barra.');
      return;
    }
    if (items.length === 0) {
      toast.error('No hay artículos agregados para comandar.');
      return;
    }

    try {
      let comanda = comandaActiva;
      if (!comanda) {
        // 1. Abrir comanda
        comanda = await api.barrack.crearComanda({
          id_puesto: puestoSeleccionado.id,
          id_cliente: null,
          mesero: mesero || 'Mesonero Central',
          nota_general: 'Comanda POS'
        });
      }

      // 2. Agregar ítems a la comanda
      await api.barrack.agregarItems(comanda.id, {
        items: items.map(i => ({
          id_producto: i.id,
          cantidad: i.cantidad,
          nota_item: i.nota_item || ''
        }))
      });

      toast.success('¡Comanda enviada con éxito a Cocina/Bar!');
      setItems([]);
      setPuestoSeleccionado(null);
      setComandaActiva(null);
      setMesero('');
      cargarPuestosRestaurante();
    } catch (err) {
      toast.error(err.message || 'Error al comandar.');
    }
  };

  // Cargar consumos al Folio de la habitación (Hotelería)
  const handleCargarFolio = async () => {
    if (!habitacionSeleccionada) {
      toast.error('Debe seleccionar una habitación.');
      return;
    }
    if (items.length === 0) {
      toast.error('No hay consumos para cargar al folio.');
      return;
    }

    try {
      // Buscar reservas activas para esta habitación
      const reservas = await api.hoteleria.reservas();
      const resv = reservas.find(r => r.id_habitacion === habitacionSeleccionada && r.estado === 'Activa');
      if (!resv) {
        toast.error('No hay un huésped hospedado (Check-In activo) en la habitación elegida.');
        return;
      }

      // Cargar cada ítem al folio
      for (const item of items) {
        await api.hoteleria.crearFolio(resv.id, {
          concepto: `${item.cantidad} x ${item.nombre_producto}`,
          modulo_origen: 'Restaurante',
          monto_usd: item.precio_venta_usd * item.cantidad,
          tasa_bcv_momento: tasaBCV
        });
      }

      toast.success(`Consumos cargados exitosamente al Folio de la Habitación ${resv.numero_habitacion || ''}`);
      setItems([]);
      setHabitacionSeleccionada('');
      setCargarAlFolio(false);
    } catch (err) {
      toast.error(err.message || 'Error al cargar consumos al folio.');
    }
  };

  // Emitir Factura Fiscal Final / Checkout
  const handleFacturarVenta = async () => {
    if (items.length === 0) {
      toast.error('Debe agregar al menos un artículo.');
      return;
    }

    // Regla: Validación sintáctica de RIF
    const RIF_REGEX = /^[VJG]-?\d{8}-?\d$/i;
    if (!RIF_REGEX.test(cliente.rif)) {
      toast.error('Sintaxis de RIF de cliente inválido (Ej: V-12345678-9).');
      return;
    }

    // Regla C: Control Farmacia (Receta Requerida)
    if (industria === 'Farmacia' && checkRecetaRequerida()) {
      if (!recetaVerificada || !cedulaMedico.trim()) {
        toast.error('Venta congelada: Se requiere verificar el récipe médico e introducir la Cédula del Médico firmante.');
        return;
      }
    }

    // Regla E: Control Tecnología / Garantía (Serial Requerido)
    if (industria !== 'Farmacia' && industria !== 'Restaurante' && industria !== 'Bar') {
      const faltaSerial = items.some(i => i.atributos_rubro?.requiere_serial === true && !i.serial_garantia);
      if (faltaSerial) {
        toast.error('Falta ingresar el Serial de Garantía obligatorio para electrodomésticos o dispositivos de tecnología.');
        return;
      }
    }

    // Regla B: Control de flete delivery
    if (industria === 'Servicios' && !direccionDespacho.trim()) {
      // Si el rubro tiene fletes y dirección, validar flete
      if (parseFloat(montoDeliveryUsd) > 0 && !referenciaDespacho.trim()) {
        toast.error('El campo de Referencia de despacho es obligatorio.');
        return;
      }
    }

    setCargando(true);
    const hash = typeof self !== 'undefined' && self.crypto?.randomUUID ? self.crypto.randomUUID() : Math.random().toString(36).substring(2) + Math.random().toString(36).substring(2);

    try {
      // 1. Emitir la factura
      const payload = {
        id_cliente: null,
        items: items.map(i => ({ 
          id_producto: i.id, 
          cantidad: i.cantidad,
          serial_garantia: i.serial_garantia || null
        })),
        metodo_pago: metodoPago,
        canal_fiscal: canalFiscal,
        idempotency_hash: hash,
        rif_cliente_manual: cliente.rif,
        razon_social_manual: cliente.razon_social,
        direccion_manual: cliente.direccion_fiscal,
        email_manual: cliente.email_fiscal,
        vendedor_asignado: vendedorAsignado || null
      };

      // Si es Restaurante/Bar y tiene comanda, cerrar la comanda después de facturar
      if ((industria === 'Restaurante' || industria === 'Bar') && comandaActiva) {
        await api.barrack.cerrarComanda(comandaActiva.id);
      }

      const result = await api.ventas.emitir(payload);
      toast.success('¡Venta facturada y transmitida exitosamente!');
      
      // Generar y almacenar tramas de comandos TFHKA en contingencia local/conector fiscal
      try {
        let cmd = `iR*${cliente.rif.replace(/[^a-zA-Z0-9]/g, '').toUpperCase()}\n`;
        cmd += `iS*${cliente.razon_social.substring(0, 40).toUpperCase()}\n`;
        cmd += `i01${(cliente.direccion_fiscal || 'Caracas, Venezuela').substring(0, 40).toUpperCase()}\n`;
        cmd += `---\n`;
        
        items.forEach(item => {
          let prefix = ' ';
          if (item.alicuota_iva === 'GENERAL') prefix = '!';
          else if (item.alicuota_iva === 'REDUCIDO') prefix = '"';
          else if (item.alicuota_iva === 'LUJO') prefix = '#';
          
          const priceCents = Math.round(item.precio_venta_usd * 100);
          const priceStr = String(priceCents).padStart(10, '0');
          
          const qtyThousandths = Math.round(item.cantidad * 1000);
          const qtyStr = String(qtyThousandths).padStart(10, '0');
          
          const name = item.nombre_producto.substring(0, 30).toUpperCase();
          cmd += `${prefix}${priceStr}${qtyStr}${name}\n`;
        });
        
        if (metodoPago === 'Bolívares') {
          cmd += `202\n`;
        } else {
          cmd += `101\n`;
        }
        cmd += `3\n`;
        
        localStorage.setItem('griskmon_latest_tfhka_commands', cmd);
      } catch (e) {
        console.error('Error al generar comandos TFHKA:', e);
      }
      
      setFacturaEmitida({
        ...result,
        cliente,
        items,
        metodoPago
      });

      // Resetear estados
      setItems([]);
      setPuestoSeleccionado(null);
      setComandaActiva(null);
      setRecetaVerificada(false);
      setCedulaMedico('');
      setDireccionDespacho('');
      setReferenciaDespacho('');
      setMontoDeliveryUsd('0.00');
      setVendedorAsignado('');
    } catch (err) {
      toast.error(`Error de transmisión: ${err.message}. Payload retenido en contingencia.`);
      api.ventas.contingencia().then(setColaContingencia).catch(() => {});
    } finally {
      setCargando(false);
    }
  };

  // Abrir modificadores de item (Mesa / Barra)
  const openModificadoresModal = (item) => {
    setModificadorTarget(item);
    setNotaItemText(item.nota_item || '');
    setModificadoresExtra(item.modificadores || []);
  };

  const saveModificadoresItem = () => {
    setItems(prev => prev.map(i => {
      if (i.id === modificadorTarget.id) {
        return {
          ...i,
          nota_item: notaItemText,
          modificadores: modificadoresExtra
        };
      }
      return i;
    }));
    setModificadorTarget(null);
    toast.success('Notas y extras aplicados al plato.');
  };

  return (
    <div className="space-y-6 animate-fadeIn">
      <div className="flex justify-between items-start border-b border-slate-100 pb-4">
        <div>
          <h1 className="text-3xl font-black text-slate-900 tracking-tight">📄 Facturación y POS</h1>
          <p className="text-xs text-slate-500 font-bold uppercase tracking-widest mt-1">
            Terminal de Ventas Homologado · Rubro: {industria}
          </p>
        </div>
        <div className="bg-slate-900 text-sky-400 font-mono text-xs font-black px-4 py-2.5 rounded-xl shadow border border-slate-800">
          Tasa BCV: {tasaBCV.toFixed(2)} Bs/$
        </div>
      </div>

      {/* ───── SECTOR RESTAURANTE / BAR: SELECTOR VISUAL DE MESAS ───── */}
      {(industria === 'Restaurante' || industria === 'Bar') && (
        <div className="bg-white p-6 rounded-3xl border border-slate-200 shadow-sm space-y-4">
          <span className="text-[10px] font-black text-slate-400 uppercase tracking-widest block">Layout de Mesas & Barra</span>
          <div className="flex flex-wrap gap-3">
            {puestos.map(p => (
              <button
                key={p.id}
                onClick={() => handleSeleccionarPuesto(p)}
                className={`px-4 py-3 rounded-2xl text-xs font-black uppercase transition-all border flex flex-col items-center justify-center min-w-[70px] ${
                  puestoSeleccionado?.id === p.id 
                    ? 'bg-slate-900 border-slate-950 text-white' 
                    : p.estado === 'Ocupado'
                      ? 'bg-amber-50 border-amber-200 text-amber-600'
                      : p.estado === 'Cuenta Pedida'
                        ? 'bg-rose-50 border-rose-200 text-rose-600 animate-pulse'
                        : 'bg-slate-50 border-slate-200 text-slate-700 hover:bg-slate-100'
                }`}
              >
                <span>{p.tipo === 'Barra' ? '🍺' : '🍽️'} {p.numero}</span>
                <span className="text-[8px] font-bold text-slate-400 mt-0.5">{p.estado}</span>
              </button>
            ))}
          </div>
          {puestoSeleccionado && (
            <div className="bg-slate-50 p-4 rounded-2xl border border-slate-100 grid grid-cols-2 gap-4 animate-fadeIn text-xs">
              <div>
                <span className="text-[9px] font-black text-slate-400 uppercase tracking-wider block">Mesa Elegida</span>
                <p className="font-black text-slate-900">{puestoSeleccionado.tipo} {puestoSeleccionado.numero} ({puestoSeleccionado.estado})</p>
              </div>
              <div>
                <label className="text-[9px] font-black text-slate-400 uppercase tracking-wider block mb-1">Mesonero de Turno</label>
                <input 
                  type="text"
                  placeholder="Mesonero"
                  value={mesero}
                  onChange={e => setMesero(e.target.value)}
                  className="w-full p-2 bg-white border border-slate-200 rounded-lg text-xs font-bold text-slate-800 outline-none"
                />
              </div>
            </div>
          )}
        </div>
      )}

      {/* RENDERIZADO DEL POS */}
      {!facturaEmitida && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-8">
          
          {/* LADO IZQUIERDO (CAMPOS CLIENTE Y CARRO) */}
          <div className="lg:col-span-2 space-y-6">
            
            {/* Formulario Cliente (Universal) */}
            <div className="bg-white p-4 rounded-3xl border border-slate-200 shadow-sm space-y-3">
              <div className="flex justify-between items-center border-b border-slate-100 pb-2">
                <span className="text-[10px] font-black text-slate-400 uppercase tracking-widest">Ficha del Cliente</span>
                <button 
                  type="button" 
                  onClick={setConsumidorFinal}
                  className="text-[9px] font-black uppercase text-sky-600 hover:underline"
                >
                  ⚡ Consumidor Final
                </button>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[9px] font-bold text-slate-500 uppercase mb-1">Cédula / RIF *</label>
                  <input 
                    placeholder="RIF (ej: V-12345678-9)" 
                    className="w-full p-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold text-slate-800 outline-none focus:ring-1 focus:ring-slate-400" 
                    value={cliente.rif}
                    onChange={e => setCliente({ ...cliente, rif: e.target.value.toUpperCase() })}
                  />
                </div>
                <div>
                  <label className="block text-[9px] font-bold text-slate-500 uppercase mb-1">Razón Social *</label>
                  <input 
                    placeholder="Nombre completo" 
                    className="w-full p-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold text-slate-800 outline-none focus:ring-1 focus:ring-slate-400" 
                    value={cliente.razon_social}
                    onChange={e => setCliente({ ...cliente, razon_social: e.target.value })}
                  />
                </div>
                <div>
                  <label className="block text-[9px] font-bold text-slate-500 uppercase mb-1">Dirección Fiscal</label>
                  <input 
                    placeholder="Dirección física" 
                    className="w-full p-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold text-slate-800 outline-none focus:ring-1 focus:ring-slate-400" 
                    value={cliente.direccion_fiscal}
                    onChange={e => setCliente({ ...cliente, direccion_fiscal: e.target.value })}
                  />
                </div>
                <div>
                  <label className="block text-[9px] font-bold text-slate-500 uppercase mb-1">Correo Electrónico (PDF)</label>
                  <input 
                    placeholder="correo@cliente.com" 
                    className="w-full p-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold text-slate-800 outline-none focus:ring-1 focus:ring-slate-400" 
                    value={cliente.email_fiscal}
                    onChange={e => setCliente({ ...cliente, email_fiscal: e.target.value })}
                  />
                </div>
              </div>

              {/* ───── SECTOR DELIVERY: CAMPOS OPERATIVOS ───── */}
              {industria === 'Servicios' && (
                <div className="p-5 rounded-2xl border border-amber-200 bg-amber-50/20 space-y-4 animate-fadeIn">
                  <span className="text-[10px] font-black text-amber-600 uppercase tracking-widest block border-b border-amber-200 pb-1">📦 Datos de Despacho (Delivery)</span>
                  
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    <div>
                      <label className="block text-[9px] font-bold text-slate-500 uppercase mb-1">Dirección Despacho *</label>
                      <input 
                        placeholder="Calle, Res, Nro..."
                        className="w-full p-2 bg-white border border-slate-200 rounded-lg text-xs font-bold text-slate-800 outline-none"
                        value={direccionDespacho}
                        onChange={e => setDireccionDespacho(e.target.value)}
                      />
                    </div>
                    <div>
                      <label className="block text-[9px] font-bold text-slate-500 uppercase mb-1">Referencia Domicilio *</label>
                      <input 
                        placeholder="Ej: Portón negro de rejas"
                        className="w-full p-2 bg-white border border-slate-200 rounded-lg text-xs font-bold text-slate-800 outline-none"
                        value={referenciaDespacho}
                        onChange={e => setReferenciaDespacho(e.target.value)}
                      />
                    </div>
                    <div>
                      <label className="block text-[9px] font-bold text-slate-500 uppercase mb-1">Plataforma Origen</label>
                      <select
                        className="w-full p-2 bg-white border border-slate-200 rounded-lg text-xs font-bold text-slate-800 outline-none"
                        value={plataformaOrigen}
                        onChange={e => setPlataformaOrigen(e.target.value)}
                      >
                        <option value="Directo">Directo (WhatsApp)</option>
                        <option value="PedidosYa">PedidosYa</option>
                        <option value="UberEats">UberEats</option>
                      </select>
                    </div>
                    <div>
                      <label className="block text-[9px] font-bold text-slate-500 uppercase mb-1">Monto Flete Delivery ($)</label>
                      <input 
                        type="number"
                        step="0.01"
                        className="w-full p-2 bg-white border border-slate-200 rounded-lg text-xs font-bold text-slate-800 outline-none font-mono"
                        value={montoDeliveryUsd}
                        onChange={e => setMontoDeliveryUsd(e.target.value)}
                      />
                    </div>
                  </div>
                  <div>
                    <label className="block text-[9px] font-bold text-slate-500 uppercase mb-1">Repartidor Asignado</label>
                    <input 
                      placeholder="Nombre motorizado"
                      className="w-full max-w-xs p-2 bg-white border border-slate-200 rounded-lg text-xs font-bold text-slate-800 outline-none"
                      value={repartidor}
                      onChange={e => setRepartidor(e.target.value)}
                    />
                  </div>
                </div>
              )}
            </div>

            {/* Selector de Productos */}
            <div className="bg-white p-3 rounded-3xl border border-slate-200 shadow-sm space-y-2">
              <div className="flex gap-2">
                <input 
                  placeholder="Escanea código de barras o escribe para buscar..." 
                  className="flex-1 p-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold text-slate-800 outline-none focus:ring-1 focus:ring-slate-400" 
                  value={busqueda}
                  onChange={e => buscarProductos(e.target.value)}
                />
                
                <button
                  type="button"
                  onClick={() => setEscanerAbierto(true)}
                  className="px-3 py-2 bg-slate-900 hover:bg-slate-800 text-white rounded-xl text-xs font-black transition-all flex items-center gap-1.5 shrink-0"
                  title="Escanear código de barras con cámara de esta PC"
                >
                  📷 Escanear Local
                </button>
                
                <button
                  type="button"
                  onClick={() => setEmparejadorAbierto(true)}
                  className="px-3 py-2 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl text-xs font-black transition-all flex items-center gap-1.5 shrink-0 shadow-lg shadow-indigo-600/30"
                  title="Conectar un teléfono como escáner inalámbrico"
                >
                  📱 Lector Remoto
                </button>
                
                {/* Cantidad Decimal (Ferretería / Comercio General) */}
                {industria !== 'Restaurante' && industria !== 'Bar' && (
                  <div className="w-32">
                    <input 
                      type="number" 
                      step="0.01"
                      placeholder="Cant."
                      className="w-full p-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold text-slate-800 outline-none text-center font-mono"
                      value={cantidadDecimal}
                      onChange={e => setCantidadDecimal(e.target.value)}
                    />
                  </div>
                )}
              </div>

              {productosEncontrados.length > 0 && (
                <div className="border border-slate-100 rounded-xl overflow-hidden divide-y divide-slate-100 max-h-48 overflow-y-auto custom-scrollbar">
                  {productosEncontrados.map(prod => (
                    <button 
                      key={prod.id} 
                      onClick={() => agregarItem(prod)}
                      className="w-full flex justify-between items-center p-2 bg-slate-50 hover:bg-sky-50 text-xs text-left transition-colors"
                    >
                      <div>
                        <span className="font-bold text-slate-900">{prod.nombre_producto}</span>
                        <div className="flex items-center gap-2 mt-0.5 text-[9px] font-bold uppercase text-slate-400">
                          <span>{prod.categoria}</span>
                          {prod.atributos_rubro?.codigo_reemplazo_oem && (
                            <>
                              <span>•</span>
                              <span className="font-mono text-indigo-500">OEM: {prod.atributos_rubro.codigo_reemplazo_oem}</span>
                            </>
                          )}
                        </div>
                      </div>
                      <span className="font-black text-sky-600 font-mono">${parseFloat(prod.precio_venta_usd).toFixed(2)}</span>
                    </button>
                  ))}
                </div>
              )}
            </div>

            {/* Lista del Carro */}
            <div className="bg-white p-6 rounded-3xl border border-slate-200 shadow-sm space-y-4">
              <span className="text-[10px] font-black text-slate-400 uppercase tracking-widest block">Renglones en Ticket ({items.length})</span>
              {items.length === 0 ? (
                <p className="text-xs text-slate-400 italic text-center py-6">Busca y agrega artículos arriba</p>
              ) : (
                <div className="divide-y divide-slate-100">
                  {items.map(item => (
                    <div key={item.id} className="py-1.5 flex justify-between items-center text-xs">
                      <div>
                        <div className="font-bold text-slate-900">{item.nombre_producto}</div>
                        
                        {/* A. Extras de comanda */}
                        {item.nota_item && (
                          <p className="text-[9px] font-bold text-emerald-600 mt-1">📝 Prep: {item.nota_item}</p>
                        )}

                        {/* C. Lote y Vencimiento (Farmacias) */}
                        {industria === 'Farmacia' && (
                          <p className="text-[9px] font-bold text-slate-400 uppercase mt-1 font-mono">
                            📦 Lote: {item.atributos_rubro?.lote_defecto || 'L-GENERICO'} · Vence: {item.atributos_rubro?.vence_defecto || 'N/A'}
                          </p>
                        )}

                        {/* E. Serial de Garantía (Tecnología) */}
                        {industria !== 'Farmacia' && industria !== 'Restaurante' && industria !== 'Bar' && item.atributos_rubro?.requiere_serial && (
                          <div className="mt-2 animate-fadeIn flex items-center gap-2">
                            <span className="text-[9px] font-black text-rose-500 uppercase">Serial *</span>
                            <input 
                              type="text" 
                              required
                              placeholder="Escanear Serial Físico"
                              className="p-1 border border-rose-200 rounded text-[10px] outline-none font-mono"
                              value={item.serial_garantia}
                              onChange={e => setItems(prev => prev.map(x => x.id === item.id ? { ...x, serial_garantia: e.target.value.toUpperCase() } : x))}
                            />
                          </div>
                        )}

                        {/* OEM equivalentes */}
                        {item.oem && (
                          <p className="text-[9px] font-bold text-slate-400 mt-0.5">OEM: {item.oem}</p>
                        )}
                      </div>
                      
                      <div className="flex items-center gap-4">
                        {/* Acción modificadores modal en restaurantes */}
                        {(industria === 'Restaurante' || industria === 'Bar') && (
                          <button 
                            onClick={() => openModificadoresModal(item)}
                            className="bg-slate-100 hover:bg-slate-200 text-slate-600 px-2 py-1 rounded text-[10px] font-black uppercase"
                          >
                            ✍️ Extras
                          </button>
                        )}

                        <div className="flex items-center gap-2">
                          <button 
                            onClick={() => setItems(prev => prev.map(i => i.id === item.id ? { ...i, cantidad: Math.max(i.cantidad - 1, 1) } : i))} 
                            className="w-6 h-6 bg-slate-100 rounded-lg text-slate-600 hover:bg-slate-200 text-xs font-bold"
                          >
                            -
                          </button>
                          <span className="w-10 text-center font-bold text-slate-950 font-mono">{item.cantidad}</span>
                          <button 
                            onClick={() => setItems(prev => prev.map(i => i.id === item.id ? { ...i, cantidad: i.cantidad + 1 } : i))} 
                            className="w-6 h-6 bg-slate-100 rounded-lg text-slate-600 hover:bg-slate-200 text-xs font-bold"
                          >
                            +
                          </button>
                        </div>
                        <span className="font-black text-slate-900 font-mono w-16 text-right">${(item.cantidad * item.precio_venta_usd).toFixed(2)}</span>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* D. SECTOR HOTELERO: RACK DE ACOMPAÑANTES */}
            {industria === 'Hoteleria' && (
              <div className="bg-white p-6 rounded-3xl border border-slate-200 shadow-sm space-y-4">
                <span className="text-[10px] font-black text-slate-400 uppercase tracking-widest block border-b border-slate-100 pb-1">🏨 Control de Huéspedes Acompañantes (MINTUR)</span>
                
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-[9px] font-bold text-slate-500 uppercase mb-1">Seleccionar Habitación *</label>
                    <select
                      className="w-full p-2.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold text-slate-800"
                      value={habitacionSeleccionada}
                      onChange={e => setHabitacionSeleccionada(e.target.value)}
                    >
                      <option value="">— Elegir Habitación —</option>
                      {habitaciones.map(h => (
                        <option key={h.id} value={h.id}>Hab: {h.numero} ({h.tipo} - ${h.precio_usd})</option>
                      ))}
                    </select>
                  </div>
                  <div className="flex items-center gap-3 pt-6">
                    <input
                      type="checkbox"
                      id="c_folio"
                      className="w-4 h-4 text-sky-600 border-slate-300 rounded focus:ring-0"
                      checked={cargarAlFolio}
                      onChange={e => setCargarAlFolio(e.target.checked)}
                    />
                    <label htmlFor="c_folio" className="text-[10px] font-black text-slate-600 uppercase">Cargar consumos al Folio de Habitación</label>
                  </div>
                </div>

                <div className="p-4 bg-slate-50 border border-slate-200 rounded-2xl space-y-4 text-xs font-semibold">
                  <span className="text-[9px] font-black text-slate-400 uppercase tracking-wider block">Registrar Acompañante</span>
                  <div className="flex gap-4">
                    <input 
                      placeholder="Nombre completo" 
                      className="flex-1 p-2 bg-white border border-slate-200 rounded-lg text-xs"
                      value={nuevoAcomNombre}
                      onChange={e => setNuevoAcomNombre(e.target.value)}
                    />
                    <input 
                      placeholder="Cédula" 
                      className="w-36 p-2 bg-white border border-slate-200 rounded-lg text-xs font-mono"
                      value={nuevoAcomCedula}
                      onChange={e => setNuevoAcomCedula(e.target.value.toUpperCase())}
                    />
                    <button
                      type="button"
                      onClick={() => {
                        if (!nuevoAcomNombre || !nuevoAcomCedula) return;
                        setAcompanantes([...acompanantes, { nombre: nuevoAcomNombre, cedula: nuevoAcomCedula }]);
                        setNuevoAcomNombre('');
                        setNuevoAcomCedula('');
                      }}
                      className="bg-slate-900 hover:bg-slate-800 text-white px-4 py-2 rounded-lg text-[10px] font-black uppercase"
                    >
                      Añadir
                    </button>
                  </div>

                  {acompanantes.length > 0 && (
                    <div className="flex flex-wrap gap-2 mt-2">
                      {acompanantes.map((ac, idx) => (
                        <span key={idx} className="bg-slate-100 px-3 py-1 rounded-xl text-[9px] font-bold border border-slate-200 text-slate-600">
                          👤 {ac.nombre} ({ac.cedula})
                        </span>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>

          {/* LADO DERECHO: TOTALES Y EMISIÓN */}
          <div className="bg-white p-6 rounded-3xl border border-slate-200 shadow-xl flex flex-col h-fit space-y-6">
            <div>
              <h3 className="text-[10px] font-black text-slate-400 uppercase tracking-widest">Resumen Fiscal de Liquidación</h3>
              <p className="text-[9px] text-slate-500 uppercase mt-0.5">Operación bimonetaria inalterable</p>
            </div>

            <div className="space-y-3 text-xs border-b border-slate-100 pb-4">
              <div className="flex justify-between">
                <span className="text-slate-500">Exento:</span>
                <span className="font-bold text-slate-800 font-mono">${resumen.base_exenta_usd.toFixed(2)}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">Bases Imponibles:</span>
                <div className="text-right space-y-1 font-mono text-slate-800 font-bold">
                  {resumen.base_general_usd > 0 && <p>General (16%): ${resumen.base_general_usd.toFixed(2)}</p>}
                  {resumen.base_reducida_usd > 0 && <p>Reducido (8%): ${resumen.base_reducida_usd.toFixed(2)}</p>}
                  {resumen.base_lujo_usd > 0 && <p>Lujo (22%): ${resumen.base_lujo_usd.toFixed(2)}</p>}
                </div>
              </div>
              <div className="flex justify-between text-emerald-600 font-bold">
                <span className="text-slate-500">Monto IVA total:</span>
                <span className="font-mono">${resumen.monto_iva_usd.toFixed(2)}</span>
              </div>
              {igtfTotalConDelivery > 0 && (
                <div className="flex justify-between text-orange-500 font-bold">
                  <span className="text-slate-500">Monto IGTF (3.00%):</span>
                  <span className="font-mono">${igtfTotalConDelivery.toFixed(2)}</span>
                </div>
              )}
              {deliveryFlete > 0 && (
                <div className="flex justify-between text-slate-500">
                  <span>Flete Delivery:</span>
                  <span className="font-mono font-bold">${deliveryFlete.toFixed(2)}</span>
                </div>
              )}
            </div>

            {/* Totales en dos monedas */}
            <div className="space-y-1.5 border-b border-slate-100 pb-4">
              <div className="flex justify-between items-baseline">
                <span className="text-xs font-bold text-slate-500 uppercase">Total VES (Monto Legal):</span>
                <span className="text-2xl font-black text-sky-600">{formatearMonto(totalConDeliveryVes, 'VES')}</span>
              </div>
              <div className="flex justify-between items-baseline">
                <span className="text-xs font-bold text-slate-500 uppercase">Total USD (Referencial):</span>
                <span className="text-base font-black text-slate-900 font-mono">${totalConDeliveryUsd.toFixed(2)}</span>
              </div>
            </div>

            {/* Método de Pago */}
            <div className="space-y-4">
              <div>
                <label className="block text-[9px] font-bold text-slate-500 uppercase mb-1.5">Medio de Pago *</label>
                <select 
                  className="w-full p-3 bg-slate-50 border border-slate-200 rounded-xl text-xs font-black text-slate-800 outline-none"
                  value={metodoPago}
                  onChange={e => setMetodoPago(e.target.value)}
                >
                  <option value="Bolívares">Bolívares (Punto / Pago Móvil / Transferencia)</option>
                  <option value="Divisas">Divisas (Efectivo / Zelle) [+3% IGTF]</option>
                  <option value="Mixto">Pago Mixto [+3% IGTF]</option>
                </select>
              </div>

              <div>
                <label className="block text-[9px] font-bold text-slate-500 uppercase mb-1.5">Canal de Emisión</label>
                <select 
                  className="w-full p-3 bg-slate-50 border border-slate-200 rounded-xl text-xs font-black text-slate-800 outline-none"
                  value={canalFiscal}
                  onChange={e => setCanalFiscal(e.target.value)}
                >
                  <option value="digital">Emisión Digital Homologada</option>
                  <option value="contingencia">Uso Contingencia Fiscal</option>
                </select>
              </div>

              {/* Vendedor (Comercio General) */}
              {industria !== 'Restaurante' && industria !== 'Bar' && (
                <div>
                  <label className="block text-[9px] font-bold text-slate-500 uppercase mb-1.5">Vendedor Asignado</label>
                  <input 
                    placeholder="Vendedor"
                    className="w-full p-3 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold text-slate-800 outline-none focus:ring-1 focus:ring-slate-400"
                    value={vendedorAsignado}
                    onChange={e => setVendedorAsignado(e.target.value)}
                  />
                </div>
              )}
            </div>

            {/* C. CONGELADO POR RECETA MÉDICA (FARMACIAS) */}
            {industria === 'Farmacia' && checkRecetaRequerida() && (
              <div className="bg-rose-50 border border-rose-200 rounded-2xl p-4 space-y-3 animate-fadeIn text-xs">
                <span className="text-[9px] font-black text-rose-600 uppercase tracking-widest block">💊 VALIDACIÓN DE MÉDICO / RECETA</span>
                <div className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    id="rec_v"
                    className="w-4 h-4 text-rose-600 border-rose-300 rounded focus:ring-0"
                    checked={recetaVerificada}
                    onChange={e => setRecetaVerificada(e.target.checked)}
                  />
                  <label htmlFor="rec_v" className="font-bold text-slate-700 uppercase">Receta Médica Verificada</label>
                </div>
                <div>
                  <label className="block text-[9px] font-bold text-slate-500 uppercase mb-1">Cédula del Médico Firmante *</label>
                  <input 
                    placeholder="Ej: M-123456"
                    className="w-full p-2.5 bg-white border border-rose-200 rounded-lg text-xs font-mono font-bold outline-none"
                    value={cedulaMedico}
                    onChange={e => setCedulaMedico(e.target.value)}
                  />
                </div>
              </div>
            )}

            {/* BOTONES ACCION SEGUN RUBRO */}
            {cargarAlFolio ? (
              <button 
                onClick={handleCargarFolio}
                disabled={items.length === 0}
                className="w-full bg-slate-900 hover:bg-slate-800 text-white py-4 rounded-xl font-black text-xs uppercase tracking-widest shadow-md transition-all disabled:opacity-50"
              >
                Cargar consumos al Folio de Habitación
              </button>
            ) : (industria === 'Restaurante' || industria === 'Bar') ? (
              <div className="space-y-3">
                <button 
                  onClick={handleEnviarComanda}
                  disabled={items.length === 0}
                  className="w-full bg-emerald-600 hover:bg-emerald-500 text-white py-4 rounded-xl font-black text-xs uppercase tracking-widest shadow-md transition-all disabled:opacity-50"
                >
                  Enviar a Comanda / Cocina
                </button>
                {comandaActiva && (
                  <button 
                    onClick={handleFacturarVenta}
                    className="w-full bg-slate-900 hover:bg-slate-800 text-white py-4 rounded-xl font-black text-xs uppercase tracking-widest shadow-md transition-all"
                  >
                    Emitir Factura y Cerrar Cuenta
                  </button>
                )}
              </div>
            ) : (
              <button 
                onClick={handleFacturarVenta}
                disabled={cargando || items.length === 0}
                className="w-full bg-slate-900 hover:bg-slate-800 text-white py-4 rounded-xl font-black text-xs uppercase tracking-widest shadow-md transition-all disabled:opacity-50"
              >
                {cargando ? 'Transmitiendo al SENIAT...' : 'Emitir Factura Homologada'}
              </button>
            )}

            {/* Historial Contingencia widget */}
            {colaContingencia.length > 0 && (
              <div className="p-3 bg-amber-50 border border-amber-200 rounded-xl text-[10px] space-y-1 animate-fadeIn">
                <div className="font-bold text-amber-800 flex justify-between items-center">
                  <span>⚠️ CONTINGENCIA LOCAL</span>
                  <span className="bg-amber-100 text-amber-700 px-1.5 py-0.2 rounded font-black">{colaContingencia.length}</span>
                </div>
                <p className="text-slate-600 leading-relaxed">El sistema retransmitirá los payloads automáticamente al recuperar internet.</p>
              </div>
            )}
          </div>
        </div>
      )}

      {/* MODAL MODIFICADORES & EXTRAS (RESTAURANTE / BAR) */}
      {modificadorTarget && (
        <div className="fixed inset-0 bg-slate-950/60 backdrop-blur-sm z-50 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-3xl p-6 max-w-md w-full shadow-2xl animate-scaleUp text-xs font-semibold space-y-4">
            <h3 className="text-sm font-black text-slate-950 uppercase tracking-tight">🍕 Modificadores & Notas de Preparación</h3>
            
            <div>
              <label className="block text-[9px] font-bold text-slate-500 uppercase mb-1">Notas especiales (ej: "Sin cebolla", "Bien cocido")</label>
              <textarea
                rows="2"
                className="w-full p-3 bg-slate-50 border border-slate-200 rounded-xl text-xs"
                value={notaItemText}
                onChange={e => setNotaItemText(e.target.value)}
              />
            </div>

            <div>
              <label className="block text-[9px] font-bold text-slate-500 uppercase mb-1.5">Agregar Extras</label>
              <div className="grid grid-cols-2 gap-2">
                {['Extra Queso', 'Extra Queso de Cabra', 'Tocineta', 'Papas Fritas'].map(ext => {
                  const check = modificadoresExtra.includes(ext);
                  return (
                    <button
                      key={ext}
                      type="button"
                      onClick={() => setModificadoresExtra(check ? modificadoresExtra.filter(x => x !== ext) : [...modificadoresExtra, ext])}
                      className={`p-2.5 rounded-xl border text-[10px] font-bold uppercase transition-all ${
                        check ? 'bg-emerald-50 border-emerald-300 text-emerald-600' : 'bg-slate-50 border-slate-200 text-slate-600 hover:bg-slate-100'
                      }`}
                    >
                      + {ext}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="flex gap-3 pt-2">
              <button 
                onClick={saveModificadoresItem}
                className="flex-1 bg-slate-900 hover:bg-slate-800 text-white py-3 rounded-2xl uppercase tracking-wider font-black text-[10px]"
              >
                Aplicar modificadores
              </button>
              <button 
                onClick={() => setModificadorTarget(null)}
                className="bg-slate-100 hover:bg-slate-200 text-slate-600 px-5 py-3 rounded-2xl uppercase tracking-wider font-bold text-[10px] border border-slate-200"
              >
                Cerrar
              </button>
            </div>
          </div>
        </div>
      )}

      {/* MOSTRAR TICKET DIGITAL O TRANSACCIÓN EXCELENTE */}
      {facturaEmitida && (
        <div className="max-w-xl mx-auto bg-slate-900 border border-slate-800 rounded-3xl overflow-hidden shadow-2xl p-8 text-white font-mono space-y-6 animate-fadeIn">
          <div className="text-center pb-4 border-b border-slate-800">
            <span className="text-[10px] font-black text-slate-500 uppercase tracking-widest">Documento Fiscal Homologado</span>
            <h2 className="text-2xl font-black text-sky-400 mt-1 italic uppercase">FACTURA VENEZUELA</h2>
            <div className="text-xs text-slate-400 mt-2">Nro: {facturaEmitida.numero_factura}</div>
            <div className="text-xs text-slate-400">Control: {facturaEmitida.numero_control}</div>
          </div>

          <div className="space-y-2 text-xs border-b border-slate-800 pb-4">
            <div className="flex justify-between">
              <span className="text-slate-500">CLIENTE:</span>
              <span className="font-bold">{facturaEmitida.cliente.razon_social}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-slate-500">RIF/CEDULA:</span>
              <span className="font-bold">{facturaEmitida.cliente.rif}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-slate-500">METODO DE PAGO:</span>
              <span className="font-bold uppercase text-emerald-400">{facturaEmitida.metodoPago}</span>
            </div>
          </div>

          <div className="space-y-1.5 text-xs py-2">
            {facturaEmitida.items.map(item => (
              <div key={item.id} className="flex justify-between">
                <span>{item.cantidad} x {item.nombre_producto}</span>
                <span>${(item.cantidad * item.precio_venta_usd).toFixed(2)}</span>
              </div>
            ))}
          </div>

          <div className="border-t border-slate-800 pt-4 space-y-1 text-xs">
            <div className="flex justify-between">
              <span className="text-slate-500">Subtotal:</span>
              <span>${facturaEmitida.subtotal_usd.toFixed(2)}</span>
            </div>
            <div className="flex justify-between text-emerald-400 font-bold">
              <span className="text-slate-500">IVA total:</span>
              <span>${facturaEmitida.monto_iva_usd.toFixed(2)}</span>
            </div>
            {facturaEmitida.monto_igtf_usd > 0 && (
              <div className="flex justify-between text-orange-400 font-bold">
                <span className="text-slate-500">IGTF (3%):</span>
                <span>${facturaEmitida.monto_igtf_usd.toFixed(2)}</span>
              </div>
            )}
            <div className="flex justify-between text-base font-black text-white pt-2 border-t border-slate-800">
              <span>TOTAL USD:</span>
              <span>${facturaEmitida.total_final_usd.toFixed(2)}</span>
            </div>
            <div className="flex justify-between text-sky-400 font-black">
              <span>TOTAL VES:</span>
              <span>{formatearMonto(facturaEmitida.total_final_ves, 'VES')}</span>
            </div>
          </div>

          <div className="flex flex-col items-center gap-2 pt-4 border-t border-slate-800">
            <div className="w-28 h-28 bg-white p-2 rounded-xl flex items-center justify-center">
              <span className="text-5xl">📱</span>
            </div>
            <span className="text-[9px] text-slate-500 uppercase tracking-widest">Firma Digital QR · Providencia 00102</span>
          </div>

          <div className="flex gap-4 pt-4 flex-wrap">
            <button 
              onClick={() => setFacturaEmitida(null)} 
              className="flex-1 bg-sky-600 hover:bg-sky-700 py-3 rounded-xl font-bold text-xs uppercase tracking-widest text-center transition-all min-w-[120px]"
            >
              Nueva Venta
            </button>
            <button 
              onClick={() => window.print()} 
              className="flex-1 bg-slate-800 hover:bg-slate-700 py-3 rounded-xl font-bold text-xs uppercase tracking-widest text-center transition-all border border-slate-700 min-w-[120px]"
            >
              Imprimir
            </button>
            <button
              onClick={() => onIrA?.('simulador_hka')}
              className="w-full bg-emerald-900 hover:bg-emerald-800 border border-emerald-700 py-3 rounded-xl font-bold text-xs uppercase tracking-widest text-center transition-all text-emerald-300"
            >
              🖨 Ver Trama Fiscal · Simulador HKA
            </button>
          </div>
        </div>
      )}
      {/* Modal Escáner Local */}
      <EscanerBarcode
        abierto={escanerAbierto}
        onCerrar={() => setEscanerAbierto(false)}
        onCodigoDetectado={handleCodigoEscaneado}
      />
      
      {/* Modal Emparejador Lector Remoto (WebSocket) */}
      <EmparejadorPC
        abierto={emparejadorAbierto}
        onCerrar={() => setEmparejadorAbierto(false)}
      />
    </div>
  );
}
