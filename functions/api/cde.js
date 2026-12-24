// Archivos del CDE (planos, documentos técnicos, contratos) en Cloudflare R2, mismo vínculo "FOTOS".
// Quién puede leer o cargar lo deciden las reglas de Supabase (supabase/cde.sql) con la sesión del propio usuario.
//
//   POST /api/cde?doc=<id>             cuerpo: el archivo; encabezado X-CDE = encodeURIComponent(JSON {revision, cambios, nombre, destino})  -> { id }
//   GET  /api/cde?rev=<id>[&descargar=1]                                                                                                    -> el archivo
//
// Las dos llamadas llevan el encabezado  Authorization: Bearer <token de Supabase>

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_BYTES = 95 * 1024 * 1024;
// Solo estos se abren en el navegador; el resto se descarga (un externo no puede colar una página web)
const VER = { pdf: "application/pdf", png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", webp: "image/webp" };
const BAJAR = ["dwg", "dxf", "dwf", "dwfx", "ifc", "ifczip", "rvt", "pln", "pla", "skp", "nwd", "nwc", "db1", "edb", "e2k", "xlsx", "xls", "csv", "docx", "doc", "pptx", "txt", "zip", "rar", "7z", "p7m"];
const err = (status, error) => Response.json({ error }, { status });
const ext = (n) => (String(n || "").toLowerCase().match(/\.([a-z0-9]+)$/) || [])[1] || "";

async function rest(env, tok, ruta, cuerpo) {
  const r = await fetch(`${env.SUPABASE_URL}/rest/v1/${ruta}`, {
    method: cuerpo ? "POST" : "GET",
    headers: { apikey: env.SUPABASE_ANON_KEY, Authorization: `Bearer ${tok}`, "Content-Type": "application/json" },
    body: cuerpo ? JSON.stringify(cuerpo) : undefined,
  });
  const d = await r.json().catch(() => null);
  if (!r.ok) throw Object.assign(new Error((d && d.message) || "No se pudo consultar la base"), { status: r.status === 401 ? 401 : 400 });
  return d;
}
function entrada(request, env) {
  if (!env.FOTOS) return { res: err(500, "Falta el vínculo FOTOS al bucket R2") };
  const tok = (request.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "");
  if (!tok) return { res: err(401, "Inicia sesión") };
  return { tok, q: new URL(request.url).searchParams };
}

export async function onRequestPost({ request, env }) {
  const { res, tok, q } = entrada(request, env); if (res) return res;
  const doc = (q.get("doc") || "").toLowerCase();
  if (!UUID.test(doc)) return err(400, "Documento inválido");
  let d; try { d = JSON.parse(decodeURIComponent(request.headers.get("X-CDE") || "")); } catch (_) { return err(400, "Datos inválidos"); }
  const e = ext(d.nombre);
  if (!VER[e] && !BAJAR.includes(e)) return err(415, `No se aceptan archivos .${e || "sin extensión"}`);
  if (Number(request.headers.get("Content-Length") || 0) > MAX_BYTES) return err(413, "El archivo pesa más de 95 MB");
  let key = null;
  try {
    const obra = await rest(env, tok, "rpc/cde_puede_cargar", { p_doc: doc });
    if (!obra) return err(403, "No tienes permiso para cargar en este documento");
    const k = `cde/${obra}/${doc}/${crypto.randomUUID()}.${e}`;
    const obj = await env.FOTOS.put(k, request.body, { httpMetadata: { contentType: VER[e] || "application/octet-stream" } });
    key = k;
    if (!obj || !obj.size) throw Object.assign(new Error("El archivo está vacío"), { status: 400 });
    if (obj.size > MAX_BYTES) throw Object.assign(new Error("El archivo pesa más de 95 MB"), { status: 413 });
    const id = await rest(env, tok, "rpc/cde_cargar", { p_doc: doc, p_revision: d.revision, p_cambios: d.cambios || null, p_key: key, p_nombre: d.nombre, p_tamano: obj.size, p_destino: d.destino });
    return Response.json({ id });
  } catch (x) {
    if (key) await env.FOTOS.delete(key);          // si la base no lo acepta, no queda el archivo suelto
    return err(x.status || 500, x.message);
  }
}

export async function onRequestGet({ request, env }) {
  const { res, tok, q } = entrada(request, env); if (res) return res;
  const rev = q.get("rev") || "";
  if (!UUID.test(rev)) return err(400, "Revisión inválida");
  let r;
  try { [r] = await rest(env, tok, `cde_revisiones?select=archivo_key,archivo_nombre&id=eq.${rev}`); } catch (x) { return err(x.status || 500, x.message); }
  if (!r) return err(404, "No tienes acceso a este archivo o ya no existe");
  const obj = await env.FOTOS.get(r.archivo_key);
  if (!obj) return err(404, "Archivo no encontrado");
  const tipo = VER[ext(r.archivo_key)];
  return new Response(obj.body, {
    headers: {
      "Content-Type": tipo || "application/octet-stream",
      "Content-Disposition": `${tipo && !q.get("descargar") ? "inline" : "attachment"}; filename*=UTF-8''${encodeURIComponent(r.archivo_nombre).replace(/['()*]/g, (c) => "%" + c.charCodeAt(0).toString(16))}`,
      "X-Content-Type-Options": "nosniff",
      "Cache-Control": "private, no-store",
    },
  });
}
