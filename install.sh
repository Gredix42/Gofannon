#!/bin/sh
# Gofannon — instalador para Linux, macOS y NAS con Docker.
# Uso:   sh install.sh                 (puerto 8090)
#        WEB_PORT=9000 sh install.sh   (otro puerto)
# Se puede volver a ejecutar: no toca tu .env ni tus datos, solo reconstruye y arranca.
set -e
cd "$(dirname "$0")"

say()  { printf '%s\n' "$*"; }
fail() { printf '\n✗ %s\n' "$*" >&2; exit 1; }

say "== Gofannon — instalación =="

# 1. Docker
command -v docker >/dev/null 2>&1 || fail "No encuentro Docker. Instálalo primero (ver Guia-de-instalacion.pdf) y vuelve a ejecutar este script."
if ! docker info >/dev/null 2>&1; then
  fail "Docker está instalado pero no responde. ¿Está arrancado? En Linux/NAS prueba con: sudo sh install.sh"
fi
if docker compose version >/dev/null 2>&1; then
  COMPOSE="docker compose"
elif command -v docker-compose >/dev/null 2>&1; then
  COMPOSE="docker-compose"
else
  fail "Falta Docker Compose. Actualiza Docker o instala el plugin «docker compose»."
fi
say "✓ Docker listo ($COMPOSE)"

# 2. Archivo de ajustes .env (solo la primera vez)
if [ ! -f .env ]; then
  cp .env.example .env
  PASS=$( (LC_ALL=C tr -dc 'A-Za-z0-9' </dev/urandom 2>/dev/null || true) | head -c 16)
  [ -n "$PASS" ] || PASS=$(date +%s | sha256sum 2>/dev/null | head -c 16)
  # sed portable (GNU y BSD/macOS)
  sed "s/^APP_PASS=.*/APP_PASS=$PASS/" .env > .env.tmp && mv .env.tmp .env
  if [ -n "$WEB_PORT" ]; then sed "s/^WEB_PORT=.*/WEB_PORT=$WEB_PORT/" .env > .env.tmp && mv .env.tmp .env; fi
  chmod 600 .env 2>/dev/null || true
  say "✓ Creado .env con una contraseña nueva"
else
  say "✓ Uso tu .env actual"
fi
PORT=$(sed -n 's/^WEB_PORT=//p' .env | tr -d ' \r'); PORT=${PORT:-8090}
USER_=$(sed -n 's/^APP_USER=//p' .env | tr -d '\r')
PASS_=$(sed -n 's/^APP_PASS=//p' .env | tr -d '\r')

# 3. ¿Puerto libre? (si el contenedor ya es nuestro, da igual)
if ! docker ps --format '{{.Names}}' 2>/dev/null | grep -qx gofannon; then
  if (command -v ss >/dev/null 2>&1 && ss -ltn 2>/dev/null | grep -q "[:.]$PORT ") || \
     (command -v lsof >/dev/null 2>&1 && lsof -iTCP:"$PORT" -sTCP:LISTEN >/dev/null 2>&1); then
    fail "El puerto $PORT ya lo usa otro programa. Cambia WEB_PORT en el archivo .env y vuelve a ejecutar."
  fi
fi

mkdir -p data

# 4. Construir y arrancar
say ""
say "Construyendo la imagen. La primera vez tarda entre 5 y 20 minutos"
say "(descarga Arduino, el compilador para Pico/ESP32 y Claude Code)…"
say ""
$COMPOSE up -d --build

# 5. Esperar a que responda
say ""
printf 'Esperando a que arranque'
i=0
command -v curl >/dev/null 2>&1 || i=80
until curl -s -o /dev/null "http://localhost:$PORT/" 2>/dev/null; do
  i=$((i + 1)); [ $i -gt 90 ] && break
  printf '.'; sleep 2
done
say ""

IP=$( (hostname -I 2>/dev/null || ipconfig getifaddr en0 2>/dev/null || true) | awk '{print $1}')
say ""
say "=============================================="
say " ✓ Gofannon está en marcha"
say ""
say "   En este equipo:      http://localhost:$PORT"
[ -n "$IP" ] && say "   Desde otro equipo:   http://$IP:$PORT"
if [ -n "$PASS_" ]; then
  say ""
  say "   Usuario:     $USER_"
  say "   Contraseña:  $PASS_"
  say "   (están en el archivo .env; puedes cambiarlas ahí)"
fi
say ""
say " Para usar el chat con Claude: pestaña «Claude» → «Conectar mi cuenta»."
say " Guías: Guia-de-instalacion.pdf y Guia-de-uso.pdf"
say "=============================================="
