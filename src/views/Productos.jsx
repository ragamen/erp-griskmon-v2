import React, { useState, useEffect, useRef } from 'react';
import { api } from '../api';
import { useApp } from '../context/useApp';
import { Toaster, toast } from 'react-hot-toast';
import { socket } from '../socket';
import EmparejadorPC from '../components/EmparejadorPC';

export default function Productos() {
  const { inquilino } = useApp();
  const [productos, setProductos] = useState([]);
  const [cargando, setCargando] = useState(true);
  const [mostrarForm, setMostrarForm] = useState(false);
  const [guardando, setGuardando] = useState(false);
  const [emparejadorAbierto, setEmparejadorAbierto] = useState(false);
  const [productoEditando, setProductoEditando] = useState(null);
  const topRef = useRef(null);

  // Campos formulario
  const [nombre, setNombre] = useState('');
  const [codigoBarras, setCodigoBarras] = useState('');
  const [costoUsd, setCostoUsd] = useState(0);
  const [precioUsd, setPrecioUsd] = useState(0);
  const [alicuotaIva, setAlicuotaIva] = useState('GENERAL');
  const [porcentajeIva, setPorcentajeIva] = useState(16);
  const [stockMinimo, setStockMinimo] = useState(0);
  const [categoria, setCategoria] = useState('General');
  const [unidadMedida, setUnidadMedida] = useState('UNIDAD');
  const [esServicio, setEsServicio] = useState(false);
  
  // Atributos de rubro dinámicos (JSONB)
  const [principioActivo, setPrincipioActivo] = useState('');
  const [requiereReceta, setRequiereReceta] = useState(false);
  const [esPreparado, setEsPreparado] = useState(false);
  const [codigoOem, setCodigoOem] = useState('');
  const [requiereSerial, setRequiereSerial] = useState(false);

  const industria = inquilino?.industria || 'General';

  useEffect(() => {
    cargarProductos();

    // Listener para el lector remoto
    const handleNuevoSku = (data) => {
      if (data && data.sku) {
        setCodigoBarras(data.sku);
        toast.success(`Código escaneado desde el móvil: ${data.sku}`);
      }
    };
    
    socket.on('nuevo_sku_recibido', handleNuevoSku);
    return () => {
      socket.off('nuevo_sku_recibido', handleNuevoSku);
    };
  }, []);

  const cargarProductos = async () => {
    try {
      setCargando(true);
      const data = await api.productos.listar();
      setProductos(data || []);
    } catch (e) {
      console.error(e);
      toast.error('Error cargando catálogo.');
    } finally {
      setCargando(false);
    }
  };

  const handleEditar = (prod) => {
    setProductoEditando(prod);
    setNombre(prod.nombre_producto || '');
    setCodigoBarras(prod.codigo_barras || '');
    setCostoUsd(prod.costo_base_usd || 0);
    setPrecioUsd(prod.precio_venta_usd || 0);
    setAlicuotaIva(prod.alicuota_iva || 'GENERAL');
    setPorcentajeIva(prod.porcentaje_iva || 16);
    setStockMinimo(prod.stock_minimo || 0);
    setCategoria(prod.categoria || 'General');
    setUnidadMedida(prod.unidad_medida || 'UNIDAD');
    setEsServicio(prod.es_servicio || false);

    const attrs = typeof prod.atributos_rubro === 'string' ? JSON.parse(prod.atributos_rubro || '{}') : (prod.atributos_rubro || {});
    setPrincipioActivo(attrs.principio_activo || '');
    setRequiereReceta(attrs.requiere_receta || false);
    setEsPreparado(attrs.es_preparado || false);
    setCodigoOem(attrs.codigo_reemplazo_oem || '');
    setRequiereSerial(attrs.requiere_serial || false);
    
    setMostrarForm(true);
    setTimeout(() => {
      topRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }, 100);
  };

  const registrarProducto = async (e) => {
    e.preventDefault();
    if (!nombre || precioUsd === undefined) {
      toast.error('Nombre y Precio son obligatorios.');
      return;
    }

    setGuardando(true);
    try {
      // Estructurar atributos_rubro según industria
      const atributos = {};
      if (industria === 'Farmacia') {
        atributos.principio_activo = principioActivo.trim() || null;
        atributos.requiere_receta = requiereReceta;
      } else if (industria === 'Restaurante' || industria === 'Bar') {
        atributos.es_preparado = esPreparado;
      } else {
        atributos.codigo_reemplazo_oem = codigoOem.trim() || null;
        atributos.requiere_serial = requiereSerial;
      }

      const payload = {
        codigo_barras: codigoBarras.trim() || null,
        nombre_producto: nombre.trim(),
        unidad_medida: unidadMedida,
        costo_base_usd: parseFloat(costoUsd),
        precio_venta_usd: parseFloat(precioUsd),
        alicuota_iva: alicuotaIva,
        porcentaje_iva: parseFloat(porcentajeIva),
        stock_minimo: parseInt(stockMinimo),
        es_servicio: esServicio || (industria === 'Hoteleria'),
        categoria: categoria.trim() || 'General',
        atributos_rubro: atributos
      };

      if (productoEditando) {
        await api.productos.actualizar(productoEditando.id, payload);
        toast.success('¡Artículo actualizado correctamente!');
      } else {
        await api.productos.crear(payload);
        toast.success('¡Artículo registrado en el catálogo maestro!');
      }
      
      // Limpiar Formulario
      setProductoEditando(null);
      setNombre('');
      setCodigoBarras('');
      setCostoUsd(0);
      setPrecioUsd(0);
      setAlicuotaIva('GENERAL');
      setPorcentajeIva(16);
      setStockMinimo(0);
      setCategoria('General');
      setUnidadMedida('UNIDAD');
      setEsServicio(false);
      setPrincipioActivo('');
      setRequiereReceta(false);
      setEsPreparado(false);
      setCodigoOem('');
      setRequiereSerial(false);
      setMostrarForm(false);

      cargarProductos();
    } catch (err) {
      toast.error(err.message || 'Error al guardar el producto.');
    } finally {
      setGuardando(false);
    }
  };

  if (cargando) {
    return (
      <div className="p-12 text-center text-slate-500 font-bold uppercase tracking-widest animate-pulse">
        Cargando catálogo maestro...
      </div>
    );
  }

  return (
    <>
      <div ref={topRef} className="space-y-6 animate-fadeIn">
        <div className="flex justify-between items-center border-b border-slate-100 pb-4">
        <div>
          <h1 className="text-3xl font-black text-slate-900 tracking-tight">🏷️ Catálogo de Artículos</h1>
          <p className="text-xs text-slate-500 font-bold uppercase tracking-widest mt-1">
            Catálogo Maestro Universal · Sector: {industria}
          </p>
        </div>
        <button
          onClick={() => {
            if (mostrarForm) {
              setProductoEditando(null);
              setNombre('');
              setCodigoBarras('');
              setCostoUsd(0);
              setPrecioUsd(0);
              setMostrarForm(false);
            } else {
              setMostrarForm(true);
            }
          }}
          className="bg-slate-900 hover:bg-slate-800 text-white px-5 py-2.5 rounded-xl text-xs font-bold transition-all shadow-md uppercase tracking-wider"
        >
          {mostrarForm ? '✕ Cancelar' : '📦 Registrar Artículo'}
        </button>
      </div>

      {/* Formulario */}
      {mostrarForm && (
        <form onSubmit={registrarProducto} className="bg-white border border-slate-200 rounded-3xl p-8 shadow-sm space-y-6 animate-fadeIn text-xs font-semibold">
          <h2 className="text-base font-black text-slate-900 uppercase tracking-tight">
            {productoEditando ? '✏️ Editar Producto / Servicio' : '📥 Carga de Nuevo Producto o Servicio'}
          </h2>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
            <div>
              <label className="block text-[9px] font-bold text-slate-500 uppercase mb-2">Nombre del Producto / Servicio *</label>
              <input
                required
                placeholder="Nombre descriptivo"
                className="w-full p-3 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold text-slate-800 outline-none focus:ring-1 focus:ring-slate-400"
                value={nombre}
                onChange={e => setNombre(e.target.value)}
              />
            </div>

            <div>
              <label className="block text-[9px] font-bold text-slate-500 uppercase mb-2">Código de Barras (EAN / SKU)</label>
              <div className="flex gap-2">
                <input
                  placeholder="759..."
                  className="flex-1 w-full p-3 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold text-slate-800 outline-none focus:ring-1 focus:ring-slate-400"
                  value={codigoBarras}
                  onChange={e => setCodigoBarras(e.target.value)}
                />
                <button
                  type="button"
                  onClick={() => setEmparejadorAbierto(true)}
                  className="px-4 flex items-center justify-center bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl text-xs font-bold transition-all shadow-md"
                  title="Conectar Lector Móvil"
                >
                  📱 QR
                </button>
              </div>
            </div>

            <div>
              <label className="block text-[9px] font-bold text-slate-500 uppercase mb-2">Categoría del Rubro</label>
              <input
                placeholder="Ej: Medicinas, Alimentos, Ferretería"
                className="w-full p-3 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold text-slate-800 outline-none focus:ring-1 focus:ring-slate-400"
                value={categoria}
                onChange={e => setCategoria(e.target.value)}
              />
            </div>

            <div>
              <label className="block text-[9px] font-bold text-slate-500 uppercase mb-2">Costo Base USD ($) *</label>
              <input
                type="number"
                step="0.0001"
                required
                className="w-full p-3 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold text-slate-800 outline-none focus:ring-1 focus:ring-slate-400"
                value={costoUsd}
                onChange={e => setCostoUsd(e.target.value)}
              />
            </div>

            <div>
              <label className="block text-[9px] font-bold text-slate-500 uppercase mb-2">Precio de Venta USD ($) *</label>
              <input
                type="number"
                step="0.0001"
                required
                className="w-full p-3 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold text-slate-800 outline-none focus:ring-1 focus:ring-slate-400"
                value={precioUsd}
                onChange={e => setPrecioUsd(e.target.value)}
              />
            </div>

            <div>
              <label className="block text-[9px] font-bold text-slate-500 uppercase mb-2">Unidad de Medida *</label>
              <select
                className="w-full p-3 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold text-slate-800 outline-none focus:ring-1 focus:ring-slate-400"
                value={unidadMedida}
                onChange={e => setUnidadMedida(e.target.value)}
              >
                <option value="UNIDAD">UNIDAD</option>
                <option value="KG">KILOGRAMO (KG)</option>
                <option value="LITRO">LITRO</option>
                <option value="METRO">METRO</option>
                <option value="PORCION">PORCIÓN</option>
                <option value="SERVICIO">SERVICIO</option>
              </select>
            </div>

            <div>
              <label className="block text-[9px] font-bold text-slate-500 uppercase mb-2">Alícuota IVA *</label>
              <select
                className="w-full p-3 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold text-slate-800 outline-none focus:ring-1 focus:ring-slate-400"
                value={alicuotaIva}
                onChange={e => {
                  const val = e.target.value;
                  setAlicuotaIva(val);
                  if (val === 'EXENTO') setPorcentajeIva(0);
                  else if (val === 'REDUCIDO') setPorcentajeIva(8);
                  else if (val === 'GENERAL') setPorcentajeIva(16);
                  else if (val === 'LUJO') setPorcentajeIva(22);
                }}
              >
                <option value="EXENTO">EXENTO (0%)</option>
                <option value="REDUCIDO">REDUCIDO (8%)</option>
                <option value="GENERAL">GENERAL (16%)</option>
                <option value="LUJO">LUJO (22%)</option>
              </select>
            </div>

            <div>
              <label className="block text-[9px] font-bold text-slate-500 uppercase mb-2">Porcentaje de IVA (%)</label>
              <input
                type="number"
                disabled={alicuotaIva === 'EXENTO'}
                className="w-full p-3 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold text-slate-800 outline-none disabled:opacity-50"
                value={porcentajeIva}
                onChange={e => setPorcentajeIva(e.target.value)}
              />
            </div>

            <div>
              <label className="block text-[9px] font-bold text-slate-500 uppercase mb-2">Stock Mínimo Alerta</label>
              <input
                type="number"
                className="w-full p-3 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold text-slate-800 outline-none focus:ring-1 focus:ring-slate-400"
                value={stockMinimo}
                onChange={e => setStockMinimo(e.target.value)}
              />
            </div>
          </div>

          <div className="flex gap-4">
            <div className="flex items-center gap-2">
              <input
                type="checkbox"
                id="es_serv"
                className="w-4 h-4 text-slate-800 border-slate-300 rounded focus:ring-0"
                checked={esServicio || (industria === 'Hoteleria')}
                disabled={industria === 'Hoteleria'}
                onChange={e => setEsServicio(e.target.checked)}
              />
              <label htmlFor="es_serv" className="text-[10px] font-bold text-slate-600 uppercase">Es un Servicio (Excluye control de Stock físico)</label>
            </div>
          </div>

          {/* Atributos Adicionales según Industria */}
          {['Farmacia', 'Restaurante', 'Bar', 'Cafetería', 'Comida Rápida', 'Taller', 'Repuestos', 'Electrónica', 'Tecnología'].includes(industria) && (
            <div className="p-6 bg-slate-50 rounded-2xl border border-slate-200 space-y-4">
              <span className="text-[10px] font-black text-slate-400 uppercase tracking-widest block border-b border-slate-200 pb-1">Atributos del Rubro ({industria})</span>
            
            {industria === 'Farmacia' && (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <label className="block text-[9px] font-bold text-slate-500 uppercase mb-1">Principio Activo</label>
                  <input
                    placeholder="Ej: Acetaminofén, Amoxicilina..."
                    className="w-full p-3 bg-white border border-slate-200 rounded-xl text-xs font-bold text-slate-800 outline-none"
                    value={principioActivo}
                    onChange={e => setPrincipioActivo(e.target.value)}
                  />
                </div>
                <div className="flex items-center gap-2 pt-6">
                  <input
                    type="checkbox"
                    id="req_rec"
                    className="w-4 h-4 text-indigo-600 border-slate-300 rounded focus:ring-0"
                    checked={requiereReceta}
                    onChange={e => setRequiereReceta(e.target.checked)}
                  />
                  <label htmlFor="req_rec" className="text-[10px] font-black text-slate-600 uppercase">Requiere Récipe / Receta Médica</label>
                </div>
              </div>
            )}

            {['Restaurante', 'Bar', 'Cafetería', 'Comida Rápida'].includes(industria) && (
              <div className="flex items-center gap-2">
                <input
                  type="checkbox"
                  id="es_prep"
                  className="w-4 h-4 text-emerald-600 border-slate-300 rounded focus:ring-0"
                  checked={esPreparado}
                  onChange={e => setEsPreparado(e.target.checked)}
                />
                <label htmlFor="es_prep" className="text-[10px] font-black text-slate-600 uppercase">Es Plato / Bebida Preparada (Manda comanda a cocina/bar al vender)</label>
              </div>
            )}

            {['Taller', 'Repuestos', 'Electrónica', 'Tecnología'].includes(industria) && (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <label className="block text-[9px] font-bold text-slate-500 uppercase mb-1">Código OEM / Reemplazo (Para Repuestos)</label>
                  <input
                    placeholder="Ej: OEM-123456"
                    className="w-full p-3 bg-white border border-slate-200 rounded-xl text-xs font-bold text-slate-800 outline-none"
                    value={codigoOem}
                    onChange={e => setCodigoOem(e.target.value)}
                  />
                </div>
                <div className="flex items-center gap-2 pt-6">
                  <input
                    type="checkbox"
                    id="req_ser"
                    className="w-4 h-4 text-sky-600 border-slate-300 rounded focus:ring-0"
                    checked={requiereSerial}
                    onChange={e => setRequiereSerial(e.target.checked)}
                  />
                  <label htmlFor="req_ser" className="text-[10px] font-black text-slate-600 uppercase">Requiere Escaneo de Serial de Garantía al Facturar</label>
                </div>
              </div>
            )}
          </div>
          )}

          <button
            type="submit"
            disabled={guardando}
            className="w-full bg-slate-900 hover:bg-slate-800 text-white py-4 rounded-xl font-black text-xs uppercase tracking-widest shadow-md transition-all disabled:opacity-50"
          >
            {guardando ? 'Guardando...' : (productoEditando ? 'Guardar Cambios' : 'Registrar en Catálogo Maestro')}
          </button>
        </form>
      )}

      {/* Grid de Productos */}
      <div className="bg-white border border-slate-200 rounded-3xl overflow-hidden shadow-sm">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs text-slate-600 border-collapse">
            <thead className="bg-slate-50 text-slate-500 font-black uppercase tracking-wider border-b border-slate-200">
              <tr>
                <th className="px-6 py-4">Código / SKU</th>
                <th className="px-6 py-4">Artículo</th>
                <th className="px-6 py-4">Categoría</th>
                <th className="px-6 py-4 text-right">Costo USD</th>
                <th className="px-6 py-4 text-right">Precio USD</th>
                <th className="px-6 py-4 text-center">Tasa IVA</th>
                <th className="px-6 py-4 text-right">Stock</th>
                <th className="px-6 py-4">Atributos Rubro</th>
                <th className="px-6 py-4 text-center">Acciones</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 font-medium">
              {productos.length === 0 ? (
                <tr>
                  <td colSpan="8" className="px-6 py-12 text-center text-slate-400 italic">
                    No hay productos en el catálogo maestro. Registre uno nuevo arriba.
                  </td>
                </tr>
              ) : (
                productos.map(prod => {
                  const attrs = typeof prod.atributos_rubro === 'string' ? JSON.parse(prod.atributos_rubro || '{}') : (prod.atributos_rubro || {});
                  return (
                    <tr key={prod.id} className="hover:bg-slate-50/50 transition-colors">
                      <td className="px-6 py-4 font-mono font-semibold text-slate-400">{prod.codigo_barras || 'N/A'}</td>
                      <td className="px-6 py-4">
                        <div className="font-bold text-slate-900 text-sm">{prod.nombre_producto}</div>
                        <div className="text-[9px] text-slate-400 font-black mt-0.5">{prod.unidad_medida} {prod.es_servicio && '· SERVICIO'}</div>
                      </td>
                      <td className="px-6 py-4 font-bold text-indigo-600 uppercase">{prod.categoria || 'General'}</td>
                      <td className="px-6 py-4 text-right font-mono font-semibold text-slate-500">${parseFloat(prod.costo_base_usd).toFixed(2)}</td>
                      <td className="px-6 py-4 text-right font-mono font-black text-slate-900 text-sm">${parseFloat(prod.precio_venta_usd).toFixed(2)}</td>
                      <td className="px-6 py-4 text-center">
                        <span className={`px-2 py-0.5 rounded-[4px] text-[8px] font-black border ${
                          prod.alicuota_iva === 'EXENTO' ? 'bg-slate-100 border-slate-200 text-slate-400' : 'bg-emerald-50 border-emerald-100 text-emerald-600'
                        }`}>
                          {prod.alicuota_iva} ({parseFloat(prod.porcentaje_iva || 0)}%)
                        </span>
                      </td>
                      <td className="px-6 py-4 text-right font-bold text-slate-800 text-sm font-mono">{prod.stock_actual}</td>
                      <td className="px-6 py-4">
                        {Object.keys(attrs).length > 0 ? (
                          <div className="text-[10px] font-semibold text-slate-500">
                            {Object.entries(attrs)
                              .filter(([_, v]) => v !== null && v !== false)
                              .map(([k, v]) => `${k === 'requiere_receta' ? 'Receta' : k === 'es_preparado' ? 'Preparado' : k === 'requiere_serial' ? 'Serial' : k}: ${v === true ? 'Sí' : v}`).join(' · ')}
                          </div>
                        ) : (
                          <span className="text-[10px] text-slate-300 italic">Sin extensiones</span>
                        )}
                      </td>
                      <td className="px-6 py-4 text-center">
                        <button
                          onClick={() => handleEditar(prod)}
                          className="bg-indigo-50 hover:bg-indigo-100 text-indigo-600 px-3 py-1.5 rounded-lg text-xs font-bold transition-colors"
                        >
                          ✏️ Editar
                        </button>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>
      </div>
      
      {/* Modales */}
      <EmparejadorPC 
        abierto={emparejadorAbierto} 
        onCerrar={() => setEmparejadorAbierto(false)} 
      />
    </>
  );
}
