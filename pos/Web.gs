/*****************************************************************
 *  Web.gs — Conexión del punto de venta con la web ladynails.pe
 *
 *  1) La web consulta la agenda de cada manicurista (horarios de trabajo de
 *     "Agenda de manicuristas" + citas registradas) para ofrecer solo horas
 *     en las que alguna manicurista tenga libre TODO el tiempo del servicio.
 *  2) Cada reserva de la web se registra en la hoja "Reservas Web" y en el
 *     Google Calendar de la manicurista asignada. Si la reserva cambia de
 *     estado en el panel de la web (confirmada, anulada…), se actualiza aquí.
 *
 *  Usa funciones que ya existen en el POS: _agHorarios_(), _agCitas_(),
 *  _agCal_(), _formatDate() y NEGOCIO.manicuristas.
 *****************************************************************/

const WEB_HOJA = 'Reservas Web';
const WEB_COLS = ['Código', 'Estado', 'Fecha', 'Hora inicio', 'Hora fin', 'Manicurista', 'Cliente', 'Celular', 'Correo',
  'Primera vez', 'Servicios', 'Duración (min)', 'Total', 'Abono', 'Saldo', 'Método de pago', 'Sistema', 'Diseño', 'Notas',
  'Archivos en la web', 'Recibido', 'Actualizado', 'Nro servicio POS', 'ID evento Calendar'];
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

/** Lo llama doGet cuando la URL trae ?api=… (ver instrucciones). */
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

/** La web envía aquí cada reserva nueva o cambio de estado. */
function doPost(e) {
  try {
    const d = JSON.parse((e && e.postData && e.postData.contents) || '{}');
    if (!_webTokenOk_(d.token)) return _webJson_({ ok: false, error: 'Clave inválida' });
    if (d.accion === 'reserva' && d.reserva && d.reserva.codigo) {
      _webGuardarReserva_(d.reserva);
      return _webJson_({ ok: true });
    }
    return _webJson_({ ok: false, error: 'Acción desconocida' });
  } catch (err) {
    return _webJson_({ ok: false, error: String(err && err.message || err) });
  }
}

function _webHoja_() {
  const ss = _hojaHorario().getParent(); // mismo archivo de Sheets que usa el POS
  let h = ss.getSheetByName(WEB_HOJA);
  if (!h) {
    h = ss.insertSheet(WEB_HOJA);
    h.getRange(1, 1, 1, WEB_COLS.length).setValues([WEB_COLS])
      .setFontWeight('bold').setBackground('#722A2A').setFontColor('#F4F1E7');
    h.setFrozenRows(1);
    h.setColumnWidth(WEB_C['Servicios'] + 1, 320);
    h.setColumnWidth(WEB_C['Notas'] + 1, 240);
  }
  return h;
}

function _webGuardarReserva_(r) {
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    const h = _webHoja_();
    const ahora = Utilities.formatDate(new Date(), CFG.TZ, 'dd/MM/yyyy HH:mm:ss');
    const last = h.getLastRow();
    const codigos = last < 2 ? [] : h.getRange(2, 1, last - 1, 1).getValues().map(x => String(x[0]));
    const i = codigos.indexOf(String(r.codigo));
    const previo = i >= 0 ? h.getRange(i + 2, 1, 1, WEB_COLS.length).getValues()[0] : null;

    const fila = new Array(WEB_COLS.length).fill('');
    const put = (c, v) => { fila[WEB_C[c]] = v === undefined || v === null ? '' : v; };
    put('Código', r.codigo); put('Estado', r.estado); put('Fecha', r.fecha);
    put('Hora inicio', r.horaInicio); put('Hora fin', r.horaFin); put('Manicurista', r.manicurista);
    put('Cliente', r.cliente); put('Celular', r.celular); put('Correo', r.correo); put('Primera vez', r.primeraVez);
    put('Servicios', r.servicios); put('Duración (min)', r.duracion); put('Total', r.total); put('Abono', r.abono);
    put('Saldo', r.saldo); put('Método de pago', r.metodoPago); put('Sistema', r.sistema); put('Diseño', r.diseno);
    put('Notas', r.notas); put('Archivos en la web', r.fotos ? 'Ver en el panel de la web: ' + r.fotos : '');
    put('Recibido', previo ? previo[WEB_C['Recibido']] : ahora); put('Actualizado', ahora);
    put('Nro servicio POS', previo ? previo[WEB_C['Nro servicio POS']] : '');
    put('ID evento Calendar', _webEvento_(r, previo ? String(previo[WEB_C['ID evento Calendar']] || '') : '',
      previo ? String(previo[WEB_C['Manicurista']] || '') : ''));

    // Texto plano ANTES de escribir, para que Sheets no convierta fechas, horas ni celulares
    const n = previo ? i + 2 : h.getLastRow() + 1;
    h.getRange(n, WEB_C['Fecha'] + 1, 1, 3).setNumberFormat('@');
    h.getRange(n, WEB_C['Celular'] + 1).setNumberFormat('@');
    h.getRange(n, 1, 1, WEB_COLS.length).setValues([fila]);
    const color = { 'Confirmada': '#D9F2D9', 'Anulada': '#EEEEEE', 'Atendida': '#E8E1DC' }[r.estado] || '#FFF2CC';
    h.getRange(n, 1, 1, WEB_COLS.length).setBackground(color);
  } finally {
    lock.releaseLock();
  }
}

/** Crea, mueve o borra la cita en el Calendar de la manicurista. Devuelve el ID del evento. */
function _webEvento_(r, idPrevio, maniPrevia) {
  if (typeof _agCal_ !== 'function') return idPrevio;
  try {
    // Si cambió de manicurista o se anuló, se borra el evento anterior
    if (idPrevio && (r.estado === 'Anulada' || maniPrevia !== r.manicurista)) {
      try { const c0 = _agCal_(maniPrevia); const ev0 = c0 && c0.getEventById(idPrevio); if (ev0) ev0.deleteEvent(); } catch (e) {}
      idPrevio = '';
    }
    if (r.estado === 'Anulada' || !r.manicurista) return idPrevio;
    const cal = _agCal_(r.manicurista);
    if (!cal) return idPrevio;
    const d0 = Utilities.parseDate(r.fecha + ' ' + r.horaInicio, CFG.TZ, 'yyyy-MM-dd HH:mm');
    const d1 = Utilities.parseDate(r.fecha + ' ' + r.horaFin, CFG.TZ, 'yyyy-MM-dd HH:mm');
    const titulo = (r.estado === 'Confirmada' ? '💅 ' : '⏳ ') + 'Web ' + r.codigo + ' · ' + r.cliente;
    const desc = [r.servicios, 'Estado: ' + r.estado, 'Celular: ' + r.celular, r.sistema ? 'Sistema: ' + r.sistema : '',
      r.diseno ? 'Diseño: ' + r.diseno : '', r.notas ? 'Notas: ' + r.notas : '',
      'Total S/ ' + r.total + ' · Abono S/ ' + r.abono + ' · Saldo S/ ' + r.saldo].filter(Boolean).join('\n');
    let ev = idPrevio ? cal.getEventById(idPrevio) : null;
    if (ev) { ev.setTitle(titulo); ev.setTime(d0, d1); ev.setDescription(desc); }
    else ev = cal.createEvent(titulo, d0, d1, { description: desc });
    try { ev.setColor(r.estado === 'Confirmada' ? CalendarApp.EventColor.MAUVE : CalendarApp.EventColor.YELLOW); } catch (e) {}
    return ev.getId();
  } catch (e) {
    return idPrevio;
  }
}

/** Reservas web de un día (para mostrarlas en una vista del POS). */
function obtenerReservasWeb(fecha) {
  const f = _formatDate(fecha) || _formatDate(new Date());
  const h = _webHoja_(), last = h.getLastRow();
  if (last < 2) return [];
  return h.getRange(2, 1, last - 1, WEB_COLS.length).getDisplayValues()
    .filter(x => x[WEB_C['Fecha']] === f)
    .map(x => { const o = {}; WEB_COLS.forEach((c, i) => { o[c] = x[i]; }); return o; })
    .sort((a, b) => String(a['Hora inicio']).localeCompare(String(b['Hora inicio'])));
}

/** Reservas web del día para la vista RSM día (sin las anuladas). */
function obtenerReservasWebRSM(fecha) {
  return obtenerReservasWeb(fecha)
    .filter(r => r['Estado'] !== 'Anulada' && !String(r['Nro servicio POS'] || '').trim())
    .map(r => ({
      codigo: r['Código'], cliente: r['Cliente'], manicurista: r['Manicurista'] || 'Sin asignar',
      inicio: r['Hora inicio'], fin: r['Hora fin'], estado: r['Estado'], servicios: r['Servicios'],
      total: App_num_(r['Total']), saldo: App_num_(r['Saldo']), abono: App_num_(r['Abono']),
      celular: r['Celular'], sistema: r['Sistema'], diseno: r['Diseño'], notas: r['Notas']
    }));
}

function App_num_(v) {
  const n = parseFloat(String(v == null ? '' : v).replace(/[^0-9.,-]/g, '').replace(',', '.'));
  return isNaN(n) ? 0 : n;
}
