//! Utilitários para criação e encerramento garantido de subprocessos em Windows e Linux
//! Garante que em ambientes Windows as janelas de CMD/console não apareçam (CREATE_NO_WINDOW)
//! e que nenhum processo filho (ffmpeg.exe / adb.exe) permaneça aberto bloqueando arquivos.

use std::collections::HashSet;
use std::sync::{Mutex, OnceLock};
use tokio::process::Command;

static ACTIVE_CHILD_PIDS: OnceLock<Mutex<HashSet<u32>>> = OnceLock::new();

fn pid_registry() -> &'static Mutex<HashSet<u32>> {
    ACTIVE_CHILD_PIDS.get_or_init(|| Mutex::new(HashSet::new()))
}

/// Registra o PID de um subprocesso em execução para garantia de término no fechamento do app
pub fn register_child_pid(pid: Option<u32>) {
    if let Some(p) = pid {
        if let Ok(mut set) = pid_registry().lock() {
            set.insert(p);
        }
    }
}

/// Remove um PID do registro quando encerrado normalmente
pub fn unregister_child_pid(pid: Option<u32>) {
    if let Some(p) = pid {
        if let Ok(mut set) = pid_registry().lock() {
            set.remove(&p);
        }
    }
}

/// Mata imediatamente a árvore de processos de um PID específico no sistema operacional
pub fn kill_pid_tree_sync(pid: u32) {
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        let _ = std::process::Command::new("taskkill")
            .args(["/F", "/T", "/PID", &pid.to_string()])
            .creation_flags(0x08000000)
            .stdout(std::process::Stdio::null())
            .stderr(std::process::Stdio::null())
            .status();
    }

    #[cfg(not(target_os = "windows"))]
    {
        let _ = std::process::Command::new("kill")
            .args(["-9", &pid.to_string()])
            .stdout(std::process::Stdio::null())
            .stderr(std::process::Stdio::null())
            .status();
    }
}

/// Encerra de forma síncrona todos os subprocessos registrados e libera quaisquer locks de pastas/arquivos
pub fn force_kill_all_registered_pids() {
    let pids: Vec<u32> = if let Ok(mut set) = pid_registry().lock() {
        let list = set.iter().copied().collect();
        set.clear();
        list
    } else {
        Vec::new()
    };

    for pid in pids {
        kill_pid_tree_sync(pid);
    }
}

#[cfg(has_embedded_adb)]
const EMBEDDED_ADB_EXE: &[u8] = include_bytes!("../embedded_adb/adb.exe");
#[cfg(has_embedded_adb)]
const EMBEDDED_ADB_WIN_API_DLL: &[u8] = include_bytes!("../embedded_adb/AdbWinApi.dll");
#[cfg(has_embedded_adb)]
const EMBEDDED_ADB_WIN_USB_API_DLL: &[u8] = include_bytes!("../embedded_adb/AdbWinUsbApi.dll");

static RESOLVED_ADB_CACHE: OnceLock<Mutex<Option<String>>> = OnceLock::new();

fn adb_cache() -> &'static Mutex<Option<String>> {
    RESOLVED_ADB_CACHE.get_or_init(|| Mutex::new(None))
}

/// Retorna a pasta gerenciada pelo PrintPulse Studio onde os binários do ADB ficam armazenados
pub fn get_managed_adb_dir() -> std::path::PathBuf {
    #[cfg(target_os = "windows")]
    {
        if let Ok(local_app_data) = std::env::var("LOCALAPPDATA") {
            let dir = std::path::PathBuf::from(local_app_data)
                .join("PrintPulseStudio")
                .join("platform-tools");
            let _ = std::fs::create_dir_all(&dir);
            return dir;
        }
    }
    if let Some(data_dir) = dirs::data_local_dir() {
        let dir = data_dir.join("PrintPulseStudio").join("platform-tools");
        let _ = std::fs::create_dir_all(&dir);
        return dir;
    }
    let fallback = std::env::temp_dir().join("PrintPulseStudio").join("platform-tools");
    let _ = std::fs::create_dir_all(&fallback);
    fallback
}

/// Se os arquivos do ADB foram embutidos dentro do .EXE na compilação, extrai automaticamente para a pasta gerenciada
pub fn unpack_embedded_adb_if_available() -> Option<std::path::PathBuf> {
    #[cfg(has_embedded_adb)]
    {
        let target_dir = get_managed_adb_dir();
        let adb_exe = target_dir.join("adb.exe");
        let dll1 = target_dir.join("AdbWinApi.dll");
        let dll2 = target_dir.join("AdbWinUsbApi.dll");

        if !adb_exe.exists() || !dll1.exists() || !dll2.exists() {
            let _ = std::fs::create_dir_all(&target_dir);
            let _ = std::fs::write(&adb_exe, EMBEDDED_ADB_EXE);
            let _ = std::fs::write(&dll1, EMBEDDED_ADB_WIN_API_DLL);
            let _ = std::fs::write(&dll2, EMBEDDED_ADB_WIN_USB_API_DLL);
        }

        if adb_exe.exists() {
            return Some(adb_exe);
        }
    }
    None
}

/// Resolve o caminho do executável `adb` (verifica binário embutido, pasta gerenciada, pasta do .exe, PATH e Android SDK)
pub fn resolve_adb_binary() -> String {
    if let Ok(guard) = adb_cache().lock() {
        if let Some(ref cached) = *guard {
            if cached == "adb" || std::path::Path::new(cached).exists() {
                return cached.clone();
            }
        }
    }

    // 1. Tenta extrair o ADB embutido dentro do próprio .EXE (se compilado com embedded_adb)
    if let Some(unpacked) = unpack_embedded_adb_if_available() {
        let path_str = unpacked.to_string_lossy().to_string();
        if let Ok(mut guard) = adb_cache().lock() {
            *guard = Some(path_str.clone());
        }
        return path_str;
    }

    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;

        // 2. Verifica na pasta gerenciada do PrintPulse Studio (%LOCALAPPDATA%\PrintPulseStudio\platform-tools\adb.exe)
        let managed_adb = get_managed_adb_dir().join("adb.exe");
        if managed_adb.exists() {
            let path_str = managed_adb.to_string_lossy().to_string();
            if let Ok(mut guard) = adb_cache().lock() {
                *guard = Some(path_str.clone());
            }
            return path_str;
        }

        // 3. Verifica ao lado do próprio executável (.exe) ou em subpasta platform-tools/
        let mut candidates = Vec::new();
        if let Ok(exe_path) = std::env::current_exe() {
            if let Some(exe_dir) = exe_path.parent() {
                candidates.push(exe_dir.join("adb.exe").to_string_lossy().to_string());
                candidates.push(
                    exe_dir
                        .join("platform-tools")
                        .join("adb.exe")
                        .to_string_lossy()
                        .to_string(),
                );
            }
        }

        // 4. Procura nos diretórios mais comuns do Windows
        if let Ok(local_app_data) = std::env::var("LOCALAPPDATA") {
            candidates.push(format!(r"{}\Android\Sdk\platform-tools\adb.exe", local_app_data));
        }
        if let Ok(user_profile) = std::env::var("USERPROFILE") {
            candidates.push(format!(r"{}\AppData\Local\Android\Sdk\platform-tools\adb.exe", user_profile));
            candidates.push(format!(r"{}\platform-tools\adb.exe", user_profile));
        }
        candidates.push(r"C:\platform-tools\adb.exe".to_string());
        candidates.push(r"C:\Android\platform-tools\adb.exe".to_string());
        candidates.push(r"C:\Android\Sdk\platform-tools\adb.exe".to_string());

        for path in candidates {
            if std::path::Path::new(&path).exists() {
                if let Ok(mut guard) = adb_cache().lock() {
                    *guard = Some(path.clone());
                }
                return path;
            }
        }

        // 5. Verifica se `adb` já responde diretamente pelo PATH do sistema
        if let Ok(status) = std::process::Command::new("adb")
            .arg("version")
            .creation_flags(0x08000000)
            .stdout(std::process::Stdio::null())
            .stderr(std::process::Stdio::null())
            .status()
        {
            if status.success() {
                if let Ok(mut guard) = adb_cache().lock() {
                    *guard = Some("adb".to_string());
                }
                return "adb".to_string();
            }
        }
    }

    "adb".to_string()
}

/// Verifica se o ADB já está instalado e funcionando; caso não esteja, cria as pastas necessárias
/// e baixa/extrai automaticamente o pacote oficial Android Platform-Tools (`adb.exe` + DLLs) sem intervenção do usuário.
pub async fn ensure_adb_installed() -> Result<String, String> {
    let current = resolve_adb_binary();

    // Testa se o binário atual realmente executa `adb version`
    let works = if current != "adb" && std::path::Path::new(&current).exists() {
        true
    } else {
        let mut test_cmd = Command::new(&current);
        test_cmd.arg("version");
        #[cfg(target_os = "windows")]
        {
            test_cmd.creation_flags(0x08000000);
        }
        matches!(test_cmd.output().await, Ok(out) if out.status.success())
    };

    if works {
        return Ok(current);
    }

    #[cfg(target_os = "windows")]
    {
        let target_dir = get_managed_adb_dir();
        let _ = tokio::fs::create_dir_all(&target_dir).await;
        let adb_exe_path = target_dir.join("adb.exe");

        log::info!(
            "ADB não encontrado no sistema. Baixando e instalando automaticamente em: {}",
            target_dir.display()
        );

        let target_dir_escaped = target_dir.to_string_lossy().replace('\'', "''");
        let ps_script = format!(
            "$ErrorActionPreference = 'Stop'; \
             [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12; \
             $destDir = '{}'; \
             New-Item -ItemType Directory -Path $destDir -Force | Out-Null; \
             $zipPath = Join-Path $env:TEMP 'printpulse_platform_tools.zip'; \
             $extractPath = Join-Path $env:TEMP 'printpulse_platform_tools_ext'; \
             if (Test-Path $extractPath) {{ Remove-Item -Path $extractPath -Recurse -Force -ErrorAction SilentlyContinue }}; \
             Invoke-WebRequest -Uri 'https://dl.google.com/android/repository/platform-tools-latest-windows.zip' -OutFile $zipPath -UseBasicParsing; \
             Expand-Archive -Path $zipPath -DestinationPath $extractPath -Force; \
             $ptSub = Join-Path $extractPath 'platform-tools'; \
             Copy-Item -Path (Join-Path $ptSub 'adb.exe') -Destination $destDir -Force; \
             Copy-Item -Path (Join-Path $ptSub 'AdbWinApi.dll') -Destination $destDir -Force; \
             Copy-Item -Path (Join-Path $ptSub 'AdbWinUsbApi.dll') -Destination $destDir -Force; \
             Remove-Item -Path $zipPath -Force -ErrorAction SilentlyContinue; \
             Remove-Item -Path $extractPath -Recurse -Force -ErrorAction SilentlyContinue;",
            target_dir_escaped
        );

        let mut ps_cmd = Command::new("powershell");
        ps_cmd
            .args(["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command", &ps_script])
            .creation_flags(0x08000000);

        let out = ps_cmd
            .output()
            .await
            .map_err(|e| format!("Falha ao iniciar instalador automático do ADB: {}", e))?;

        if !out.status.success() || !adb_exe_path.exists() {
            let err_msg = String::from_utf8_lossy(&out.stderr).trim().to_string();
            return Err(format!(
                "Não foi possível baixar o motor ADB automaticamente: {}",
                if err_msg.is_empty() { "Verifique sua conexão com a internet." } else { &err_msg }
            ));
        }

        // Também tenta copiar ao lado do .exe se a pasta tiver permissão de escrita
        if let Ok(exe_path) = std::env::current_exe() {
            if let Some(exe_dir) = exe_path.parent() {
                let local_pt = exe_dir.join("platform-tools");
                if std::fs::create_dir_all(&local_pt).is_ok() {
                    for file_name in ["adb.exe", "AdbWinApi.dll", "AdbWinUsbApi.dll"] {
                        let _ = std::fs::copy(target_dir.join(file_name), local_pt.join(file_name));
                    }
                }
            }
        }

        let final_path = adb_exe_path.to_string_lossy().to_string();
        if let Ok(mut guard) = adb_cache().lock() {
            *guard = Some(final_path.clone());
        }
        log::info!("Motor ADB instalado automaticamente com sucesso em: {}", final_path);
        return Ok(final_path);
    }

    #[cfg(not(target_os = "windows"))]
    {
        Err("Executável 'adb' não encontrado no PATH. Instale o pacote android-tools-adb.".into())
    }
}

/// Cria uma nova instância de `tokio::process::Command` configurada para:
/// 1. Não exibir janelas de console no Windows (CREATE_NO_WINDOW = 0x08000000)
/// 2. Aplicar BELOW_NORMAL_PRIORITY_CLASS (0x00004000) apenas a processos pesados de vídeo (ffmpeg/ffprobe),
///    mantendo prioridade normal para o `adb` para não atrasar reconhecimento USB/Wi-Fi
/// 3. Matar automaticamente o subprocesso caso o handle seja descartado (`kill_on_drop(true)`)
/// 4. Usar o diretório temporário do sistema como working directory padrão para nunca bloquear pastas de projetos
pub fn create_async_command(program: &str) -> Command {
    let resolved_prog = if program.eq_ignore_ascii_case("adb") {
        resolve_adb_binary()
    } else {
        program.to_string()
    };

    let mut cmd = Command::new(&resolved_prog);
    cmd.kill_on_drop(true);
    let _ = cmd.current_dir(std::env::temp_dir());
    #[cfg(target_os = "windows")]
    {
        let prog_lower = program.to_lowercase();
        if prog_lower.contains("ffmpeg") || prog_lower.contains("ffprobe") {
            // CREATE_NO_WINDOW (0x08000000) | BELOW_NORMAL_PRIORITY_CLASS (0x00004000)
            cmd.creation_flags(0x08000000 | 0x00004000);
        } else {
            // CREATE_NO_WINDOW (0x08000000) em prioridade normal para adb / utilitários rápidos
            cmd.creation_flags(0x08000000);
        }
    }
    cmd
}


