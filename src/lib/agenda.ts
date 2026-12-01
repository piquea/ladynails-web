import type { Horario } from "@/config/negocio";

export const aMin = (h: string) => {
  const [a, b] = h.split(":").map(Number);
  return a * 60 + b;
};
export const aHora = (m: number) => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
export const hora12 = (h: string) => {
  const m = aMin(h), hh = Math.floor(m / 60), mm = m % 60;
  return `${((hh + 11) % 12) + 1}:${String(mm).padStart(2, "0")} ${hh < 12 ? "a. m." : "p. m."}`;
};

/** Fecha y minutos actuales en Lima */
export function ahoraLima() {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat("en-CA", { timeZone: "America/Lima", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" })
      .formatToParts(new Date())
      .map((x) => [x.type, x.value]),
  );
  return { fecha: `${p.year}-${p.month}-${p.day}`, min: Number(p.hour) * 60 + Number(p.minute) };
}

export const diaSemana = (fecha: string) => new Date(`${fecha}T12:00:00Z`).getUTCDay();

export function sumarDias(fecha: string, n: number) {
  const d = new Date(`${fecha}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

export const fechaLarga = (f: string) => {
  const t = new Date(`${f}T12:00:00Z`).toLocaleDateString("es-PE", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" });
  return t.charAt(0).toUpperCase() + t.slice(1);
};

export const diaAbierto = (fecha: string, horario: Horario) => !!horario[diaSemana(fecha)];

const DIAS = ["Domingo", "Lunes", "Martes", "Miércoles", "Jueves", "Viernes", "Sábado"];
/** "Lunes a sábado · 10:00 a. m. – 7:00 p. m." agrupando días seguidos con el mismo horario */
export function textoHorario(horario: Horario) {
  const orden = [1, 2, 3, 4, 5, 6, 0];
  const grupos: { dias: number[]; clave: string }[] = [];
  for (const d of orden) {
    const h = horario[d];
    const clave = h ? `${h.abre}-${h.cierra}` : "cerrado";
    const ult = grupos[grupos.length - 1];
    if (ult && ult.clave === clave) ult.dias.push(d);
    else grupos.push({ dias: [d], clave });
  }
  return grupos.map((g) => {
    const a = DIAS[g.dias[0]], b = DIAS[g.dias[g.dias.length - 1]].toLowerCase();
    const dias = g.dias.length === 1 ? (g.dias[0] === 0 ? "Domingos" : a) : g.dias.length === 2 ? `${a} y ${b}` : `${a} a ${b}`;
    const h = horario[g.dias[0]];
    return { dias, horas: h ? `${hora12(h.abre)} – ${hora12(h.cierra)}` : "Cerrado" };
  });
}
