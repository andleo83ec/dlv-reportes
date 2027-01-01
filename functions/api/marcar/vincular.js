// Primera vez que un trabajador escanea el QR: se identifica con su cédula y su PIN, y el celular queda vinculado a él.
//   POST /api/marcar/vincular   encabezado X-Marca-Pase (lo entrega GET /api/marcar al leer el QR)   cuerpo { cedula, pin }
import { err, json, faltaConfig, sb } from "../../../lib/marcacion.js";
import { obraDelPase, comprobarPin, TXT_PIN, vincular, impedimento, trabajadorDelCelular, avisarCelularRepetido, CAMPOS_TRAB } from "../../../lib/marcacion-qr.js";
import { enviarPush } from "../marcar.js";

export async function onRequestPost({ request, env, waitUntil }) {
  const falta = faltaConfig(env);
  if (falta) return err(500, falta);
  const obra = await obraDelPase(env, request.headers.get("X-Marca-Pase"));
  if (!obra) return err(410, "El código venció. Vuelve a escanear el QR de la tablet.");
  let c = {}; try { c = (await request.json()) || {}; } catch (_) {}
  const cedula = String(c.cedula || "").replace(/[\s-]/g, ""), pin = String(c.pin || "").trim();
  if (!/^[0-9a-z]{5,20}$/i.test(cedula)) return err(400, "Escribe tu número de cédula.");
  const MAL = "La cédula o el PIN no son correctos.";       // no se dice cuál, para no revelar quién trabaja aquí
  const r = await sb(env, `trabajadores?cedula=eq.${encodeURIComponent(cedula)}&select=${CAMPOS_TRAB}`);
  const trab = r.ok && r.data && r.data[0];
  if (!trab) return err(403, MAL);
  const p = await comprobarPin(env, trab.id, pin);
  if (p !== "ok") return p === "bloqueado" ? err(423, TXT_PIN.bloqueado) : p === "error" ? err(503, TXT_PIN.error) : err(403, MAL);
  const no = impedimento(trab, obra);
  if (no) return err(403, no);
  const dueno = await trabajadorDelCelular(env, request);
  if (dueno && dueno.id !== trab.id) {
    const tarea = avisarCelularRepetido(env, obra, dueno, trab, (subs, aviso) => enviarPush(env, subs, aviso, new URL(request.url).origin));
    if (waitUntil) waitUntil(tarea); else await tarea;
    return err(409, "Este celular ya está vinculado a otro trabajador. Marca con tu PIN en la tablet.");
  }
  if (dueno) return json({ ok: true });
  const cookie = await vincular(env, trab.id);
  if (!cookie) return err(409, "Ya tienes otro celular vinculado. Pide al residente que lo libere, o marca con tu PIN en la tablet.");
  const res = json({ ok: true }); res.headers.append("Set-Cookie", cookie); return res;
}
