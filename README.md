# PrintPulse Studio - Central Multicâmera, Monitoramento e Estúdio de Timelapse para Impressoras 3D

> **Arquitetura:** Tauri v2 (Backend em Rust) + Frontend React 19, TypeScript e Tailwind CSS.  
> **Compatibilidade:** Linux (V4L2) e Windows (DirectShow / MediaFoundation).

---

## 🚀 Visão Geral do Sistema

O **PrintPulse Studio** é uma central desktop de alta performance desenvolvida sob medida para criadores e operadores de impressão 3D (especialmente com **Bambu Lab A1**, **Creality K1/Sonic Pad** e **Prusa MK4/XL**). O software gerencia simultaneamente múltiplos fluxos de vídeo (Câmeras IP/RTSP, Câmeras USB/Endoscópios de bico e Celulares Android via ADB com Open Camera), oferecendo:

1. **Gestão Seletiva de Gravação (Anti-Lotar Disco):** Zero gravação passiva. O usuário escolhe exatamente quais câmeras gravam vídeo contínuo e quais capturam apenas fotos nos disparos de camada.
2. **Gravação Contínua com `-c:v copy`:** FFmpeg executa repasse direto de bits sem recodificação, consumindo menos de 5% de CPU.
3. **Ponte Assíncrona ADB:** Monitora e puxa fotos em alta resolução do celular Android acionado pelo kit mecânico de timelapse da Bambu Lab A1.
4. **Integração de APIs de Fabricantes 3D:** Conexão nativa com Bambu Lab (LAN MQTT 8883), Creality (Klipper Moonraker 7125), Prusa (PrusaLink REST API) e OctoPrint.
5. **Modo Economia de Bateria/Energia (Eco Saver):** Reduz em até 65% o consumo de CPU e GPU através de throttling inteligente de amostragem e polling.
6. **Estúdio de Pós-Produção & Editor:** Scrubber sincronizado multi-ângulo, ajustes de brilho, contraste, saturação, nitidez (unsharp), corte de vídeo (trim in/out) e marca d'água com telemetria.
7. **Sincronização em Nuvem:** Upload automático para AWS S3, Cloudflare R2, MinIO, Google Drive ou Dropbox.

---

## 📁 Estrutura de Pastas do Projeto

```
/
├── src-tauri/                     # Backend Nativo em Rust (Tauri v2)
│   ├── Cargo.toml                 # Dependências Rust (tokio, tauri, serde, chrono)
│   ├── tauri.conf.json            # Configurações do app desktop
│   └── src/
│       ├── main.rs                # Entry point & hooks de ciclo de vida (mata processos órfãos)
│       ├── state.rs               # Estado global thread-safe e mutexes de processos
│       ├── commands.rs            # Comandos invocáveis via #[tauri::command]
│       ├── camera.rs              # Detecção nativa V4L2/DirectShow e testes RTSP
│       ├── adb.rs                 # Worker assíncrono Tokio para polling e pull do celular
│       ├── ffmpeg.rs              # Processos de gravação contínua e renderização multithread
│       ├── printer_api.rs         # Integração REST e MQTT de Bambu Lab, Creality e Prusa
│       └── cloud_storage.rs       # Upload e sincronização com AWS S3 / Dropbox / Drive
├── src/                           # Frontend Web Moderno (React + Tailwind CSS)
│   ├── components/
│   │   ├── Header.tsx             # Barra superior, controles mestres e telemetria
│   │   ├── DeviceManagerTab.tsx   # Aba 1: Gerenciador de Câmeras, ADB, Impressoras e Nuvem
│   │   ├── LiveMonitoringTab.tsx  # Aba 2: Grid adaptativo, Live View e Logs em tempo real
│   │   ├── TimelapseStudioTab.tsx # Aba 3: Scrubber multi-ângulo, Editor e Render FFmpeg
│   │   ├── PowerSaverModal.tsx    # Modal de Modo Economia de Bateria
│   │   ├── PrinterApiDocsModal.tsx# Documentação técnica das APIs de fabricantes
│   │   ├── BambuGuideModal.tsx    # Guia do kit físico de timelapse Bambu Lab A1
│   │   └── RustCodeModal.tsx      # Visualizador de código do backend Rust
│   ├── services/
│   │   └── tauriBridge.ts         # Ponte IPC (suporta ambiente nativo e simulação web)
│   ├── types/
│   │   └── index.ts               # Interfaces TypeScript completas
│   ├── App.tsx
│   └── main.tsx
├── install_deps.sh                # Script de instalação automatizada (Linux)
└── install_deps.bat               # Script de instalação automatizada (Windows)
```

---

## 🛠️ Como Instalar e Compilar

### 1. Pré-Requisitos do Sistema

#### No Linux (Ubuntu / Debian / Mint):
Execute o script automatizado fornecido:
```bash
chmod +x install_deps.sh
./install_deps.sh
```

#### No Windows:
Execute com duplo clique ou no terminal:
```cmd
install_deps.bat
```

### 2. Executando em Modo de Desenvolvimento

```bash
# 1. Instale os pacotes Node.js
npm install

# 2. Inicie o servidor frontend e o shell desktop Tauri
npm run dev
# Ou para rodar o app nativo Tauri compilado com Rust:
npx tauri dev
```

### 3. Gerando o Executável Portátil (`.exe`) e Publicando no GitHub Releases (GitHub Actions)

O projeto conta com o workflow automatizado **`.github/workflows/release.yml`**, que compila o aplicativo em uma máquina Windows x64 na nuvem da GitHub e publica automaticamente na aba **Releases**:
- **`PrintPulse-Studio-Portable-x64.exe`**: Executável único 100% portátil (não requer instalação).
- **`PrintPulse-Studio-Portable-x64.zip`**: Pacote portátil contendo o `.exe` + o `adb.exe` oficial (`AdbWinApi.dll` e `AdbWinUsbApi.dll`) já incluído na mesma pasta para reconhecimento imediato do celular Android.
- **`PrintPulse-Studio-Setup-x64.exe`** / **`.msi`**: Instaladores opcionais do Windows.

Você pode disparar a geração do `.exe` e a publicação da Release de **duas maneiras**:

#### Opção A — Com 1 clique pelo navegador (Manual / `workflow_dispatch`):
1. No seu repositório do GitHub, clique na aba **Actions**.
2. No menu lateral esquerdo, selecione **Build Portable EXE & GitHub Release**.
3. Clique no botão **Run workflow**, informe a tag desejada (ex.: `v0.1.0`) e confirme em **Run workflow**.
4. Ao finalizar, o executável estará disponível tanto na página **Releases** do seu repositório quanto nos **Artifacts** da execução!

#### Opção B — Automaticamente via Tag Git:
```bash
git tag v0.1.0
git push origin v0.1.0
```
Assim que a tag `v*` for enviada ao GitHub, a Action iniciará a compilação e criará a Release automaticamente.

---

## 🔌 Guia de Integração de Impressoras 3D

- **Bambu Lab (A1 / P1 / X1):** Ative o **Modo LAN** na tela da impressora. Utilize a porta `8883` com protocolo TLS MQTT. O usuário é `bblp` e a senha é o código de acesso de 8 dígitos.
- **Creality Sonic Pad & K1 (Klipper):** Conecte via porta `7125` utilizando os endpoints REST `/printer/objects/query` e `/printer/print/pause`.
- **Prusa MK4 / MINI+ (PrusaLink):** Conecte via porta `80`/`443` com o header `X-Api-Key` obtido no menu de configurações da impressora.

