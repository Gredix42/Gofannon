# Gofannon — instalador para Windows (Docker Desktop).
# Uso: clic derecho en este archivo → «Ejecutar con PowerShell»
#      o en una ventana de PowerShell dentro de esta carpeta:  powershell -ExecutionPolicy Bypass -File install.ps1
# Se puede volver a ejecutar: no toca tu .env ni tus datos, solo reconstruye y arranca.
$ErrorActionPreference = 'Stop'
Set-Location -Path $PSScriptRoot

function Fail($msg) { Write-Host ""; Write-Host "X $msg" -ForegroundColor Red; Read-Host "Pulsa Enter para cerrar"; exit 1 }

Write-Host "== Gofannon — instalación ==" -ForegroundColor Cyan

# 1. Docker
if (-not (Get-Command docker -ErrorAction SilentlyContinue)) { Fail "No encuentro Docker. Instala Docker Desktop (ver Guia-de-instalacion.pdf) y vuelve a ejecutar este script." }
docker info *> $null
if ($LASTEXITCODE -ne 0) { Fail "Docker Desktop no está arrancado. Ábrelo, espera a que diga «Engine running» y vuelve a ejecutar." }
docker compose version *> $null
if ($LASTEXITCODE -ne 0) { Fail "Falta Docker Compose. Actualiza Docker Desktop." }
Write-Host "OK Docker listo" -ForegroundColor Green

# 2. Archivo .env (solo la primera vez)
if (-not (Test-Path .env)) {
  $chars = [char[]]'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789'
  $pass = -join (1..16 | ForEach-Object { $chars | Get-Random })
  $env_ = Get-Content .env.example
  $env_ = $env_ -replace '^APP_PASS=.*', "APP_PASS=$pass"
  if ($env:WEB_PORT) { $env_ = $env_ -replace '^WEB_PORT=.*', "WEB_PORT=$($env:WEB_PORT)" }
  # UTF-8 sin BOM y saltos de línea Unix: Docker lee el .env tal cual
  [System.IO.File]::WriteAllText((Join-Path $PSScriptRoot '.env'), (($env_ -join "`n") + "`n"), (New-Object System.Text.UTF8Encoding $false))
  Write-Host "OK Creado .env con una contraseña nueva" -ForegroundColor Green
} else {
  Write-Host "OK Uso tu .env actual" -ForegroundColor Green
}
$cfg = @{}
Get-Content .env | Where-Object { $_ -match '^\s*([A-Z_]+)=(.*)$' } | ForEach-Object { $cfg[$Matches[1]] = $Matches[2].Trim() }
$port = if ($cfg.WEB_PORT) { $cfg.WEB_PORT } else { '8090' }

# 3. ¿Puerto libre?
$ours = docker ps --format '{{.Names}}' | Select-String -Pattern '^gofannon$' -Quiet
if (-not $ours -and (Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction SilentlyContinue)) {
  Fail "El puerto $port ya lo usa otro programa. Cambia WEB_PORT en el archivo .env y vuelve a ejecutar."
}

New-Item -ItemType Directory -Force -Path data | Out-Null

# 4. Construir y arrancar
Write-Host ""
Write-Host "Construyendo la imagen. La primera vez tarda entre 5 y 20 minutos"
Write-Host "(descarga Arduino, el compilador para Pico/ESP32 y Claude Code)..."
Write-Host ""
docker compose up -d --build
if ($LASTEXITCODE -ne 0) { Fail "La construcción falló. Mira el mensaje de arriba y el apartado «Problemas frecuentes» de Guia-de-instalacion.pdf." }

# 5. Esperar a que responda
Write-Host -NoNewline "Esperando a que arranque"
for ($i = 0; $i -lt 90; $i++) {
  try { Invoke-WebRequest -Uri "http://localhost:$port/" -UseBasicParsing -TimeoutSec 2 | Out-Null; break }
  catch { if ($_.Exception.Response) { break } }
  Write-Host -NoNewline "."; Start-Sleep -Seconds 2
}
Write-Host ""

Write-Host ""
Write-Host "==============================================" -ForegroundColor Cyan
Write-Host " OK Gofannon está en marcha" -ForegroundColor Green
Write-Host ""
Write-Host "   Abre en el navegador:  http://localhost:$port"
if ($cfg.APP_PASS) {
  Write-Host ""
  Write-Host "   Usuario:     $($cfg.APP_USER)"
  Write-Host "   Contraseña:  $($cfg.APP_PASS)"
  Write-Host "   (están en el archivo .env; puedes cambiarlas ahí)"
}
Write-Host ""
Write-Host " Para usar el chat con Claude: pestaña «Claude» -> «Conectar mi cuenta»."
Write-Host " Guías: Guia-de-instalacion.pdf y Guia-de-uso.pdf"
Write-Host "==============================================" -ForegroundColor Cyan
Start-Process "http://localhost:$port"
Read-Host "Pulsa Enter para cerrar"
