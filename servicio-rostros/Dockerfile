# Servicio de rostros DLV.
#   docker build -t rostros-dlv .                          (solo comparación de rostro)
#   docker build -t rostros-dlv --build-arg CON_YOLO=si .  (además YOLO: personas, casco y chaleco; ver la licencia en el README)
FROM python:3.11-slim
ARG CON_YOLO=no
RUN apt-get update && apt-get install -y --no-install-recommends curl libgl1 libglib2.0-0 && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
RUN if [ "$CON_YOLO" = "si" ]; then \
      pip install --no-cache-dir torch torchvision --index-url https://download.pytorch.org/whl/cpu && \
      pip install --no-cache-dir ultralytics && \
      python -c "from ultralytics import YOLO; YOLO('yolo11n.pt')"; \
    fi
# Modelos de rostro de OpenCV Zoo (YuNet: MIT · SFace: Apache-2.0)
RUN mkdir -p /modelos && \
    curl -fL -o /modelos/face_detection_yunet_2023mar.onnx https://huggingface.co/opencv/face_detection_yunet/resolve/main/face_detection_yunet_2023mar.onnx && \
    curl -fL -o /modelos/face_recognition_sface_2021dec.onnx https://huggingface.co/opencv/face_recognition_sface/resolve/main/face_recognition_sface_2021dec.onnx
COPY motor.py app.py ./
ENV YOLO=${CON_YOLO} PORT=8000
EXPOSE 8000
CMD ["sh", "-c", "uvicorn app:app --host 0.0.0.0 --port ${PORT}"]
