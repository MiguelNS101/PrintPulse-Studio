@echo off
setlocal
cd /d "%~dp0"
title PrintPulse Studio - Instalador de Dependencias (Windows)

echo ==============================================================================
echo        PrintPulse Studio - Instalador de Dependencias (Windows)
echo ==============================================================================
echo.

REM Verifica se o PowerShell esta disponivel no Windows
where powershell >nul 2>&1
if not errorlevel 1 (
    echo Iniciando instalador via PowerShell com protecao contra fechamento...
    echo.
    powershell.exe -NoExit -ExecutionPolicy Bypass -File "%~dp0install_deps.ps1"
    goto FINAL_PAUSE
)

REM --- Fallback caso o PowerShell nao esteja disponivel ---
echo [1/3] Verificando Winget...
where winget >nul 2>&1
if errorlevel 1 goto CHECK_CHOCO

echo [OK] Winget detectado. Instalando ferramentas...
echo.
echo -> Instalando FFmpeg...
call winget install --id Gyan.FFmpeg -e --accept-package-agreements --accept-source-agreements
echo.
echo -> Instalando Android Platform Tools (ADB)...
call winget install --id Google.PlatformTools -e --accept-package-agreements --accept-source-agreements
echo.
echo -> Instalando Rustup...
call winget install --id Rustlang.Rustup -e --accept-package-agreements --accept-source-agreements
goto SUCESSO

:CHECK_CHOCO
where choco >nul 2>&1
if errorlevel 1 goto SEM_GERENCIADOR

echo [OK] Chocolatey detectado. Instalando ferramentas...
call choco install ffmpeg adb rust -y
goto SUCESSO

:SEM_GERENCIADOR
echo [ERRO] Nem 'winget' nem 'choco' foram encontrados no seu computador.
echo Por favor, instale manualmente:
echo   1. FFmpeg: https://www.gyan.dev/ffmpeg/builds/
echo   2. Android ADB: https://developer.android.com/tools/releases/platform-tools
echo   3. Rust: https://rustup.rs/
goto FINAL_PAUSE

:SUCESSO
echo.
echo ==============================================================================
echo Instalacao concluida com sucesso!
echo Reinicie o terminal para carregar as novas variaveis de ambiente PATH.
echo ==============================================================================

:FINAL_PAUSE
echo.
echo ==============================================================================
echo Pressione qualquer tecla para encerrar...
echo ==============================================================================
pause >nul
