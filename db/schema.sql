CREATE EXTENSION IF NOT EXISTS pgcrypto;

DO $$ BEGIN
  CREATE TYPE rol_usuario AS ENUM ('ADMIN', 'MIEMBRO');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE tipo_cargo AS ENUM ('CUOTA_MENSUAL', 'EXTRAORDINARIO');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE estatus_cargo AS ENUM ('PENDIENTE', 'PARCIAL', 'LIQUIDADO');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  CREATE TYPE metodo_pago AS ENUM ('EFECTIVO', 'TRANSFERENCIA', 'TARJETA');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

CREATE TABLE IF NOT EXISTS usuarios (
  id_usuario BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  numero_socio VARCHAR(20) UNIQUE,
  nombre_completo VARCHAR(120) NOT NULL,
  correo VARCHAR(100) UNIQUE NOT NULL,
  password_hash VARCHAR(255) NOT NULL,
  rol rol_usuario NOT NULL,
  cuota_mensual_base NUMERIC(10,2) NOT NULL DEFAULT 0 CHECK (cuota_mensual_base >= 0),
  activo BOOLEAN NOT NULL DEFAULT TRUE,
  fecha_registro TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS cargos (
  id_cargo BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  id_usuario BIGINT NOT NULL REFERENCES usuarios(id_usuario),
  tipo_cargo tipo_cargo NOT NULL,
  concepto VARCHAR(150) NOT NULL,
  periodo_mes SMALLINT,
  periodo_anio SMALLINT,
  monto_total NUMERIC(10,2) NOT NULL CHECK (monto_total > 0),
  monto_pagado NUMERIC(10,2) NOT NULL DEFAULT 0 CHECK (monto_pagado >= 0),
  saldo_pendiente NUMERIC(10,2) NOT NULL,
  estatus estatus_cargo NOT NULL DEFAULT 'PENDIENTE',
  fecha_emision DATE NOT NULL DEFAULT CURRENT_DATE,
  fecha_vencimiento DATE,
  CHECK (saldo_pendiente >= 0 AND monto_pagado + saldo_pendiente = monto_total),
  CHECK (
    (tipo_cargo = 'CUOTA_MENSUAL' AND periodo_mes BETWEEN 1 AND 12 AND periodo_anio IS NOT NULL)
    OR tipo_cargo = 'EXTRAORDINARIO'
  ),
  UNIQUE (id_usuario, periodo_mes, periodo_anio)
);

CREATE TABLE IF NOT EXISTS pagos (
  id_pago BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  id_usuario BIGINT NOT NULL REFERENCES usuarios(id_usuario),
  registrado_por BIGINT NOT NULL REFERENCES usuarios(id_usuario),
  fecha_pago TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  monto_total_recibido NUMERIC(10,2) NOT NULL CHECK (monto_total_recibido > 0),
  metodo_pago metodo_pago NOT NULL,
  referencia VARCHAR(80)
);

CREATE TABLE IF NOT EXISTS detalle_pagos (
  id_detalle BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  id_pago BIGINT NOT NULL REFERENCES pagos(id_pago),
  id_cargo BIGINT NOT NULL REFERENCES cargos(id_cargo),
  monto_abonado NUMERIC(10,2) NOT NULL CHECK (monto_abonado > 0)
);

CREATE TABLE IF NOT EXISTS egresos (
  id_egreso BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  registrado_por BIGINT NOT NULL REFERENCES usuarios(id_usuario),
  concepto VARCHAR(150) NOT NULL,
  categoria VARCHAR(60) NOT NULL,
  monto NUMERIC(10,2) NOT NULL CHECK (monto > 0),
  fecha_egreso TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  comprobante_ref VARCHAR(100)
);

CREATE TABLE IF NOT EXISTS cortes_caja (
  id_corte BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  registrado_por BIGINT NOT NULL REFERENCES usuarios(id_usuario),
  fecha_inicio DATE NOT NULL,
  fecha_fin DATE NOT NULL,
  saldo_inicial NUMERIC(12,2) NOT NULL,
  ingresos NUMERIC(12,2) NOT NULL,
  egresos NUMERIC(12,2) NOT NULL,
  saldo_final NUMERIC(12,2) NOT NULL,
  fecha_registro TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK (fecha_fin >= fecha_inicio)
);

CREATE INDEX IF NOT EXISTS idx_cargos_usuario ON cargos(id_usuario);
CREATE INDEX IF NOT EXISTS idx_pagos_fecha ON pagos(fecha_pago);
CREATE INDEX IF NOT EXISTS idx_egresos_fecha ON egresos(fecha_egreso);
CREATE INDEX IF NOT EXISTS idx_detalle_cargo ON detalle_pagos(id_cargo);

-- Semillas de desarrollo. Contraseña para ambas cuentas: Cambiar123!
INSERT INTO usuarios
  (numero_socio, nombre_completo, correo, password_hash, rol, cuota_mensual_base)
VALUES
  (NULL, 'Administración', 'admin@asociacion.test',
   crypt('Cambiar123!', gen_salt('bf')), 'ADMIN', 0),
  ('SOC-001', 'Socio de Prueba', 'socio@asociacion.test',
   crypt('Cambiar123!', gen_salt('bf')), 'MIEMBRO', 250)
ON CONFLICT (correo) DO NOTHING;
