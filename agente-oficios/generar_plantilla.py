"""Genera plantilla_oficio_dlv.docx (formato base DLV para docxtpl).
Puede abrirla y modificar el diseño en Word: mantenga las etiquetas {{ }} y {%p %}
intactas y el texto FIRMA_AQUI donde debe ir la firma.
"""
import os, sys
from docx import Document
from docx.enum.text import WD_ALIGN_PARAGRAPH
from docx.oxml import OxmlElement, parse_xml
from docx.oxml.ns import qn
from docx.shared import Cm, Pt, RGBColor, Emu

# Imagen corporativa (papelería gris, letra DIN): marca "dlv" (DLV Construcciones) o "lv" (León Vintimilla)
MARCA = os.environ.get("MARCA", "dlv")
AQUI = os.path.dirname(os.path.abspath(__file__))
IMG = lambda n: os.path.join(AQUI, "membrete", f"{MARCA}-{n}.png")
NAVY = RGBColor(0x4D, 0x4D, 0x4D)      # texto principal (gris corporativo)
ORO = RGBColor(0x6E, 0x6E, 0x6E)       # rótulos y líneas
GRIS = RGBColor(0x6E, 0x6E, 0x6E)
FUENTE = "DIN"                          # DIN Light; las negritas usan "DIN Medium"
FUENTE_NEGRITA = "DIN Medium"
EMPRESA = "DLV CONSTRUCCIONES CÍA. LTDA." if MARCA == "dlv" else "LEÓN VINTIMILLA CONSTRUCTORA"

doc = Document()
sec = doc.sections[0]
sec.page_height, sec.page_width = Cm(29.7), Cm(21.0)
sec.top_margin, sec.bottom_margin = Cm(4.0), Cm(3.0)
sec.left_margin, sec.right_margin = Cm(2.5), Cm(2.5)
sec.header_distance, sec.footer_distance = Cm(0), Cm(0)

st = doc.styles["Normal"]
st.font.name = FUENTE
st.font.size = Pt(11)
st.font.color.rgb = RGBColor(0x4D, 0x4D, 0x4D)
st.element.rPr.rFonts.set(qn("w:eastAsia"), FUENTE)
st.paragraph_format.space_after = Pt(0)
st.paragraph_format.line_spacing = 1.15


def anclar(run, x_cm, y_cm, detras=True):
    """Convierte la última imagen insertada en el run en una imagen flotante fija en la página."""
    inline = run._r.find(".//" + qn("wp:inline"))
    ext = inline.find(qn("wp:extent")); cx, cy = ext.get("cx"), ext.get("cy")
    graphic = inline.find(qn("a:graphic"))
    docpr = inline.find(qn("wp:docPr"))
    anchor = parse_xml(
        '<wp:anchor xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" '
        'distT="0" distB="0" distL="0" distR="0" simplePos="0" relativeHeight="0" '
        f'behindDoc="{1 if detras else 0}" locked="1" layoutInCell="1" allowOverlap="1">'
        '<wp:simplePos x="0" y="0"/>'
        f'<wp:positionH relativeFrom="page"><wp:posOffset>{int(Cm(x_cm))}</wp:posOffset></wp:positionH>'
        f'<wp:positionV relativeFrom="page"><wp:posOffset>{int(Cm(y_cm))}</wp:posOffset></wp:positionV>'
        f'<wp:extent cx="{cx}" cy="{cy}"/><wp:effectExtent l="0" t="0" r="0" b="0"/><wp:wrapNone/>'
        f'<wp:docPr id="{docpr.get("id")}" name="{docpr.get("name")}"/><wp:cNvGraphicFramePr/></wp:anchor>')
    anchor.append(graphic)
    inline.getparent().replace(inline, anchor)


def par(texto="", negrita=False, tam=None, color=None, alin=None, antes=0, despues=0, juntar=False, mayus=False):
    p = doc.add_paragraph()
    if texto:
        r = p.add_run(texto)
        r.bold = negrita
        if negrita: r.font.name = FUENTE_NEGRITA; r.bold = False
        r.font.all_caps = mayus
        if tam: r.font.size = Pt(tam)
        if color: r.font.color.rgb = color
    if alin is not None: p.alignment = alin
    p.paragraph_format.space_before = Pt(antes)
    p.paragraph_format.space_after = Pt(despues)
    p.paragraph_format.keep_with_next = juntar
    return p


def negrita(p, texto, color=None, tam=None):
    r = p.add_run(texto); r.font.name = FUENTE_NEGRITA
    if color: r.font.color.rgb = color
    if tam: r.font.size = Pt(tam)
    return r


# ---- Membrete: cabecera, pie y marca de agua (imágenes fijas detrás del texto, en todas las hojas) ----
h = sec.header
hp = h.paragraphs[0]
r = hp.add_run(); r.add_picture(IMG("cabecera"), width=Cm(21.0)); anclar(r, 0, 0)
r = hp.add_run(); r.add_picture(IMG("agua"), height=Cm(11.6)); anclar(r, (21.0 - 11.6 * (1167 / 1635 if MARCA == "dlv" else 1)) / 2, (29.7 - 11.6) / 2)
hp2 = h.add_paragraph(); hp2.paragraph_format.space_before = Pt(92); hp2.alignment = WD_ALIGN_PARAGRAPH.RIGHT
r = hp2.add_run("Proyecto: {{ proyecto_nombre }}"); r.font.size = Pt(8); r.font.color.rgb = GRIS; r.font.name = FUENTE

f = sec.footer
fp = f.paragraphs[0]
r = fp.add_run(); r.add_picture(IMG("pie"), width=Cm(21.0)); anclar(r, 0, 29.7 - 2.4)
fp.alignment = WD_ALIGN_PARAGRAPH.LEFT
r = fp.add_run("Documento firmado electrónicamente. Verifique su autenticidad escaneando el código QR.")
r.font.size = Pt(7); r.font.color.rgb = GRIS; r.italic = True; r.font.name = FUENTE
fp.paragraph_format.space_after = Pt(64)

# ---- Cuerpo ----
par("{{ ciudad_fecha }}", alin=WD_ALIGN_PARAGRAPH.RIGHT, despues=4)
p = par(alin=WD_ALIGN_PARAGRAPH.RIGHT, despues=18)
negrita(p, "Oficio N.º ", NAVY); negrita(p, "{{ codigo }}", NAVY)

par("{{ destinatario_titulo }} {{ destinatario_nombre }}", negrita=True)
par("{%p if destinatario_cargo %}")
par("{{ destinatario_cargo }}")
par("{%p endif %}")
par("{%p if destinatario_institucion %}")
par("{{ destinatario_institucion }}")
par("{%p endif %}")
par("Presente.-", despues=14)

p = par(despues=2)
negrita(p, "Asunto: ")
p.add_run("{{ asunto }}")
par("{%p if referencia %}")
p = par()
negrita(p, "Ref.: ")
p.add_run("{{ referencia }}")
par("{%p endif %}")

par("De mi consideración:", antes=14, despues=10)
par("{%p for p in parrafos %}")
p = par("{{ p }}", alin=WD_ALIGN_PARAGRAPH.JUSTIFY, despues=10)
par("{%p endfor %}")

par("Atentamente,", antes=8, despues=4, juntar=True)
# Marcador invisible donde el agente coloca la firma con QR (no borrar)
p = par(MARCADOR := "FIRMA_AQUI", tam=6, color=RGBColor(0xFF, 0xFF, 0xFF), juntar=True)
p.paragraph_format.space_after = Pt(62)   # espacio reservado para el sello de firma
par("{{ firmante_nombre }}", negrita=True, juntar=True)
par("{{ firmante_cargo }}", juntar=True)
par(EMPRESA, tam=9, color=GRIS, despues=16)

par("{%p if anexos %}")
p = par(tam=9)
negrita(p, "Anexos: ", tam=9)
r = p.add_run("{{ anexos }}"); r.font.size = Pt(9)
par("{%p endif %}")
par("{%p if con_copia %}")
p = par(tam=9)
negrita(p, "c.c.: ", tam=9)
r = p.add_run("{{ con_copia }}"); r.font.size = Pt(9)
par("{%p endif %}")

if __name__ == "__main__":
    import sys
    salida = sys.argv[1] if len(sys.argv) > 1 else "plantilla_oficio_dlv.docx"
    doc.save(salida)
    print("Plantilla guardada en", salida)
