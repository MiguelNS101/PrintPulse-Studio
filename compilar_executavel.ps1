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

# 3.2 Garantir que os arquivos do ADB estejam em src-tauri\embedded_adb para embutir direto dentro do .EXE único
$embedAdbDir = "src-tauri\embedded_adb"
if (-not (Test-Path "$embedAdbDir\adb.exe")) {
    Write-Host "  -> Baixando Android Platform-Tools oficial (adb.exe + DLLs) para embutir dentro do .EXE..." -ForegroundColor Cyan
    try {
        New-Item -ItemType Directory -Path $embedAdbDir -Force | Out-Null
        $adbZip = Join-Path $env:TEMP "platform-tools-latest-windows.zip"
        $adbExtract = Join-Path $env:TEMP "printpulse-adb-extract"
        Invoke-WebRequest -Uri "https://dl.google.com/android/repository/platform-tools-latest-windows.zip" -OutFile $adbZip -UseBasicParsing
        Expand-Archive -Path $adbZip -DestinationPath $adbExtract -Force
        $ptDir = Join-Path $adbExtract "platform-tools"
        Copy-Item -Path (Join-Path $ptDir "adb.exe") -Destination (Join-Path $embedAdbDir "adb.exe") -Force
        Copy-Item -Path (Join-Path $ptDir "AdbWinApi.dll") -Destination (Join-Path $embedAdbDir "AdbWinApi.dll") -Force
        Copy-Item -Path (Join-Path $ptDir "AdbWinUsbApi.dll") -Destination (Join-Path $embedAdbDir "AdbWinUsbApi.dll") -Force
        Write-Host "  -> Binários do ADB embutidos com sucesso para compilação de .EXE único!" -ForegroundColor Green
    } catch {
        Write-Host "  -> [INFO] Não foi possível pré-baixar o ADB agora (o .EXE baixará automaticamente na 1ª execução)." -ForegroundColor Yellow
    }
}

# 4. Verificar se o compilador Rust está presente
Write-Host "`n[3/3] Preparando ambiente C++ / Windows SDK e compilando executável Rust..." -ForegroundColor Cyan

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

# 4.1 Carregar automaticamente o ambiente do Visual Studio C++ (vcvars64.bat) se disponível
$vcvarsCandidates = @(
    "C:\Program Files (x86)\Microsoft Visual Studio\2022\BuildTools\VC\Auxiliary\Build\vcvars64.bat",
    "C:\Program Files\Microsoft Visual Studio\2022\BuildTools\VC\Auxiliary\Build\vcvars64.bat",
    "C:\Program Files\Microsoft Visual Studio\2022\Community\VC\Auxiliary\Build\vcvars64.bat",
    "C:\Program Files\Microsoft Visual Studio\2022\Professional\VC\Auxiliary\Build\vcvars64.bat",
    "C:\Program Files\Microsoft Visual Studio\2022\Enterprise\VC\Auxiliary\Build\vcvars64.bat",
    "C:\Program Files (x86)\Microsoft Visual Studio\2019\BuildTools\VC\Auxiliary\Build\vcvars64.bat",
    "C:\Program Files (x86)\Microsoft Visual Studio\2019\Community\VC\Auxiliary\Build\vcvars64.bat"
)

$vswherePath = "${env:ProgramFiles(x86)}\Microsoft Visual Studio\Installer\vswhere.exe"
if (Test-Path $vswherePath) {
    $vsInstallDir = & $vswherePath -latest -products * -requires Microsoft.VisualStudio.Component.VC.Tools.x86.x64 -property installationPath 2>$null
    if ($vsInstallDir) {
        $detectedVcvars = Join-Path $vsInstallDir "VC\Auxiliary\Build\vcvars64.bat"
        $vcvarsCandidates = @($detectedVcvars) + $vcvarsCandidates
    }
}

foreach ($vcvars in $vcvarsCandidates) {
    if ($vcvars -and (Test-Path $vcvars)) {
        Write-Host "  -> Carregando variáveis de compilação do Visual Studio ($vcvars)..." -ForegroundColor DarkCyan
        $envVars = cmd.exe /c "`"$vcvars`" >nul 2>&1 && set"
        foreach ($line in $envVars) {
            if ($line -match "^([^=]+)=(.*)$") {
                [System.Environment]::SetEnvironmentVariable($matches[1], $matches[2], "Process")
            }
        }
        break
    }
}

# 4.2 Localizar explicitamente o RC.EXE (Windows SDK Resource Compiler) para evitar erro no tauri-winres
if (-not (Get-Command rc.exe -ErrorAction SilentlyContinue)) {
    $kitRoots = @(
        "C:\Program Files (x86)\Windows Kits\10",
        "C:\Program Files\Windows Kits\10",
        "D:\Windows Kits\10",
        "D:\Program Files (x86)\Windows Kits\10",
        "C:\Program Files (x86)\Windows Kits\8.1"
    )
    foreach ($root in $kitRoots) {
        $binPath = Join-Path $root "bin"
        if (Test-Path $binPath) {
            $foundRc = Get-ChildItem -Path $binPath -Filter "rc.exe" -Recurse -ErrorAction SilentlyContinue |
                Where-Object { $_.FullName -match "\\x64\\rc\.exe$" -or $_.FullName -match "\\x86\\rc\.exe$" } |
                Sort-Object FullName -Descending |
                Select-Object -First 1

            if ($foundRc) {
                $rcDir = $foundRc.DirectoryName
                $env:Path = "$rcDir;$env:Path"
                $env:RC = $foundRc.FullName
                $env:RC_x86_64_pc_windows_msvc = $foundRc.FullName
                Write-Host "  -> Windows SDK Resource Compiler (rc.exe) configurado: $($foundRc.FullName)" -ForegroundColor Green

                $incPath = Join-Path $root "Include"
                if (Test-Path $incPath) {
                    $latestInc = Get-ChildItem -Path $incPath -Directory -ErrorAction SilentlyContinue |
                        Sort-Object Name -Descending |
                        Select-Object -First 1
                    if ($latestInc) {
                        $um = Join-Path $latestInc.FullName "um"
                        $shared = Join-Path $latestInc.FullName "shared"
                        $ucrt = Join-Path $latestInc.FullName "ucrt"
                        $winrt = Join-Path $latestInc.FullName "winrt"
                        $env:INCLUDE = "$um;$shared;$ucrt;$winrt;$env:INCLUDE"
                    }
                }
                break
            }
        }
    }
}

if (-not (Get-Command rc.exe -ErrorAction SilentlyContinue) -and -not $env:RC) {
    Write-Host "  -> [INFO] Windows SDK rc.exe não encontrado no PATH; o build.rs usará o compilador de recursos nativo embutido em Rust." -ForegroundColor Yellow
}

# 5. Compilar Executável Standalone (.exe) + Instaladores (.exe NSIS / .msi) via Tauri v2 CLI
Write-Host "Iniciando compilação de Release (Executável Portátil + Instalador Windows)..." -ForegroundColor Yellow

if (Test-Path "node_modules\@tauri-apps\cli\tauri.js") {
    node "node_modules\@tauri-apps\cli\tauri.js" build
    $buildExitCode = $LASTEXITCODE
} else {
    npx tauri build
    $buildExitCode = $LASTEXITCODE
}

# Fallback: se o empacotador NSIS/WiX falhar por falta de internet no 1º download, garante que o .exe standalone seja compilado
$exePath = "src-tauri\target\release\printpulse-studio.exe"
if (-not (Test-Path $exePath)) {
    Write-Host "`nExecutando compilação direta via Cargo Release para garantir o .exe standalone..." -ForegroundColor Yellow
    Push-Location "src-tauri"
    cargo build --release
    $buildExitCode = $LASTEXITCODE
    Pop-Location
}

if (-not (Test-Path $exePath)) {
    Write-Host "`n[ERRO] Ocorreu um erro durante a compilação do código Rust." -ForegroundColor Red
    Write-Host "Verifique os logs exibidos acima para identificar a causa." -ForegroundColor Yellow
    Read-Host "Pressione ENTER para fechar"
    exit 1
}

# 6. Organizar o Executável Standalone e os Instaladores tanto em 'src-tauri\target\release' quanto em 'Release_Pronto'
$releaseDir = "src-tauri\target\release"
$cleanReleaseDir = "Release_Pronto"
if (-not (Test-Path $cleanReleaseDir)) {
    New-Item -ItemType Directory -Path $cleanReleaseDir -Force | Out-Null
}

# Copia o .exe standalone limpo (sem os arquivos temporários do Cargo) para Release_Pronto
Copy-Item -Path $exePath -Destination (Join-Path $cleanReleaseDir "PrintPulse-Studio-Portable.exe") -Force

# Procura instaladores NSIS (-setup.exe) e MSI (.msi) gerados em bundle\ e copia para release\ e Release_Pronto\
$nsisInstallers = Get-ChildItem -Path "$releaseDir\bundle\nsis\*.exe" -ErrorAction SilentlyContinue
foreach ($inst in $nsisInstallers) {
    Copy-Item -Path $inst.FullName -Destination (Join-Path $releaseDir $inst.Name) -Force
    Copy-Item -Path $inst.FullName -Destination (Join-Path $cleanReleaseDir "PrintPulse-Studio-Setup.exe") -Force
}

$msiInstallers = Get-ChildItem -Path "$releaseDir\bundle\msi\*.msi" -ErrorAction SilentlyContinue
foreach ($msi in $msiInstallers) {
    Copy-Item -Path $msi.FullName -Destination (Join-Path $releaseDir $msi.Name) -Force
    Copy-Item -Path $msi.FullName -Destination (Join-Path $cleanReleaseDir "PrintPulse-Studio-Installer.msi") -Force
}

Write-Host "`n==============================================================================" -ForegroundColor Green
Write-Host "                  COMPILAÇÃO CONCLUÍDA COM SUCESSO!" -ForegroundColor Green
Write-Host "==============================================================================" -ForegroundColor Green
Write-Host ""
Write-Host "1) PASTA LIMPA (Somente o .EXE Portátil + Instaladores prontos para uso):" -ForegroundColor Cyan
Write-Host "   $(Resolve-Path $cleanReleaseDir)" -ForegroundColor White
Write-Host "   -> PrintPulse-Studio-Portable.exe (100% Standalone: você pode copiar só ele para qualquer lugar!)" -ForegroundColor Green
if ($nsisInstallers) {
    Write-Host "   -> PrintPulse-Studio-Setup.exe    (Instalador Oficial Windows NSIS)" -ForegroundColor Green
}
if ($msiInstallers) {
    Write-Host "   -> PrintPulse-Studio-Installer.msi (Instalador Oficial Windows MSI)" -ForegroundColor Green
}
Write-Host ""
Write-Host "2) PASTA DE BUILD DO CARGO (src-tauri\target\release):" -ForegroundColor Cyan
Write-Host "   $(Resolve-Path $releaseDir)" -ForegroundColor White
Write-Host "   (Nota: os arquivos .d, .pdb e pastas deps/build são apenas cache de compilação do Rust;" -ForegroundColor DarkGray
Write-Host "    o arquivo printpulse-studio.exe NÃO precisa deles para rodar!)" -ForegroundColor DarkGray
Write-Host ""
Write-Host "Abrindo as pastas no Windows Explorer..." -ForegroundColor Green
explorer.exe $cleanReleaseDir
explorer.exe $releaseDir

Write-Host ""
Read-Host "Pressione ENTER para fechar esta janela"

