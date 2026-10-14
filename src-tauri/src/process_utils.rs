//! Utilitários para criação de subprocessos em plataformas Windows e Linux
//! Garante que em ambientes Windows as janelas de CMD/console não apareçam para o usuário (CREATE_NO_WINDOW)

use tokio::process::Command;

/// Cria uma nova instância de `tokio::process::Command` configurada para
/// não exibir janelas de console no Windows (CREATE_NO_WINDOW = 0x08000000).
pub fn create_async_command(program: &str) -> Command {
    let mut cmd = Command::new(program);
    #[cfg(target_os = "windows")]
    {
        cmd.creation_flags(0x08000000);
    }
    cmd
}
