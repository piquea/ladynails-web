import { enviarAlPOS, posConfigurado } from "@/lib/pos";
import { actualizar, consultar } from "@/lib/supabase";

const ESTADO_POS: Record<string, string> = {
  por_validar: "Por validar abono",
  pago_pendiente: "Pago con tarjeta en curso",
  confirmada: "Confirmada",
  atendida: "Atendida",
  anulada: "Anulada",
};

type Fila = Record<string, unknown> & {
  id: number; codigo: string; estado: string; items: { etiqueta?: string; nombre: string; precio: number }[];
  detalle: { sistema?: string | null; hecho_en?: string | null; accion?: string | null; diseno?: string } | null;
};

/** Manda la reserva (tal como está en la base) a la hoja "Reservas Web" del POS y guarda el resultado */
export async function sincronizarConPOS(codigo: string) {
  if (!posConfigurado()) return "POS no configurado";
  const [r] = (await consultar(`reservas?codigo=eq.${encodeURIComponent(codigo)}&select=*`)) as Fila[];
  if (!r) return "Reserva no encontrada";
  // Un pago con tarjeta que no se terminó no se manda al POS
  if (r.estado === "pago_pendiente") return "pendiente";
  const d = r.detalle ?? {};
  const resultado = await enviarAlPOS({
    codigo: r.codigo,
    nro: r.nro_pos ?? "",
    estado: ESTADO_POS[r.estado] ?? r.estado,
    fecha: r.fecha,
    horaInicio: String(r.hora_inicio).slice(0, 5),
    horaFin: String(r.hora_fin).slice(0, 5),
    manicurista: r.manicurista ?? "",
    cliente: r.cliente_nombre,
    celular: r.cliente_celular,
    correo: r.cliente_email ?? "",
    primeraVez: r.primera_vez ? "Sí" : "No",
    servicios: r.items.map((i) => `${i.etiqueta ? `${i.etiqueta}: ` : ""}${i.nombre}`).join(" + "),
    duracion: r.duracion_min,
    total: Number(r.total),
    abono: Number(r.abono),
    saldo: Number(r.saldo),
    metodoPago: r.metodo_pago,
    sistema: d.sistema ? `${d.sistema} (${d.hecho_en ?? ""}) · ${d.accion === "retoque" ? "retoque" : "retiro"}` : "",
    diseno: d.diseno ?? "",
    items: r.items.map((i) => ({ codigo: (i as { codigo?: string }).codigo ?? "", nombre: i.nombre, etiqueta: i.etiqueta ?? "", precio: i.precio })),
    notas: r.notas ?? "",
    fotos: [r.constancia && "constancia", r.foto_manos && "manos", r.foto_referencia && "referencia"].filter(Boolean).join(", "),
  });
  const estado = resultado.estado.startsWith("ok") ? "ok" : resultado.estado;
  await actualizar(`reservas?id=eq.${r.id}`, {
    pos_sync: estado, pos_sync_en: new Date().toISOString(),
    ...(resultado.nro && !r.nro_pos ? { nro_pos: resultado.nro } : {}),
  }).catch((e) => console.error(e));
  return estado;
}
