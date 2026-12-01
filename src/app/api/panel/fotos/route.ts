import { NextResponse } from "next/server";
import { randomBytes } from "crypto";
import { exigirSesion } from "@/lib/sesion";
import { subirArchivo, supabaseConfigurado } from "@/lib/supabase";

export const dynamic = "force-dynamic";
const TIPOS: Record<string, string> = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp" };

// POST FormData { foto, carpeta } → { url } (foto pública para la web, p. ej. ejemplos de diseño)
export async function POST(req: Request) {
  const no = await exigirSesion(); if (no) return no;
  if (!supabaseConfigurado()) return NextResponse.json({ error: "Supabase no está configurado." }, { status: 503 });
  const f = await req.formData().catch(() => null);
  const foto = f?.get("foto");
  const carpeta = String(f?.get("carpeta") ?? "varios").toLowerCase().replace(/[^a-z0-9-]/g, "").slice(0, 30) || "varios";
  if (!(foto instanceof File) || !foto.size) return NextResponse.json({ error: "Elige una foto." }, { status: 400 });
  if (!TIPOS[foto.type]) return NextResponse.json({ error: "La foto debe ser JPG, PNG o WEBP." }, { status: 400 });
  if (foto.size > 6 * 1024 * 1024) return NextResponse.json({ error: "La foto pesa más de 6 MB." }, { status: 400 });
  const ruta = `${carpeta}/${Date.now()}-${randomBytes(3).toString("hex")}.${TIPOS[foto.type]}`;
  try {
    await subirArchivo("sitio", ruta, await foto.arrayBuffer(), foto.type);
  } catch (e) {
    console.error(e);
    return NextResponse.json({ error: "No se pudo subir la foto. Revisa que exista el espacio «sitio» en Supabase (Storage)." }, { status: 500 });
  }
  return NextResponse.json({ url: `${process.env.SUPABASE_URL}/storage/v1/object/public/sitio/${ruta}` });
}
