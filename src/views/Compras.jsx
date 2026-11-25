import React, { useState, useEffect } from 'react';
import { api } from '../api';
import { useApp } from '../context/useApp';
import { Toaster, toast } from 'react-hot-toast';
import { socket } from '../socket';
import EmparejadorPC from '../components/EmparejadorPC';

export default function Compras() {
  const { inquilino, tasaBCV } = useApp();
  const [productos, setProductos] = useState([]);
  const [proveedores, setProveedores] = useState([]);
  const [bancos, setBancos] = useState([]);

  // Campos del formulario general de la factura
  const [idProveedor, setIdProveedor] = useState('');
  const [numeroFacturaCompra, setNumeroFacturaCompra] = useState('');
  const [comprobanteRetencion, setComprobanteRetencion] = useState('');
  const [idCuentaBanco, setIdCuentaBanco] = useState('');
  const [condicionPago, setCondicionPago] = useState('Contado');

  // Líneas multiproducto
  const [lineasFactura, setLineasFactura] = useState([
    { id: Date.now(), idProducto: '', nombreTemporal: '', cantidad: 1, costoUsd: 0, numeroLote: '', fechaVencimiento: '' }
  ]);

  const [cargando, setCargando] = useState(false);
  
  // Estado para la IA de facturas
  const [facturaIA, setFacturaIA] = useState(null);
  const [analizandoIA, setAnalizandoIA] = useState(false);
  const [emparejadorAbierto, setEmparejadorAbierto] = useState(false);

  // Modal de Creación Rápida
  const [productoRapidoModal, setProductoRapidoModal] = useState({ abierto: false, nombre: '', precio: 0, index: -1 });

  const esFarmacia = inquilino?.modulos?.includes('Farmacia') || false;
  const esContribuyenteEspecial = inquilino?.tipo_contribuyente === 'Especial';

  useEffect(() => {
    cargarDatos();

    // Listeners de IA
    const onAnalizando = () => setAnalizandoIA(true);
    const onAnalizada = ({ factura }) => {
      setAnalizandoIA(false);
      setFacturaIA(factura);
      toast.success('¡Factura analizada por la IA!');
      
      // Auto-completar datos generales
      if (factura.numero_factura) {
        setNumeroFacturaCompra(factura.numero_factura);
      }
      
      // Intentar auto-seleccionar el proveedor por RIF
      if (factura.rif_proveedor) {
        setProveedores(prev => {
          const rifLimpio = factura.rif_proveedor.replace(/[^a-zA-Z0-9-]/g, '').toUpperCase();
          const prov = prev.find(p => p.rif.toUpperCase().includes(rifLimpio) || rifLimpio.includes(p.rif.toUpperCase()));
          if (prov) setIdProveedor(prov.id);
          return prev;
        });
      }

      // Volcar todos los productos de la IA a lineasFactura buscando coincidencias
      if (factura.productos && factura.productos.length > 0) {
        setProductos(prevProds => {
          const nuevasLineas = factura.productos.map((prod, idx) => {
            const prodLimpio = prod.nombre.toLowerCase().trim();
            const match = prevProds.find(p => p.nombre_producto.toLowerCase().includes(prodLimpio) || prodLimpio.includes(p.nombre_producto.toLowerCase()));
            return {
              id: Date.now() + idx,
              idProducto: match ? match.id : '',
              nombreTemporal: match ? '' : prod.nombre,
              cantidad: prod.cantidad || 1,
              costoUsd: prod.precio_unitario || 0,
              numeroLote: '',
              fechaVencimiento: ''
            };
          });
          setLineasFactura(nuevasLineas);
          return prevProds;
        });
      }
    };
    const onAnalizadaError = ({ error }) => {
      setAnalizandoIA(false);
      toast.error('Error de IA: ' + error);
    };

    socket.on('factura_analizando', onAnalizando);
    socket.on('factura_analizada', onAnalizada);
    socket.on('factura_analizada_error', onAnalizadaError);

    return () => {
      socket.off('factura_analizando', onAnalizando);
      socket.off('factura_analizada', onAnalizada);
      socket.off('factura_analizada_error', onAnalizadaError);
    };
  }, []);

  const cargarDatos = async () => {
    try {
      const prods = await api.productos.listar();
      setProductos(prods || []);

      const provs = await api.contribuyentes.listar();
      setProveedores(provs.filter(c => c.es_proveedor) || []);

      const ctbas = await api.bancos.cuentas();
      setBancos(ctbas || []);
    } catch (e) {
      console.error(e);
    }
  };

  const registrarCompra = async (e) => {
    e.preventDefault();
    if (!idProveedor) {
      toast.error('Debe seleccionar un proveedor.');
      return;
    }
    
    if (lineasFactura.length === 0) {
      toast.error('Agregue al menos una línea de producto a la factura.');
      return;
    }

    for (let i = 0; i < lineasFactura.length; i++) {
      const linea = lineasFactura[i];
      if (!linea.idProducto) {
        toast.error(`Fila ${i + 1}: Debe asignar un producto del catálogo.`);
        return;
      }
      if (isNaN(linea.cantidad) || linea.cantidad <= 0 || isNaN(linea.costoUsd) || linea.costoUsd < 0) {
        toast.error(`Fila ${i + 1}: Cantidad y costo deben ser válidos.`);
        return;
      }
      if (esFarmacia && (!linea.numeroLote || !linea.fechaVencimiento)) {
        toast.error(`Fila ${i + 1}: Farmacia requiere número de lote y vencimiento en todos los productos.`);
        return;
      }
    }

    setCargando(true);
    let montoTotalUsd = 0;
    try {
      // 1. Crear los lotes uno por uno
      for (const linea of lineasFactura) {
        await api.productos.crearLote({
          id_producto: linea.idProducto,
          numero_lote: linea.numeroLote || 'LOTE-GENERICO',
          cantidad_inicial: parseInt(linea.cantidad),
          fecha_vencimiento: linea.fechaVencimiento || null,
          costo_compra_usd: parseFloat(linea.costoUsd),
          id_proveedor: idProveedor,
          numero_factura_compra: numeroFacturaCompra.trim() || null,
          comprobante_retencion: esContribuyenteEspecial ? (comprobanteRetencion.trim() || null) : null
        });
        montoTotalUsd += parseFloat(linea.costoUsd) * parseInt(linea.cantidad);
      }

      // 2. Afectación Financiera por el Gran Total
      if (condicionPago === 'Contado') {
        if (!idCuentaBanco) {
          toast.error('Debe seleccionar una cuenta bancaria para pago de contado.');
          setCargando(false);
          return;
        }
        await api.bancos.crearMovimiento({
          id_cuenta: idCuentaBanco,
          descripcion: `Pago Factura Compra ${numeroFacturaCompra || 'S/N'}`,
          tipo_movimiento: 'Egreso',
          monto: montoTotalUsd,
          referencia: numeroFacturaCompra ? `FAC-${numeroFacturaCompra}` : 'COMPRA-REG-CASH'
        });
      } else {
        await api.cartera.crear({
          id_contribuyente: idProveedor,
          tipo_operacion: 'Pagar',
          monto_original_usd: montoTotalUsd,
          tasa_emision: tasaBCV,
          fecha_vencimiento: new Date(Date.now() + 30*24*60*60*1000).toISOString().split('T')[0]
        });
      }

      toast.success('¡Factura de compra registrada con éxito!');
      
      // Limpiar formulario
      setLineasFactura([{ id: Date.now(), idProducto: '', nombreTemporal: '', cantidad: 1, costoUsd: 0, numeroLote: '', fechaVencimiento: '' }]);
      setNumeroFacturaCompra('');
      setComprobanteRetencion('');
      setIdProveedor('');
      setIdCuentaBanco('');
      setCondicionPago('Contado');
      setFacturaIA(null);
      
    } catch (err) {
      toast.error(`Error: ${err.message}`);
    } finally {
      setCargando(false);
    }
  };

  const registrarProductoRapido = async (e) => {
    e.preventDefault();
    try {
      setCargando(true);
      const nuevoProd = await api.productos.crear({
        nombre_producto: productoRapidoModal.nombre,
        tipo: 'Bien Fisico',
        categoria: 'General',
        unidad_medida: 'UNIDAD',
        precio_venta_usd: (parseFloat(productoRapidoModal.precio) || 0) * 1.3 // Sugerir 30% de margen
      });
      toast.success('Producto creado rápidamente.');
      
      // Actualizar lista
      const prods = await api.productos.listar();
      setProductos(prods || []);
      
      // Auto-seleccionar
      setLineasFactura(prev => prev.map((lin, idx) => {
        if (idx === productoRapidoModal.index) {
          return { ...lin, idProducto: nuevoProd.id, nombreTemporal: '' };
        }
        return lin;
      }));
      
      setProductoRapidoModal({ abierto: false, nombre: '', precio: 0, index: -1 });
    } catch (err) {
      toast.error('Error al crear producto: ' + err.message);
    } finally {
      setCargando(false);
    }
  };

  const [proveedorRapidoModal, setProveedorRapidoModal] = useState({ abierto: false, rif: '', nombre: '' });

  const registrarProveedorRapido = async (e) => {
    e.preventDefault();
    try {
      setCargando(true);
      const nuevoProv = await api.contribuyentes.crear({
        rif: proveedorRapidoModal.rif,
        razon_social: proveedorRapidoModal.nombre,
        direccion_fiscal: 'Registrado desde recepción de compras',
        telefono: '',
        email: '',
        es_proveedor: true,
        es_cliente: false
      });
      toast.success('Proveedor creado rápidamente.');
      
      const provs = await api.contribuyentes.listar();
      setProveedores(provs.filter(c => c.es_proveedor) || []);
      setIdProveedor(nuevoProv.id);
      
      setProveedorRapidoModal({ abierto: false, rif: '', nombre: '' });
    } catch (err) {
      toast.error('Error al crear proveedor: ' + err.message);
    } finally {
      setCargando(false);
    }
  };


  return (
    <>
      <div className="space-y-6 animate-fadeIn">
      <div>
        <h1 className="text-3xl font-black text-slate-900 tracking-tight">🛍️ Compras y Egresos</h1>
        <div className="flex justify-between items-center mt-1">
          <p className="text-xs text-slate-500 font-bold uppercase tracking-widest">Recepción de mercancía FIFO y afectación financiera</p>
          <div className="flex gap-2">
            <label className="flex items-center justify-center gap-2 bg-emerald-600 hover:bg-emerald-700 text-white px-4 py-2 rounded-xl text-xs font-black uppercase tracking-widest shadow-md transition-all cursor-pointer">
              <span>🖼️ Subir Foto PC</span>
              <input 
                type="file" 
                accept="image/*" 
                className="hidden" 
                onChange={(e) => {
                  const file = e.target.files[0];
                  if (!file) return;
                  const reader = new FileReader();
                  reader.onload = (ev) => {
                    const img = new Image();
                    img.onload = () => {
                      const canvas = document.createElement('canvas');
                      const ctx = canvas.getContext('2d');
                      const MAX_WIDTH = 1024;
                      const scaleSize = MAX_WIDTH / img.width;
                      canvas.width = MAX_WIDTH;
                      canvas.height = img.height * scaleSize;
                      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
                      const base64Image = canvas.toDataURL('image/jpeg', 0.8);
                      socket.emit('procesar_factura_pc_ocr', { tenantRif: inquilino?.rif, base64Image });
                    };
                    img.src = ev.target.result;
                  };
                  reader.readAsDataURL(file);
                }}
              />
            </label>
            <button
              onClick={() => setEmparejadorAbierto(true)}
              className="flex items-center justify-center gap-2 bg-indigo-600 hover:bg-indigo-700 text-white px-4 py-2 rounded-xl text-xs font-black uppercase tracking-widest shadow-md transition-all"
            >
              <span>📱 Conectar Celular</span>
            </button>
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        
        {/* Formulario */}
        <form onSubmit={registrarCompra} className="lg:col-span-2 bg-white border border-slate-200 rounded-3xl p-8 shadow-sm space-y-6">
          <h2 className="text-lg font-black text-slate-900 uppercase tracking-tight">📥 Registrar Recepción de Mercancía</h2>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            <div>
              <label className="block text-[9px] font-bold text-slate-500 uppercase mb-2">Proveedor Asignado *</label>
              <select
                required
                className="w-full p-3 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold text-slate-800 outline-none"
                value={idProveedor}
                onChange={e => setIdProveedor(e.target.value)}
              >
                <option value="">— Seleccionar Proveedor —</option>
                {proveedores.map(prov => (
                  <option key={prov.id} value={prov.id}>{prov.razon_social} ({prov.rif})</option>
                ))}
              </select>
              {(!idProveedor && facturaIA?.rif_proveedor) && (
                <div className="mt-2 p-2 bg-rose-50 border border-rose-200 rounded-xl flex items-center justify-between">
                  <div className="flex flex-col overflow-hidden mr-2">
                    <span className="text-[9px] font-bold text-rose-700 uppercase">La IA detectó:</span>
                    <span className="text-[10px] text-rose-800 font-bold truncate">{facturaIA.razon_social_proveedor || facturaIA.rif_proveedor}</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setProveedorRapidoModal({ abierto: true, rif: facturaIA.rif_proveedor, nombre: facturaIA.razon_social_proveedor || '' })}
                    className="bg-rose-600 text-white px-3 py-1.5 rounded-lg text-[9px] font-black uppercase tracking-widest hover:bg-rose-700 transition-colors shadow-sm shrink-0"
                  >
                    Auto-Crear
                  </button>
                </div>
              )}
            </div>
          </div>

          {/* Cuerpo de la Factura (Tabla Multilínea) */}
          <div className="mt-8">
            <div className="flex justify-between items-end mb-4">
              <h3 className="text-[10px] font-black text-slate-600 uppercase tracking-widest">Líneas de Compra</h3>
              <button 
                type="button"
                onClick={() => setLineasFactura([...lineasFactura, { id: Date.now(), idProducto: '', nombreTemporal: '', cantidad: 1, costoUsd: 0, numeroLote: '', fechaVencimiento: '' }])}
                className="bg-indigo-50 text-indigo-700 px-3 py-1.5 rounded-lg text-[10px] font-bold uppercase tracking-widest hover:bg-indigo-100 transition-colors shadow-sm"
              >
                + Agregar Fila
              </button>
            </div>
            
            <div className="overflow-x-auto rounded-xl border border-slate-200">
              <table className="w-full text-left bg-white">
                <thead className="bg-slate-50 border-b border-slate-200">
                  <tr>
                    <th className="p-3 text-[9px] font-black text-slate-500 uppercase tracking-widest">Producto / SKU</th>
                    <th className="p-3 text-[9px] font-black text-slate-500 uppercase tracking-widest w-24">Cantidad</th>
                    <th className="p-3 text-[9px] font-black text-slate-500 uppercase tracking-widest w-28">Costo ($)</th>
                    {esFarmacia && (
                      <>
                        <th className="p-3 text-[9px] font-black text-slate-500 uppercase tracking-widest w-28">Lote *</th>
                        <th className="p-3 text-[9px] font-black text-slate-500 uppercase tracking-widest w-32">Venc. *</th>
                      </>
                    )}
                    <th className="p-3 text-[9px] font-black text-slate-500 uppercase tracking-widest w-24">Subtotal</th>
                    <th className="p-3 w-10"></th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {lineasFactura.map((linea, index) => (
                    <tr key={linea.id} className="hover:bg-slate-50/50 transition-colors">
                      <td className="p-3">
                        {linea.idProducto || !linea.nombreTemporal ? (
                          <select
                            required
                            className="w-full p-2 bg-slate-50 border border-slate-200 rounded-lg text-xs font-bold text-slate-800 outline-none"
                            value={linea.idProducto}
                            onChange={(e) => {
                              const newLines = [...lineasFactura];
                              newLines[index].idProducto = e.target.value;
                              setLineasFactura(newLines);
                            }}
                          >
                            <option value="">— Seleccionar —</option>
                            {productos.map(prod => (
                              <option key={prod.id} value={prod.id}>{prod.nombre_producto} ({prod.codigo_barras || 'S/N'})</option>
                            ))}
                          </select>
                        ) : (
                          <div className="flex gap-2 items-center justify-between bg-rose-50 border border-rose-200 p-2 rounded-lg">
                            <span className="text-xs font-bold text-rose-700 truncate w-32" title={linea.nombreTemporal}>{linea.nombreTemporal}</span>
                            <button
                              type="button"
                              onClick={() => setProductoRapidoModal({ abierto: true, nombre: linea.nombreTemporal, precio: linea.costoUsd || 0, index })}
                              className="bg-indigo-600 text-white text-[9px] font-black px-2 py-1.5 rounded-md uppercase tracking-widest shrink-0 hover:bg-indigo-700 shadow-sm"
                            >
                              Auto-Crear
                            </button>
                          </div>
                        )}
                      </td>
                      <td className="p-3">
                        <input
                          type="number"
                          min="1"
                          required
                          className="w-full p-2 bg-slate-50 border border-slate-200 rounded-lg text-xs font-bold text-slate-800 outline-none"
                          value={linea.cantidad}
                          onChange={e => {
                            const newLines = [...lineasFactura];
                            newLines[index].cantidad = e.target.value;
                            setLineasFactura(newLines);
                          }}
                        />
                      </td>
                      <td className="p-3">
                        <input
                          type="number"
                          step="0.0001"
                          min="0"
                          required
                          className="w-full p-2 bg-slate-50 border border-slate-200 rounded-lg text-xs font-bold text-slate-800 outline-none"
                          value={linea.costoUsd}
                          onChange={e => {
                            const newLines = [...lineasFactura];
                            newLines[index].costoUsd = e.target.value;
                            setLineasFactura(newLines);
                          }}
                        />
                      </td>
                      {esFarmacia && (
                        <>
                          <td className="p-3">
                            <input
                              required
                              placeholder="Lote"
                              className="w-full p-2 bg-slate-50 border border-slate-200 rounded-lg text-xs font-bold text-slate-800 outline-none uppercase"
                              value={linea.numeroLote}
                              onChange={e => {
                                const newLines = [...lineasFactura];
                                newLines[index].numeroLote = e.target.value.toUpperCase();
                                setLineasFactura(newLines);
                              }}
                            />
                          </td>
                          <td className="p-3">
                            <input
                              type="date"
                              required
                              className="w-full p-2 bg-slate-50 border border-slate-200 rounded-lg text-xs font-bold text-slate-800 outline-none"
                              value={linea.fechaVencimiento}
                              onChange={e => {
                                const newLines = [...lineasFactura];
                                newLines[index].fechaVencimiento = e.target.value;
                                setLineasFactura(newLines);
                              }}
                            />
                          </td>
                        </>
                      )}
                      <td className="p-3 text-xs font-black text-slate-800">
                        ${(parseFloat(linea.costoUsd || 0) * parseInt(linea.cantidad || 0)).toFixed(2)}
                      </td>
                      <td className="p-3 text-center">
                        <button
                          type="button"
                          onClick={() => {
                            if (lineasFactura.length > 1) {
                              setLineasFactura(lineasFactura.filter((_, i) => i !== index));
                            }
                          }}
                          className="text-rose-400 hover:text-rose-600 font-bold bg-rose-50 hover:bg-rose-100 w-6 h-6 rounded-full transition-colors flex items-center justify-center disabled:opacity-50"
                          disabled={lineasFactura.length === 1}
                        >
                          ✕
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          {/* Atributos Fiscales Extra de la Compra */}
          <div className="p-6 rounded-2xl border border-slate-200 bg-slate-50/30 space-y-4">
            <h3 className="text-[10px] font-black text-slate-600 uppercase tracking-widest flex items-center gap-1.5">
              <span>🧾 Registro Fiscal de Compra</span>
            </h3>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div>
                <label className="block text-[9px] font-bold text-slate-500 uppercase mb-1">Número Factura Compra</label>
                <input
                  placeholder="Ej: 00012345"
                  className="w-full p-3 bg-white border border-slate-200 rounded-xl text-xs font-bold text-slate-800 outline-none"
                  value={numeroFacturaCompra}
                  onChange={e => setNumeroFacturaCompra(e.target.value.toUpperCase())}
                />
              </div>

              {esContribuyenteEspecial && (
                <div className="animate-fadeIn">
                  <label className="block text-[9px] font-black text-rose-500 uppercase mb-1">Número Comprobante de Retención *</label>
                  <input
                    required
                    placeholder="Ej: 202605-001"
                    className="w-full p-3 bg-white border border-rose-200 rounded-xl text-xs font-bold text-rose-700 outline-none placeholder:text-rose-300 font-mono"
                    value={comprobanteRetencion}
                    onChange={e => setComprobanteRetencion(e.target.value.toUpperCase())}
                  />
                  <p className="text-[8px] text-slate-400 font-bold uppercase mt-1">⭐ Obligatorio para contribuyentes de tipo Especial.</p>
                </div>
              )}
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            <div>
              <label className="block text-[9px] font-bold text-slate-500 uppercase mb-2">Condición de Pago</label>
              <select
                className="w-full p-3 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold text-slate-800 outline-none"
                value={condicionPago}
                onChange={e => setCondicionPago(e.target.value)}
              >
                <option value="Contado">Pago de Contado (Afecta Banco)</option>
                <option value="Credito">A Crédito (Cuentas Por Pagar - Plazo 30 días)</option>
              </select>
            </div>

            {condicionPago === 'Contado' && (
              <div>
                <label className="block text-[9px] font-bold text-slate-500 uppercase mb-2">Cuenta de Pago *</label>
                <select
                  required
                  className="w-full p-3 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold text-slate-800 outline-none"
                  value={idCuentaBanco}
                  onChange={e => setIdCuentaBanco(e.target.value)}
                >
                  <option value="">— Seleccionar Banco —</option>
                  {bancos.map(b => (
                    <option key={b.id} value={b.id}>{b.banco_nombre} — {b.numero_cuenta} (${parseFloat(b.saldo_actual).toFixed(2)})</option>
                  ))}
                </select>
              </div>
            )}
          </div>

          <button
            type="submit"
            disabled={cargando}
            className="w-full bg-slate-900 hover:bg-slate-800 text-white py-4 rounded-xl font-black text-xs uppercase tracking-widest shadow-md transition-all disabled:opacity-50"
          >
            {cargando ? 'Procesando Factura Completa...' : '📥 Guardar Factura Completa'}
          </button>
        </form>

        {/* Columna Lateral: Panel de IA + Resumen Contable */}
        <div className="space-y-6">
          {analizandoIA && (
            <div className="bg-sky-50 border border-sky-200 rounded-3xl p-6 text-center animate-pulse">
              <span className="text-3xl block mb-2">🤖</span>
              <h3 className="text-sm font-black text-sky-700">Analizando Factura...</h3>
              <p className="text-[10px] text-sky-600 mt-1 uppercase tracking-widest font-bold">La IA está extrayendo los productos</p>
            </div>
          )}

          {facturaIA && facturaIA.productos && (
            <div className="bg-emerald-50 border border-emerald-200 rounded-3xl p-6 shadow-sm animate-fadeIn">
              <div className="flex items-center gap-2 mb-4">
                <span className="text-xl">✨</span>
                <div>
                  <h3 className="text-[10px] font-black text-emerald-700 uppercase tracking-widest">Revisión de Factura IA</h3>
                  <p className="text-[9px] text-emerald-600 uppercase font-bold tracking-widest">Verifica los datos extraídos</p>
                </div>
              </div>

              <div className="bg-white rounded-xl p-3 mb-4 border border-emerald-100 shadow-sm text-xs">
                <div className="flex justify-between border-b border-slate-100 pb-2 mb-2">
                  <span className="text-slate-500 font-bold">RIF Proveedor:</span>
                  <span className="font-black text-slate-800">{facturaIA.rif_proveedor || 'No detectado'}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-slate-500 font-bold">N° Factura:</span>
                  <span className="font-black text-slate-800">{facturaIA.numero_factura || 'No detectado'}</span>
                </div>
              </div>
              <p className="text-[10px] text-emerald-800 font-bold text-center">
                ✅ Productos importados automáticamente a la tabla de compra.
              </p>
            </div>
          )}

          {/* Resumen Contable */}
          <div className="bg-slate-900 border border-slate-800 rounded-3xl p-6 shadow-xl text-white space-y-6">
            <div>
              <h3 className="text-[10px] font-black text-slate-400 uppercase tracking-widest">Resumen de Liquidación</h3>
              <p className="text-[9px] text-slate-500 mt-0.5 uppercase tracking-widest">Cálculos cambiarios bimonetarios</p>
            </div>

            <div className="space-y-4 text-xs">
              <div className="flex justify-between">
                <span className="text-slate-400">Total USD:</span>
                <span className="font-mono font-bold text-white text-base">
                  ${lineasFactura.reduce((acc, curr) => acc + (parseFloat(curr.costoUsd || 0) * parseInt(curr.cantidad || 0)), 0).toFixed(2)}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-400">Total VES (Tasa BCV):</span>
                <span className="font-bold text-sky-400 text-base">
                  {(lineasFactura.reduce((acc, curr) => acc + (parseFloat(curr.costoUsd || 0) * parseInt(curr.cantidad || 0)), 0) * tasaBCV).toLocaleString('es-VE', { minimumFractionDigits: 2 })} Bs.
                </span>
              </div>
            </div>

            <div className="p-4 bg-slate-800/50 rounded-2xl border border-slate-800 text-[10px] leading-relaxed text-slate-400 space-y-2">
              <span className="font-bold text-slate-300">💡 INFORMACIÓN FISCAL</span>
              <p>Al confirmar este ingreso, se creará una cola FIFO atómica en la tabla <b>lotes_inventario</b> vinculando el costo de adquisición original en USD.</p>
            </div>
          </div>
        </div>

      </div>
      
      {/* Overlay de Carga IA */}
      {analizandoIA && (
        <div className="fixed inset-0 bg-slate-900/80 backdrop-blur-md z-[200] flex flex-col items-center justify-center p-4">
          <div className="bg-white p-8 rounded-3xl shadow-2xl flex flex-col items-center max-w-sm text-center animate-scaleUp">
            <div className="w-16 h-16 border-4 border-indigo-100 border-t-indigo-600 rounded-full animate-spin mb-6"></div>
            <h3 className="text-xl font-black text-slate-900 uppercase tracking-tight mb-2">Analizando Factura</h3>
            <p className="text-xs text-slate-500 font-bold">La Inteligencia Artificial de Gemma 4 está leyendo la imagen y extrayendo los datos...</p>
          </div>
        </div>
      )}

      </div>
      
      {/* Modales */}
      <EmparejadorPC 
        abierto={emparejadorAbierto} 
        onCerrar={() => setEmparejadorAbierto(false)} 
      />

      {/* Modal Crear Producto Rápido */}
      {productoRapidoModal.abierto && (
        <div className="fixed inset-0 bg-slate-900/50 backdrop-blur-sm z-50 flex items-center justify-center p-4">
          <div className="bg-white rounded-3xl p-6 shadow-2xl w-full max-w-sm animate-scaleUp">
            <h3 className="text-lg font-black text-slate-900 uppercase tracking-tight mb-4">Crear Producto Rápido</h3>
            <form onSubmit={registrarProductoRapido} className="space-y-4">
              <div>
                <label className="block text-[9px] font-bold text-slate-500 uppercase mb-1">Nombre Extraído de Factura</label>
                <input 
                  type="text" 
                  value={productoRapidoModal.nombre} 
                  onChange={e => setProductoRapidoModal({...productoRapidoModal, nombre: e.target.value})}
                  className="w-full p-3 bg-slate-50 border border-slate-200 rounded-xl text-sm font-bold text-slate-800"
                  required
                />
              </div>
              <div className="flex gap-4">
                <button type="button" onClick={() => setProductoRapidoModal({abierto: false, nombre: '', precio: 0, index: -1})} className="flex-1 py-3 text-xs font-black text-slate-500 hover:bg-slate-100 rounded-xl transition-colors uppercase">Cancelar</button>
                <button type="submit" disabled={cargando} className="flex-1 py-3 text-xs font-black text-white bg-indigo-600 hover:bg-indigo-700 rounded-xl transition-colors uppercase">Guardar</button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal Crear Proveedor Rápido */}
      {proveedorRapidoModal.abierto && (
        <div className="fixed inset-0 bg-slate-900/50 backdrop-blur-sm z-50 flex items-center justify-center p-4">
          <div className="bg-white rounded-3xl p-6 shadow-2xl w-full max-w-sm animate-scaleUp">
            <h3 className="text-lg font-black text-slate-900 uppercase tracking-tight mb-4">Crear Proveedor Rápido</h3>
            <form onSubmit={registrarProveedorRapido} className="space-y-4">
              <div>
                <label className="block text-[9px] font-bold text-slate-500 uppercase mb-1">RIF Extraído</label>
                <input 
                  type="text" 
                  value={proveedorRapidoModal.rif} 
                  onChange={e => setProveedorRapidoModal({...proveedorRapidoModal, rif: e.target.value})}
                  className="w-full p-3 bg-slate-100 border border-slate-200 rounded-xl text-sm font-bold text-slate-500"
                  readOnly
                />
              </div>
              <div>
                <label className="block text-[9px] font-bold text-slate-500 uppercase mb-1">Razón Social</label>
                <input 
                  type="text" 
                  value={proveedorRapidoModal.nombre} 
                  onChange={e => setProveedorRapidoModal({...proveedorRapidoModal, nombre: e.target.value})}
                  className="w-full p-3 bg-slate-50 border border-slate-200 rounded-xl text-sm font-bold text-slate-800"
                  required
                />
              </div>
              <div className="flex gap-4">
                <button type="button" onClick={() => setProveedorRapidoModal({abierto: false, rif: '', nombre: ''})} className="flex-1 py-3 text-xs font-black text-slate-500 hover:bg-slate-100 rounded-xl transition-colors uppercase">Cancelar</button>
                <button type="submit" disabled={cargando} className="flex-1 py-3 text-xs font-black text-white bg-rose-600 hover:bg-rose-700 rounded-xl transition-colors uppercase">Guardar</button>
              </div>
            </form>
          </div>
        </div>
      )}
    </>
  );
}
