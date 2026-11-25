# AGENTS.md — ERP Griskmon V2 (Universal SaaS)

Este archivo sirve como la **memoria central y contexto de desarrollo** para los agentes de Inteligencia Artificial que trabajen en este repositorio. Mantener este archivo actualizado, conciso y alineado con las directrices de la arquitectura.

---

## 🚀 1. Alcance del Sistema (V2)
ERP multi-tenant bimonetario (USD/VES) adaptativo por rubros comerciales para Venezuela, operando en esquemas de base de datos físicamente aislados (`emp_<rif_sanitizado>`) y con cumplimiento fiscal absoluto de las normativas del **SENIAT** y entes oficiales (**MINTUR/INATUR**).

### 🏢 Industrias Soportadas Individualmente:
1. **Tienda / Farmacia / Supermercado:** Facturación rápida, control de lotes FIFO/FEFO en insumos médicos e inventario crítico.
2. **Hotelería / Hospedaje:** Grid visual de ocupación de habitaciones, control de folios con recargo del **1% de INATUR**, e inserción en el Libro Oficial de Huéspedes de MINTUR.
3. **Restaurante / Bar / Delivery:** Rack plano de mesas en vivo con comandero móvil, modificadores de platos y monitor de despacho de Cocina/Bar por WebSockets.
4. **Tesorería y Finanzas:** Conciliación bancaria, cuentas por cobrar/pagar y cálculo automático de **diferenciales de fluctuación cambiaria** asentados en Bolívares y convertidos a USD base.

---

## 🗄 2. Arquitectura de Datos & Conexión
* **Base de Datos:** PostgreSQL 15+ dedicada: `erp_griskmon_v2` (Puerto: `5433`, Usuario: `admin`).
* **Multi-Tenant Físico:** Las tablas globales (`suscriptores`, `tasas_cambio`) viven en el esquema `public`. Las tablas operativas de cada empresa inquilina viven en su propio esquema `emp_<rif>` aprovisionado en caliente.
* **Routing de Consultas:** El `tenantMiddleware` en `servidor/index.js` intercepta el header `x-tenant-rif`, valida la identidad del usuario y ejecuta dinámicamente un `SET search_path TO emp_<rif>, public`.

---

## 🇻🇪 3. Reglas de Negocio & Cumplimiento Fiscal
* **Inmutabilidad y No-Deletes:** Por normativas fiscales, no existen borrados físicos (`DELETE`) en tablas de facturas, transacciones o logs. Los triggers y `RULE` de PostgreSQL bloquean e impiden borrados en caliente.
* **Blockchain local (Providencia 00121):** Cada inserción fiscal calcula un hash digital SHA-256 encadenado con el hash del registro anterior (`hash_integridad` en `auditoria_fiscal`).
* **IVA e IGTF:** IVA general 16% (aplicado a base imponible). Recargo del 3% de IGTF automático en la base de datos si el método de pago del documento origen es `Divisas`.
* **INATUR:** 1% de impuesto parafiscal calculado sobre consumos de origen hotelero.
* **Notas de Ajuste (Providencia 0071):** Las notas de crédito/débito nunca modifican la factura original. Se crea una transacción reversa con saldo negativo (para anulación) y se restituyen stocks y lotes FIFO automáticamente.

---

## 🎨 4. Convenciones de Código & Interfaz (Frontend)
* **Framework:** React con componentes funcionales y Hooks.
* **Enrutado Visual:** Las vistas no usan React Router; se navegan por estados en `src/App.jsx` controlados por el rol de sesión (`Dueño`, `Mesonero`, `Cajero`, `Recepcionista`, `Auditor`, `Cocina`, `SENIAT`).
* **Estilo Visual Premium:** Slate oscuro (`bg-slate-900`) para barras laterales, fondos claros (`bg-slate-50`), tarjetas con esquinas ultra-redondeadas (`rounded-3xl` / `rounded-2xl`), etiquetas de formulario en mayúsculas pequeñas, y alertas suaves de HSL.
* **Llamadas a API:** Utilizar de manera exclusiva el cliente centralizado en `src/api.js` (`api.<dominio>.<metodo>()`) para inyectar automáticamente los headers multi-tenant del `sessionStorage`.

---

## ⚙️ 5. Comandos de Ejecución Local
* **Gestor de Dependencias:** `pnpm`
* **Arrancar Backend:** Desde `servidor/` con `pnpm run dev`.
* **Arrancar Frontend:** Desde la raíz con `pnpm run dev`.
* **Aprovisionamiento:** El script en `servidor/servicios/provisionamiento.js` se invoca automáticamente en handshakes de nuevos tenants.
