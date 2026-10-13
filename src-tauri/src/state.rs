//! Gerenciamento de Estado Global da Aplicação PrintPulse Studio
//! Contém estruturas thread-safe para sincronização entre threads de streaming,
//! processos filhos do FFmpeg e a rotina assíncrona de monitoramento ADB.

use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use tokio::process::Child;
use tokio::sync::{broadcast, Mutex, RwLock};

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "snake_case")]
pub enum CameraType {
    Rtsp,
    Usb,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CameraConfig {
    pub id: String,
    pub name: String,
    pub camera_type: CameraType,
    /// URL RTSP (para câmeras IP como Tapo C113) ou Identificador do Dispositivo (/dev/video0 ou DirectShow Name)
    pub source: String,
    pub ip: Option<String>,
    pub port: Option<u16>,
    pub username: Option<String>,
    pub password: Option<String>,
    pub stream_path: Option<String>,
    pub resolution: Option<String>,
    pub fps: Option<u32>,
    /// Flags seletivas (Anti-lotar disco)
    pub record_continuous_video: bool,
    pub capture_timelapse_photo: bool,
    pub live_view_only: bool,
    pub enabled: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AdbConfig {
    pub enabled: bool,
    pub connection_mode: String, // "usb" ou "wifi"
    pub wifi_address: String,    // "192.168.1.150:5555"
    pub remote_path: String,     // "/sdcard/DCIM/OpenCamera"
    pub poll_interval_ms: u64,   // Padrão 250ms
}

impl Default for AdbConfig {
    fn default() -> Self {
        Self {
            enabled: true,
            connection_mode: "usb".to_string(),
            wifi_address: "192.168.1.100:5555".to_string(),
            remote_path: "/sdcard/DCIM/OpenCamera".to_string(),
            poll_interval_ms: 250,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SessionMetadata {
    pub session_id: String,
    pub start_time: String,
    pub session_path: String,
    pub total_snapshots: u32,
    pub is_active: bool,
    pub cameras_recorded: Vec<String>,
}

/// Registro dos subprocessos FFmpeg associados a uma câmera ativa
pub struct ActiveProcesses {
    /// FFmpeg para gravação de vídeo contínuo (-c:v copy)
    pub continuous_video_processes: HashMap<String, Child>,
    /// FFmpeg para streaming ao vivo / preview MJPEG para o frontend
    pub preview_processes: HashMap<String, Child>,
    /// Handle para o loop de polling do ADB
    pub adb_task_running: Arc<AtomicBool>,
}

/// Estado global injetado via `tauri::Builder::manage`
pub struct AppState {
    pub cameras: RwLock<HashMap<String, CameraConfig>>,
    pub adb_config: RwLock<AdbConfig>,
    pub base_output_dir: RwLock<PathBuf>,
    pub current_session: RwLock<Option<SessionMetadata>>,
    pub is_session_active: Arc<AtomicBool>,
    pub processes: Mutex<ActiveProcesses>,
    pub snapshot_counter: Arc<std::sync::atomic::AtomicU32>,
    pub shutdown_tx: broadcast::Sender<()>,
}

impl AppState {
    pub fn new() -> Self {
        let (shutdown_tx, _) = broadcast::channel(16);
        let default_output_dir = dirs::video_dir()
            .or_else(dirs::home_dir)
            .unwrap_or_else(|| PathBuf::from("."))
            .join("PrintPulse_Timelapses");

        Self {
            cameras: RwLock::new(HashMap::new()),
            adb_config: RwLock::new(AdbConfig::default()),
            base_output_dir: RwLock::new(default_output_dir),
            current_session: RwLock::new(None),
            is_session_active: Arc::new(AtomicBool::new(false)),
            processes: Mutex::new(ActiveProcesses {
                continuous_video_processes: HashMap::new(),
                preview_processes: HashMap::new(),
                adb_task_running: Arc::new(AtomicBool::new(false)),
            }),
            snapshot_counter: Arc::new(std::sync::atomic::AtomicU32::new(0)),
            shutdown_tx,
        }
    }

    /// Limpa e mata todos os subprocessos filhos com garantia
    pub async fn terminate_all_subprocesses(&self) {
        log::warn!("Iniciando encerramento forçado de todos os subprocessos filhos...");
        
        // Desativa a flag de sessão e o loop ADB
        self.is_session_active.store(false, Ordering::SeqCst);
        let _ = self.shutdown_tx.send(());

        let mut procs = self.processes.lock().await;
        procs.adb_task_running.store(false, Ordering::SeqCst);

        for (cam_id, mut child) in procs.continuous_video_processes.drain() {
            log::info!("Enviando sinal de encerramento para FFmpeg de gravação da câmera {}", cam_id);
            if let Err(e) = child.kill().await {
                log::error!("Erro ao matar FFmpeg para câmera {}: {}", cam_id, e);
            }
        }

        for (cam_id, mut child) in procs.preview_processes.drain() {
            log::info!("Enviando sinal de encerramento para FFmpeg de preview da câmera {}", cam_id);
            if let Err(e) = child.kill().await {
                log::error!("Erro ao matar FFmpeg de preview para câmera {}: {}", cam_id, e);
            }
        }

        log::info!("Todos os subprocessos filhos foram encerrados com sucesso.");
    }
}
