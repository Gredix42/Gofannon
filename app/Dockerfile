# Gofannon — imagen Docker (x86_64 y ARM64)
FROM node:22-bookworm-slim
LABEL org.opencontainers.image.title="Gofannon" \
      org.opencontainers.image.description="Simulador de electrónica en 3D en el navegador (Arduino, Raspberry Pi Pico, ESP32)" \
      org.opencontainers.image.version="1.0.0" \
      org.opencontainers.image.licenses="PolyForm-Noncommercial-1.0.0"

RUN apt-get update \
 && apt-get install -y --no-install-recommends ca-certificates curl git unzip bsdutils \
 && rm -rf /var/lib/apt/lists/*

# arduino-cli + núcleo AVR (Uno/Nano) dentro de la imagen.
# Con reintentos: si la red o el DNS fallan un momento, no se cae toda la construcción.
ENV ARDUINO_DIRECTORIES_DATA=/opt/arduino/data \
    ARDUINO_DIRECTORIES_DOWNLOADS=/opt/arduino/staging \
    ARDUINO_DIRECTORIES_USER=/data/arduino-user
RUN set -e; \
    for i in 1 2 3 4 5; do \
      curl -fsSL --retry 5 --retry-delay 3 https://raw.githubusercontent.com/arduino/arduino-cli/master/install.sh | BINDIR=/usr/local/bin sh && break; \
      echo "Reintento instalación arduino-cli ($i)"; sleep 5; \
    done; \
    arduino-cli version; \
    for i in 1 2 3 4 5; do arduino-cli core update-index && break; echo "Reintento update-index ($i)"; sleep 5; done; \
    for i in 1 2 3 4 5; do arduino-cli core install arduino:avr && break; echo "Reintento core install ($i)"; sleep 5; done; \
    arduino-cli core list | grep -q 'arduino:avr'; \
    rm -rf /opt/arduino/staging

# wasi-sdk: compila el código de la Pico y los ESP32 a WebAssembly para emularlos en el navegador.
# Solo se deja wasm32-wasip1-threads: las tareas de FreeRTOS son hilos (ahorra unos 200 MB).
ARG WASI_SDK_VERSION=25
ENV WASI_SDK=/opt/wasi-sdk
RUN set -e; \
    case "$(uname -m)" in aarch64|arm64) arch=arm64 ;; *) arch=x86_64 ;; esac; \
    url="https://github.com/WebAssembly/wasi-sdk/releases/download/wasi-sdk-${WASI_SDK_VERSION}/wasi-sdk-${WASI_SDK_VERSION}.0-${arch}-linux.tar.gz"; \
    for i in 1 2 3 4 5; do curl -fsSL --retry 5 --retry-delay 3 -o /tmp/wasi.tgz "$url" && break; echo "Reintento descarga wasi-sdk ($i)"; sleep 5; done; \
    mkdir -p $WASI_SDK; tar xzf /tmp/wasi.tgz -C $WASI_SDK --strip-components=1; rm /tmp/wasi.tgz; \
    cd $WASI_SDK/share/wasi-sysroot; \
    for t in wasm32-wasi wasm32-wasi-threads wasm32-wasip1 wasm32-wasip2; do rm -rf include/$t lib/$t share/$t; done; \
    rm -f $WASI_SDK/bin/clang-tidy $WASI_SDK/bin/clang-format $WASI_SDK/bin/clang-apply-replacements $WASI_SDK/bin/wasm-component-ld; \
    $WASI_SDK/bin/clang --version

# Claude Code para el chat. No trae ninguna cuenta: cada instalación conecta la suya desde la web.
RUN npm install -g @anthropic-ai/claude-code

WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
# librerías reales de Arduino para las placas WebAssembly (versión fija por commit; se descargan de GitHub)
RUN (node fwsim/tools/simlibs.mjs || echo "AVISO: sin librerías reales para Pico/ESP32 (no se pudo descargar de GitHub)") && npm run build && npm run build:fwsim && npm prune --omit=dev

ENV NODE_ENV=production PORT=8080 DATA_DIR=/data CLAUDE_CONFIG_DIR=/data/claude-config
EXPOSE 8080
HEALTHCHECK --interval=60s --timeout=5s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:8080/api/parts').then(r=>process.exit(r.ok||r.status===401?0:1)).catch(()=>process.exit(1))"
CMD ["sh", "-c", "mkdir -p /data/arduino-user /data/claude-config && exec node server.js"]
