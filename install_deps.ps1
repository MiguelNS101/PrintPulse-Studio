# ==============================================================================
# PrintPulse Studio - Script de Instalação Automatizada (PowerShell)
# Compatível com Windows 10 e Windows 11
# ==============================================================================

$Host.UI.RawUI.WindowTitle = "PrintPulse Studio - Instalador de Dependências"

Write-Host "==============================================================================" -ForegroundColor Cyan
Write-Host "       PrintPulse Studio - Instalador de Dependências (Windows)" -ForegroundColor Cyan
Write-Host "==============================================================================" -ForegroundColor Cyan
Write-Host ""

# 1. Verificar privilégios de Administrador
$isAdmin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
if (-not $isAdmin) {
    Write-Host "[AVISO] Você não está executando como Administrador." -ForegroundColor Yellow
    Write-Host "Instalações de ferramentas de sistema podem exigir privilégios elevados." -ForegroundColor Yellow
    Write-Host ""
}

# Função auxiliar para testar comandos
function Test-CommandAvailable ($cmd) {
    return [bool](Get-Command $cmd -ErrorAction SilentlyContinue)
}

# 2. Verificar se Winget está presente
if (Test-CommandAvailable "winget") {
    Write-Host "[OK] Gerenciador de Pacotes 'winget' detectado!" -ForegroundColor Green
    Write-Host ""

    # Instalação do FFmpeg
    Write-Host "[1/3] Verificando / Instalando FFmpeg..." -ForegroundColor Cyan
    if (Test-CommandAvailable "ffmpeg") {
        Write-Host "  -> FFmpeg já está instalado e disponível no PATH." -ForegroundColor Green
    } else {
        try {
            winget install --id Gyan.FFmpeg -e --accept-package-agreements --accept-source-agreements
        } catch {
            Write-Host "  -> Erro ao executar winget para FFmpeg: $_" -ForegroundColor Red
        }
    }

    Write-Host ""
    # Instalação do Android Platform-Tools (ADB)
    Write-Host "[2/3] Verificando / Instalando Android Platform Tools (ADB)..." -ForegroundColor Cyan
    if (Test-CommandAvailable "adb") {
        Write-Host "  -> ADB já está instalado e disponível no PATH." -ForegroundColor Green
    } else {
        try {
            winget install --id Google.PlatformTools -e --accept-package-agreements --accept-source-agreements
        } catch {
            Write-Host "  -> Erro ao executar winget para ADB: $_" -ForegroundColor Red
        }
    }

    Write-Host ""
    # Instalação do Rustup
    Write-Host "[3/3] Verificando compilador Rust (rustc / cargo)..." -ForegroundColor Cyan
    if (Test-CommandAvailable "rustc") {
        Write-Host "  -> Rust já está instalado e disponível no PATH." -ForegroundColor Green
    } else {
        try {
            Write-Host "  -> Instalando Rustup..." -ForegroundColor Yellow
            winget install --id Rustlang.Rustup -e --accept-package-agreements --accept-source-agreements
        } catch {
            Write-Host "  -> Erro ao executar winget para Rustup: $_" -ForegroundColor Red
        }
    }
}
elseif (Test-CommandAvailable "choco") {
    Write-Host "[OK] Gerenciador Chocolatey detectado!" -ForegroundColor Green
    choco install ffmpeg adb rust -y
}
else {
    Write-Host "[ERRO] Nem 'winget' nem 'choco' foram encontrados no seu sistema." -ForegroundColor Red
    Write-Host "O Windows 10/11 geralmente inclui o 'winget' (App Installer da Microsoft Store)." -ForegroundColor Yellow
    Write-Host ""
    Write-Host "Para instalar manualmente as ferramentas:" -ForegroundColor White
    Write-Host "  1. FFmpeg: https://www.gyan.dev/ffmpeg/builds/ (baixe essentials e adicione a pasta bin ao PATH)"
    Write-Host "  2. Android ADB: https://developer.android.com/tools/releases/platform-tools"
    Write-Host "  3. Rust: https://rustup.rs/ (baixe rustup-init.exe)"
}

Write-Host ""
Write-Host "==============================================================================" -ForegroundColor Cyan
Write-Host "                      STATUS FINAL DAS FERRAMENTAS" -ForegroundColor Cyan
Write-Host "==============================================================================" -ForegroundColor Cyan

# Recarrega variável PATH do sistema nesta sessão
$env:Path = [System.Environment]::GetEnvironmentVariable("Path","Machine") + ";" + [System.Environment]::GetEnvironmentVariable("Path","User")

if (Test-CommandAvailable "ffmpeg") {
    Write-Host "  [OK] FFmpeg: Detectado com sucesso!" -ForegroundColor Green
} else {
    Write-Host "  [?] FFmpeg: Se acabou de instalar, reinicie o terminal para atualizar o PATH." -ForegroundColor Yellow
}

if (Test-CommandAvailable "adb") {
    Write-Host "  [OK] ADB: Detectado com sucesso!" -ForegroundColor Green
} else {
    Write-Host "  [?] ADB: Se acabou de instalar, reinicie o terminal para atualizar o PATH." -ForegroundColor Yellow
}

if (Test-CommandAvailable "rustc") {
    Write-Host "  [OK] Rust: Detectado com sucesso!" -ForegroundColor Green
} else {
    Write-Host "  [?] Rust: Se acabou de instalar, reinicie o terminal para atualizar o PATH." -ForegroundColor Yellow
}

Write-Host ""
Write-Host "==============================================================================" -ForegroundColor Cyan
Write-Host "Instalação concluída!" -ForegroundColor Green
Write-Host "Abra um novo terminal na pasta do projeto e execute:" -ForegroundColor White
Write-Host "   npm install" -ForegroundColor Yellow
Write-Host "   npm run dev" -ForegroundColor Yellow
Write-Host "==============================================================================" -ForegroundColor Cyan
Write-Host ""
Read-Host "Pressione ENTER para fechar esta janela"
