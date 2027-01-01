// Marcación con QR cambiante y PIN (obras con marca_metodo = 'qr'). Corre solo en el servidor.
//   · la tablet muestra un QR que cambia cada 30 segundos; el código se calcula con una clave que solo tiene el servidor
//   · al abrir el QR, el celular recibe un pase de 5 minutos para marcar en esa obra
//   · el celular queda vinculado a un trabajador con una cookie que la página no puede leer
import { sb, UUID, avisar } from "./marcacion.js";

export const PASO_SEG = 30;
const PASE_SEG = 300, INTENTOS = 5, BLOQUEO_MIN = 15;
const COOKIE = "dlv_equipo";

export const usaQr = (obra) => !!obra && obra.marca_metodo === "qr";

const hex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
// MARCA_SECRETO es opcional. Si se cambia la clave usada aquí, hay que volver a crear los PIN y vincular los celulares.
async function firma(env, texto) {
  const k = await crypto.subtle.importKey("raw", new TextEncoder().encode(env.MARCA_SECRETO || env.SUPABASE_SERVICE_KEY), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return hex(await crypto.subtle.sign("HMAC", k, new TextEncoder().encode(texto)));
}
function iguales(a, b) {
  if (typeof a !== "string" || typeof b !== "string" || a.length !== b.length) return false;
  let d = 0; for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}

/* ---------- QR y pase ---------- */
const codigo = async (env, obra, tramo) => (await firma(env, `qr|${obra.id}|${obra.quiosco_token}|${tramo}`)).slice(0, 16);
// Códigos de los próximos 10 minutos, para que la tablet aguante cortes cortos de internet
export async function codigosQr(env, obra, ahora = Date.now()) {
  const t0 = Math.floor(ahora / 1000 / PASO_SEG), l = [];
  for (let i = 0; i < 20; i++) l.push({ q: obra.id + "." + (await codigo(env, obra, t0 + i)), hasta: (t0 + i + 1) * PASO_SEG * 1000 });
  return l;
}
async function leerObra(env, id) {
  const o = UUID.test(id) ? await sb(env, `obras?id=eq.${id}&select=*`) : null;
  return (o && o.ok && o.data && o.data[0]) || null;
}
// Obra de un QR recién leído, o null si venció o no es válido. Vale el código actual y los de al lado.
export async function obraDelQr(env, q, ahora = Date.now()) {
  const [id, c] = String(q || "").toLowerCase().split(".");
  const obra = await leerObra(env, id || "");
  if (!obra || !obra.activa || !obra.quiosco_token || !usaQr(obra)) return null;
  const t0 = Math.floor(ahora / 1000 / PASO_SEG);
  for (const d of [0, -1, 1]) if (iguales(c, await codigo(env, obra, t0 + d))) return obra;
  return null;
}
export async function crearPase(env, obra, ahora = Date.now()) {
  const exp = Math.floor(ahora / 1000) + PASE_SEG;
  return `${obra.id}.${exp}.${await firma(env, `pase|${obra.id}|${obra.quiosco_token}|${exp}`)}`;
}
export async function obraDelPase(env, pase, ahora = Date.now()) {
  const [id, exp, f] = String(pase || "").toLowerCase().split(".");
  if (!/^\d{9,11}$/.test(exp || "") || Number(exp) * 1000 < ahora) return null;
  const obra = await leerObra(env, id);
  if (!obra || !obra.activa || !obra.quiosco_token || !usaQr(obra)) return null;
  return iguales(f, await firma(env, `pase|${obra.id}|${obra.quiosco_token}|${exp}`)) ? obra : null;
}

/* ---------- celular vinculado ---------- */
export const CAMPOS_TRAB = "id,nombres,cargo,obra_id,activo,rostro_fecha,horario_id,movil";
export async function trabajadorDelCelular(env, request) {
  const m = new RegExp("(?:^|;\\s*)" + COOKIE + "=([0-9a-f]{64})(?:;|$)").exec(request.headers.get("Cookie") || "");
  if (!m) return null;
  const e = await sb(env, `marcacion_equipos?llave_hash=eq.${await firma(env, "equipo|" + m[1])}&select=trabajador_id`);
  const id = e.ok && e.data && e.data[0] && e.data[0].trabajador_id;
  if (!id) return null;
  const t = await sb(env, `trabajadores?id=eq.${id}&select=${CAMPOS_TRAB}`);
  return (t.ok && t.data && t.data[0]) || null;
}
// Vincula el celular. Devuelve la cookie, o null si el trabajador ya tiene otro celular.
export async function vincular(env, trabajadorId) {
  const llave = hex(crypto.getRandomValues(new Uint8Array(32)));
  // la clave primaria impide un segundo celular aunque lleguen dos pedidos a la vez
  const r = await sb(env, "marcacion_equipos", { method: "POST", body: JSON.stringify({ trabajador_id: trabajadorId, llave_hash: await firma(env, "equipo|" + llave), vinculado: new Date().toISOString() }) });
  if (r.status === 409) return null;
  if (!r.ok) throw new Error("No se pudo vincular el celular. Intenta de nuevo.");
  return `${COOKIE}=${llave}; Path=/api/marcar; Max-Age=34560000; HttpOnly; Secure; SameSite=Lax`;
}
// ¿Puede marcar en esta obra? Solo en la suya, salvo el personal móvil. Devuelve el motivo si no puede.
export function impedimento(trab, obra) {
  if (!trab.activo) return "Tu registro está desactivado. Habla con el residente de la obra.";
  if (trab.obra_id !== obra.id && !trab.movil) return "No estás asignado a esta obra. Habla con el residente.";
  return "";
}

/* ---------- PIN ---------- */
export const PIN = /^\d{4}$/;
const hashPin = (env, id, pin) => firma(env, `pin|${id}|${pin}`);
export async function crearPin(env, trabajadorId, usuarioId) {
  const r = new Uint32Array(1); let pin;
  do { crypto.getRandomValues(r); pin = String(r[0] % 10000).padStart(4, "0"); } while (/^(\d)\1{3}$/.test(pin) || ["1234", "4321", "0123"].includes(pin));
  const g = await sb(env, "marcacion_pines?on_conflict=trabajador_id", { method: "POST", headers: { Prefer: "resolution=merge-duplicates" },
    body: JSON.stringify({ trabajador_id: trabajadorId, hash: await hashPin(env, trabajadorId, pin), intentos: 0, bloqueado_hasta: null, creado_por: usuarioId, creado: new Date().toISOString() }) });
  return g.ok ? pin : null;
}
// Comprueba el PIN: "ok" | "mal" | "bloqueado" | "sin" (no tiene PIN) | "error".
// El intento se cuenta antes de comparar y solo si nadie lo contó a la vez, para que no sirva probar muchos en paralelo.
export async function comprobarPin(env, trabajadorId, pin) {
  const fila = `marcacion_pines?trabajador_id=eq.${trabajadorId}`;
  for (let i = 0; i < 3; i++) {
    const r = await sb(env, fila + "&select=hash,intentos,bloqueado_hasta");
    if (!r.ok) return "error";
    const p = r.data && r.data[0];
    if (!p) return "sin";
    const hasta = p.bloqueado_hasta ? new Date(p.bloqueado_hasta).getTime() : 0;
    if (hasta > Date.now()) return "bloqueado";
    const n = (hasta ? 0 : p.intentos) + 1;      // si el bloqueo ya pasó, empieza de cero
    const c = await sb(env, `${fila}&intentos=eq.${p.intentos}&bloqueado_hasta=${p.bloqueado_hasta ? "eq." + encodeURIComponent(p.bloqueado_hasta) : "is.null"}`, { method: "PATCH", headers: { Prefer: "return=representation" },
      body: JSON.stringify({ intentos: n, bloqueado_hasta: n >= INTENTOS ? new Date(Date.now() + BLOQUEO_MIN * 60000).toISOString() : null }) });
    if (!c.ok) return "error";
    if (!c.data || !c.data.length) continue;     // otro pedido se adelantó: se vuelve a leer
    if (!PIN.test(pin || "") || !iguales(p.hash, await hashPin(env, trabajadorId, pin))) return n >= INTENTOS ? "bloqueado" : "mal";
    await sb(env, fila, { method: "PATCH", body: JSON.stringify({ intentos: 0, bloqueado_hasta: null }) });
    return "ok";
  }
  return "error";
}
export const TXT_PIN = { mal: "El PIN no es correcto.", bloqueado: `Demasiados intentos. Espera ${BLOQUEO_MIN} minutos o pide un PIN nuevo al residente.`, sin: "Todavía no tienes PIN. Pídelo al residente de la obra.", error: "No se pudo comprobar el PIN. Intenta de nuevo." };

export const avisarCelularRepetido = (env, obra, dueno, otro, enviar) =>
  avisar(env, obra.id, { titulo: "Un celular para dos trabajadores", cuerpo: `${obra.nombre} · desde el celular de ${dueno.nombres} se intentó vincular a ${otro.nombres}`, url: "/marcacion?tab=enlaces&obra=" + obra.id }, enviar);
