FROM python:3.12-slim-trixie
ENV PYTHONUNBUFFERED=1 PYTHONDONTWRITEBYTECODE=1
WORKDIR /app
RUN apt-get update \
    && apt-get install -y --no-install-recommends antiword catdoc 7zip tesseract-ocr tesseract-ocr-chi-sim \
    && rm -rf /var/lib/apt/lists/*
ENV POLYLOGUE_OCR_LANG=chi_sim+eng
RUN groupadd -g 10001 polylogue && useradd -u 10001 -g polylogue polylogue \
    && install -d -o polylogue -g polylogue /data
COPY pyproject.toml ./
COPY app/ app/
RUN pip install --no-cache-dir .
USER polylogue
CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8000", "--workers", "1", "--ws-max-size", "262144", "--proxy-headers", "--forwarded-allow-ips", "*"]
