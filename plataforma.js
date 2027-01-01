// DLV Plataforma como Worker de Cloudflare (pantallas de public/ + funciones de functions/api/).
// Hace lo mismo que Cloudflare Pages: sirve los archivos de public/ y atiende /api/… con las mismas funciones.
// Se despliega desde Cloudflare → Workers & Pages → Create application → Connect GitHub → dlv-reportes (carpeta raíz).
import * as cde from "./functions/api/cde.js";
import * as config from "./functions/api/config.js";
import * as documentos from "./functions/api/documentos.js";
import * as fotos from "./functions/api/fotos.js";
import * as modelos from "./functions/api/modelos.js";
import * as marcar from "./functions/api/marcar.js";
import * as marcarRostro from "./functions/api/marcar/rostro.js";
import * as marcarVincular from "./functions/api/marcar/vincular.js";
import * as marcarAcceso from "./functions/api/marcar/acceso.js";
import * as integra from "./functions/api/integra/[[ruta]].js";
import * as oficios from "./functions/api/oficios.js";
import * as push from "./functions/api/push.js";
import * as maquinaria from "./functions/api/maquinaria.js";
import * as maq from "./functions/api/maq.js";
import * as usuarios from "./functions/api/usuarios.js";
import * as verificar from "./functions/v/[[ruta]].js";
import { tareas } from "./lib/marcacion-tareas.js";

const rutas = { "/api/cde": cde, "/api/config": config, "/api/documentos": documentos, "/api/fotos": fotos, "/api/marcar": marcar, "/api/marcar/rostro": marcarRostro, "/api/marcar/vincular": marcarVincular, "/api/marcar/acceso": marcarAcceso, "/api/modelos": modelos, "/api/oficios": oficios, "/api/push": push, "/api/maquinaria": maquinaria, "/api/maq": maq, "/api/usuarios": usuarios };

function manejador(mod, metodo) {
  const m = metodo.charAt(0) + metodo.slice(1).toLowerCase();
  return mod["onRequest" + m] || mod.onRequest || (metodo === "HEAD" && mod.onRequestGet) || null;
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    const p = url.pathname.replace(/\/+$/, "") || "/";
    let mod = null, params = {};
    if (rutas[p]) mod = rutas[p];
    else if (p === "/api/integra" || p.startsWith("/api/integra/")) { mod = integra; params = { ruta: p.slice("/api/integra/".length).split("/").filter(Boolean) }; }
    else if (p.startsWith("/v/")) { mod = verificar; params = { ruta: p.slice(3).split("/").filter(Boolean) }; }   // verificación de oficios (QR)
    if (mod) {
      const h = manejador(mod, request.method);
      if (!h) return new Response("Método no permitido", { status: 405 });
      try { return await h({ request, env, params, waitUntil: (x) => ctx.waitUntil(x), next: () => env.ASSETS.fetch(request) }); }
      catch (e) { return Response.json({ error: String((e && e.message) || e) }, { status: 500 }); }
    }
    if (p.startsWith("/api/")) return Response.json({ error: "Ruta no encontrada" }, { status: 404 });
    return env.ASSETS.fetch(request);
  },
  // Tareas automáticas (cada 10 minutos): servicio de rostros despierto, salidas olvidadas y resumen diario de la marcación
  async scheduled(event, env, ctx) {
    ctx.waitUntil(tareas(env, new Date(event.scheduledTime)).catch(() => null));
  },
};
