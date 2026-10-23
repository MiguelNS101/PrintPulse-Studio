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

/// Resolve o caminho do executável `adb` (verifica PATH e locais padrão do Android SDK / Platform-Tools no Windows)
pub fn resolve_adb_binary() -> String {
    static ADB_PATH: OnceLock<String> = OnceLock::new();
    ADB_PATH
        .get_or_init(|| {
            #[cfg(target_os = "windows")]
            {
                use std::os::windows::process::CommandExt;
                // 1. Verifica se `adb` já responde diretamente pelo PATH do sistema
                if let Ok(status) = std::process::Command::new("adb")
                    .arg("version")
                    .creation_flags(0x08000000)
                    .stdout(std::process::Stdio::null())
                    .stderr(std::process::Stdio::null())
                    .status()
                {
                    if status.success() {
                        return "adb".to_string();
                    }
                }

                // 2. Procura nos diretórios mais comuns do Windows
                let mut candidates = Vec::new();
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
                        return path;
                    }
                }
            }
            "adb".to_string()
        })
        .clone()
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


