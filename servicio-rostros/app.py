"""Servicio de rostros DLV. Lo llama la plataforma (Worker de Cloudflare), nunca el teléfono del trabajador.

  GET  /salud      -> estado del servicio
  POST /analizar   { "imagen": "<JPEG en base64>", "vector": [..] opcional, "imagen2": "<JPEG>" opcional (prueba de vida) } -> caras, vector, score, coincide, personas, epp

Todas las llamadas llevan el encabezado X-Clave con el valor de la variable ROSTROS_CLAVE.
No guarda fotos ni vectores: recibe, calcula y responde.
"""
import hmac
import os
from contextlib import asynccontextmanager
from typing import List, Optional

from fastapi import FastAPI, Header, HTTPException
from pydantic import BaseModel

import motor

CLAVE = os.environ.get("ROSTROS_CLAVE", "")
if len(CLAVE) < 16:
    raise SystemExit("Define la variable ROSTROS_CLAVE con una clave larga (16 caracteres o más).")


@asynccontextmanager
async def vida(_app):
    motor.cargar()
    yield


app = FastAPI(title="Rostros DLV", docs_url=None, redoc_url=None, openapi_url=None, lifespan=vida)


def autorizar(clave):
    if not clave or not hmac.compare_digest(clave.encode(), CLAVE.encode()):
        raise HTTPException(status_code=401, detail="Clave incorrecta")


class Pedido(BaseModel):
    imagen: str
    vector: Optional[List[float]] = None
    imagen2: Optional[str] = None      # prueba de vida: segunda foto, con la cabeza girada


@app.get("/salud")
def salud(x_clave: str = Header(default="")):
    autorizar(x_clave)
    return motor.estado()


@app.post("/analizar")
def analizar(p: Pedido, x_clave: str = Header(default="")):
    autorizar(x_clave)
    if len(p.imagen) > 4_000_000 or (p.imagen2 and len(p.imagen2) > 4_000_000):
        raise HTTPException(status_code=413, detail="Imagen demasiado grande")
    r = motor.analizar(p.imagen, p.vector, p.imagen2)
    if r is None:
        raise HTTPException(status_code=400, detail="No es una imagen")
    return r
