// Correos a la clienta desde hola@ladynails.pe: reserva recibida y cita confirmada
import { enviarCorreo, correoConfigurado } from "@/lib/correo";
import { consultar } from "@/lib/supabase";
import { fechaLarga, hora12 } from "@/lib/agenda";
import { duracionTexto, soles } from "@/lib/catalogo";
import { obtenerAjustes } from "@/lib/ajustes";

type Fila = {
  codigo: string; nro_pos?: string | null; estado: string; cliente_nombre: string; cliente_email: string | null; fecha: string; hora_inicio: string;
  duracion_min: number; total: number; abono: number; saldo: number; metodo_pago: string;
  items: { etiqueta?: string; nombre: string; precio: number; grupo: string }[];
};

export async function avisarClienta(codigo: string, tipo: "recibida" | "confirmada") {
  if (!correoConfigurado()) return false;
  const [r] = (await consultar(`reservas?codigo=eq.${encodeURIComponent(codigo)}&select=*`)) as Fila[];
  if (!r?.cliente_email) return false;
  const aj = await obtenerAjustes();
  const nombre = r.cliente_nombre.split(" ")[0];
  const cuando = `${fechaLarga(r.fecha)} · ${hora12(r.hora_inicio.slice(0, 5))}`;
  const filas: [string, string][] = [
    r.nro_pos ? ["Nro de servicio", r.nro_pos] : ["Reserva", r.codigo],
    ["Fecha y hora", cuando],
    ["Servicios", r.items.map((i) => `${i.etiqueta ? `${i.etiqueta}: ` : ""}${i.nombre}`).join("\n")],
    ["Duración aprox.", duracionTexto(r.duracion_min)],
    ["Total", soles(Number(r.total))],
    [r.metodo_pago === "tarjeta" ? "Pagado con tarjeta" : "Abono", soles(Number(r.abono))],
    ["Saldo en el studio", soles(Number(r.saldo))],
    ["Dirección", `${aj.negocio.direccion}\n${aj.negocio.referencia}`],
  ];
  const intro = tipo === "confirmada"
    ? `¡Hola, ${nombre}! Tu cita en Lady Nails está confirmada ✨ Te esperamos el ${cuando.toLowerCase()}. Recuerda que tenemos una tolerancia de 15 minutos. Si necesitas reprogramar, escríbenos por WhatsApp al ${aj.negocio.whatsappVisible} con al menos 1 día de anticipación.`
    : `¡Hola, ${nombre}! Recibimos tu reserva 💅🏻 Validaremos tu abono y te enviaremos la confirmación de tu servicio por WhatsApp. Aquí tienes el detalle:`;
  const asunto = tipo === "confirmada" ? `Tu cita está confirmada · ${cuando} · Lady Nails` : `Recibimos tu reserva ${r.nro_pos ? `Nro ${r.nro_pos}` : r.codigo} · Lady Nails`;
  try {
    return await enviarCorreo(r.cliente_email, asunto, filas, intro);
  } catch (e) {
    console.error("correo reserva", e);
    return false;
  }
}
