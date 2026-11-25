import React, { useState, useEffect } from 'react';
import { useApp } from '../context/useApp';
import { api } from '../api';

export default function Dashboard() {
  const { tasaBCV } = useApp();
  const [metricas, setMetricas] = useState({
    ventasUsd: 0,
    ventasVes: 0,
    cxcPendiente: 0,
    cxpPendiente: 0,
    totalProductos: 0
  });
  const [stockBajo, setStockBajo] = useState([]);
  const [lotesExpirados, setLotesExpirados] = useState([]);
  const [cargando, setCargando] = useState(true);

  const cargarMetricas = async () => {
    try {
      // 1. Obtener ventas
      const ventas = await api.ventas.listar().catch(() => []);
      const totalVentasUsd = ventas.reduce((acc, v) => acc + parseFloat(v.total_final_usd || 0), 0);
      const totalVentasVes = totalVentasUsd * tasaBCV;

      // 2. Obtener deudas CxC y CxP
      const cartera = await api.cartera.listar().catch(() => []);
      const cxc = cartera.filter(c => c.tipo_operacion === 'Cobrar' && c.estado === 'Pendiente')
                         .reduce((acc, c) => acc + parseFloat(c.monto_pendiente_usd || 0), 0);
      const cxp = cartera.filter(c => c.tipo_operacion === 'Pagar' && c.estado === 'Pendiente')
                         .reduce((acc, c) => acc + parseFloat(c.monto_pendiente_usd || 0), 0);

      // 3. Obtener stock bajo
      const bajo = await api.productos.reabastecimiento().catch(() => []);
      setStockBajo(bajo || []);

      // 4. Obtener todos los lotes de productos
      const lotes = await api.productos.lotes().catch(() => []);
      const hoy = new Date().toISOString().split('T')[0];
      const expirados = lotes.filter(l => l.fecha_vencimiento && l.fecha_vencimiento <= hoy && l.cantidad_actual > 0);
      setLotesExpirados(expirados || []);

      // 5. Total de productos
      const productos = await api.productos.listar().catch(() => []);

      setMetricas({
        ventasUsd: totalVentasUsd,
        ventasVes: totalVentasVes,
        cxcPendiente: cxc,
        cxpPendiente: cxp,
        totalProductos: productos.length
      });

    } catch (e) {
      console.error('Error cargando métricas de dashboard:', e.message);
    } finally {
      setCargando(false);
    }
  };

  useEffect(() => {
    cargarMetricas();
  }, [tasaBCV]);

  if (cargando) {
    return (
      <div className="p-12 text-center text-slate-500 font-bold uppercase tracking-widest animate-pulse">
        Cargando resumen ejecutivo bimonetario...
      </div>
    );
  }

  return (
    <div className="space-y-8 animate-fadeIn">
      {/* Cabecera */}
      <div>
        <h1 className="text-3xl font-black text-slate-900 tracking-tight">📊 Dashboard Ejecutivo</h1>
        <p className="text-xs text-slate-500 font-bold uppercase tracking-widest mt-1">
          Indicadores contables consolidados · Tasa BCV: {tasaBCV.toFixed(2)} Bs/$
        </p>
      </div>

      {/* Tarjetas de Métricas */}
      <div className="grid grid-cols-1 md:grid-cols-4 gap-6">
        {[
          { label: 'Facturado Neto (USD)', valor: `$${metricas.ventasUsd.toLocaleString('es-VE', { minimumFractionDigits: 2 })}`, sub: `${metricas.ventasVes.toLocaleString('es-VE', { minimumFractionDigits: 2 })} Bs.`, color: 'border-sky-500 bg-sky-50' },
          { label: 'Cuentas Por Cobrar (CxC)', valor: `$${metricas.cxcPendiente.toLocaleString('es-VE', { minimumFractionDigits: 2 })}`, sub: `${(metricas.cxcPendiente * tasaBCV).toLocaleString('es-VE', { minimumFractionDigits: 2 })} Bs.`, color: 'border-emerald-500 bg-emerald-50' },
          { label: 'Cuentas Por Pagar (CxP)', valor: `$${metricas.cxpPendiente.toLocaleString('es-VE', { minimumFractionDigits: 2 })}`, sub: `${(metricas.cxpPendiente * tasaBCV).toLocaleString('es-VE', { minimumFractionDigits: 2 })} Bs.`, color: 'border-rose-500 bg-rose-50' },
          { label: 'Artículos en Catálogo', valor: metricas.totalProductos, sub: 'Productos / Servicios', color: 'border-slate-500 bg-slate-50' },
        ].map(cta => (
          <div key={cta.label} className={`border-t-4 rounded-2xl p-6 shadow-md transition-all hover:scale-[1.01] ${cta.color}`}>
            <div className="text-[10px] font-black text-slate-500 uppercase tracking-wider">{cta.label}</div>
            <div className="text-2xl font-black text-slate-900 mt-2">{cta.valor}</div>
            <div className="text-xs text-slate-600 font-semibold mt-1">{cta.sub}</div>
          </div>
        ))}
      </div>

      {/* Grid inferior de alertas */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-8">
        
        {/* Alerta de Stock Mínimo */}
        <div className="bg-white border border-slate-200 rounded-3xl p-6 shadow-sm space-y-4">
          <div className="flex justify-between items-center pb-2 border-b border-slate-100">
            <h2 className="font-black text-slate-900 uppercase text-xs tracking-wider flex items-center gap-2">
              🚨 Alarma de Inventario Crítico
            </h2>
            <span className="text-[10px] font-bold text-rose-500 bg-rose-50 px-2 py-0.5 rounded-full border border-rose-100">
              {stockBajo.length} Artículos
            </span>
          </div>

          {stockBajo.length === 0 ? (
            <p className="text-xs text-slate-500 font-semibold py-4 text-center">✅ No hay productos por debajo del stock mínimo.</p>
          ) : (
            <div className="divide-y divide-slate-100 overflow-y-auto max-h-60 custom-scrollbar">
              {stockBajo.map(prod => (
                <div key={prod.id} className="py-3 flex justify-between items-center text-xs">
                  <div>
                    <span className="font-bold text-slate-900">{prod.nombre_producto}</span>
                    <p className="text-[10px] text-slate-400 font-bold uppercase mt-0.5">{prod.categoria}</p>
                  </div>
                  <div className="text-right">
                    <span className="font-black text-rose-600 font-mono">{prod.stock_actual} {prod.unidad_medida}</span>
                    <p className="text-[10px] text-slate-400 font-semibold mt-0.5">Mínimo: {prod.stock_minimo}</p>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Alerta de Lotes Expirados - Crítico para Farmacias */}
        <div className="bg-white border border-slate-200 rounded-3xl p-6 shadow-sm space-y-4">
          <div className="flex justify-between items-center pb-2 border-b border-slate-100">
            <h2 className="font-black text-slate-900 uppercase text-xs tracking-wider flex items-center gap-2">
              💊 Lotes Vencidos / Por Expirar
            </h2>
            <span className="text-[10px] font-bold text-rose-500 bg-rose-50 px-2 py-0.5 rounded-full border border-rose-100">
              {lotesExpirados.length} Lotes
            </span>
          </div>

          {lotesExpirados.length === 0 ? (
            <p className="text-xs text-slate-500 font-semibold py-4 text-center">✅ No hay lotes expirados en el inventario.</p>
          ) : (
            <div className="divide-y divide-slate-100 overflow-y-auto max-h-60 custom-scrollbar">
              {lotesExpirados.map(lote => (
                <div key={lote.id} className="py-3 flex justify-between items-center text-xs">
                  <div>
                    <span className="font-bold text-slate-900">{lote.nombre_producto}</span>
                    <div className="flex gap-2 items-center mt-0.5">
                      <span className="text-[9px] font-mono font-bold text-slate-500 bg-slate-100 px-1.5 py-0.2 rounded border border-slate-200">Lote: {lote.numero_lote}</span>
                      <span className="text-[9px] font-black text-rose-500 uppercase tracking-wider">VENCIDO</span>
                    </div>
                  </div>
                  <div className="text-right">
                    <span className="font-black text-rose-600 font-mono">{lote.cantidad_actual} Unid.</span>
                    <p className="text-[10px] text-slate-400 font-semibold mt-0.5">Vence: {new Date(lote.fecha_vencimiento).toLocaleDateString('es-VE')}</p>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

      </div>
    </div>
  );
}
