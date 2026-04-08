#!/usr/bin/env bash
# ============================================================
#  ConfiaWorks V — Script de despliegue
#  Uso: bash /root/confiaworksv/deploy.sh
# ============================================================
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
FRONTEND_DIR="$ROOT_DIR/frontend"
BACKEND_DIR="$ROOT_DIR/backend"
WEB_ROOT="/var/www/confiaworksv"
SERVICE="confiaworksv-backend"
LOG="$ROOT_DIR/logs/deploy.log"

# Colores
GREEN='\033[0;32m'; YELLOW='\033[1;33m'; RED='\033[0;31m'; RESET='\033[0m'
ok()   { echo -e "${GREEN}✔ $*${RESET}"; }
warn() { echo -e "${YELLOW}⚠ $*${RESET}"; }
err()  { echo -e "${RED}✘ $*${RESET}" >&2; exit 1; }
step() { echo -e "\n${YELLOW}▶ $*${RESET}"; }

mkdir -p "$ROOT_DIR/logs"

{
echo "========================================"
echo " Deploy iniciado: $(date '+%Y-%m-%d %H:%M:%S')"
echo "========================================"

# ── 1. Dependencias del backend ─────────────────────────────
step "Instalando dependencias del backend..."
cd "$BACKEND_DIR"
npm install --omit=dev
ok "Dependencias backend listas"

# ── 2. Build del frontend ────────────────────────────────────
step "Instalando dependencias del frontend..."
cd "$FRONTEND_DIR"
npm install
ok "Dependencias frontend listas"

step "Construyendo frontend (Vite)..."
npm run build
ok "Build completado → $FRONTEND_DIR/dist"

# ── 3. Publicar frontend en web root ────────────────────────
step "Publicando frontend en $WEB_ROOT ..."
mkdir -p "$WEB_ROOT"
rsync -av --delete --exclude='descarga' "$FRONTEND_DIR/dist/" "$WEB_ROOT/"
ok "Frontend publicado"

# ── 3b. Copiar APK de descarga ──────────────────────────────
step "Publicando APK de descarga..."
mkdir -p "$WEB_ROOT/descarga"
if [ -f "$ROOT_DIR/android/output/confiaworks.apk" ]; then
  cp "$ROOT_DIR/android/output/confiaworks.apk" "$WEB_ROOT/descarga/"
  cp "$ROOT_DIR/android/output/descarga-page.html" "$WEB_ROOT/descarga/index.html" 2>/dev/null || true
  ok "APK publicado en /descarga"
else
  warn "No se encontró APK. Ejecuta: bash $ROOT_DIR/android/build-apk.sh"
fi

# ── 4. Recargar nginx ────────────────────────────────────────
step "Verificando y recargando nginx..."
nginx -t 2>&1 && systemctl reload nginx
ok "Nginx recargado"

# Forzar que browsers refresquen index.html limpiando ETag de nginx
step "Actualizando timestamp de index.html para invalidar cache del navegador..."
touch "$WEB_ROOT/index.html"
ok "Cache de index.html invalidada"

# ── 5. Reiniciar backend ─────────────────────────────────────
step "Reiniciando servicio $SERVICE ..."
systemctl restart "$SERVICE"
sleep 3

if systemctl is-active --quiet "$SERVICE"; then
  ok "Backend corriendo correctamente"
else
  err "El backend no se inició. Revisa: journalctl -u $SERVICE -n 30"
fi

# ── 6. Health check ──────────────────────────────────────────
step "Health check del API..."
for i in 1 2 3; do
  STATUS=$(node -e "
    const h = require('http');
    h.get('http://localhost:4600/api/health', r => {
      let b=''; r.on('data',d=>b+=d);
      r.on('end',()=>{ try{ const j=JSON.parse(b); process.stdout.write(j.ok?'OK':'FAIL'); }catch{process.stdout.write('FAIL');} process.exit(0); });
    }).on('error',()=>{ process.stdout.write('FAIL'); process.exit(0); });
  " 2>/dev/null)
  if [ "$STATUS" = "OK" ]; then
    ok "API responde correctamente"
    break
  fi
  warn "Intento $i/3 fallido, esperando..."
  sleep 2
done

echo ""
echo "========================================"
echo " ✅ Deploy finalizado: $(date '+%Y-%m-%d %H:%M:%S')"
echo "========================================"

} 2>&1 | tee -a "$LOG"
