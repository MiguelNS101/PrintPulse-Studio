//! Controlador Assíncrono ADB (Android Debug Bridge)
//! Gerencia a comunicação com celulares Android rodando Open Camera
//! Suporta conexão via Cabo USB e ADB over Wi-Fi (IP:Porta)

use serde::{Deserialize, Serialize};
use std::collections::HashSet;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::Duration;
use tauri::{AppHandle, Emitter};
use tokio::time::sleep;
use crate::process_utils::create_async_command;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AdbDeviceInfo {
    pub serial: String,
    pub state: String,
    pub model: String,
    pub is_connected: bool,
    pub battery_level: Option<u8>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AdbPhotoEvent {
    pub filename: String,
    pub local_path: String,
    pub timestamp: String,
    pub snapshot_index: u32,
    pub size_bytes: u64,
}

pub struct AdbManager;

impl AdbManager {
    /// Testa a conexão do ADB e retorna os dispositivos conectados
    pub async fn test_connection(wifi_addr: Option<&str>) -> Result<AdbDeviceInfo, String> {
        // Se houver endereço Wi-Fi especificado, tenta conectar primeiro
        if let Some(addr) = wifi_addr {
            if !addr.trim().is_empty() {
                let _ = create_async_command("adb")
                    .args(["connect", addr])
                    .output()
                    .await;
            }
        }

        // Executa `adb devices -l`
        let output = create_async_command("adb")
            .args(["devices", "-l"])
            .output()
            .await
            .map_err(|e| format!("Erro ao executar binário 'adb': {}. Certifique-se de que o Android SDK Platform-Tools está no PATH.", e))?;

        let stdout = String::from_utf8_lossy(&output.stdout);
        let mut devices = Vec::new();

        for line in stdout.lines().skip(1) {
            let line = line.trim();
            if line.is_empty() {
                continue;
            }

            let parts: Vec<&str> = line.split_whitespace().collect();
            if parts.len() >= 2 {
                let serial = parts[0].to_string();
                let state = parts[1].to_string();

                let mut model = "Dispositivo Android".to_string();
                for part in &parts[2..] {
                    if part.starts_with("model:") {
                        model = part.replace("model:", "").replace('_', " ");
                    }
                }

                devices.push(AdbDeviceInfo {
                    serial,
                    state,
                    model,
                    is_connected: true,
                    battery_level: None,
                });
            }
        }

        if let Some(dev) = devices.first() {
            // Tenta obter nível de bateria via dumpsys battery
            let mut dev_clone = dev.clone();
            if let Ok(battery_out) = create_async_command("adb")
                .args(["-s", &dev.serial, "shell", "dumpsys", "battery"])
                .output()
                .await
            {
                let b_str = String::from_utf8_lossy(&battery_out.stdout);
                for l in b_str.lines() {
                    if l.trim().starts_with("level:") {
                        if let Some(lvl) = l.split(':').nth(1) {
                            if let Ok(val) = lvl.trim().parse::<u8>() {
                                dev_clone.battery_level = Some(val);
                            }
                        }
                    }
                }
            }
            Ok(dev_clone)
        } else {
            Err("Nenhum dispositivo Android detectado via ADB. Verifique a Depuração USB ou Wi-Fi.".into())
        }
    }

    /// Inicia o worker assíncrono de monitoramento da pasta Open Camera
    /// Polling não-bloqueante a cada `interval_ms` (250ms ou adaptado pelo modo de economia)
    pub fn start_polling_worker(
        app_handle: AppHandle,
        running_flag: Arc<AtomicBool>,
        remote_path: String,
        local_dest_dir: PathBuf,
        interval_ms: u64,
        snapshot_counter: Arc<std::sync::atomic::AtomicU32>,
    ) {
        tokio::spawn(async move {
            log::info!("Iniciando worker de monitoramento ADB na pasta remota: {}", remote_path);
            let mut seen_files: HashSet<String> = HashSet::new();

            // Carga inicial dos arquivos já existentes para não disparar fotos antigas
            if let Ok(initial_list) = Self::list_remote_files(&remote_path).await {
                for f in initial_list {
                    seen_files.insert(f);
                }
            }

            while running_flag.load(Ordering::SeqCst) {
                match Self::list_remote_files(&remote_path).await {
                    Ok(current_files) => {
                        for filename in current_files {
                            if !seen_files.contains(&filename) && (filename.ends_with(".jpg") || filename.ends_with(".jpeg")) {
                                log::info!("NOVA FOTO DETECTADA DO OPEN CAMERA: {}", filename);
                                seen_files.insert(filename.clone());

                                let current_idx = snapshot_counter.fetch_add(1, Ordering::SeqCst) + 1;
                                let remote_file_path = format!("{}/{}", remote_path.trim_end_matches('/'), filename);
                                let local_file_name = format!("celular_frame_{:05}_{}.jpg", current_idx, filename);
                                let local_target_path = local_dest_dir.join(&local_file_name);

                                // Executa adb pull em background
                                match create_async_command("adb")
                                    .args(["pull", &remote_file_path, local_target_path.to_str().unwrap_or("")])
                                    .output()
                                    .await
                                {
                                    Ok(res) if res.status.success() => {
                                        let size_bytes = tokio::fs::metadata(&local_target_path)
                                            .await
                                            .map(|m| m.len())
                                            .unwrap_or(0);

                                        let event = AdbPhotoEvent {
                                            filename: local_file_name,
                                            local_path: local_target_path.to_string_lossy().to_string(),
                                            timestamp: chrono::Local::now().format("%H:%M:%S%.3f").to_string(),
                                            snapshot_index: current_idx,
                                            size_bytes,
                                        };

                                        // Emite evento para o Frontend Tauri
                                        let _ = app_handle.emit("adb-new-photo", &event);
                                    }
                                    Ok(res) => {
                                        log::error!("Falha no adb pull: {}", String::from_utf8_lossy(&res.stderr));
                                    }
                                    Err(e) => {
                                        log::error!("Erro de execução no adb pull: {}", e);
                                    }
                                }
                            }
                        }
                    }
                    Err(e) => {
                        log::warn!("Polling ADB falhou (dispositivo ocupado ou desconectado): {}", e);
                    }
                }

                sleep(Duration::from_millis(interval_ms)).await;
            }

            log::info!("Worker de monitoramento ADB finalizado com sucesso.");
        });
    }

    /// Executa `adb shell ls` na pasta remota do Android
    async fn list_remote_files(remote_path: &str) -> Result<Vec<String>, String> {
        let output = create_async_command("adb")
            .args(["shell", "ls", "-1", remote_path])
            .output()
            .await
            .map_err(|e| format!("Erro no comando adb: {}", e))?;

        if !output.status.success() {
            return Err(String::from_utf8_lossy(&output.stderr).to_string());
        }

        let stdout = String::from_utf8_lossy(&output.stdout);
        let files = stdout
            .lines()
            .map(|l| l.trim().to_string())
            .filter(|l| !l.is_empty() && !l.contains("No such file"))
            .collect();

        Ok(files)
    }
}
