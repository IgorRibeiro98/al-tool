#!/usr/bin/env bash
# ---------------------------------------------------------------------------
# Build do app desktop AL-Tool para o SO ATUAL (Linux ou macOS).
#
# Gera, em ordem:
#   1. Frontend (Vite)          -> apps/client/dist
#   2. Sidecar Python (PyInstaller) -> packaging/dist/altool-sidecar
#   3. Shell Electron (tsc)     -> apps/desktop/dist/main.js
#   4. Instalador (electron-builder) -> apps/desktop/dist/*.deb (Linux) / *.dmg (macOS)
#
# IMPORTANTE: o PyInstaller NÃO faz cross-compile. Este script produz um
# instalador para o SO em que ele roda. Para Windows, use scripts/build-desktop.ps1
# numa máquina Windows.
#
# Uso:
#   ./scripts/build-desktop.sh                 # build completo
#   ./scripts/build-desktop.sh --skip-deps     # não reinstala deps do backend
#   ./scripts/build-desktop.sh --skip-sidecar  # reaproveita o sidecar já buildado
#   ./scripts/build-desktop.sh --clean         # limpa artefatos antes de buildar
# ---------------------------------------------------------------------------
set -euo pipefail

# --- localização e navegação -----------------------------------------------
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"
cd "$ROOT"

# --- flags ------------------------------------------------------------------
SKIP_DEPS=0
SKIP_SIDECAR=0
CLEAN=0
for arg in "$@"; do
    case "$arg" in
        --skip-deps) SKIP_DEPS=1 ;;
        --skip-sidecar) SKIP_SIDECAR=1 ;;
        --clean) CLEAN=1 ;;
        -h|--help)
            grep '^#' "$0" | sed 's/^# \{0,1\}//' | head -n 24
            exit 0
            ;;
        *) echo "Flag desconhecida: $arg (use --help)"; exit 2 ;;
    esac
done

# --- helpers de log ---------------------------------------------------------
if [ -t 1 ]; then BOLD=$'\033[1m'; GREEN=$'\033[32m'; RED=$'\033[31m'; DIM=$'\033[2m'; RST=$'\033[0m'; else BOLD=""; GREEN=""; RED=""; DIM=""; RST=""; fi
step() { echo "${BOLD}${GREEN}==>${RST} ${BOLD}$1${RST}"; }
info() { echo "${DIM}    $1${RST}"; }
fail() { echo "${RED}ERRO:${RST} $1" >&2; exit 1; }

# --- detecção de SO ---------------------------------------------------------
OS="$(uname -s)"
case "$OS" in
    Linux) TARGET_DESC="Linux (.deb)" ;;
    Darwin) TARGET_DESC="macOS (.dmg)" ;;
    *) fail "SO não suportado por este script: $OS. Para Windows use scripts/build-desktop.ps1" ;;
esac

# --- pré-requisitos ---------------------------------------------------------
command -v node >/dev/null 2>&1 || fail "node não encontrado no PATH."
command -v npm  >/dev/null 2>&1 || fail "npm não encontrado no PATH."
PYTHON_BIN="${PYTHON_BIN:-python3}"
command -v "$PYTHON_BIN" >/dev/null 2>&1 || fail "$PYTHON_BIN não encontrado no PATH (defina PYTHON_BIN=...)."

VENV_DIR="$ROOT/backend/.venv"
VENV_PY="$VENV_DIR/bin/python"

echo "${BOLD}AL-Tool — build desktop para $TARGET_DESC${RST}"
info "raiz do projeto: $ROOT"
echo

# --- 0. limpeza opcional ----------------------------------------------------
if [ "$CLEAN" -eq 1 ]; then
    step "Limpando artefatos anteriores"
    rm -rf apps/client/dist apps/desktop/dist packaging/dist packaging/build
    info "removidos: apps/client/dist, apps/desktop/dist, packaging/dist, packaging/build"
fi

# --- 1. dependências JS -----------------------------------------------------
if [ "$SKIP_DEPS" -eq 0 ]; then
    step "Instalando dependências JS (npm workspaces)"
    npm install
else
    info "--skip-deps: pulando npm install"
fi

# --- 2. venv + dependências Python -----------------------------------------
if [ "$SKIP_SIDECAR" -eq 0 ]; then
    if [ ! -x "$VENV_PY" ]; then
        step "Criando virtualenv do backend"
        "$PYTHON_BIN" -m venv "$VENV_DIR"
    fi
    if [ "$SKIP_DEPS" -eq 0 ]; then
        step "Instalando backend + PyInstaller na venv"
        "$VENV_PY" -m pip install --upgrade pip >/dev/null
        "$VENV_PY" -m pip install -e "$ROOT/backend[dev]" pyinstaller -c "$ROOT/backend/constraints.txt"
    else
        info "--skip-deps: pulando pip install"
    fi
fi

# --- 3. frontend ------------------------------------------------------------
step "Buildando frontend (Vite)"
npm run client:build

# --- 4. sidecar Python ------------------------------------------------------
if [ "$SKIP_SIDECAR" -eq 0 ]; then
    step "Empacotando sidecar Python (PyInstaller)"
    "$VENV_PY" -m PyInstaller --noconfirm \
        --distpath "$ROOT/packaging/dist" \
        --workpath "$ROOT/packaging/build" \
        "$ROOT/packaging/altool-sidecar.spec"
    SIDECAR_BIN="$ROOT/packaging/dist/altool-sidecar/altool-sidecar"
    [ -x "$SIDECAR_BIN" ] || fail "sidecar não gerado em $SIDECAR_BIN"
    info "sidecar OK: $SIDECAR_BIN"
else
    [ -d "$ROOT/packaging/dist/altool-sidecar" ] || fail "--skip-sidecar, mas packaging/dist/altool-sidecar não existe. Rode uma vez sem a flag."
    info "--skip-sidecar: reaproveitando packaging/dist/altool-sidecar"
fi

# --- 5. shell Electron (tsc) ------------------------------------------------
step "Compilando shell Electron (tsc)"
npm --workspace=apps/desktop run build

# --- 6. instalador ----------------------------------------------------------
step "Gerando instalador (electron-builder)"
npm --workspace=apps/desktop run dist

# --- resumo -----------------------------------------------------------------
echo
step "Build concluído — artefatos em apps/desktop/dist:"
ls -lh apps/desktop/dist 2>/dev/null | grep -E '\.(deb|dmg|AppImage|rpm|zip)$' || info "(verifique apps/desktop/dist)"
