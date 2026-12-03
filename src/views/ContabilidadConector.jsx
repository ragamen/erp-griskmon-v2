import { useApp } from '../context/useApp';

const EVENTOS_SINCRONIZACION = [
  {
    titulo: 'Ventas y Facturas',
    detalle: 'Asientos automáticos de ingresos, cuentas por cobrar y formas de pago.',
  },
  {
    titulo: 'Compras e Inventario',
    detalle: 'Registro de facturas de proveedores, costos FIFO y variación de existencias.',
  },
  {
    titulo: 'Libro de Ventas / Compras',
    detalle: 'Exportación estructurada por período fiscal compatible con SENIAT.',
  },
  {
    titulo: 'IVA / IGTF y Retenciones',
    detalle: 'Desglose automático de alícuotas (Exento, General 16%, Lujo 22%, IGTF 3%).',
  },
];

export default function ContabilidadConector() {
  const { inquilino } = useApp();

  return (
    <div className="max-w-4xl mx-auto space-y-6 animate-fadeIn">
      <div className="bg-slate-900 text-white p-8 rounded-3xl shadow-xl flex flex-wrap items-center justify-between gap-4">
        <div>
          <span className="text-[10px] font-black uppercase tracking-[0.2em] text-sky-400">
            Integración Modular SaaS
          </span>
          <h1 className="text-2xl font-black tracking-tight mt-1">
            Contabilidad por Conexión (Módulo Externo)
          </h1>
          <p className="text-xs text-slate-400 mt-1">
            Inquilino: <span className="text-white font-bold">{inquilino?.nombre_empresa || 'Empresa'}</span>
            {' · '}RIF: <span className="font-mono text-sky-300">{inquilino?.rif || 'N/A'}</span>
          </p>
        </div>

        <span className="px-3.5 py-1.5 rounded-full text-[11px] font-black uppercase tracking-wider bg-amber-400/20 text-amber-300 border border-amber-400/30">
          Desconectado — Facturación Independiente
        </span>
      </div>

      <div className="bg-white rounded-3xl p-6 shadow-sm border border-slate-200 space-y-5">
        <div>
          <h2 className="text-xs font-black uppercase tracking-widest text-slate-500">
            Eventos preparados para sincronizar
          </h2>
          <p className="text-xs text-slate-500 mt-1">
            Este núcleo opera de forma autónoma. Cuando el cliente active el módulo externo de Contabilidad, podrá enlazar su esquema para recibir estos movimientos en tiempo real:
          </p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {EVENTOS_SINCRONIZACION.map(ev => (
            <div key={ev.titulo} className="p-4 rounded-2xl bg-slate-50 border border-slate-100 space-y-1">
              <div className="flex items-center justify-between">
                <span className="text-xs font-black text-slate-800">{ev.titulo}</span>
                <span className="text-[10px] font-bold uppercase px-2 py-0.5 rounded-full bg-slate-200 text-slate-600">
                  Listo
                </span>
              </div>
              <p className="text-xs text-slate-500 leading-relaxed">{ev.detalle}</p>
            </div>
          ))}
        </div>

        <div className="pt-3 border-t border-slate-100 flex flex-wrap items-center justify-between gap-3">
          <span className="text-xs text-slate-400">
            El conector API / Webhook se habilitará al desplegar el servicio independiente de Contabilidad.
          </span>
          <button
            type="button"
            disabled
            className="px-4 py-2 rounded-xl bg-slate-200 text-slate-500 text-xs font-bold cursor-not-allowed"
          >
            🔌 Conectar Contabilidad (Próximamente)
          </button>
        </div>
      </div>
    </div>
  );
}
