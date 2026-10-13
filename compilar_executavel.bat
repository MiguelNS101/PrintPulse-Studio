@echo off
setlocal
cd /d "%~dp0"
title PrintPulse Studio - Compilador de Executavel (.exe)

echo ==============================================================================
echo       PrintPulse Studio - Gerador de Executavel Nativo Windows (.exe)
echo ==============================================================================
echo.
echo Iniciando compilador com janela protegida contra fechamento...
echo.

REM Executa via PowerShell com -NoExit para garantir que a janela nunca feche sozinha
powershell.exe -NoExit -ExecutionPolicy Bypass -File "%~dp0compilar_executavel.ps1"

if %errorlevel% neq 0 (
    echo.
    echo [AVISO] O processo encerrou com codigo de erro %errorlevel%.
)

echo.
echo Pressione qualquer tecla para fechar esta janela...
pause >nul
