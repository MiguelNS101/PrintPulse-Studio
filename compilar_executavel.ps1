# ==============================================================================
# PrintPulse Studio - Compilador de Executável (.exe) via PowerShell
# Execução com janela protegida que nunca fecha sozinha
# ==============================================================================

$Host.UI.RawUI.WindowTitle = "PrintPulse Studio - Gerador de Executável (.exe)"

Write-Host "==============================================================================" -ForegroundColor Cyan
Write-Host "       PrintPulse Studio - Gerador de Executável Nativo Windows (.exe)" -ForegroundColor Cyan
Write-Host "==============================================================================" -ForegroundColor Cyan
Write-Host ""

# 1. Atualizar e carregar as variáveis de ambiente (incluindo .cargo/bin)
$cargoBin = Join-Path $env:USERPROFILE ".cargo\bin"
$env:Path = [System.Environment]::GetEnvironmentVariable("Path","Machine") + ";" + [System.Environment]::GetEnvironmentVariable("Path","User") + ";$cargoBin"

# 2. Instalar dependências se node_modules não existir
if (-not (Test-Path "node_modules")) {
    Write-Host "[1/3] Instalando dependências (npm install)..." -ForegroundColor Cyan
    npm install --legacy-peer-deps
    if ($LASTEXITCODE -ne 0) {
        Write-Host "[ERRO] Falha no 'npm install'." -ForegroundColor Red
        Write-Host "Pressione qualquer tecla para sair..." -ForegroundColor Yellow
        Read-Host
        exit 1
    }
} else {
    Write-Host "[1/3] Dependências já instaladas em 'node_modules'." -ForegroundColor Green
}

# 3. Build do Frontend com Vite
Write-Host "`n[2/3] Compilando frontend React (Vite)..." -ForegroundColor Cyan
if (Test-Path "node_modules\vite\bin\vite.js") {
    node "node_modules\vite\bin\vite.js" build
} else {
    npm run build
}

if (-not (Test-Path "dist\index.html")) {
    Write-Host "[ERRO] Falha na compilação do frontend: 'dist\index.html' não foi gerado." -ForegroundColor Red
    Write-Host "Pressione qualquer tecla para sair..." -ForegroundColor Yellow
    Read-Host
    exit 1
}
Write-Host "  -> Frontend compilado com sucesso na pasta 'dist\'!" -ForegroundColor Green

# 3.1 Garantir existência de icon.ico para o tauri-build no Windows
if (-not (Test-Path "src-tauri\icons\icon.ico")) {
    Write-Host "  -> Gerando arquivo icon.ico para o compilador do Windows..." -ForegroundColor Yellow
    node create_icons.mjs
}

# 4. Verificar se o compilador Rust está presente
Write-Host "`n[3/3] Compilando executável nativo em Rust..." -ForegroundColor Cyan

$hasCargo = [bool](Get-Command cargo -ErrorAction SilentlyContinue)
if (-not $hasCargo -and (Test-Path "$cargoBin\cargo.exe")) {
    $hasCargo = $true
}

if (-not $hasCargo) {
    Write-Host "[ERRO] Compilador Rust ('cargo') não foi encontrado no sistema!" -ForegroundColor Red
    Write-Host "Para compilar o .exe, você precisa ter o compilador Rust instalado." -ForegroundColor Yellow
    Write-Host "Execute o script 'install_deps.bat' deste projeto ou baixe o instalador em: https://rustup.rs/" -ForegroundColor Yellow
    Write-Host ""
    Write-Host "Após instalar o Rustup, feche esta janela e execute este script novamente." -ForegroundColor Cyan
    Read-Host "Pressione ENTER para fechar"
    exit 1
}

# 5. Compilar com Cargo Release direto no diretório src-tauri
Write-Host "Iniciando compilação otimizada do executável via Cargo..." -ForegroundColor Yellow
Push-Location "src-tauri"
cargo build --release
$cargoExitCode = $LASTEXITCODE
Pop-Location

if ($cargoExitCode -ne 0) {
    Write-Host "`n[ERRO] Ocorreu um erro durante a compilação do código Rust." -ForegroundColor Red
    Write-Host "Verifique os logs exibidos acima para identificar a causa." -ForegroundColor Yellow
    Read-Host "Pressione ENTER para fechar"
    exit 1
}

# 6. Sucesso! Localizar e abrir o .exe
$exePath = "src-tauri\target\release\printpulse-studio.exe"
if (Test-Path $exePath) {
    Write-Host "`n==============================================================================" -ForegroundColor Green
    Write-Host "                  COMPILAÇÃO CONCLUÍDA COM SUCESSO!" -ForegroundColor Green
    Write-Host "==============================================================================" -ForegroundColor Green
    Write-Host "O seu executável nativo do Windows foi gerado com sucesso em:" -ForegroundColor White
    Write-Host "   $exePath" -ForegroundColor Cyan
    Write-Host ""
    Write-Host "Abrindo a pasta do executável no Windows Explorer..." -ForegroundColor Green
    explorer.exe "src-tauri\target\release"
} else {
    Write-Host "`n[AVISO] Compilação finalizada, verifique a pasta 'src-tauri\target\release\'." -ForegroundColor Yellow
    explorer.exe "src-tauri\target\release"
}

Write-Host ""
Read-Host "Pressione ENTER para fechar esta janela"
