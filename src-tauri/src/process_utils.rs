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

    // Encerra o daemon do ADB no Windows caso tenha herdado handles de diretório da sessão
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        let _ = std::process::Command::new("adb")
            .arg("kill-server")
            .creation_flags(0x08000000)
            .stdout(std::process::Stdio::null())
            .stderr(std::process::Stdio::null())
            .spawn();
    }
}

/// Cria uma nova instância de `tokio::process::Command` configurada para:
/// 1. Não exibir janelas de console no Windows (CREATE_NO_WINDOW = 0x08000000)
/// 2. Matar automaticamente o subprocesso caso o handle seja descartado (`kill_on_drop(true)`)
/// 3. Usar o diretório temporário do sistema como working directory padrão para nunca bloquear pastas de projetos
pub fn create_async_command(program: &str) -> Command {
    let mut cmd = Command::new(program);
    cmd.kill_on_drop(true);
    let _ = cmd.current_dir(std::env::temp_dir());
    #[cfg(target_os = "windows")]
    {
        cmd.creation_flags(0x08000000);
    }
    cmd
}

