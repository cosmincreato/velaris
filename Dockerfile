FROM python:3.12-slim AS p1-base

ENV PYTHONUNBUFFERED=1 PYTHONDONTWRITEBYTECODE=1
WORKDIR /app

COPY requirements.p1.txt .
RUN python -m pip install --no-cache-dir -r requirements.p1.txt \
    && install -d -o 10001 -g 10001 /var/lib/orbitalshield

COPY main.py .
COPY api/ api/
COPY models/ models/
COPY orchestration/ orchestration/
COPY security/ security/
COPY data/topology_demo.json data/topology_demo.json

USER 10001:10001
EXPOSE 8000
CMD ["python", "-m", "uvicorn", "main:app", "--host", "0.0.0.0", "--port", "8000"]

FROM python:3.12-slim AS liboqs-build
RUN apt-get update \
    && apt-get install -y --no-install-recommends ca-certificates cmake gcc git libc6-dev make \
    && rm -rf /var/lib/apt/lists/*
RUN git clone --depth 1 --branch 0.16.0 https://github.com/open-quantum-safe/liboqs.git /tmp/liboqs \
    && cmake -S /tmp/liboqs -B /tmp/oqs-build -DBUILD_SHARED_LIBS=ON -DOQS_BUILD_ONLY_LIB=ON \
        -DOQS_USE_OPENSSL=OFF -DCMAKE_BUILD_TYPE=Release \
        -DCMAKE_INSTALL_PREFIX=/opt/liboqs -DCMAKE_INSTALL_LIBDIR=lib \
    && cmake --build /tmp/oqs-build --parallel 4 \
    && cmake --install /tmp/oqs-build

FROM p1-base AS p1-lab
USER root
ENV OQS_INSTALL_PATH=/opt/liboqs LD_LIBRARY_PATH=/opt/liboqs/lib PYTHONPATH=/app/backend:/app
COPY --from=liboqs-build /opt/liboqs /opt/liboqs
COPY requirements.txt requirements.p3.txt requirements.integration.txt ./
RUN python -m pip install --no-cache-dir -r requirements.integration.txt
COPY backend/app/ backend/app/
COPY graph/ graph/
COPY space/ space/
COPY lab/ lab/
COPY optimizer/ optimizer/
COPY data/galileo/ data/galileo/
USER 10001:10001

FROM p1-lab AS p1-tests
COPY data/topology_demo.p1.json data/topology_demo.p1.json
COPY backend/tests/ backend/tests/
COPY tests/ tests/
COPY scripts/ scripts/
COPY fixtures/ fixtures/
CMD ["python", "-m", "pytest", "-q", "-p", "no:cacheprovider"]

FROM p1-base AS backend
