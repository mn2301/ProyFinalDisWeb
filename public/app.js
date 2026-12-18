const $ = s => document.querySelector(s);
const money = n => new Intl.NumberFormat("es-MX", {
  style: "currency", currency: "MXN"
}).format(Number(n || 0));
const adminLayout = document.querySelector(".admin-layout");
const menuToggle = document.querySelector("#menu-toggle");

if (adminLayout && menuToggle) {
  menuToggle.addEventListener("click", () => {
    const abierto = adminLayout.classList.toggle("menu-abierto");
    menuToggle.setAttribute("aria-expanded", String(abierto));
    menuToggle.setAttribute(
      "aria-label",
      abierto ? "Cerrar menú de administración" : "Abrir menú de administración"
    );
  });
}

document.querySelectorAll(".nav-admin").forEach(button => {
  button.addEventListener("click", () => {
    document.querySelectorAll(".nav-admin").forEach(item => {
      item.classList.toggle("activo", item === button);
    });

    document.querySelectorAll(".vista-admin").forEach(view => {
      view.hidden = view.id !== button.dataset.view;
    });

    if (adminLayout && menuToggle) {
      adminLayout.classList.remove("menu-abierto");
      menuToggle.setAttribute("aria-expanded", "false");
      menuToggle.setAttribute("aria-label", "Abrir menú de administración");
    }
  });
});

async function api(url, options = {}) {
  const response = await fetch(url, {
    credentials: "same-origin",
    headers: { "Content-Type": "application/json", ...options.headers },
    ...options
  });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || "Error en la solicitud.");
  return data;
}

function formData(form) {
  return Object.fromEntries(new FormData(form).entries());
}

document.querySelectorAll("dialog").forEach(dialog => {
  dialog.querySelectorAll(".cerrar-modal, .cancelar-modal").forEach(button => {
    button.addEventListener("click", () => dialog.close());
  });

  // Cierra al hacer clic fuera del cuadro del modal.
  dialog.addEventListener("click", event => {
    if (event.target === dialog) dialog.close();
  });
});

async function start() {
  let user;

  try {
    user = await api("/api/me");
  } catch {
    const menuToggle = document.querySelector("#menu-toggle");
    if (menuToggle) menuToggle.hidden = true;
    $("#login").hidden = false;
    return;
  }

  const menuToggle = document.querySelector("#menu-toggle");
  if (menuToggle) menuToggle.hidden = user.rol !== "ADMIN";

  // Continúa aquí el resto de start():
  $("#salir").hidden = user.rol !== "ADMIN";
  $("#salir-miembro").hidden = user.rol === "ADMIN";
  $("#login").hidden = true;
  $("#salir").hidden = false;
  $("#usuario").textContent = `${user.nombre} · ${user.rol}`;

  if (user.rol === "ADMIN") {
    $("#admin").hidden = false;
    $("#portal").hidden = true;
    await loadAdmin();
  } else {
    $("#portal").hidden = false;
    $("#admin").hidden = true;
    await loadMember();
  }
}

let estadoCuenta = [];

function escaparCsv(value) {
  let texto = String(value ?? "");

  // Evita que una celda se interprete como fórmula en hojas de cálculo.
  if (/^[\s]*[=+\-@]/.test(texto)) {
    texto = `'${texto}`;
  }

  return `"${texto.replaceAll('"', '""')}"`;
}

function descargarArchivo(contenido, nombre, tipo) {
  const blob = new Blob([contenido], { type: tipo });
  const url = URL.createObjectURL(blob);
  const enlace = document.createElement("a");

  enlace.href = url;
  enlace.download = nombre;
  enlace.click();

  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function exportarEstadoCsv() {
  const columnas = [
    "Concepto", "Tipo de cargo", "Fecha de emisión",
    "Periodo", "Total", "Pagado", "Pendiente", "Estado"
  ];

  const filas = estadoCuenta.map(c => [
    c.concepto,
    c.tipo_cargo,
    c.fecha_emision,
    c.periodo_mes && c.periodo_anio
    ? `${c.periodo_mes}/${c.periodo_anio}`
    : "",
    c.monto_total,
    c.monto_pagado,
    c.saldo_pendiente,
    c.estatus
  ]);

  const csv = [columnas, ...filas]
  .map(fila => fila.map(escaparCsv).join(","))
  .join("\r\n");

  descargarArchivo(
    "\uFEFF" + csv,
    "estado-de-cuenta.csv",
    "text/csv;charset=utf-8"
  );
}

function exportarEstadoPdf() {
  if (!window.jspdf?.jsPDF) {
    alert("No se pudo cargar la biblioteca para crear el PDF.");
    return;
  }

  const { jsPDF } = window.jspdf;
  const doc = new jsPDF();
  const nombre = $("#usuario").textContent;

  doc.setFontSize(18);
  doc.text("Estado de cuenta", 14, 18);

  doc.setFontSize(10);
  doc.text(`Miembro: ${nombre}`, 14, 26);

  doc.autoTable({
    startY: 34,
    head: [[
      "Concepto", "Emisión", "Total", "Pagado", "Pendiente", "Estado"
    ]],
    body: estadoCuenta.map(c => [
      c.concepto || "",
      c.fecha_emision || "",
      money(c.monto_total),
                           money(c.monto_pagado),
                           money(c.saldo_pendiente),
                           c.estatus || ""
    ]),
    styles: {
      fontSize: 8,
      cellPadding: 2
    },
    headStyles: {
      fillColor: [30, 58, 95]
    },
    didDrawPage: () => {
      const alto = doc.internal.pageSize.getHeight();
      doc.setFontSize(8);
      doc.text(
        `Página ${doc.internal.getNumberOfPages()}`,
               14,
               alto - 8
      );
    }
  });

  doc.save("estado-de-cuenta.pdf");
}

async function loadMember() {
  estadoCuenta = await api("/api/mi-estado");
  $("#cargos").innerHTML = estadoCuenta.length
  ? `<table><thead><tr><th>Concepto</th><th>Total</th><th>Pagado</th>
  <th>Pendiente</th><th>Estado</th></tr></thead><tbody>${
    estadoCuenta.map(c => `<tr><td>${escapeHtml(c.concepto)}</td>
    <td>${money(c.monto_total)}</td><td>${money(c.monto_pagado)}</td>
    <td>${money(c.saldo_pendiente)}</td><td>${escapeHtml(c.estatus)}</td></tr>`).join("")
  }</tbody></table>`
  : "<p>No hay cargos registrados.</p>";
}

async function loadAdmin() {
  const r = await api("/api/admin/resumen");
  $("#resumen").innerHTML = `
    <article class="tarjeta-resumen"><span>Ingresos:</span> <strong>${money(r.ingresos)}</strong></article>
    <article class="tarjeta-resumen"><span>Egresos:</span> <strong>${money(r.egresos)}</strong></article>
    <article class="tarjeta-resumen"><span>Saldo:</span> <strong>${money(r.saldo)}</strong></article>
    <article class="tarjeta-resumen"><span>Miembros activos:</span> <strong>${r.miembros}</strong></article>`;

  const members = await api("/api/admin/miembros");
  const options = members.map(m =>
    `<option value="${m.id_usuario}">${escapeHtml(m.nombre_completo)}</option>`
  ).join("");
  $("#cuota-miembro").innerHTML = `<option value="todos">Todo el padrón</option>${options}`;
  $("#miembro-select").innerHTML = `<option value="todos">Todo el padrón</option>${options}`;
  $("#pago-miembro").innerHTML = options;
  if ($("#pago-miembro").value) {
    await cargarCargosPendientes($("#pago-miembro").value);
  }
  $("#cobros-miembro").innerHTML =
  `<option value="">Selecciona un miembro</option>` +
  members.map(m =>
  `<option value="${m.id_usuario}">${escapeHtml(m.nombre_completo)}</option>`
  ).join("");
  await loadUsuarios();
}

async function loadUsuarios() {
  const usuarios = await api("/api/admin/usuarios");
  const contenedor = $("#lista-usuarios");

  if (!usuarios.length) {
    contenedor.textContent = "No hay cuentas registradas.";
    return;
  }

  contenedor.innerHTML = usuarios.map(u => `
  <article class="usuario-item">
  <div>
  <strong>${escapeHtml(u.nombre_completo)}</strong>
  <span>${escapeHtml(u.correo)} · ${escapeHtml(u.rol)}</span>
  <small>${u.numero_socio ? `Socio: ${escapeHtml(u.numero_socio)}` : "Sin número de socio"}</small>
  </div>

  <form class="form-renombrar" data-id="${u.id_usuario}">
  <label>Nombre
  <input name="nombre_completo" maxlength="120"
  value="${escapeHtml(u.nombre_completo)}" required>
  </label>
  <label>Correo
  <input name="correo" type="email" maxlength="100"
  value="${escapeHtml(u.correo)}" required>
  </label>
  <button>Guardar nombre y correo</button>
  </form>

  <form class="form-password" data-id="${u.id_usuario}">
  <label>Nueva contraseña
  <input name="password" type="password" minlength="12"
  autocomplete="new-password" required>
  </label>
  <button>Asignar contraseña</button>
  </form>
  </article>
  `).join("");

  contenedor.querySelectorAll(".form-renombrar").forEach(form => {
    form.addEventListener("submit", async e => {
      e.preventDefault();
      const currentForm = e.currentTarget;
      const datos = formData(currentForm);

      try {
        await api(`/api/admin/usuarios/${currentForm.dataset.id}`, {
          method: "PATCH",
          body: JSON.stringify(datos)
        });
        alert("Cuenta actualizada.");
        await loadUsuarios();
      } catch (err) {
        alert(err.message);
      }
    });
  });

  contenedor.querySelectorAll(".form-password").forEach(form => {
    form.addEventListener("submit", async e => {
      e.preventDefault();
      const currentForm = e.currentTarget;
      const datos = formData(currentForm);

      try {
        await api(`/api/admin/usuarios/${currentForm.dataset.id}/password`, {
          method: "PUT",
          body: JSON.stringify({ password: datos.password })
        });
        alert("Contraseña asignada.");
        currentForm.reset();
      } catch (err) {
        alert(err.message);
      }
    });
  });
}

async function cargarCobrosAdmin(idUsuario) {
  const cobros = await api(
    `/api/admin/miembros/${encodeURIComponent(idUsuario)}/cargos`
  );

  const contenedor = $("#lista-cobros");

  if (!cobros.length) {
    contenedor.textContent = "Este miembro no tiene cargos ni cuotas.";
    return;
  }

  contenedor.innerHTML = cobros.map(c => `
    <article class="usuario-item">
      <p>
        ${escapeHtml(c.tipo_cargo)} · ${escapeHtml(c.estatus)}
        ${c.periodo_mes && c.periodo_anio
          ? ` · Periodo ${escapeHtml(c.periodo_mes)}/${escapeHtml(c.periodo_anio)}`
          : ""}
      </p>
      <p>Pagado: ${money(c.monto_pagado)} · Pendiente: ${money(c.saldo_pendiente)}</p>

      <form class="form-editar-cobro" data-id="${c.id_cargo}">
        <label>Concepto
          <input name="concepto" maxlength="150"
            value="${escapeHtml(c.concepto)}" required>
        </label>
        <label>Monto total
          <input name="monto_total" type="number" min="0.01" step="0.01"
            value="${Number(c.monto_total)}" required>
        </label>
        <button type="submit">Guardar cambios</button>
        <button type="button" class="eliminar-cobro"
          data-id="${c.id_cargo}">Eliminar</button>
      </form>
    </article>
  `).join("");

  contenedor.querySelectorAll(".form-editar-cobro").forEach(form => {
    form.addEventListener("submit", async e => {
      e.preventDefault();
      const datos = formData(e.currentTarget);

      try {
        await api(`/api/admin/cargos/${form.dataset.id}`, {
          method: "PUT",
          body: JSON.stringify({
            concepto: datos.concepto,
            monto_total: Number(datos.monto_total)
          })
        });
        await cargarCobrosAdmin(idUsuario);
      } catch (err) {
        alert(err.message);
      }
    });
  });

  contenedor.querySelectorAll(".eliminar-cobro").forEach(button => {
    button.addEventListener("click", async () => {
      if (!confirm("¿Eliminar este cobro? Esta acción no se puede deshacer.")) return;

      try {
        await api(`/api/admin/cargos/${button.dataset.id}`, {
          method: "DELETE"
        });
        await cargarCobrosAdmin(idUsuario);
      } catch (err) {
        alert(err.message);
      }
    });
  });
}

$("#form-buscar-cobros").addEventListener("submit", async e => {
  e.preventDefault();
  const idUsuario = $("#cobros-miembro").value;

  try {
    await cargarCobrosAdmin(idUsuario);
  } catch (err) {
    alert(err.message);
  }
});

$("#form-login").addEventListener("submit", async e => {
  e.preventDefault();
  try {
    await api("/api/login", { method: "POST", body: JSON.stringify(formData(e.currentTarget)) });
    await start();
  } catch (err) { $("#mensaje").textContent = err.message; }
});

async function cerrarSesion() {
  await api("/api/logout", { method: "POST" });
  location.reload();
}

$("#salir").addEventListener("click", cerrarSesion);
$("#salir-miembro").addEventListener("click", cerrarSesion);

$("#form-cuota").addEventListener("submit", async e => {
  e.preventDefault();
  const d = formData(e.currentTarget);

  try {
    const result = await api("/api/admin/cuotas-mensuales", {
      method: "POST",
      body: JSON.stringify({
        id_usuario: d.id_usuario === "todos" ? "todos" : Number(d.id_usuario),
                            periodo_mes: Number(d.periodo_mes),
                            periodo_anio: Number(d.periodo_anio)
      })
    });

    alert(result.mensaje);
    await loadAdmin();
  } catch (err) {
    alert(err.message);
  }
});

$("#form-cargo").addEventListener("submit", async e => {
  e.preventDefault();

  const form = e.currentTarget;
  const d = formData(form);

  try {
    await api("/api/admin/cargos", {
      method: "POST",
      body: JSON.stringify({
        ...d,
        tipo_cargo: "EXTRAORDINARIO",
        id_usuario: d.id_usuario === "todos" ? "todos" : Number(d.id_usuario),
                           monto_total: Number(d.monto_total)
      })
    });

    alert("Cargo creado.");
  } catch (err) {
    alert(err.message);
  }
});

$("#form-pago").addEventListener("submit", async e => {
  e.preventDefault();
  const d = formData(e.currentTarget);
  try {
    await api("/api/admin/pagos", {
      method: "POST",
      body: JSON.stringify({
        id_usuario: Number(d.id_usuario),
        metodo_pago: d.metodo_pago,
        referencia: d.referencia,
        aplicaciones: [{ id_cargo: Number(d.id_cargo), monto: Number(d.monto) }]
      })
    });
    alert("Pago registrado.");
    e.currentTarget.reset();
    await loadAdmin();
  } catch (err) { alert(err.message); }
});

$("#form-egreso").addEventListener("submit", async e => {
  e.preventDefault();
  const d = formData(e.currentTarget);
  try {
    await api("/api/admin/egresos", {
      method: "POST",
      body: JSON.stringify({ ...d, monto: Number(d.monto) })
    });
    alert("Egreso registrado.");
    e.currentTarget.reset();
    await loadAdmin();
  } catch (err) { alert(err.message); }
});

$("#form-corte").addEventListener("submit", async e => {
  e.preventDefault();
  const d = formData(e.currentTarget);
  try {
    const c = await api(`/api/admin/corte?inicio=${encodeURIComponent(d.inicio)}&fin=${encodeURIComponent(d.fin)}`);
    $("#corte").innerHTML = `
      <p>Saldo inicial: ${money(c.saldo_inicial)}</p>
      <p>Ingresos: ${money(c.ingresos)}</p>
      <p>Egresos: ${money(c.egresos)}</p>
      <p>Saldo final: ${money(c.saldo_final)}</p>
      <button type="button" id="csv">Descargar CSV</button>
      <button type="button" id="pdf">Descargar PDF</button>`;

    $("#csv").onclick = () => downloadCsv(c);
    $("#pdf").onclick = () => downloadPdfCorte(c);
  } catch (err) { alert(err.message); }
});
$("#form-usuario").addEventListener("submit", async e => {
  e.preventDefault();
  const form = e.currentTarget;
  const datos = formData(form);

  try {
    await api("/api/admin/usuarios", {
      method: "POST",
      body: JSON.stringify({
        ...datos,
        cuota_mensual_base: Number(datos.cuota_mensual_base)
      })
    });

    alert("Cuenta de miembro creada.");
    form.reset();
    await loadUsuarios();
    await loadAdmin(); // Actualiza también selectores de cargos y pagos.
  } catch (err) {
    alert(err.message);
  }
});

async function cargarCargosPendientes(idUsuario) {
  const cargoSelect = $("#pago-cargo");

  cargoSelect.disabled = true;
  cargoSelect.innerHTML = `<option value="">Cargando cargos…</option>`;

  if (!idUsuario) {
    cargoSelect.innerHTML = `<option value="">Selecciona primero un miembro</option>`;
    return;
  }

  try {
    const cargos = await api(
      `/api/admin/miembros/${encodeURIComponent(idUsuario)}/cargos-pendientes`
    );

    if (!cargos.length) {
      cargoSelect.innerHTML =
      `<option value="">Este miembro no tiene cargos pendientes</option>`;
      return;
    }

    cargoSelect.innerHTML = `
    <option value="">Selecciona un cargo</option>
    ${cargos.map(c => `
      <option value="${c.id_cargo}">
      ${escapeHtml(c.concepto)} — pendiente ${money(c.saldo_pendiente)}
      </option>
      `).join("")}
      `;
      cargoSelect.disabled = false;
  } catch (err) {
    cargoSelect.innerHTML =
    `<option value="">No se pudieron cargar los cargos</option>`;
    alert(err.message);
  }
}

$("#pago-miembro").addEventListener("change", e => {
  cargarCargosPendientes(e.target.value);
});

$("#exportar-csv").addEventListener("click", exportarEstadoCsv);
$("#exportar-pdf").addEventListener("click", exportarEstadoPdf);

function downloadCsv(c) {
  const rows = [
    ["Tipo", "Fecha", "Concepto", "Monto"],
    ...c.detalle_ingresos.map(i => ["Ingreso", i.fecha_pago, i.concepto, i.monto_abonado]),
    ...c.detalle_egresos.map(e => ["Egreso", e.fecha_egreso, e.concepto, e.monto])
  ];
  const csv = rows.map(row => row.map(v =>
    `"${String(v ?? "").replaceAll('"', '""')}"`
  ).join(",")).join("\n");
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob(["\uFEFF" + csv], { type: "text/csv;charset=utf-8" }));
  a.download = "corte-caja.csv";
  a.click();
  URL.revokeObjectURL(a.href);
}

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, c =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]
  );
}
function downloadPdfCorte(c) {
  if (!window.jspdf?.jsPDF) {
    alert("No se pudo cargar la biblioteca para crear el PDF.");
    return;
  }

  const { jsPDF } = window.jspdf;
  const doc = new jsPDF();

  doc.setFontSize(18);
  doc.text("Corte de caja", 14, 18);

  doc.autoTable({
    startY: 26,
    head: [["Resumen", "Monto"]],
    body: [
      ["Saldo inicial", money(c.saldo_inicial)],
                ["Ingresos", money(c.ingresos)],
                ["Egresos", money(c.egresos)],
                ["Saldo final", money(c.saldo_final)]
    ],
    headStyles: { fillColor: [30, 58, 95] }
  });

  let y = doc.lastAutoTable.finalY + 12;

  doc.setFontSize(14);
  doc.text("Detalle de ingresos", 14, y);

  doc.autoTable({
    startY: y + 4,
    head: [["Fecha", "Miembro", "Concepto", "Monto", "Método", "Referencia"]],
    body: (c.detalle_ingresos || []).map(i => [
      i.fecha_pago || "",
      i.nombre_completo || "",
      i.concepto || "",
      money(i.monto_abonado),
                                         i.metodo_pago || "",
                                         i.referencia || ""
    ]),
    styles: { fontSize: 8, cellPadding: 2 },
    headStyles: { fillColor: [30, 58, 95] }
  });

  y = doc.lastAutoTable.finalY + 12;

  // Si la tabla de ingresos ocupó casi toda la página, el título de egresos
  // se imprime en la siguiente para evitar que quede separado de su tabla.
  if (y > doc.internal.pageSize.getHeight() - 35) {
    doc.addPage();
    y = 20;
  }

  doc.setFontSize(14);
  doc.text("Detalle de egresos", 14, y);

  doc.autoTable({
    startY: y + 4,
    head: [["Fecha", "Concepto", "Categoría", "Monto", "Comprobante"]],
    body: (c.detalle_egresos || []).map(e => [
      e.fecha_egreso || "",
      e.concepto || "",
      e.categoria || "",
      money(e.monto),
                                        e.comprobante_ref || ""
    ]),
    styles: { fontSize: 8, cellPadding: 2 },
    headStyles: { fillColor: [30, 58, 95] }
  });

  doc.save("corte-de-caja.pdf");
}

start();
