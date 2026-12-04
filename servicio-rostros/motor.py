"""Motor del servicio de rostros DLV: detecta la cara de una selfie, calcula su vector y lo compara con el registrado.

Rostro: OpenCV YuNet (detección) + SFace (reconocimiento). Sus modelos permiten uso comercial (MIT y Apache-2.0).
YOLO (opcional, variable YOLO=si): cuenta personas en la foto y, con un modelo propio de EPP, detecta casco y chaleco.
"""
import base64
import os

import cv2
import numpy as np

MODELOS = os.environ.get("MODELOS", "/modelos")
UMBRAL = float(os.environ.get("UMBRAL", "0.363"))        # similitud coseno mínima para "es la misma persona" (valor de referencia de OpenCV para SFace)
CARA_MIN = int(os.environ.get("CARA_MIN", "70"))         # ancho mínimo de la cara, en píxeles, para tomarla en cuenta
USAR_YOLO = os.environ.get("YOLO", "no").strip().lower() in ("si", "sí", "1", "true", "yes")
YOLO_MODELO = os.environ.get("YOLO_MODELO", "yolo11n.pt")
EPP_MODELO = os.environ.get("EPP_MODELO", "")            # pesos propios de casco y chaleco (por ejemplo /modelos/epp.pt)
MOTOR = "sface-2021dec"

CASCO = ("casco", "helmet", "hardhat", "hard-hat", "hard hat")
CHALECO = ("chaleco", "vest")

_det = _rec = _yolo = _epp = None


def cargar():
    """Carga los modelos una sola vez, al arrancar."""
    global _det, _rec, _yolo, _epp
    _det = cv2.FaceDetectorYN.create(os.path.join(MODELOS, "face_detection_yunet_2023mar.onnx"), "", (320, 320), 0.85, 0.3, 5000)
    _rec = cv2.FaceRecognizerSF.create(os.path.join(MODELOS, "face_recognition_sface_2021dec.onnx"), "")
    if USAR_YOLO:
        from ultralytics import YOLO  # se importa solo si se pidió: es pesado y tiene su propia licencia

        _yolo = YOLO(YOLO_MODELO)
        if EPP_MODELO and os.path.exists(EPP_MODELO):
            _epp = YOLO(EPP_MODELO)


def estado():
    return {"ok": _rec is not None, "motor": MOTOR, "yolo": _yolo is not None, "epp": _epp is not None, "umbral": UMBRAL}


def decodificar(b64):
    """Imagen en base64 -> matriz BGR, reducida a 1280 px de lado mayor. None si no es una imagen."""
    try:
        datos = base64.b64decode(b64, validate=True)
    except Exception:
        return None
    img = cv2.imdecode(np.frombuffer(datos, np.uint8), cv2.IMREAD_COLOR)
    if img is None:
        return None
    alto, ancho = img.shape[:2]
    k = 1280 / max(alto, ancho)
    if k < 1:
        img = cv2.resize(img, (round(ancho * k), round(alto * k)), interpolation=cv2.INTER_AREA)
    return img


def caras(img):
    """Caras de tamaño útil, de la más grande a la más pequeña."""
    alto, ancho = img.shape[:2]
    _det.setInputSize((ancho, alto))
    _, f = _det.detect(img)
    if f is None:
        return []
    utiles = [c for c in f if c[2] >= CARA_MIN]
    return sorted(utiles, key=lambda c: c[2] * c[3], reverse=True)


def vector(img, cara):
    return _rec.feature(_rec.alignCrop(img, cara))


def similitud(a, b):
    return float(_rec.match(a, b, cv2.FaceRecognizerSF_FR_COSINE))


def negativa(nombre):
    """Clases del tipo 'no-hardhat' o 'sin casco'."""
    return nombre.startswith(("no", "sin"))


def lleva(clases_modelo, vistas, claves):
    """True/False si el modelo conoce esa prenda; None si el modelo no la tiene."""
    es = lambda n: any(k in n for k in claves) and not negativa(n)
    if not any(es(n) for n in clases_modelo):
        return None
    return any(es(n) for n in vistas)


def yolo(img):
    """(personas, epp) con YOLO; (None, None) si YOLO está apagado."""
    if _yolo is None:
        return None, None
    r = _yolo.predict(img, classes=[0], conf=0.4, verbose=False)[0]
    personas = int(len(r.boxes))
    epp = None
    if _epp is not None:
        e = _epp.predict(img, conf=0.4, verbose=False)[0]
        nombres = [str(n).lower() for n in e.names.values()]
        vistas = [str(e.names[int(c)]).lower() for c in e.boxes.cls]
        epp = {"casco": lleva(nombres, vistas, CASCO), "chaleco": lleva(nombres, vistas, CHALECO)}
    return personas, epp


def analizar(b64, registrado=None):
    """Analiza una selfie. `registrado` es el vector guardado del trabajador (lista de números) o None."""
    img = decodificar(b64)
    if img is None:
        return None
    cs = caras(img)
    sal = {"caras": len(cs), "vector": None, "score": None, "coincide": None, "umbral": UMBRAL, "motor": MOTOR}
    if cs:
        v = vector(img, cs[0])
        sal["vector"] = [round(float(x), 5) for x in v.flatten()]
        if registrado:
            ref = np.asarray(registrado, dtype=np.float32).reshape(1, -1)
            if ref.shape == v.shape:
                sal["score"] = round(similitud(ref, v), 4)
                sal["coincide"] = sal["score"] >= UMBRAL
    sal["personas"], sal["epp"] = yolo(img)
    return sal
