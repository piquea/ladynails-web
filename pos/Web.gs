/*****************************************************************
 *  Web.gs — Conexión del punto de venta con la web ladynails.pe
 *
 *  1) La web consulta la agenda de cada manicurista (horarios de "Agenda de
 *     manicuristas" + citas de Registro) para ofrecer solo horas en las que
 *     alguna manicurista tenga libre TODO el tiempo del servicio.
 *  2) Cada reserva de la web se REGISTRA COMO SERVICIO en Registro con
 *     registrarServicio(): toma el Nro de servicio que sigue, entra a RSM,
 *     a Pagos (anticipo por verificar en el Cuadre) y al Calendar del studio.
 *     Entra con status "Por validar (web)"; al confirmar el abono en el panel
 *     de la web pasa a "Agendado". Si se anula en la web, se anula aquí.
 *  3) Además queda una copia en la hoja "Reservas Web" (código web ↔ Nro).
 *****************************************************************/

const WEB = {
  STATUS_POR_VALIDAR: 'Por validar (web)',
  TOMADOR: 'Web ladynails.pe',
  STUDIO: 'Chacarilla',
  METODOS: { yape: 'Yape', bcp: 'Transferencia BCP', bbva: 'Transferencia BBVA', tarjeta: 'Mercado Pago' }
};

const WEB_HOJA = 'Reservas Web';
const WEB_COLS = ['Código', 'Estado', 'Fecha', 'Hora inicio', 'Hora fin', 'Manicurista', 'Cliente', 'Celular', 'Correo',
  'Primera vez', 'Servicios', 'Duración (min)', 'Total', 'Abono', 'Saldo', 'Método de pago', 'Sistema', 'Diseño', 'Notas',
  'Archivos en la web', 'Recibido', 'Actualizado', 'Nro servicio POS', 'Aviso POS'];
const WEB_C = {}; WEB_COLS.forEach((c, i) => { WEB_C[c] = i; });

/** Ejecútala UNA vez desde el editor: crea la clave para la web y la muestra en el registro. */
function configurarTokenWeb() {
  const token = Utilities.getUuid().replace(/-/g, '');
  PropertiesService.getScriptProperties().setProperty('WEB_TOKEN', token);
  _webHoja_();
  Logger.log('POS_TOKEN para Netlify: ' + token);
  return token;
}

function _webTokenOk_(t) {
  const real = PropertiesService.getScriptProperties().getProperty('WEB_TOKEN');
  return !!real && String(t || '') === real;
}

function _webJson_(o) {
  return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);
}

/** Lo llama doGet cuando la URL trae ?api=… */
function webApi_(e) {
  try {
    const p = (e && e.parameter) || {};
    if (!_webTokenOk_(p.token)) return _webJson_({ ok: false, error: 'Clave inválida' });
    if (p.api === 'agenda') {
      const f = _formatDate(p.fecha);
      if (!f) return _webJson_({ ok: false, error: 'Fecha inválida' });
      const horarios = _agHorarios_().rows.filter(x => x.fecha === f).map(x => ({
        manicurista: x.manicurista, horaInicio: x.horaInicio, horaFin: x.horaFin, estado: x.estado
      }));
      const citas = _agCitas_(f).map(c => ({
        nro: c.nro, manicurista: c.manicurista, horaInicio: c.horaInicio, horaFin: c.horaFin, status: c.status
      }));
      return _webJson_({ ok: true, fecha: f, manicuristas: NEGOCIO.manicuristas, horarios: horarios, citas: citas });
    }
    return _webJson_({ ok: false, error: 'Acción desconocida' });
  } catch (err) {
    return _webJson_({ ok: false, error: String(err && err.message || err) });
  }
}

/** La web envía aquí cada reserva nueva o cambio de estado. Responde { ok, nro, aviso }. */
function doPost(e) {
  try {
    const d = JSON.parse((e && e.postData && e.postData.contents) || '{}');
    if (!_webTokenOk_(d.token)) return _webJson_({ ok: false, error: 'Clave inválida' });
    if (d.accion === 'reserva' && d.reserva && d.reserva.codigo) return _webJson_(_webGuardarReserva_(d.reserva));
    return _webJson_({ ok: false, error: 'Acción desconocida' });
  } catch (err) {
    return _webJson_({ ok: false, error: String(err && err.message || err) });
  }
}

function _webHoja_() {
  const ss = _ss();
  let h = ss.getSheetByName(WEB_HOJA);
  if (!h) {
    h = ss.insertSheet(WEB_HOJA);
    h.getRange(1, 1, 1, WEB_COLS.length).setValues([WEB_COLS])
      .setFontWeight('bold').setBackground('#722A2A').setFontColor('#F4F1E7');
    h.setFrozenRows(1);
    h.getRange(1, WEB_C['Fecha'] + 1, h.getMaxRows(), 3).setNumberFormat('@');
    h.getRange(1, WEB_C['Celular'] + 1, h.getMaxRows(), 1).setNumberFormat('@');
    h.getRange(1, WEB_C['Nro servicio POS'] + 1, h.getMaxRows(), 1).setNumberFormat('@');
    h.setColumnWidth(WEB_C['Servicios'] + 1, 320);
    h.setColumnWidth(WEB_C['Notas'] + 1, 240);
  }
  return h;
}

/* ---------------- Registro como servicio del POS ---------------- */

/** Arma el mismo payload que arma "Nuevo servicio" (VistaPOS) para registrarServicio(). */
function _webPayloadPOS_(r) {
  const st = NEGOCIO.studios[WEB.STUDIO] || {};
  const metodo = WEB.METODOS[_str(r.metodoPago).toLowerCase()] || _str(r.metodoPago);
  const hoy = _formatDate(new Date());
  const total = _num(r.total), abono = _num(r.abono);
  const items = (r.items || []).map(i => ({
    tipo: 'Unitario',
    item: _str(i.nombre),
    cantidad: 1,
    precio: _num(i.precio)
  })).filter(i => i.item);
  const rango = _str(r.horaInicio) + '-' + _str(r.horaFin);
  const nota = [
    'Reserva web ' + _str(r.codigo),
    r.primeraVez === 'Sí' ? 'Primera vez en Lady Nails' : '',
    r.sistema ? 'Sistema: ' + _str(r.sistema) : '',
    r.diseno ? 'Diseño: ' + _str(r.diseno) : '',
    r.notas ? 'Notas de la clienta: ' + _str(r.notas) : ''
  ].filter(Boolean).join(' · ');
  const base = total / (1 + CFG.IGV);
  const orden = {
    tipo: 'nuevo', canal: 'WEB', cliente: _str(r.cliente), telefono: _digits(r.celular), correo: _str(r.correo),
    observaciones: nota, tomador: WEB.TOMADOR, manicurista: _str(r.manicurista),
    requiereRetiro: /retiro/i.test(_str(r.sistema)) ? 'Sí' : 'No', requiereExtension: '',
    entrega: { studio: WEB.STUDIO, direccionStudio: _str(st.direccion), ubicacion: _str(st.ubicacion),
               fecha: _str(r.fecha), horaInicio: _str(r.horaInicio), duracion: _num(r.duracion) + ' min', rango: rango, hora: rango, obs: '' },
    items: items, envio: 0, descuentoTipo: 'sol', descuentoValor: 0, descuentoMonto: 0,
    subtotalItems: total, subtotalSinIGV: Math.round(base * 100) / 100, igvMonto: Math.round((total - base) * 100) / 100, total: total,
    pago: { condicion: 'Contado', interno: false, metodo: metodo, monto1: abono, dosMetodos: false, fechaAbono: hoy,
            total: total, abonado: abono, diferencia: Math.max(0, total - abono) }
  };
  return {
    canal: 'WEB',
    nombreCompleto: _str(r.cliente),
    whatsapp: _digits(r.celular),
    condicion: 'Contado',
    pagos: [{ metodo: metodo, monto: abono, fecha: hoy }],
    fechaAbono: hoy,
    metodoPago: metodo,
    montoTotal: total,
    montoAbonado: abono,
    items: items,
    razonSocial: '', documento: '',
    mail: '', // el correo se escribe después: así Calendar no le manda invitación antes de validar el abono
    studio: WEB.STUDIO, direccion: _str(st.direccion), ubicacion: _str(st.ubicacion),
    fechaEntrega: _str(r.fecha), rangoEntrega: rango,
    manicurista: _str(r.manicurista),
    notaPedido: nota, obsCita: '',
    requiereRetiro: orden.requiereRetiro, requiereExtension: '',
    diseno: r.disenoImg && r.disenoImg.base64 ? r.disenoImg : null,
    estadoUnas: r.manosImg && r.manosImg.base64 ? r.manosImg : null,
    orden: orden,
    totalProductos: total, descuentoMonto: 0, subtotalSinIGV: orden.subtotalSinIGV, igvMonto: orden.igvMonto, total: total,
    statusPedido: 'Agendado',
    tomador: WEB.TOMADOR
  };
}

/** Lleva el estado de la web al servicio del POS. */
function _webActualizarServicio_(nro, r, previo) {
  const hoja = _sheet(CFG.HOJA_REGISTRO);
  const fila = _filaRegistroPorNro(hoja, nro);
  if (fila === -1) return 'No encontré el Nro ' + nro + ' en Registro';
  const actual = _str(hoja.getRange(fila, COL_REG.STATUS).getValue());
  const avisos = [];

  if (r.estado === 'Anulada') {
    if (actual !== 'Anulado') anularPedidoYBorrarRQ(nro, { motivoCancelacion: 'Reserva web anulada desde el panel' });
    return '';
  }
  if (actual === 'Anulado') return 'El servicio está anulado en el POS';

  // Estado: confirmada → Agendado · atendida → Finalizado · por validar → Por validar (web)
  const nuevo = { 'Confirmada': 'Agendado', 'Atendida': 'Finalizado' }[r.estado] || WEB.STATUS_POR_VALIDAR;
  const manual = ['Re-agendado', 'Pago pendiente', 'Finalizado'].indexOf(actual) > -1 && nuevo !== 'Finalizado';
  if (!manual && actual !== nuevo) hoja.getRange(fila, COL_REG.STATUS).setValue(nuevo);

  // Correo de la clienta (M)
  if (_str(r.correo) && !_str(hoja.getRange(fila, 13).getValue())) hoja.getRange(fila, 13).setValue(_str(r.correo));

  // Manicurista (T y RSM) si se cambió en el panel de la web
  const mani = _str(r.manicurista);
  if (mani && previo && _str(previo[WEB_C['Manicurista']]) !== mani && _str(hoja.getRange(fila, 20).getValue()) !== mani) {
    hoja.getRange(fila, 20).setValue(mani);
    const rsm = _sheet(CFG.HOJA_RSM), last = rsm.getLastRow();
    if (last >= 3) rsm.getRange(3, 1, last - 2, 1).getValues().forEach((x, i) => {
      if (_str(x[0]).replace(/^'/, '') === nro) rsm.getRange(i + 3, 9).setValue(mani);
    });
    avisos.push('Manicurista cambiada a ' + mani);
  }
  SpreadsheetApp.flush();
  return avisos.join(' · ');
}

function _webGuardarReserva_(r) {
  const lock = LockService.getDocumentLock() || LockService.getUserLock();
  lock.waitLock(25000);
  try {
    const h = _webHoja_();
    const ahora = Utilities.formatDate(new Date(), CFG.TZ, 'dd/MM/yyyy HH:mm:ss');
    const last = h.getLastRow();
    const codigos = last < 2 ? [] : h.getRange(2, 1, last - 1, 1).getValues().map(x => String(x[0]));
    const i = codigos.indexOf(String(r.codigo));
    const previo = i >= 0 ? h.getRange(i + 2, 1, 1, WEB_COLS.length).getValues()[0] : null;

    // 1) Servicio en el POS: se registra una sola vez (Nro de servicio que sigue)
    let nro = _str(r.nro) || (previo ? _str(previo[WEB_C['Nro servicio POS']]).replace(/^'/, '') : '');
    let aviso = '';
    if (!nro && r.estado !== 'Anulada') {
      const res = registrarServicio(_webPayloadPOS_(r));
      nro = _str(res.nroServicio);
      aviso = _webActualizarServicio_(nro, r, null);
      if (res.calendario && !res.calendarioOk) aviso = [aviso, res.calendario].filter(Boolean).join(' · ');
    } else if (nro) {
      aviso = _webActualizarServicio_(nro, r, previo);
    }

    // 2) Copia en "Reservas Web"
    const fila = new Array(WEB_COLS.length).fill('');
    const put = (c, v) => { fila[WEB_C[c]] = v === undefined || v === null ? '' : v; };
    put('Código', r.codigo); put('Estado', r.estado); put('Fecha', r.fecha);
    put('Hora inicio', r.horaInicio); put('Hora fin', r.horaFin); put('Manicurista', r.manicurista);
    put('Cliente', r.cliente); put('Celular', r.celular); put('Correo', r.correo); put('Primera vez', r.primeraVez);
    put('Servicios', r.servicios); put('Duración (min)', r.duracion); put('Total', r.total); put('Abono', r.abono);
    put('Saldo', r.saldo); put('Método de pago', r.metodoPago); put('Sistema', r.sistema); put('Diseño', r.diseno);
    put('Notas', r.notas); put('Archivos en la web', r.fotos ? 'Ver en el panel de la web: ' + r.fotos : '');
    put('Recibido', previo ? previo[WEB_C['Recibido']] : ahora); put('Actualizado', ahora);
    put('Nro servicio POS', nro); put('Aviso POS', aviso);
    const n = previo ? i + 2 : h.getLastRow() + 1;
    h.getRange(n, WEB_C['Fecha'] + 1, 1, 3).setNumberFormat('@');
    h.getRange(n, WEB_C['Celular'] + 1).setNumberFormat('@');
    h.getRange(n, WEB_C['Nro servicio POS'] + 1).setNumberFormat('@');
    h.getRange(n, 1, 1, WEB_COLS.length).setValues([fila]);
    const color = { 'Confirmada': '#D9F2D9', 'Anulada': '#EEEEEE', 'Atendida': '#E8E1DC' }[r.estado] || '#FFF2CC';
    h.getRange(n, 1, 1, WEB_COLS.length).setBackground(color);
    SpreadsheetApp.flush();
    return { ok: true, nro: nro, aviso: aviso };
  } finally {
    lock.releaseLock();
  }
}

/** Reservas web de un día que aún no tienen Nro de servicio (respaldo para RSM día). */
function obtenerReservasWebRSM(fecha) {
  const f = _formatDate(fecha) || _formatDate(new Date());
  const h = _webHoja_(), last = h.getLastRow();
  if (last < 2) return [];
  return h.getRange(2, 1, last - 1, WEB_COLS.length).getDisplayValues()
    .filter(x => x[WEB_C['Fecha']] === f && x[WEB_C['Estado']] !== 'Anulada' && !String(x[WEB_C['Nro servicio POS']] || '').trim())
    .map(x => ({
      codigo: x[WEB_C['Código']], cliente: x[WEB_C['Cliente']], manicurista: x[WEB_C['Manicurista']] || 'Sin asignar',
      inicio: x[WEB_C['Hora inicio']], fin: x[WEB_C['Hora fin']], estado: x[WEB_C['Estado']], servicios: x[WEB_C['Servicios']],
      total: _num(x[WEB_C['Total']]), saldo: _num(x[WEB_C['Saldo']]), abono: _num(x[WEB_C['Abono']]),
      celular: x[WEB_C['Celular']], sistema: x[WEB_C['Sistema']], diseno: x[WEB_C['Diseño']], notas: x[WEB_C['Notas']]
    }));
}
