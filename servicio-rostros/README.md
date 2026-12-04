# Servicio de rostros DLV

Compara la selfie de cada marcación con la foto de registro del trabajador. Lo llama la plataforma (`/api/marcar`); los teléfonos nunca hablan con este servicio. No guarda fotos ni rostros: recibe, calcula y responde.

**Estado:** el código está escrito pero no se ha corrido con los modelos reales. Antes de usarlo en obra hay que probarlo con fotos del personal y ajustar el umbral.

## Qué usa y sus licencias

| Pieza | Para qué | Licencia |
|---|---|---|
| OpenCV YuNet | Encontrar la cara | MIT |
| OpenCV SFace | Comparar la cara con la registrada | Apache-2.0 |
| Ultralytics YOLO (opcional) | Contar personas y, con un modelo propio, ver casco y chaleco | AGPL-3.0 o licencia Enterprise de pago |

- No se usa InsightFace: sus modelos publicados son solo para investigación no comercial.
- **YOLO viene apagado.** Ultralytics indica que usar YOLO en una herramienta interna de empresa sin publicar el proyecto completo como código abierto requiere su licencia Enterprise. La comparación de rostro funciona sin YOLO. Decide la licencia antes de encenderlo.

## Publicarlo

Necesita una máquina con Docker y unos 2 GB de RAM (4 GB con YOLO): un servidor pequeño en la nube o un computador de la oficina que quede encendido.

```bash
cd servicio-rostros
docker build -t rostros-dlv .
docker run -d --restart unless-stopped --name rostros -p 8000:8000 \
  -e ROSTROS_CLAVE="una-clave-larga-que-tu-inventas" rostros-dlv
```

La plataforma debe poder llegar a él por una dirección `https://`. Con un computador de oficina, lo más simple es un túnel de Cloudflare (Zero Trust → Networks → Tunnels) que apunte a `http://localhost:8000`.

Luego, en Cloudflare → `dlv-plataforma` → Settings → Variables and Secrets:

- `ROSTROS_URL` = la dirección del servicio, por ejemplo `https://rostros.tudominio.com`
- `ROSTROS_CLAVE` = la misma clave del comando anterior

En la plataforma, **Marcación → Enlaces y rostros** debe mostrar «Servicio de rostros activo».

## Con YOLO (casco y chaleco)

```bash
docker build -t rostros-dlv --build-arg CON_YOLO=si .
docker run -d --restart unless-stopped --name rostros -p 8000:8000 \
  -e ROSTROS_CLAVE="..." -e EPP_MODELO=/modelos/epp.pt -v /ruta/a/epp.pt:/modelos/epp.pt rostros-dlv
```

`EPP_MODELO` son los pesos del detector de casco y chaleco de DLV. Reconoce clases cuyo nombre contenga `casco`, `helmet` o `hardhat`, y `chaleco` o `vest`. Sin ese archivo, YOLO solo cuenta personas.

## Ajustes

| Variable | Por defecto | Qué hace |
|---|---|---|
| `ROSTROS_CLAVE` | (obligatoria) | Clave que debe enviar la plataforma |
| `UMBRAL` | `0.363` | Similitud mínima para decir que es la misma persona. Más alto = más estricto |
| `CARA_MIN` | `70` | Ancho mínimo de la cara en píxeles |
| `YOLO` | `no` | `si` enciende YOLO (la imagen debe haberse construido con `CON_YOLO=si`) |

Si se cambia el modelo de rostro, hay que volver a tomar las fotos de registro.
