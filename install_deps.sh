#!/usr/bin/env bash
# ==============================================================================
# PrintPulse Studio - Script de Instalação Automatizada de Dependências (Linux)
# Suporta Debian, Ubuntu, Linux Mint, Pop!_OS e Fedora
# ==============================================================================

set -e

echo "=== [PrintPulse Studio] Instalando dependências de sistema ==="

if command -v apt-get &> /dev/null; then
    echo ">> Detectada distribuição baseada em Debian/Ubuntu (APT)"
    sudo apt-get update
    sudo apt-get install -y \
        build-essential \
        curl \
        wget \
        pkg-config \
        libglib2.0-dev \
        libgtk-3-dev \
        libwebkit2gtk-4.1-dev \
        libayatana-appindicator3-dev \
        librsvg2-dev \
        ffmpeg \
        android-tools-adb \
        v4l-utils

elif command -v dnf &> /dev/null; then
    echo ">> Detectada distribuição baseada em Fedora (DNF)"
    sudo dnf check-update || true
    sudo dnf install -y \
        gcc \
        gcc-c++ \
        pkgconf-pkg-config \
        webkit2gtk4.1-devel \
        gtk3-devel \
        libappindicator-gtk3-devel \
        librsvg2-devel \
        ffmpeg \
        android-tools \
        v4l-utils
else
    echo "Distro não suportada diretamente pelo script. Por favor instale manualmente:"
    echo "  - FFmpeg"
    echo "  - ADB (Android platform-tools)"
    echo "  - WebKit2GTK 4.1 dev libraries"
    echo "  - v4l-utils"
fi

# Verificar Rust
if ! command -v rustc &> /dev/null; then
    echo ">> Rust não encontrado. Instalando rustup..."
    curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh -s -- -y
    source "$HOME/.cargo/env"
fi

echo ">> Verificando versões instaladas:"
ffmpeg -version | head -n 1
adb --version | head -n 1
rustc --version
cargo --version

echo ""
echo "=== Sucesso! Todas as dependências do PrintPulse Studio estão instaladas! ==="
echo "Para compilar o aplicativo desktop:"
echo "  npm install"
echo "  cargo tauri dev"
