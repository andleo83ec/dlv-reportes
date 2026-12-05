// Membrete corporativo DLV Construcciones / León Vintimilla para todos los PDF de la plataforma.
// Misma geometría que la papelería (skill imagen-corporativa-dlv, scripts/membrete.py):
//   símbolo + nombre arriba a la izquierda, línea superior con quiebre, línea inferior con quiebre y punto,
//   pie con teléfono · correo · ciudad, marca de agua al centro, todo en gris y letra DIN.
// Se carga después de jsPDF. Además:
//   · cambia Helvetica por DIN (normal → DIN Light, negrita → DIN Medium) en todos los PDF;
//   · pasa a gris los azules/grafitos de los encabezados de tabla anteriores.
(function () {
  const PX = 25.4 / 96;                         // 1 px (a 96 ppp) en mm
  const GT = [77, 77, 77], GL = [110, 110, 110], GC = [201, 199, 191];   // texto, línea, filete
  const TEL = "099 950 1112", CORREO = "proyectos@dlvconstrucciones.com", CIUDAD = "Cuenca - Ecuador";
  const MARCAS = {
    dlv: { nombre: "DLV CONSTRUCCIONES", sub: null, tam: 18.9, esp: 2.2, prop: 1167 / 1635 },
    lv: { nombre: "LEÓN VINTIMILLA", sub: "constructora", tam: 21, esp: 2.5, prop: 1 },
  };
  const R = { listo: false, fuentes: {}, img: {} };

  const b64 = (buf) => { let s = ""; const u = new Uint8Array(buf); for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode.apply(null, u.subarray(i, i + 0x8000)); return btoa(s); };
  const bajar = (url) => fetch(url).then((r) => { if (!r.ok) throw new Error(url); return r.arrayBuffer(); }).then(b64);
  R.cargando = Promise.all([
    bajar("/fonts/DIN-Light.ttf").then((d) => (R.fuentes.light = d)),
    bajar("/fonts/DIN-Medium.ttf").then((d) => (R.fuentes.medium = d)),
    ...["dlv", "lv"].flatMap((m) => [
      bajar(`/marca/${m}-simbolo.png`).then((d) => (R.img[m + "-simbolo"] = "data:image/png;base64," + d)),
      bajar(`/marca/${m}-agua.png`).then((d) => (R.img[m + "-agua"] = "data:image/png;base64," + d)),
    ]),
  ]).then(() => { R.listo = true; }).catch((e) => console.warn("Membrete: no se pudieron cargar las fuentes o logos", e));

  function instalar() {
    const J = window.jspdf && window.jspdf.jsPDF;
    if (!J || J.API.__membrete) return !!J;
    const API = J.API; API.__membrete = true;

    // Fuentes DIN en cada documento nuevo
    API.events.push(["addFonts", function () {
      if (!R.listo) return;
      this.addFileToVFS("DIN-Light.ttf", R.fuentes.light); this.addFileToVFS("DIN-Medium.ttf", R.fuentes.medium);
      this.addFont("DIN-Light.ttf", "DIN", "normal"); this.addFont("DIN-Medium.ttf", "DIN", "bold");
      this.addFont("DIN-Light.ttf", "DIN", "italic"); this.addFont("DIN-Medium.ttf", "DIN", "bolditalic");
    }]);
    // En jsPDF 2.5 estos métodos se crean por documento: se ajustan al iniciar cada uno
    const mapa = (a) => {
      if (a.length !== 3 || a.some((v) => typeof v !== "number")) return a;
      const k = a.join(",");
      if (k === "58,61,64" || k === "31,58,95" || k === "88,91,94") return GT;
      if (k === "169,165,157") return GL;
      if (k === "235,237,242") return [236, 235, 231];
      return a;
    };
    const limpia = (s) => typeof s === "string" ? s.replace(/≤/g, "<=").replace(/≥/g, ">=").replace(/√/g, "raíz ").replace(/€/g, "EUR") : s;
    API.events.push(["initialized", function () {
      const doc = this;
      const setFont = doc.setFont.bind(doc);
      doc.setFont = function (fam, estilo, peso) {
        if (R.listo && /^(helvetica|arial|times|courier)$/i.test(String(fam || ""))) {
          const e = String(estilo || "normal").toLowerCase();
          try { return setFont("DIN", /bold/.test(e) ? "bold" : "normal"); } catch (_) {}
        }
        return setFont(fam, estilo, peso);
      };
      if (R.listo) { try { setFont("DIN", "normal"); } catch (_) {} }
      for (const fn of ["setTextColor", "setFillColor", "setDrawColor"]) {
        const orig = doc[fn].bind(doc);
        doc[fn] = function (...a) { return orig(...(a.length >= 3 ? mapa(a.slice(0, 3)).concat(a.slice(3)) : a)); };
      }
      const txt = doc.text.bind(doc);
      doc.text = function (s, ...a) {
        if (R.listo) {
          s = Array.isArray(s) ? s.map(limpia) : limpia(s);
          try { const f = doc.getFont(); if (f.fontName === "DIN" && f.fontStyle === "bold") s = Array.isArray(s) ? s.map((x) => typeof x === "string" ? x.replace(/·/g, "•") : x) : (typeof s === "string" ? s.replace(/·/g, "•") : s); } catch (_) {}
        }
        return txt(s, ...a);
      };
    }]);
    return true;
  }
  if (!instalar()) document.addEventListener("DOMContentLoaded", instalar);

  function marcaDe(op) { return op && op.marca === "lv" ? "lv" : "dlv"; }

  // Dibuja el membrete en la página actual. Devuelve los límites del área útil en mm.
  function dibujar(doc, op = {}) {
    instalar();
    const marca = marcaDe(op), m = MARCAS[marca];
    const W = doc.internal.pageSize.getWidth(), H = doc.internal.pageSize.getHeight();
    const k = W > 400 || H > 400 ? 1.4 : 1;            // A3 crece ×1,4
    const mm = (px) => px * k * PX;
    // marca de agua (ya viene tenue en la imagen)
    if (op.agua !== false && R.img[marca + "-agua"]) {
      const h = mm(440), w = h * m.prop;
      try { doc.addImage(R.img[marca + "-agua"], "PNG", (W - w) / 2, (H - h) / 2, w, h, marca + "-agua", "FAST"); } catch (_) {}
    }
    // símbolo + nombre
    const hl = mm(62), wl = hl * m.prop;
    if (R.img[marca + "-simbolo"]) { try { doc.addImage(R.img[marca + "-simbolo"], "PNG", mm(72), mm(36), wl, hl, marca + "-simbolo", "FAST"); } catch (_) {} }
    const xt = mm(72) + wl + mm(16), centro = mm(36) + hl / 2;
    doc.setFont("helvetica", "normal"); doc.setTextColor(...GT);
    doc.setFontSize(m.tam * k * 0.75);
    if (m.sub) {
      doc.text(m.nombre, xt, centro + mm(1), { charSpace: m.esp * k * PX });
      doc.setFontSize(12 * k * 0.75); doc.setTextColor(...GL);
      doc.text(m.sub, xt, centro + mm(17), { charSpace: 6.4 * k * PX });
    } else {
      doc.text(m.nombre, xt, centro + mm(m.tam * 0.36), { charSpace: m.esp * k * PX });
    }
    // línea superior con quiebre
    doc.setDrawColor(...GL); doc.setLineWidth(0.26);
    doc.lines([[mm(392 - 32), 0], [mm(30), -mm(30)], [W - mm(422), 0]], mm(32), mm(106), [1, 1], "S");
    // línea inferior con quiebre y punto
    const yb = H - mm(58), ya = H - mm(78);
    doc.lines([[mm(300), 0], [mm(24), ya - yb], [W - mm(38) - mm(324), 0]], 0, yb, [1, 1], "S");
    doc.setFillColor(...GL); doc.circle(W - mm(32), ya, mm(6), "F");
    // pie: teléfono · correo · ciudad
    doc.setFont("helvetica", "normal"); doc.setFontSize(12 * k * 0.75); doc.setTextColor(...GT);
    const datos = [TEL, CORREO, CIUDAD], x0 = mm(340), x1 = W - mm(28);
    const anchos = datos.map((d) => doc.getTextWidth(d)), hueco = (x1 - x0 - anchos.reduce((a, b) => a + b, 0)) / (datos.length - 1);
    let x = x0; datos.forEach((d, i) => { doc.text(d, x, H - mm(53)); x += anchos[i] + hueco; });
    return { arriba: mm(116), abajo: H - mm(92), W, H, k };
  }

  // Membrete + bloque de título del documento. Devuelve la «y» donde empieza el contenido.
  //   op: { titulo, sub, meta: [[rótulo, valor], …], pagina, marca: "dlv"|"lv", izq, der }
  function encabezado(doc, op = {}) {
    const L = dibujar(doc, op);
    const izq = op.izq != null ? op.izq : 12, der = op.der != null ? op.der : L.W - 12;
    let y = L.arriba;
    doc.setFont("helvetica", "bold"); doc.setFontSize(13 * L.k); doc.setTextColor(...GT);
    const meta = (op.meta || []).filter((p) => p && p[1] != null && p[1] !== "");
    if (op.pagina) meta.push(["PÁGINA", String(op.pagina)]);
    const anchoMeta = meta.length ? 62 * L.k : 0;
    const corta = (s, w) => { s = String(s ?? ""); while (s && doc.getTextWidth(s) > w) s = s.slice(0, -2) + "…"; return s; };
    doc.text(corta(op.titulo || "", der - izq - anchoMeta - 4), izq, y + 4.5 * L.k);
    if (op.sub) { doc.setFont("helvetica", "normal"); doc.setFontSize(7.6 * L.k); doc.setTextColor(...GL); doc.text(corta(op.sub, der - izq - anchoMeta - 4), izq, y + 9.3 * L.k); }
    meta.slice(0, 4).forEach(([r, v], i) => {
      const yy = y + 2.6 * L.k + i * 3.6 * L.k;
      doc.setFont("helvetica", "normal"); doc.setFontSize(6.2 * L.k); doc.setTextColor(...GL); doc.text(String(r).toUpperCase(), der - anchoMeta, yy);
      doc.setFont("helvetica", "bold"); doc.setFontSize(7 * L.k); doc.setTextColor(...GT); doc.text(corta(v, anchoMeta - 24 * L.k), der, yy, { align: "right" });
    });
    const alto = Math.max(op.sub ? 12 : 7.5, meta.slice(0, 4).length * 3.6 + 1.2) * L.k;
    doc.setDrawColor(...GC); doc.setLineWidth(0.2); doc.line(izq, y + alto, der, y + alto);
    return y + alto + 4 * L.k;
  }

  // Límite inferior del contenido (mm) para saltar de página
  const fin = (doc) => { const H = doc.internal.pageSize.getHeight(), W = doc.internal.pageSize.getWidth(); const k = W > 400 || H > 400 ? 1.4 : 1; return H - 92 * k * PX; };

  window.Membrete = { dibujar, encabezado, fin, listo: () => R.listo, cargando: R.cargando, GRIS: { texto: GT, linea: GL, filete: GC } };
})();
