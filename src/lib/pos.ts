// Conexión con el punto de venta de Lady Nails (Google Apps Script, archivo Web.gs).
// Variables de entorno (Netlify):
//   POS_API_URL → URL de la implementación "Web API" del POS (termina en /exec)
//   POS_TOKEN   → la clave que muestra la función configurarTokenWeb() del POS
const URL_POS = process.env.POS_API_URL;
const TOKEN = process.env.POS_TOKEN;

export const posConfigurado = () => Boolean(URL_POS && TOKEN);

export type HorarioPOS = { manicurista: string; horaInicio: string; horaFin: string; estado: string };
export type CitaPOS = { nro?: string; manicurista: string; horaInicio: string; horaFin: string; status?: string; codigoWeb?: string };
export type AgendaPOS = { manicuristas: string[]; horarios: HorarioPOS[]; citas: CitaPOS[] };

async function conTiempo(url: string, init: RequestInit, ms: number) {
  const c = new AbortController();
  const t = setTimeout(() => c.abort(), ms);
  try {
    return await fetch(url, { ...init, signal: c.signal, cache: "no-store", redirect: "follow" });
  } finally { clearTimeout(t); }
}

/** Horarios de trabajo y citas de cada manicurista en el POS para una fecha */
export async function agendaPOS(fecha: string): Promise<AgendaPOS> {
  if (!URL_POS || !TOKEN) throw new Error("POS no configurado");
  const u = `${URL_POS}?api=agenda&fecha=${fecha}&token=${encodeURIComponent(TOKEN)}`;
  const r = await conTiempo(u, {}, 12000);
  const j = await r.json().catch(() => null);
  if (!r.ok || !j?.ok) throw new Error(`POS agenda: ${j?.error ?? r.status}`);
  return {
    manicuristas: Array.isArray(j.manicuristas) ? j.manicuristas.map(String) : [],
    horarios: Array.isArray(j.horarios) ? j.horarios : [],
    citas: Array.isArray(j.citas) ? j.citas : [],
  };
}

/** Envía (o actualiza) una reserva de la web a la hoja "Reservas Web" del POS. Devuelve "ok" o el error. */
export async function enviarAlPOS(reserva: Record<string, unknown>): Promise<string> {
  if (!URL_POS || !TOKEN) return "POS no configurado";
  try {
    const r = await conTiempo(URL_POS, {
      method: "POST",
      headers: { "Content-Type": "text/plain;charset=utf-8" },
      body: JSON.stringify({ token: TOKEN, accion: "reserva", reserva }),
    }, 15000);
    const j = await r.json().catch(() => null);
    return j?.ok ? "ok" : String(j?.error ?? `HTTP ${r.status}`).slice(0, 200);
  } catch (e) {
    return String((e as Error).message || e).slice(0, 200);
  }
}
