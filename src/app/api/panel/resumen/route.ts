import { NextResponse } from "next/server";
import { exigirSesion } from "@/lib/sesion";
import { consultar } from "@/lib/supabase";
import { ahoraLima, sumarDias } from "@/lib/agenda";
import { posConfigurado } from "@/lib/pos";

export const dynamic = "force-dynamic";

type R = {
  id: number; codigo: string; estado: string; cliente_nombre: string; fecha: string; hora_inicio: string; hora_fin: string;
  total: number; abono: number; creado_en: string; metodo_pago: string; manicurista?: string | null; pos_sync?: string | null;
  items: { nombre: string; grupo: string; etiqueta?: string }[];
};

/** Fecha (Lima) de un timestamp */
const diaLima = (iso: string) => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Lima" }).format(new Date(iso));

export async function GET() {
  const no = await exigirSesion(); if (no) return no;
  const hoy = ahoraLima().fecha, manana = sumarDias(hoy, 1);
  const inicio14 = sumarDias(hoy, -13), mes = hoy.slice(0, 7);
  const finMes = sumarDias(sumarDias(`${mes}-01`, 32).slice(0, 7) + "-01", -1);
  try {
    const [recientes, delMes, proximas, reclamos] = (await Promise.all([
      consultar(`reservas?select=*&creado_en=gte.${sumarDias(hoy, -14)}T00:00:00&order=creado_en.desc&limit=1000`),
      consultar(`reservas?select=*&fecha=gte.${mes}-01&fecha=lte.${finMes}&limit=2000`),
      consultar(`reservas?select=*&fecha=gte.${hoy}&fecha=lte.${sumarDias(hoy, 7)}&estado=neq.anulada&order=fecha.asc,hora_inicio.asc&limit=500`),
      consultar(`reclamaciones?select=id,estado&estado=neq.respondido`),
    ])) as [R[], R[], R[], { id: number }[]];

    const entraronHoy = recientes.filter((r) => diaLima(r.creado_en) === hoy);
    const ayer = recientes.filter((r) => diaLima(r.creado_en) === sumarDias(hoy, -1)).length;
    const validas = (r: R) => r.estado === "confirmada" || r.estado === "atendida";
    const porDia = Array.from({ length: 14 }, (_, i) => {
      const d = sumarDias(inicio14, i);
      return { fecha: d, n: recientes.filter((r) => diaLima(r.creado_en) === d && r.estado !== "anulada").length };
    });
    const citas = (d: string) => proximas.filter((r) => r.fecha === d && r.estado !== "pago_pendiente");
    const porManicurista = (rs: R[]) => rs.reduce<Record<string, number>>((a, r) => ((a[r.manicurista || "Sin asignar"] = (a[r.manicurista || "Sin asignar"] ?? 0) + 1), a), {});
    const mesValidas = delMes.filter(validas);

    return NextResponse.json({
      hoy,
      entraronHoy: entraronHoy.length,
      ayer,
      registradoHoy: entraronHoy.filter((r) => r.estado !== "anulada").reduce((a, r) => a + Number(r.total), 0),
      abonosHoy: entraronHoy.filter(validas).reduce((a, r) => a + Number(r.abono), 0),
      citasHoy: citas(hoy).length, citasHoyPor: porManicurista(citas(hoy)),
      citasManana: citas(manana).length, citasMananaPor: porManicurista(citas(manana)),
      atencion: {
        porValidar: proximas.filter((r) => r.estado === "por_validar").length + recientes.filter((r) => r.estado === "por_validar" && r.fecha < hoy).length,
        tarjeta: recientes.filter((r) => r.estado === "pago_pendiente" && Date.now() - new Date(r.creado_en).getTime() < 30 * 60e3).length,
        sinPOS: posConfigurado() ? proximas.filter((r) => r.estado !== "pago_pendiente" && r.pos_sync !== "ok").length : null,
        sinManicurista: proximas.filter((r) => !r.manicurista && r.estado !== "pago_pendiente").length,
        reclamos: reclamos.length,
      },
      porDia,
      mes: {
        total: mesValidas.reduce((a, r) => a + Number(r.total), 0),
        reservas: mesValidas.length,
        ticket: mesValidas.length ? mesValidas.reduce((a, r) => a + Number(r.total), 0) / mesValidas.length : 0,
        anuladas: delMes.filter((r) => r.estado === "anulada").length,
        tarjeta: mesValidas.filter((r) => r.metodo_pago === "tarjeta").length,
      },
      ultimas: recientes.slice(0, 8),
      proximas: proximas.filter((r) => r.estado !== "pago_pendiente").slice(0, 10),
      pos: posConfigurado(),
    });
  } catch (e) {
    console.error(e);
    return NextResponse.json({ error: "No se pudo leer la base de datos." }, { status: 500 });
  }
}
