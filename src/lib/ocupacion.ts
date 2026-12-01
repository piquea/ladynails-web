// Agenda del día por manicurista: horarios de trabajo y citas del punto de venta + reservas de la web + bloqueos.
import { aHora, aMin, ahoraLima, diaSemana } from "@/lib/agenda";
import type { Ajustes } from "@/lib/ajustes";
import { agendaPOS, posConfigurado } from "@/lib/pos";
import { consultar, supabaseConfigurado } from "@/lib/supabase";

type Tramo = { ini: number; fin: number };
type Ocupa = Tramo & { m: string | null };

export type AgendaDia = {
  manicuristas: string[];
  disponible: Record<string, Tramo[]>; // horario de trabajo de cada una
  ocupado: Record<string, Tramo[]>; // citas y bloqueos ya asignados a cada una
  fuente: "pos" | "web";
};

const norm = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").trim().toLowerCase();
const hm = (h: string | null | undefined) => (h && /^\d{1,2}:\d{2}/.test(h) ? aMin(h.slice(0, 5).padStart(5, "0")) : null);
const cruza = (a: Tramo, b: Tramo) => a.ini < b.fin && b.ini < a.fin;

export async function agendaDelDia(fecha: string, aj: Ajustes): Promise<AgendaDia> {
  const tienda = aj.horario[diaSemana(fecha)];
  const abre = tienda ? aMin(tienda.abre) : 0, cierra = tienda ? aMin(tienda.cierra) : 0;

  // 1) Horarios de trabajo: del POS si está conectado; si no, todas trabajan el horario de la tienda
  let manicuristas = aj.equipo;
  let disponible: Record<string, Tramo[]> = {};
  const ocupa: Ocupa[] = [];
  let fuente: AgendaDia["fuente"] = "web";
  if (posConfigurado()) {
    try {
      const p = await agendaPOS(fecha);
      fuente = "pos";
      const orden = p.manicuristas.length ? p.manicuristas : aj.equipo;
      const nombre = (x: string) => orden.find((o) => norm(o) === norm(x)) ?? null;
      manicuristas = orden;
      disponible = Object.fromEntries(orden.map((m) => [m, [] as Tramo[]]));
      for (const h of p.horarios) {
        const m = nombre(h.manicurista), ini = hm(h.horaInicio), fin = hm(h.horaFin);
        if (!m || ini === null || fin === null || fin <= ini) continue;
        if (norm(h.estado || "disponible") === "disponible") disponible[m].push({ ini, fin });
        else ocupa.push({ m, ini, fin }); // break, bloqueado, no disponible
      }
      for (const c of p.citas) {
        const ini = hm(c.horaInicio), fin = hm(c.horaFin);
        if (ini === null || fin === null || /anulad/i.test(c.status ?? "")) continue;
        ocupa.push({ m: nombre(c.manicurista), ini, fin });
      }
    } catch (e) {
      console.error("POS", e);
    }
  }
  if (fuente === "web") disponible = Object.fromEntries(manicuristas.map((m) => [m, tienda ? [{ ini: abre, fin: cierra }] : []]));

  // 2) Reservas de la web y bloqueos del panel
  if (supabaseConfigurado()) {
    const [reservas, bloqueos] = (await Promise.all([
      // (si aún no existe la columna manicurista, se lee sin ella)
      consultar(`reservas?select=hora_inicio,hora_fin,estado,creado_en,manicurista&fecha=eq.${fecha}&estado=neq.anulada`)
        .catch(() => consultar(`reservas?select=hora_inicio,hora_fin,estado,creado_en&fecha=eq.${fecha}&estado=neq.anulada`)),
      consultar(`bloqueos_agenda?select=hora_inicio,hora_fin,cupos&fecha=eq.${fecha}`),
    ])) as [{ hora_inicio: string; hora_fin: string; estado: string; creado_en: string; manicurista: string | null }[], { hora_inicio: string | null; hora_fin: string | null; cupos: number }[]];
    for (const r of reservas) {
      // Un pago con tarjeta no terminado separa la hora solo 30 minutos
      if (r.estado === "pago_pendiente" && Date.now() - new Date(r.creado_en).getTime() > 30 * 60e3) continue;
      const t = { ini: hm(r.hora_inicio)!, fin: hm(r.hora_fin)! };
      const m = r.manicurista ? manicuristas.find((x) => norm(x) === norm(r.manicurista!)) ?? null : null;
      // Si la reserva ya se pasó al POS (misma manicurista y misma hora), no se cuenta dos veces
      if (m && ocupa.some((o) => o.m === m && o.ini === t.ini)) continue;
      ocupa.push({ m, ...t });
    }
    for (const b of bloqueos) {
      const t = { ini: hm(b.hora_inicio) ?? 0, fin: hm(b.hora_fin) ?? 24 * 60 };
      const n = Math.min(b.cupos ?? manicuristas.length, manicuristas.length);
      for (let i = 0; i < n; i++) ocupa.push({ m: n >= manicuristas.length ? manicuristas[i] : null, ...t });
    }
  }

  // 3) Lo que no tiene manicurista se asigna a la primera que esté libre en ese rango
  const ocupado: Record<string, Tramo[]> = Object.fromEntries(manicuristas.map((m) => [m, [] as Tramo[]]));
  for (const o of ocupa.filter((x) => x.m)) ocupado[o.m!]?.push({ ini: o.ini, fin: o.fin });
  for (const o of ocupa.filter((x) => !x.m)) {
    const libre = manicuristas.find((m) => trabaja(disponible[m], o) && !ocupado[m].some((x) => cruza(x, o)))
      ?? manicuristas.find((m) => !ocupado[m].some((x) => cruza(x, o)));
    if (libre) ocupado[libre].push({ ini: o.ini, fin: o.fin });
  }
  return { manicuristas, disponible, ocupado, fuente };
}

const trabaja = (bloques: Tramo[] | undefined, t: Tramo) => (bloques ?? []).some((b) => b.ini <= t.ini && t.fin <= b.fin);

/** Primera manicurista (en orden) que puede atender todo el servicio desde `ini` */
export function quienAtiende(ag: AgendaDia, ini: number, duracion: number) {
  const t = { ini, fin: ini + duracion };
  return ag.manicuristas.find((m) => trabaja(ag.disponible[m], t) && !ag.ocupado[m].some((x) => cruza(x, t))) ?? null;
}

/**
 * Horas de inicio en las que alguna manicurista tiene libre TODO el tiempo del servicio
 * (dentro de su horario de trabajo y del horario de la tienda, sin cruzarse con otra cita).
 */
export function horasDisponibles(fecha: string, duracion: number, ag: AgendaDia, aj: Ajustes) {
  const tienda = aj.horario[diaSemana(fecha)];
  if (!tienda) return [];
  const ahora = ahoraLima();
  if (fecha < ahora.fecha) return [];
  const minimo = fecha === ahora.fecha ? ahora.min + aj.agenda.anticipacionHoras * 60 : 0;
  const paso = aj.agenda.intervaloMin, dur = Math.max(duracion, 15);
  const abre = aMin(tienda.abre), cierra = aMin(tienda.cierra);
  const libres: string[] = [];
  for (let ini = abre; ini + dur <= cierra; ini += paso) {
    if (ini >= minimo && quienAtiende(ag, ini, dur)) libres.push(aHora(ini));
  }
  return libres;
}
