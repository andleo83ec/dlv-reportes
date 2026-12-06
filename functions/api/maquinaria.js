// /api/maquinaria — lectura con Claude de las fotos de obra del módulo Maquinaria y volquetes.
//   POST /api/maquinaria?obra=<id>&accion=placa     { key }                 -> { placa }
//   POST /api/maquinaria?obra=<id>&accion=hoja      { key, equipos: [...] } -> { equipo, filas: [{ fecha, horas }], total, firmado }
//   POST /api/maquinaria?obra=<id>&accion=ruta      { key }                 -> { fecha, placa, capacidad, viajes }
//   POST /api/maquinaria?obra=<id>&accion=planilla  cuerpo: PDF o JPEG       -> { lineas: [...], subtotal, iva, total }
// Las fotos ya están en R2 (subidas con /api/fotos). Requiere la sesión de Supabase y acceso a la obra.
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const err = (status, error) => Response.json({ error }, { status });

async function puedeVerObra(env, token, obraId) {
  const r = await fetch(`${env.SUPABASE_URL}/rest/v1/obras?select=id&id=eq.${obraId}`, { headers: { apikey: env.SUPABASE_ANON_KEY, Authorization: `Bearer ${token}` } });
  if (!r.ok) return false;
  const f = await r.json();
  return Array.isArray(f) && f.length === 1;
}
export const b64 = (buf) => { let s = ""; const u = new Uint8Array(buf); for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode.apply(null, u.subarray(i, i + 0x8000)); return btoa(s); };

export const PROMPTS = {
  placa: (q) => `Foto tomada en una obra de construcción en Ecuador para registrar un viaje de VOLQUETE. Lee su PLACA.
Dónde buscarla: la placa metálica (adelante o atrás, a veces sucia de lodo o inclinada) o el número de placa PINTADO en letras grandes en el balde, la compuerta trasera o las puertas, que en los volquetes suele leerse mejor. Si la foto es de una hoja escrita a mano, busca la placa escrita en ella.
Formato de Ecuador: 3 letras, guion y 4 números (placas desde 2012, ej. ABC-1234) o 3 números (placas antiguas, ej. GNU-713).
La primera letra es la provincia: A Azuay, U Cañar, L Loja, G Guayas, P Pichincha, H Chimborazo, O El Oro, T Tungurahua, X Cotopaxi, I Imbabura, M Manabí, R Los Ríos, E Esmeraldas, B Bolívar, C Carchi, S Pastaza, N Napo, V Morona Santiago, Z Zamora, Q Orellana, K Sucumbíos, W Galápagos, Y Santa Elena, J Santo Domingo. No hay placas que empiecen con D, F ni Ñ.
Cuidado con las confusiones típicas: 0/O/D/Q, 1/I/L, 8/B, 5/S, 2/Z, 6/G.
Volquetes registrados en esta obra: ${(q.placas || []).join(", ") || "(ninguno)"}. Si lo que se ve es compatible con uno de ellos (aunque falte o esté borroso algún carácter), indícalo en "registrada"; si claramente es otra placa, deja "registrada" en null.
Responde SOLO con JSON: {"placa": "AAA-1234" (lo que se lee, o null si no se ve ninguna placa), "registrada": "placa de la lista" o null, "seguro": true|false, "nota": "breve, por ejemplo 'placa con lodo' o 'leída en la compuerta'"}`,
  hoja: (q) => `Foto de un "Reporte de trabajo" de maquinaria (formulario impreso con columnas FECHA, HORAS y FIRMA CLIENTE, llenado a mano).
Máquinas posibles en esta obra: ${(q.equipos || []).join(" | ") || "(sin lista)"}.
El nombre de la máquina suele estar escrito a mano arriba (ej. "Retro 140", "New Holland 110", "Tractor D32", "Case verde").
Extrae cada fila llenada: fecha (formato AAAA-MM-DD; el año está en la hoja) y horas (número; "7 1/2" = 7.5). Indica si la fila tiene firma.
Responde SOLO con JSON: {"equipo": "nombre tal como está en la lista de máquinas, o el texto leído si no coincide", "filas": [{"fecha": "2026-03-19", "horas": 4, "firmada": true}], "total_hoja": número o null}`,
  ruta: () => `Foto de una "Hoja de ruta" de volquete (formulario con Fecha, Placas N°, Capacidad m3, Obra, Sector y una tabla de viajes N° / Despachador / Recibidor, llenado a mano).
Extrae: fecha (AAAA-MM-DD), placa (formato AAA-123), capacidad en m3 (número) y la lista de viajes con su hora si está escrita (HH:MM) y el destino (ej. "desalojo externo").
Responde SOLO con JSON: {"fecha": "2026-03-19", "placa": "GNU-713", "capacidad": 14, "viajes": [{"hora": "14:17", "destino": "desalojo externo"}], "total_m3": número o null}`,
  planilla: () => `Es la planilla o factura de un subcontratista de maquinaria / movimiento de tierras.
Extrae cada línea del detalle con: descripcion, unidad (hora, m3, unidad, viaje…), cantidad, precio unitario y total. Incluye también subtotal, IVA (valor) y total a pagar.
Responde SOLO con JSON: {"contratista": "...", "fecha": "AAAA-MM-DD" o null, "periodo": "texto" o null, "lineas": [{"descripcion": "...", "unidad": "hora", "cantidad": 9, "precio": 25, "total": 225}], "subtotal": 0, "iva": 0, "total": 0}`,
};

export async function preguntar(env, contenido, texto) {
  const r = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: { "x-api-key": (env.ANTHROPIC_API_KEY || "").trim(), "anthropic-version": "2023-06-01", "content-type": "application/json", ...(env.ANTHROPIC_WORKSPACE_ID ? { "anthropic-workspace-id": String(env.ANTHROPIC_WORKSPACE_ID).trim() } : {}) },
    body: JSON.stringify({ model: env.ANTHROPIC_MODEL_VISION || "claude-opus-5-5", max_tokens: 2000, messages: [{ role: "user", content: [contenido, { type: "text", text: texto }] }] }),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error((j.error && j.error.message) || "Claude no respondió (" + r.status + ")");
  const t = (j.content || []).map((c) => c.text || "").join("");
  const m = t.match(/\{[\s\S]*\}/);
  if (!m) throw new Error("No se pudo leer la respuesta");
  return JSON.parse(m[0]);
}

export async function onRequestPost({ request, env }) {
  if (!env.ANTHROPIC_API_KEY) return err(503, "Falta la clave de Claude (ANTHROPIC_API_KEY) en Cloudflare");
  if (!env.FOTOS) return err(500, "Falta el vínculo FOTOS al bucket R2");
  const url = new URL(request.url), obraId = url.searchParams.get("obra") || "", accion = url.searchParams.get("accion") || "";
  if (!UUID.test(obraId)) return err(400, "Obra inválida");
  if (!PROMPTS[accion]) return err(400, "Acción inválida");
  const tok = (request.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "");
  if (!tok) return err(401, "Inicia sesión");
  if (!(await puedeVerObra(env, tok, obraId))) return err(403, "No tienes acceso a esta obra o tu sesión venció");
  try {
    let contenido, q = {};
    if (accion === "planilla") {
      const tipo = (request.headers.get("Content-Type") || "").split(";")[0];
      const buf = await request.arrayBuffer();
      if (buf.byteLength > 12 * 1024 * 1024) return err(413, "El archivo pesa más de 12 MB");
      if (tipo === "application/pdf") contenido = { type: "document", source: { type: "base64", media_type: "application/pdf", data: b64(buf) } };
      else if (tipo === "image/jpeg" || tipo === "image/png") contenido = { type: "image", source: { type: "base64", media_type: tipo, data: b64(buf) } };
      else return err(415, "Sube la planilla en PDF o una foto");
    } else {
      q = await request.json().catch(() => ({}));
      const key = String(q.key || "");
      if (!key.startsWith(`obras/${obraId}/`) || key.includes("..")) return err(400, "Foto inválida");
      const obj = await env.FOTOS.get(key);
      if (!obj) return err(404, "Foto no encontrada");
      contenido = { type: "image", source: { type: "base64", media_type: "image/jpeg", data: b64(await obj.arrayBuffer()) } };
    }
    return Response.json(await preguntar(env, contenido, PROMPTS[accion](q)));
  } catch (e) {
    return err(502, "No se pudo leer: " + (e.message || e));
  }
}
