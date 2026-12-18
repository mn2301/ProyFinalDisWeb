require("dotenv").config();

const express = require("express");
const session = require("express-session");
const PgSession = require("connect-pg-simple")(session);
const { Pool } = require("pg");
const bcrypt = require("bcrypt");
const helmet = require("helmet");
const path = require("path");

const app = express();
const pool = new Pool({ connectionString: process.env.DATABASE_URL });

app.use(helmet());
app.use(express.json({ limit: "50kb" }));
app.use(express.static(path.join(__dirname, "public")));

app.set("trust proxy", 1);
app.use(session({
  store: new PgSession({ pool, createTableIfMissing: true }),
  secret: process.env.SESSION_SECRET,
  resave: false,
  saveUninitialized: false,
  cookie: {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    maxAge: 8 * 60 * 60 * 1000
  }
}));

const asyncRoute = fn => (req, res, next) =>
  Promise.resolve(fn(req, res, next)).catch(next);

function auth(req, res, next) {
  if (!req.session.user) return res.status(401).json({ error: "Inicia sesión." });
  next();
}

function admin(req, res, next) {
  if (req.session.user?.rol !== "ADMIN") {
    return res.status(403).json({ error: "Acceso restringido." });
  }
  next();
}

const positiveAmount = value =>
  Number.isFinite(Number(value)) && Number(value) > 0;

app.post("/api/login", asyncRoute(async (req, res) => {
  const correo = String(req.body.correo || "").trim().toLowerCase();
  const password = String(req.body.password || "");
  const { rows } = await pool.query(
    `SELECT id_usuario, nombre_completo, correo, password_hash, rol
     FROM usuarios WHERE correo = $1 AND activo = TRUE`,
    [correo]
  );
  const user = rows[0];
  if (!user || !(await bcrypt.compare(password, user.password_hash))) {
    return res.status(401).json({ error: "Correo o contraseña incorrectos." });
  }

  req.session.regenerate(err => {
    if (err) return res.status(500).json({ error: "No se pudo iniciar sesión." });
    req.session.user = {
      id: user.id_usuario,
      nombre: user.nombre_completo,
      correo: user.correo,
      rol: user.rol
    };
    res.json(req.session.user);
  });
}));

app.post("/api/logout", auth, (req, res) => {
  req.session.destroy(() => res.json({ ok: true }));
});

app.get("/api/me", auth, (req, res) => res.json(req.session.user));

app.get("/api/mi-estado", auth, asyncRoute(async (req, res) => {
  const { rows } = await pool.query(
    `SELECT c.id_cargo, c.tipo_cargo, c.concepto, c.monto_total,
            c.monto_pagado, c.saldo_pendiente, c.estatus,
            c.fecha_emision, c.periodo_mes, c.periodo_anio,
            COALESCE(
              json_agg(json_build_object(
                'fecha', p.fecha_pago,
                'monto', d.monto_abonado,
                'metodo', p.metodo_pago,
                'referencia', p.referencia
              )) FILTER (WHERE d.id_detalle IS NOT NULL),
              '[]'
            ) AS abonos
     FROM cargos c
     LEFT JOIN detalle_pagos d ON d.id_cargo = c.id_cargo
     LEFT JOIN pagos p ON p.id_pago = d.id_pago
     WHERE c.id_usuario = $1
     GROUP BY c.id_cargo
     ORDER BY c.fecha_emision DESC`,
    [req.session.user.id]
  );
  res.json(rows);
}));

app.get("/api/admin/resumen", auth, admin, asyncRoute(async (_req, res) => {
  const { rows } = await pool.query(`
    SELECT
      COALESCE((SELECT SUM(monto_total_recibido) FROM pagos), 0) AS ingresos,
      COALESCE((SELECT SUM(monto) FROM egresos), 0) AS egresos,
      COALESCE((SELECT SUM(monto_total_recibido) FROM pagos), 0)
      - COALESCE((SELECT SUM(monto) FROM egresos), 0) AS saldo,
      (SELECT COUNT(*) FROM usuarios WHERE rol = 'MIEMBRO' AND activo) AS miembros,
      (SELECT COUNT(*) FROM cargos WHERE estatus <> 'LIQUIDADO') AS cargos_pendientes
  `);
  res.json(rows[0]);
}));

app.get("/api/admin/miembros", auth, admin, asyncRoute(async (_req, res) => {
  const { rows } = await pool.query(
    `SELECT id_usuario, numero_socio, nombre_completo, correo,
            cuota_mensual_base, activo
     FROM usuarios WHERE rol = 'MIEMBRO'
     ORDER BY nombre_completo`
  );
  res.json(rows);
}));

app.post("/api/admin/cargos", auth, admin, asyncRoute(async (req, res) => {
  const {
    id_usuario, tipo_cargo, concepto, monto_total,
    periodo_mes, periodo_anio, fecha_vencimiento
  } = req.body;

  if (!positiveAmount(monto_total) ||
      !["CUOTA_MENSUAL", "EXTRAORDINARIO"].includes(tipo_cargo) ||
      !String(concepto || "").trim()) {
    return res.status(400).json({ error: "Datos del cargo inválidos." });
  }

  const targets = id_usuario === "todos"
  ? (await pool.query(
    "SELECT id_usuario FROM usuarios WHERE rol = 'MIEMBRO' AND activo = TRUE"
  )).rows.map(r => Number(r.id_usuario))
  : [Number(id_usuario)];

  if (!targets.length) {
    return res.status(400).json({
      error: "No hay miembros activos para asignar el cargo."
    });
  }

  if (targets.some(id => !Number.isSafeInteger(id) || id <= 0)) {
    return res.status(400).json({ error: "Selecciona un miembro válido." });
  }

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    for (const id of targets) {
      await client.query(
        `INSERT INTO cargos
          (id_usuario, tipo_cargo, concepto, periodo_mes, periodo_anio,
           monto_total, saldo_pendiente, fecha_vencimiento)
         VALUES ($1,$2,$3,$4,$5,$6,$6,$7)`,
        [
          id, tipo_cargo, String(concepto).trim(),
          tipo_cargo === "CUOTA_MENSUAL" ? Number(periodo_mes) : null,
          tipo_cargo === "CUOTA_MENSUAL" ? Number(periodo_anio) : null,
          Number(monto_total), fecha_vencimiento || null
        ]
      );
    }
    await client.query("COMMIT");
    res.status(201).json({ creados: targets.length });
  } catch (e) {
    await client.query("ROLLBACK");
    throw e;
  } finally {
    client.release();
  }
}));

app.post("/api/admin/pagos", auth, admin, asyncRoute(async (req, res) => {
  const { id_usuario, metodo_pago, referencia, aplicaciones } = req.body;
  const metodos = ["EFECTIVO", "TRANSFERENCIA", "TARJETA"];

  if (!Number.isInteger(Number(id_usuario)) ||
      !metodos.includes(metodo_pago) ||
      !Array.isArray(aplicaciones) || aplicaciones.length === 0 ||
      aplicaciones.some(a => !Number.isInteger(Number(a.id_cargo)) ||
        !positiveAmount(a.monto))) {
    return res.status(400).json({ error: "Datos del pago inválidos." });
  }

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const total = aplicaciones.reduce((sum, a) => sum + Number(a.monto), 0);
    const pay = await client.query(
      `INSERT INTO pagos (id_usuario, registrado_por, monto_total_recibido,
                          metodo_pago, referencia)
       VALUES ($1,$2,$3,$4,$5) RETURNING id_pago`,
      [Number(id_usuario), req.session.user.id, total, metodo_pago, referencia || null]
    );

    for (const item of aplicaciones) {
      const cargoResult = await client.query(
        `SELECT id_cargo, id_usuario, saldo_pendiente
         FROM cargos WHERE id_cargo=$1 FOR UPDATE`,
        [Number(item.id_cargo)]
      );
      const cargo = cargoResult.rows[0];
      const monto = Number(item.monto);

      if (!cargo || Number(cargo.id_usuario) !== Number(id_usuario) ||
          monto > Number(cargo.saldo_pendiente)) {
        throw Object.assign(new Error("Cargo inválido o abono mayor al saldo."), {
          status: 400
        });
      }

      await client.query(
        `INSERT INTO detalle_pagos (id_pago, id_cargo, monto_abonado)
         VALUES ($1,$2,$3)`,
        [pay.rows[0].id_pago, cargo.id_cargo, monto]
      );
      await client.query(
        `UPDATE cargos
         SET monto_pagado = monto_pagado + $2,
             saldo_pendiente = saldo_pendiente - $2,
             estatus = CASE
               WHEN saldo_pendiente - $2 = 0 THEN 'LIQUIDADO'::estatus_cargo
               WHEN monto_pagado + $2 > 0 THEN 'PARCIAL'::estatus_cargo
               ELSE 'PENDIENTE'::estatus_cargo
             END
         WHERE id_cargo = $1`,
        [cargo.id_cargo, monto]
      );
    }

    await client.query("COMMIT");
    res.status(201).json({ id_pago: pay.rows[0].id_pago, total });
  } catch (e) {
    await client.query("ROLLBACK");
    throw e;
  } finally {
    client.release();
  }
}));

app.post("/api/admin/egresos", auth, admin, asyncRoute(async (req, res) => {
  const { concepto, categoria, monto, comprobante_ref } = req.body;
  if (!String(concepto || "").trim() || !String(categoria || "").trim() ||
      !positiveAmount(monto)) {
    return res.status(400).json({ error: "Datos del egreso inválidos." });
  }
  const result = await pool.query(
    `INSERT INTO egresos
      (registrado_por, concepto, categoria, monto, comprobante_ref)
     VALUES ($1,$2,$3,$4,$5) RETURNING id_egreso`,
    [req.session.user.id, concepto.trim(), categoria.trim(),
      Number(monto), comprobante_ref || null]
  );
  res.status(201).json(result.rows[0]);
}));

app.get("/api/admin/corte", auth, admin, asyncRoute(async (req, res) => {
  const { inicio, fin } = req.query;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(inicio || "") ||
      !/^\d{4}-\d{2}-\d{2}$/.test(fin || "") || fin < inicio) {
    return res.status(400).json({ error: "Rango de fechas inválido." });
  }

  const { rows } = await pool.query(
    `WITH
     prev AS (
       SELECT
         COALESCE((SELECT SUM(monto_total_recibido) FROM pagos
                   WHERE fecha_pago < $1::date),0)
         - COALESCE((SELECT SUM(monto) FROM egresos
                     WHERE fecha_egreso < $1::date),0) AS saldo
     ),
     per AS (
       SELECT
         COALESCE((SELECT SUM(monto_total_recibido) FROM pagos
                   WHERE fecha_pago >= $1::date
                     AND fecha_pago < ($2::date + INTERVAL '1 day')),0) AS ingresos,
         COALESCE((SELECT SUM(monto) FROM egresos
                   WHERE fecha_egreso >= $1::date
                     AND fecha_egreso < ($2::date + INTERVAL '1 day')),0) AS egresos
     )
     SELECT prev.saldo AS saldo_inicial, per.ingresos, per.egresos,
            prev.saldo + per.ingresos - per.egresos AS saldo_final
     FROM prev, per`,
    [inicio, fin]
  );

  const ingresos = await pool.query(
    `SELECT p.fecha_pago, u.nombre_completo, c.concepto,
            d.monto_abonado, p.metodo_pago, p.referencia
     FROM pagos p
     JOIN usuarios u ON u.id_usuario = p.id_usuario
     JOIN detalle_pagos d ON d.id_pago = p.id_pago
     JOIN cargos c ON c.id_cargo = d.id_cargo
     WHERE p.fecha_pago >= $1::date
       AND p.fecha_pago < ($2::date + INTERVAL '1 day')
     ORDER BY p.fecha_pago`,
    [inicio, fin]
  );

  const egresos = await pool.query(
    `SELECT fecha_egreso, concepto, categoria, monto, comprobante_ref
     FROM egresos
     WHERE fecha_egreso >= $1::date
       AND fecha_egreso < ($2::date + INTERVAL '1 day')
     ORDER BY fecha_egreso`,
    [inicio, fin]
  );

  res.json({ ...rows[0], detalle_ingresos: ingresos.rows, detalle_egresos: egresos.rows });
}));

app.post("/api/admin/cuotas-mensuales", auth, admin, asyncRoute(async (req, res) => {
  const mes = Number(req.body.periodo_mes);
  const anio = Number(req.body.periodo_anio);
  const socio = req.body.id_usuario ?? "todos";

  if (!Number.isInteger(mes) || mes < 1 || mes > 12 ||
    !Number.isInteger(anio) || anio < 2000 || anio > 9999) {
    return res.status(400).json({ error: "Mes o año inválido." });
    }

    const values = [mes, anio];
  let filtroSocio = "";

  if (socio !== "todos") {
    const id = Number(socio);
    if (!Number.isInteger(id)) {
      return res.status(400).json({ error: "Selecciona un socio válido." });
    }
    values.push(id);
    filtroSocio = `AND id_usuario = $3`;
  }

  const result = await pool.query(
    `INSERT INTO cargos
    (id_usuario, tipo_cargo, concepto, periodo_mes, periodo_anio,
     monto_total, monto_pagado, saldo_pendiente, estatus, fecha_emision)
    SELECT id_usuario,
    'CUOTA_MENSUAL'::tipo_cargo,
    'Cuota ordinaria ' || $1::text || '/' || $2::text,
    $1::smallint,
    $2::smallint,
    cuota_mensual_base,
    0,
    cuota_mensual_base,
    'PENDIENTE'::estatus_cargo,
    CURRENT_DATE
    FROM usuarios
    WHERE rol = 'MIEMBRO'
    AND activo = TRUE
    AND cuota_mensual_base > 0
    ${filtroSocio}
    ON CONFLICT (id_usuario, periodo_mes, periodo_anio) DO NOTHING
    RETURNING id_cargo`,
    values
  );

  res.status(201).json({
    creados: result.rowCount,
    mensaje: result.rowCount
    ? `Se generaron ${result.rowCount} cuota(s).`
    : "No se generaron cuotas: verifica que los socios tengan cuota asignada y que no existan ya para ese periodo."
  });
}));

app.get("/api/admin/miembros/:id/cargos-pendientes", auth, admin, asyncRoute(async (req, res) => {
  const idUsuario = Number(req.params.id);

  if (!Number.isInteger(idUsuario) || idUsuario <= 0) {
    return res.status(400).json({ error: "Miembro inválido." });
  }

  const { rows } = await pool.query(
    `SELECT id_cargo, concepto, saldo_pendiente, fecha_emision
    FROM cargos
    WHERE id_usuario = $1
    AND saldo_pendiente > 0
    ORDER BY fecha_emision DESC, id_cargo DESC`,
    [idUsuario]
  );

  res.json(rows);
}));
app.get("/api/admin/usuarios", auth, admin, asyncRoute(async (_req, res) => {
  const { rows } = await pool.query(
    `SELECT id_usuario, numero_socio, nombre_completo, correo,
    rol, cuota_mensual_base, activo
    FROM usuarios
    ORDER BY nombre_completo`
  );
  res.json(rows);
}));

app.post("/api/admin/usuarios", auth, admin, asyncRoute(async (req, res) => {
  const nombre = String(req.body.nombre_completo || "").trim();
  const correo = String(req.body.correo || "").trim().toLowerCase();
  const numeroSocio = String(req.body.numero_socio || "").trim() || null;
  const password = String(req.body.password || "");
  const cuota = Number(req.body.cuota_mensual_base ?? 0);

  if (!nombre || nombre.length > 120 ||
    !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(correo) || correo.length > 100 ||
    password.length < 12 || !Number.isFinite(cuota) || cuota < 0) {
    return res.status(400).json({
      error: "Verifica los datos. La contraseña debe tener al menos 12 caracteres."
    });
    }

    try {
      const hash = await bcrypt.hash(password, 12);
      const { rows } = await pool.query(
        `INSERT INTO usuarios
        (numero_socio, nombre_completo, correo, password_hash, rol,
         cuota_mensual_base)
        VALUES ($1, $2, $3, $4, 'MIEMBRO', $5)
        RETURNING id_usuario, numero_socio, nombre_completo, correo,
        rol, cuota_mensual_base, activo`,
        [numeroSocio, nombre, correo, hash, cuota]
      );
      res.status(201).json(rows[0]);
    } catch (err) {
      if (err.code === "23505") {
        return res.status(409).json({
          error: "El correo o número de socio ya está registrado."
        });
      }
      throw err;
    }
}));

app.patch("/api/admin/usuarios/:id", auth, admin, asyncRoute(async (req, res) => {
  const id = Number(req.params.id);
  const nombre = String(req.body.nombre_completo || "").trim();
  const correo = String(req.body.correo || "").trim().toLowerCase();

  if (!Number.isInteger(id) || id <= 0 ||
    !nombre || nombre.length > 120 ||
    !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(correo) || correo.length > 100) {
    return res.status(400).json({ error: "Datos de cuenta inválidos." });
    }

    try {
      const { rows } = await pool.query(
        `UPDATE usuarios
        SET nombre_completo = $1, correo = $2
        WHERE id_usuario = $3
        RETURNING id_usuario, numero_socio, nombre_completo, correo,
        rol, cuota_mensual_base, activo`,
        [nombre, correo, id]
      );

      if (!rows.length) {
        return res.status(404).json({ error: "No se encontró esa cuenta." });
      }
      res.json(rows[0]);
    } catch (err) {
      if (err.code === "23505") {
        return res.status(409).json({ error: "Ese correo ya está registrado." });
      }
      throw err;
    }
}));

app.put("/api/admin/usuarios/:id/password", auth, admin, asyncRoute(async (req, res) => {
  const id = Number(req.params.id);
  const password = String(req.body.password || "");

  if (!Number.isInteger(id) || id <= 0 || password.length < 12) {
    return res.status(400).json({
      error: "La contraseña debe tener al menos 12 caracteres."
    });
  }

  const hash = await bcrypt.hash(password, 12);
  const result = await pool.query(
    `UPDATE usuarios SET password_hash = $1 WHERE id_usuario = $2`,
    [hash, id]
  );

  if (!result.rowCount) {
    return res.status(404).json({ error: "No se encontró esa cuenta." });
  }

  res.json({ ok: true });
}));

app.get("/api/admin/miembros/:id/cargos", auth, admin, asyncRoute(async (req, res) => {
  const idUsuario = Number(req.params.id);

  if (!Number.isSafeInteger(idUsuario) || idUsuario <= 0) {
    return res.status(400).json({ error: "Miembro inválido." });
  }

  const { rows } = await pool.query(
    `SELECT id_cargo, tipo_cargo, concepto, periodo_mes, periodo_anio,
    monto_total, monto_pagado, saldo_pendiente, estatus,
    fecha_emision, fecha_vencimiento
    FROM cargos
    WHERE id_usuario = $1
    ORDER BY fecha_emision DESC, id_cargo DESC`,
    [idUsuario]
  );

  res.json(rows);
}));

app.put("/api/admin/cargos/:id", auth, admin, asyncRoute(async (req, res) => {
  const idCargo = Number(req.params.id);
  const concepto = String(req.body.concepto || "").trim();
  const monto = Number(req.body.monto_total);

  if (!Number.isSafeInteger(idCargo) || idCargo <= 0 ||
    !concepto || concepto.length > 150 ||
    !Number.isFinite(monto) || monto <= 0 ||
    Math.round(monto * 100) !== monto * 100) {
    return res.status(400).json({ error: "Concepto o monto inválido." });
    }

    const client = await pool.connect();
  try {
    await client.query("BEGIN");

    const result = await client.query(
      `SELECT id_cargo, monto_pagado
      FROM cargos
      WHERE id_cargo = $1
      FOR UPDATE`,
      [idCargo]
    );

    if (!result.rowCount) {
      await client.query("ROLLBACK");
      return res.status(404).json({ error: "No se encontró ese cobro." });
    }

    const cargo = result.rows[0];
    if (monto < Number(cargo.monto_pagado)) {
      await client.query("ROLLBACK");
      return res.status(400).json({
        error: "El monto no puede ser menor que lo que ya se pagó."
      });
    }

    const actualizado = await client.query(
      `UPDATE cargos
      SET concepto = $1,
      monto_total = $2,
      saldo_pendiente = $2 - monto_pagado,
      estatus = CASE
      WHEN $2 - monto_pagado = 0 THEN 'LIQUIDADO'::estatus_cargo
      WHEN monto_pagado > 0 THEN 'PARCIAL'::estatus_cargo
      ELSE 'PENDIENTE'::estatus_cargo
      END
      WHERE id_cargo = $3
      RETURNING id_cargo, concepto, monto_total, monto_pagado,
      saldo_pendiente, estatus`,
      [concepto, monto, idCargo]
    );

    await client.query("COMMIT");
    res.json(actualizado.rows[0]);
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
}));

app.delete("/api/admin/cargos/:id", auth, admin, asyncRoute(async (req, res) => {
  const idCargo = Number(req.params.id);

  if (!Number.isSafeInteger(idCargo) || idCargo <= 0) {
    return res.status(400).json({ error: "Cobro inválido." });
  }

  const client = await pool.connect();
  try {
    await client.query("BEGIN");

    const result = await client.query(
      `SELECT id_cargo, monto_pagado
      FROM cargos
      WHERE id_cargo = $1
      FOR UPDATE`,
      [idCargo]
    );

    if (!result.rowCount) {
      await client.query("ROLLBACK");
      return res.status(404).json({ error: "No se encontró ese cobro." });
    }

    if (Number(result.rows[0].monto_pagado) > 0) {
      await client.query("ROLLBACK");
      return res.status(409).json({
        error: "No se puede eliminar un cobro que ya tiene pagos."
      });
    }

    const pagos = await client.query(
      "SELECT 1 FROM detalle_pagos WHERE id_cargo = $1 LIMIT 1",
      [idCargo]
    );

    if (pagos.rowCount) {
      await client.query("ROLLBACK");
      return res.status(409).json({
        error: "No se puede eliminar: hay abonos asociados a este cobro."
      });
    }

    await client.query("DELETE FROM cargos WHERE id_cargo = $1", [idCargo]);
    await client.query("COMMIT");
    res.json({ ok: true });
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
}));

app.use((err, _req, res, _next) => {
  console.error(err);
  res.status(err.status || 500).json({
    error: err.status ? err.message : "Error interno del servidor."
  });
});

const port = process.env.PORT || 3000;
app.listen(port, () => console.log(`Servidor en http://localhost:${port}`));
