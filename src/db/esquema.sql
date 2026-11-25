-- =============================================================================
-- ESQUEMA COMPLETO UNIFICADO: MULTI-TENANT / AGTI-EVASIÓN / MULTI-RUBRO
-- DB Motor: PostgreSQL 15+
-- =============================================================================

CREATE EXTENSION IF NOT EXISTS "uuid-ossp";

-- TIPOS ENUMERADOS GENERALES
CREATE TYPE tipo_alicuota_iva AS ENUM ('EXENTO', 'REDUCIDO', 'GENERAL', 'LUJO');
CREATE TYPE unidad_medida_vzl AS ENUM ('UNIDAD', 'KG', 'LITRO', 'METRO', 'PORCION', 'SERVICIO');

-- 3.2. ENTIDADES OPERATIVAS DEL TENANT (ESQUEMA COMPARTIDO O ESQUEMA DE EMPRESA)
CREATE TABLE IF NOT EXISTS divisas (
    codigo_iso     VARCHAR(3)  PRIMARY KEY,
    nombre         VARCHAR(50) NOT NULL,
    simbolo        VARCHAR(5)  NOT NULL,
    es_moneda_base BOOLEAN     DEFAULT FALSE
);

CREATE TABLE IF NOT EXISTS tasas_cambio (
    id               UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    codigo_divisa    VARCHAR(3) REFERENCES divisas(codigo_iso),
    monto_tasa       DECIMAL(18, 6) NOT NULL,
    fecha_vigencia   DATE NOT NULL,
    fecha_registro   TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
    usuario_registro VARCHAR(100)
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_tasa_divisa_fecha ON tasas_cambio(codigo_divisa, fecha_vigencia);

CREATE TABLE IF NOT EXISTS contribuyentes (
    id                 UUID        PRIMARY KEY DEFAULT uuid_generate_v4(),
    rif                VARCHAR(20) UNIQUE NOT NULL,
    razon_social       VARCHAR(255) NOT NULL,
    direccion_fiscal   TEXT,
    telefono           VARCHAR(50),
    email              VARCHAR(100),
    nacionalidad       VARCHAR(50) DEFAULT 'Venezolana',
    procedencia        VARCHAR(100),
    fecha_nacimiento   DATE,
    genero             VARCHAR(20),
    tipo_contribuyente VARCHAR(50) CHECK (tipo_contribuyente IN ('Ordinario', 'Especial', 'Exento', 'Consumidor Final')),
    es_proveedor       BOOLEAN DEFAULT FALSE,
    es_cliente         BOOLEAN DEFAULT TRUE,
    creado_el          TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS centros_operacion (
    id        UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    nombre    VARCHAR(100) NOT NULL UNIQUE,
    descripcion TEXT,
    activo    BOOLEAN DEFAULT TRUE,
    creado_el TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
);

-- THE CORE CONCEPT: CONJUNTO UNIVERSAL DE INVENTARIO (U_inv) MULTI-RUBRO
CREATE TABLE IF NOT EXISTS productos (
    id                  UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    id_centro_operacion UUID REFERENCES centros_operacion(id),
    codigo_barras       VARCHAR(100) UNIQUE,
    nombre_producto     VARCHAR(255) NOT NULL,
    descripcion_tecnica TEXT,
    categoria           VARCHAR(100),
    unidad_medida       unidad_medida_vzl NOT NULL DEFAULT 'UNIDAD', 
    costo_base_usd      DECIMAL(12, 4) NOT NULL DEFAULT 0.0000,
    precio_venta_usd    DECIMAL(12, 4) NOT NULL,
    alicuota_iva        tipo_alicuota_iva NOT NULL DEFAULT 'GENERAL',
    porcentaje_iva      DECIMAL(5, 2) DEFAULT 16.00,
    stock_actual        DECIMAL(12, 2) DEFAULT 0.00,
    stock_minimo        INT DEFAULT 0,
    es_servicio         BOOLEAN NOT NULL DEFAULT FALSE,
    es_preparado        BOOLEAN NOT NULL DEFAULT FALSE,
    atributos_rubro     JSONB NOT NULL DEFAULT '{}'::jsonb, -- CONTIENE EXTENSIONES EXCLUYENTES DE CADA CATEGORÍA
    activo              BOOLEAN DEFAULT TRUE,
    creado_el           TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
    actualizado_el      TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS modificadores (
    id         UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    nombre     VARCHAR(100) NOT NULL,
    precio_usd DECIMAL(12, 4) NOT NULL,
    categoria  VARCHAR(100),
    activo     BOOLEAN DEFAULT TRUE,
    creado_el  TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS productos_modificadores (
    id_producto    UUID REFERENCES productos(id) ON DELETE CASCADE,
    id_modificador UUID REFERENCES modificadores(id) ON DELETE CASCADE,
    PRIMARY KEY (id_producto, id_modificador)
);

CREATE TABLE IF NOT EXISTS lotes_inventario (
    id                UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    id_producto       UUID REFERENCES productos(id),
    numero_lote       VARCHAR(100) NOT NULL,
    cantidad_inicial  INT NOT NULL,
    cantidad_actual   INT NOT NULL,
    fecha_vencimiento DATE,
    fecha_recepcion   DATE DEFAULT CURRENT_DATE,
    costo_compra_usd  DECIMAL(12, 4)
);

CREATE TABLE IF NOT EXISTS usuarios_internos (
    id              UUID        PRIMARY KEY DEFAULT uuid_generate_v4(),
    usuario         VARCHAR(50) UNIQUE NOT NULL,
    password_hash   VARCHAR(255) NOT NULL,
    nombre_completo VARCHAR(150) NOT NULL,
    rol             VARCHAR(30) NOT NULL CHECK (rol IN ('Dueño','Gerente','Recepcionista','Cajero','Mesonero','Cocina','Barman','Auditor','SENIAT')),
    centro_costo    VARCHAR(50) NOT NULL CHECK (centro_costo IN ('Global','Hotel','Bar','Tienda')),
    activo          BOOLEAN     DEFAULT TRUE,
    creado_por      UUID,
    creado_el       TIMESTAMP   WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS ventas (
    id                 UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    id_cliente         UUID REFERENCES contribuyentes(id),
    subtotal_usd       DECIMAL(12, 2) NOT NULL,
    monto_exento_usd   DECIMAL(12, 2) DEFAULT 0.00,
    base_imponible_usd DECIMAL(12, 2) NOT NULL,
    monto_iva_usd      DECIMAL(12, 2) NOT NULL,
    monto_igtf_usd     DECIMAL(12, 2) DEFAULT 0.00,
    total_final_usd    DECIMAL(12, 2) NOT NULL,
    tasa_bcv_aplicada  DECIMAL(18, 6) NOT NULL,
    total_final_ves    DECIMAL(18, 2) NOT NULL,
    metodo_pago        VARCHAR(50),
    estado_pago        VARCHAR(20) DEFAULT 'Pagado',
    id_usuario         UUID REFERENCES usuarios_internos(id),
    numero_turno       INTEGER,
    creado_el          TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS detalles_ventas (
    id                     UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    id_venta               UUID REFERENCES ventas(id),
    id_producto            UUID REFERENCES productos(id),
    id_lote                UUID REFERENCES lotes_inventario(id),
    cantidad               INT            NOT NULL,
    precio_unitario_usd    DECIMAL(12, 4) NOT NULL,
    impuesto_iva_linea_usd DECIMAL(12, 4) NOT NULL
);

CREATE TABLE IF NOT EXISTS documentos_fiscales (
    id                  UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    id_venta            UUID REFERENCES ventas(id),
    tipo_documento      VARCHAR(50) CHECK (tipo_documento IN ('Factura', 'Nota de Credito', 'Nota de Debito', 'Nota de Entrega')),
    id_documento_origen UUID REFERENCES documentos_fiscales(id),
    numero_factura      VARCHAR(100) UNIQUE NOT NULL,
    numero_control      VARCHAR(100) NOT NULL,
    id_maquina_fiscal   VARCHAR(100),
    url_codigo_qr       TEXT,
    motivo              TEXT,
    usuario_emisor      VARCHAR(100),
    estatus             VARCHAR(20) DEFAULT 'Emitido',
    fecha_emision       TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS cartera_financiera (
    id                   UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    id_contribuyente     UUID REFERENCES contribuyentes(id),
    id_documento_origen  UUID,
    tipo_operacion       VARCHAR(20) CHECK (tipo_operacion IN ('Cobrar', 'Pagar')),
    monto_original_usd   DECIMAL(12, 2) NOT NULL,
    monto_pendiente_usd  DECIMAL(12, 2) NOT NULL,
    tasa_emision         DECIMAL(18, 6) NOT NULL,
    fecha_vencimiento    DATE NOT NULL,
    estado               VARCHAR(20) DEFAULT 'Pendiente'
);

CREATE TABLE IF NOT EXISTS auditoria_fiscal (
    id                   UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    tabla_afectada       VARCHAR(100),
    id_registro_afectado UUID,
    accion               VARCHAR(20),
    valor_anterior       JSONB,
    valor_nuevo          JSONB,
    usuario_id           VARCHAR(100),
    ip_terminal          VARCHAR(45),
    hash_integridad      TEXT,
    fecha_accion         TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
);

-- SUB-MÓDULO: GESTIÓN OPERATIVA RESTAURANTE / BAR
CREATE TABLE IF NOT EXISTS puestos (
    id        UUID        PRIMARY KEY DEFAULT uuid_generate_v4(),
    numero    VARCHAR(10) NOT NULL,
    tipo      VARCHAR(20) CHECK (tipo IN ('Barra','Mesa','Terraza','VIP','Salon','Delivery')),
    zona      VARCHAR(50) DEFAULT 'Interior',
    capacidad SMALLINT    DEFAULT 2,
    estado    VARCHAR(30) DEFAULT 'Libre' CHECK (estado IN ('Libre','Ocupado','Reservado','Cuenta Pedida')),
    activo    BOOLEAN     DEFAULT TRUE
);

CREATE TABLE IF NOT EXISTS comandas (
    id                  UUID        PRIMARY KEY DEFAULT uuid_generate_v4(),
    id_puesto           UUID        REFERENCES puestos(id),
    id_cliente          UUID        REFERENCES contribuyentes(id),
    id_reserva          UUID,
    mesero              VARCHAR(100),
    id_usuario_apertura UUID REFERENCES usuarios_internos(id),
    id_usuario_cierre   UUID REFERENCES usuarios_internos(id),
    estado              VARCHAR(20) DEFAULT 'Abierta' CHECK (estado IN ('Abierta','Cuenta Pedida','Cerrada','Transferida')),
    nota_general        TEXT,
    abierta_el          TIMESTAMP   WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
    cerrada_el          TIMESTAMP   WITH TIME ZONE
);

CREATE TABLE IF NOT EXISTS items_comanda (
    id                  UUID          PRIMARY KEY DEFAULT uuid_generate_v4(),
    id_comanda          UUID          REFERENCES comandas(id),
    id_producto         UUID          REFERENCES productos(id),
    cantidad            SMALLINT      NOT NULL DEFAULT 1,
    precio_unitario_usd DECIMAL(10,4) NOT NULL,
    nota_item           TEXT,
    estado_cocina       VARCHAR(20) DEFAULT 'Pendiente' CHECK (estado_cocina IN ('Pendiente','En Preparacion','Listo','Entregado')),
    creado_el           TIMESTAMP     WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS items_comanda_modificadores (
    id                 UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    id_item_comanda    UUID REFERENCES items_comanda(id) ON DELETE CASCADE,
    id_modificador     UUID REFERENCES modificadores(id),
    cantidad           SMALLINT DEFAULT 1,
    precio_cobrado_usd DECIMAL(12, 4) NOT NULL,
    creado_el          TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS pedidos_delivery (
    id                 UUID        PRIMARY KEY DEFAULT uuid_generate_v4(),
    id_comanda         UUID        REFERENCES comandas(id),
    nombre_cliente     VARCHAR(100) NOT NULL,
    telefono           VARCHAR(20),
    direccion          TEXT        NOT NULL,
    referencia         TEXT,
    repartidor         VARCHAR(100),
    plataforma         VARCHAR(30) DEFAULT 'Directo' CHECK (plataforma IN ('Directo','Uber Eats','Pedidos Ya','WhatsApp','Otro')),
    estado             VARCHAR(30) DEFAULT 'Recibido' CHECK (estado IN ('Recibido','En Preparacion','En Camino','Entregado','Cancelado')),
    tiempo_estimado    SMALLINT    DEFAULT 30,
    recibido_el        TIMESTAMP   WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP,
    entregado_el       TIMESTAMP   WITH TIME ZONE,
    monto_delivery_usd DECIMAL(10,2) DEFAULT 0,
    notas              TEXT
);

-- SUB-MÓDULO: INFRAESTRUCTURA HOTELERÍA (NATIVO COMPATIBLE MINTUR)
CREATE TABLE IF NOT EXISTS habitaciones (
    id            UUID        PRIMARY KEY DEFAULT uuid_generate_v4(),
    numero        VARCHAR(10) UNIQUE NOT NULL,
    tipo          VARCHAR(50) CHECK (tipo IN ('Sencilla','Matrimonial','Doble','Suite','Suite Ejecutiva','Penthouse')),
    piso          SMALLINT    NOT NULL DEFAULT 1,
    capacidad_pax SMALLINT    NOT NULL DEFAULT 2,
    precio_usd    DECIMAL(10,2) NOT NULL,
    estado        VARCHAR(20) DEFAULT 'Disponible' CHECK (estado IN ('Disponible','Ocupada','Sucia','Mantenimiento')),
    descripcion   TEXT,
    activa        BOOLEAN     DEFAULT TRUE
);

CREATE TABLE IF NOT EXISTS reservas_hotel (
    id               UUID        PRIMARY KEY DEFAULT uuid_generate_v4(),
    id_habitacion    UUID        REFERENCES habitaciones(id),
    id_cliente       UUID        REFERENCES contribuyentes(id),
    fecha_checkin    DATE        NOT NULL,
    fecha_checkout   DATE        NOT NULL,
    noches           SMALLINT    GENERATED ALWAYS AS (fecha_checkout - fecha_checkin) STORED,
    tarifa_usd       DECIMAL(12,2) NOT NULL,
    adultos          INTEGER DEFAULT 1,
    ninos            INTEGER DEFAULT 0,
    acompanantes     JSONB DEFAULT '[]',
    estado           VARCHAR(20) DEFAULT 'Confirmada' CHECK (estado IN ('Confirmada','Activa','CheckOut','Cancelada','NoShow')),
    canal_reserva    VARCHAR(50) DEFAULT 'Directo' CHECK (canal_reserva IN ('Directo','Booking','Airbnb','Telefono','Corporativo')),
    id_recepcionista UUID REFERENCES usuarios_internos(id),
    observaciones    TEXT,
    creado_el        TIMESTAMP   WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS libro_huespedes (
    id               UUID        PRIMARY KEY DEFAULT uuid_generate_v4(),
    id_reserva       UUID        REFERENCES reservas_hotel(id),
    nombres          VARCHAR(150) NOT NULL,
    apellidos        VARCHAR(150) NOT NULL,
    tipo_documento   VARCHAR(20) CHECK (tipo_documento IN ('Cédula','Pasaporte','RIF')),
    numero_documento VARCHAR(30) UNIQUE NOT NULL,
    nacionalidad     VARCHAR(80),
    procedencia      VARCHAR(100),
    destino          VARCHAR(100),
    profesion        VARCHAR(100),
    fecha_nacimiento DATE,
    fecha_registro   TIMESTAMP   WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS folio_huespedes (
    id                    UUID        PRIMARY KEY DEFAULT uuid_generate_v4(),
    id_reserva            UUID        REFERENCES reservas_hotel(id),
    concepto              VARCHAR(255) NOT NULL,
    modulo_origen         VARCHAR(50) DEFAULT 'Hotel' CHECK (modulo_origen IN ('Hotel','Restaurante','Bar','Lavanderia','SPA','Otros')),
    monto_usd             DECIMAL(10,2) NOT NULL,
    monto_inatur_usd      DECIMAL(10,2) DEFAULT 0.00,
    monto_inatur_ves      DECIMAL(18,2) DEFAULT 0.00,
    tasa_bcv_momento      DECIMAL(18,6) NOT NULL,
    id_transaccion_origen UUID,
    facturado             BOOLEAN     DEFAULT FALSE,
    creado_el             TIMESTAMP   WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
);

-- SUB-MÓDULO: BANCOS, FINANZAS Y GESTIÓN DE CONTINGENCIA
CREATE TABLE IF NOT EXISTS bancos_cuentas (
    id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    banco_nombre  VARCHAR(100) NOT NULL,
    numero_cuenta VARCHAR(30) UNIQUE NOT NULL,
    tipo_cuenta   VARCHAR(30) CHECK (tipo_cuenta IN ('Corriente', 'Ahorros', 'Zelle', 'Caja Chica')),
    moneda_codigo VARCHAR(3) REFERENCES divisas(codigo_iso),
    saldo_actual  DECIMAL(18, 4) DEFAULT 0.0000,
    activo        BOOLEAN DEFAULT TRUE,
    creado_el     TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS bancos_movimientos (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    id_cuenta       UUID REFERENCES bancos_cuentas(id),
    descripcion     TEXT NOT NULL,
    tipo_movimiento VARCHAR(10) CHECK (tipo_movimiento IN ('Ingreso', 'Egreso')),
    monto           DECIMAL(18, 4) NOT NULL,
    referencia      VARCHAR(100),
    conciliado      BOOLEAN DEFAULT FALSE,
    creado_el       TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS puntos_venta (
    id                     UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    nombre_punto           VARCHAR(100) NOT NULL,
    serial_fiscal          VARCHAR(100),
    modulo_asignado        VARCHAR(50) NOT NULL CHECK (modulo_asignado IN ('Hotel','Restaurante','Bar','Tienda')),
    sector_asignado        VARCHAR(100),
    id_usuario_responsable VARCHAR(100),
    activo                 BOOLEAN DEFAULT TRUE,
    creado_el              TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS turnos (
    id                    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    id_usuario            UUID NOT NULL REFERENCES usuarios_internos(id),
    centro_costo          VARCHAR(50) NOT NULL CHECK (centro_costo IN ('Global','Hotel','Bar','Tienda')),
    numero_turno          SERIAL,
    fecha_apertura        TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    fecha_cierre          TIMESTAMP WITH TIME ZONE,
    fondo_inicial_usd     DECIMAL(12,2) DEFAULT 0,
    fondo_inicial_ves     DECIMAL(12,2) DEFAULT 0,
    cierre_efectivo_usd   DECIMAL(12,2),
    cierre_efectivo_ves   DECIMAL(12,2),
    cierre_diferencia_usd DECIMAL(12,2),
    cierre_diferencia_ves DECIMAL(12,2),
    total_ventas_usd      DECIMAL(12,2) DEFAULT 0,
    total_ventas_ves      DECIMAL(18,2) DEFAULT 0,
    total_igtf_usd        DECIMAL(12,2) DEFAULT 0,
    total_igtf_ves        DECIMAL(18,2) DEFAULT 0,
    estado                VARCHAR(20) DEFAULT 'Abierto' CHECK (estado IN ('Abierto','Cerrado','Cuadrado')),
    observaciones         TEXT,
    creado_el             TIMESTAMP WITH TIME ZONE DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS cola_contingencia_fiscal (
    id                    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    idempotency_hash      TEXT NOT NULL UNIQUE,
    tipo_documento        VARCHAR(30) NOT NULL DEFAULT 'Factura',
    payload               JSONB NOT NULL,
    estado                VARCHAR(50) NOT NULL DEFAULT 'PENDIENTE_POR_TRANSMITIR',
    intentos              INT NOT NULL DEFAULT 0,
    ultimo_error          TEXT,
    respuesta_api         JSONB,
    numero_control        VARCHAR(100),
    codigo_qr             TEXT,
    id_venta              UUID,
    creado_en             TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    actualizado_en        TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    transmitido_en        TIMESTAMP WITH TIME ZONE
);

CREATE TABLE IF NOT EXISTS logs_auditoria_inalterable (
    id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    usuario_login    VARCHAR(100) NOT NULL,
    rol_usuario      VARCHAR(50) NOT NULL,
    accion           VARCHAR(80) NOT NULL,
    recurso          VARCHAR(120) NOT NULL,
    detalle          JSONB,
    ip               INET,
    user_agent       TEXT,
    hash_previo      TEXT,
    hash_integridad  TEXT NOT NULL,
    creado_en        TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

-- SECUENCIA DE CONTROL FISCAL INTERNO (Inalterable)
CREATE SEQUENCE IF NOT EXISTS seq_numero_control START 1 INCREMENT 1 NO CYCLE;

-- =============================================================================
-- REGLAS DE BLOQUEO DE BORRADO FÍSICO (ANTI-FRAUDE TRIBUTARIO)
-- =============================================================================
DO $$ BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_rewrite WHERE rulename = 'no_delete_ventas') THEN
        CREATE RULE no_delete_ventas AS ON DELETE TO ventas DO INSTEAD NOTHING;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_rewrite WHERE rulename = 'no_delete_documentos') THEN
        CREATE RULE no_delete_documentos AS ON DELETE TO documentos_fiscales DO INSTEAD NOTHING;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_rewrite WHERE rulename = 'no_delete_auditoria') THEN
        CREATE RULE no_delete_auditoria AS ON DELETE TO auditoria_fiscal DO INSTEAD NOTHING;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_rewrite WHERE rulename = 'no_delete_tasas') THEN
        CREATE RULE no_delete_tasas AS ON DELETE TO tasas_cambio DO INSTEAD NOTHING;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_rewrite WHERE rulename = 'no_delete_bancos_movimientos') THEN
        CREATE RULE no_delete_bancos_movimientos AS ON DELETE TO bancos_movimientos DO INSTEAD NOTHING;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_rewrite WHERE rulename = 'no_delete_reservas') THEN
        CREATE RULE no_delete_reservas AS ON DELETE TO reservas_hotel DO INSTEAD NOTHING;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_rewrite WHERE rulename = 'no_delete_libro') THEN
        CREATE RULE no_delete_libro AS ON DELETE TO libro_huespedes DO INSTEAD NOTHING;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_rewrite WHERE rulename = 'no_delete_folio') THEN
        CREATE RULE no_delete_folio AS ON DELETE TO folio_huespedes DO INSTEAD NOTHING;
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_rewrite WHERE rulename = 'no_delete_delivery') THEN
        CREATE RULE no_delete_delivery AS ON DELETE TO pedidos_delivery DO INSTEAD NOTHING;
    END IF;
END $$;

-- FUNCIÓN E INMUTABILIDAD DE LOGS DE AUDITORÍA
CREATE OR REPLACE FUNCTION bloquear_modificacion_logs_auditoria() RETURNS TRIGGER AS $$
BEGIN RAISE EXCEPTION 'Esta tabla es inalterable por normativas del SENIAT'; END; $$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_bloqueo_logs_auditoria ON logs_auditoria_inalterable;
CREATE TRIGGER trg_bloqueo_logs_auditoria BEFORE UPDATE OR DELETE ON logs_auditoria_inalterable
FOR EACH ROW EXECUTE FUNCTION bloquear_modificacion_logs_auditoria();

-- ÍNDICES DE RENDIMIENTO CRÍTICOS
CREATE INDEX IF NOT EXISTS idx_inventario_atributos_rubro ON productos USING gin (atributos_rubro);
CREATE INDEX IF NOT EXISTS idx_cola_contingencia_estado ON cola_contingencia_fiscal(estado, creado_en);
CREATE INDEX IF NOT EXISTS idx_logs_seniat_creado ON logs_auditoria_inalterable(creado_en DESC);
CREATE INDEX IF NOT EXISTS idx_tasas_fecha_vigencia ON tasas_cambio(fecha_vigencia DESC);
