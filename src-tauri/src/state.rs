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
    #[serde(alias = "rtsp", alias = "Rtsp", alias = "RTSP")]
    Rtsp,
    #[serde(alias = "usb", alias = "Usb", alias = "USB")]
    Usb,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CameraConfig {
    pub id: String,
    pub name: String,
    #[serde(alias = "camera_type", alias = "cameraType")]
    pub camera_type: CameraType,
    /// URL RTSP (para câmeras IP como Tapo C113 ou Bambu Lab) ou Identificador do Dispositivo (/dev/video0 ou DirectShow Name)
    pub source: String,
    #[serde(default)]
    pub ip: Option<String>,
    #[serde(default)]
    pub port: Option<u16>,
    #[serde(default)]
    pub username: Option<String>,
    #[serde(default)]
    pub password: Option<String>,
    #[serde(default, alias = "stream_path", alias = "streamPath")]
    pub stream_path: Option<String>,
    #[serde(default)]
    pub resolution: Option<String>,
    #[serde(default)]
    pub fps: Option<u32>,
    /// Flags seletivas (Anti-lotar disco)
    #[serde(default, alias = "record_continuous_video", alias = "recordContinuousVideo")]
    pub record_continuous_video: bool,
    #[serde(default, alias = "capture_timelapse_photo", alias = "captureTimelapsePhoto")]
    pub capture_timelapse_photo: bool,
    #[serde(default, alias = "live_view_only", alias = "liveViewOnly")]
    pub live_view_only: bool,
    #[serde(default)]
    pub enabled: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AdbDeviceTarget {
    pub id: String,
    pub name: String,
    #[serde(default = "default_true")]
    pub enabled: bool,
    #[serde(default, alias = "connection_mode")]
    pub connection_mode: String,
    #[serde(default, alias = "wifi_address")]
    pub wifi_address: String,
    #[serde(default = "default_remote_path", alias = "remote_path")]
    pub remote_path: String,
    #[serde(default)]
    pub serial: Option<String>,
    #[serde(default, alias = "is_connected")]
    pub is_connected: bool,
    #[serde(default, alias = "device_model")]
    pub device_model: Option<String>,
    #[serde(default, alias = "battery_level")]
    pub battery_level: Option<u8>,
    #[serde(default = "default_true", alias = "sync_shutter_on_trigger")]
    pub sync_shutter_on_trigger: bool,
}

fn default_true() -> bool {
    true
}

fn default_remote_path() -> String {
    "/sdcard/DCIM/OpenCamera".to_string()
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AdbConfig {
    #[serde(default)]
    pub enabled: bool,
    #[serde(alias = "connection_mode")]
    pub connection_mode: String, // "usb" ou "wifi"
    #[serde(alias = "wifi_address")]
    pub wifi_address: String,    // "192.168.1.150:5555"
    #[serde(alias = "remote_path")]
    pub remote_path: String,     // "/sdcard/DCIM/OpenCamera"
    #[serde(default = "default_poll_interval", alias = "poll_interval_ms")]
    pub poll_interval_ms: u64,   // Padrão 250ms
    #[serde(default)]
    pub devices: Vec<AdbDeviceTarget>,
}

fn default_poll_interval() -> u64 {
    250
}

impl Default for AdbConfig {
    fn default() -> Self {
        Self {
            enabled: true,
            connection_mode: "usb".to_string(),
            wifi_address: "192.168.1.100:5555".to_string(),
            remote_path: "/sdcard/DCIM/OpenCamera".to_string(),
            poll_interval_ms: 250,
            devices: Vec::new(),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SessionMetadata {
    #[serde(alias = "session_id")]
    pub session_id: String,
    #[serde(alias = "start_time")]
    pub start_time: String,
    #[serde(alias = "session_path")]
    pub session_path: String,
    #[serde(alias = "total_snapshots")]
    pub total_snapshots: u32,
    #[serde(alias = "is_active")]
    pub is_active: bool,
    #[serde(alias = "cameras_recorded")]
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
    pub seen_adb_photos: Arc<tokio::sync::Mutex<std::collections::HashSet<String>>>,
    pub adb_active_serial: RwLock<Option<String>>,
    pub notification_config: RwLock<crate::notifications::NotificationConfig>,
    pub notification_history: RwLock<Vec<crate::notifications::DesktopNotificationEvent>>,
    pub printer_config: RwLock<Option<crate::printer_api::PrinterConfig>>,
    pub background_monitor_running: Arc<AtomicBool>,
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
            seen_adb_photos: Arc::new(tokio::sync::Mutex::new(std::collections::HashSet::new())),
            adb_active_serial: RwLock::new(None),
            notification_config: RwLock::new(crate::notifications::NotificationConfig::default()),
            notification_history: RwLock::new(Vec::new()),
            printer_config: RwLock::new(None),
            background_monitor_running: Arc::new(AtomicBool::new(false)),
        }
    }

    /// Limpa e encerra os subprocessos de gravação da sessão com garantia de integridade MP4 e liberação de handles
    pub async fn terminate_all_subprocesses(&self) {
        log::warn!("Iniciando encerramento gracioso dos processos de gravação da sessão...");
        
        // Desativa a flag de sessão e o loop ADB
        self.is_session_active.store(false, Ordering::SeqCst);
        let _ = self.shutdown_tx.send(());

        // Fecha os canais de envio de frames para que o stdin do FFmpeg de gravação receba EOF e grave o moov atom
        crate::camera::CameraManager::clear_video_writers().await;

        let mut procs = self.processes.lock().await;
        procs.adb_task_running.store(false, Ordering::SeqCst);

        for (cam_id, mut child) in procs.continuous_video_processes.drain() {
            let pid = child.id();
            log::info!("Aguardando finalização do MP4 de gravação contínua da câmera {} (PID {:?})", cam_id, pid);
            if let Some(mut stdin) = child.stdin.take() {
                use tokio::io::AsyncWriteExt;
                let _ = stdin.flush().await;
                drop(stdin);
            }
            // Aguarda até 1500ms para FFmpeg finalizar os metadados do container MP4 (moov atom)
            let wait_res = tokio::time::timeout(std::time::Duration::from_millis(1500), child.wait()).await;
            if wait_res.is_err() {
                log::warn!("Processo FFmpeg da câmera {} não finalizou a tempo; aplicando kill()", cam_id);
                let _ = child.kill().await;
                let _ = child.wait().await;
                if let Some(p) = pid {
                    crate::process_utils::kill_pid_tree_sync(p);
                }
            }
            crate::process_utils::unregister_child_pid(pid);
        }

        log::info!("Processos de gravação da sessão encerrados e arquivos liberados com sucesso.");
    }

    /// Encerramento imediato e síncrono de todos os subprocessos ao fechar o aplicativo (nunca entra em deadlock)
    pub fn shutdown_all_on_exit(&self) {
        self.is_session_active.store(false, Ordering::SeqCst);
        self.background_monitor_running.store(false, Ordering::SeqCst);
        let _ = self.shutdown_tx.send(());

        if let Ok(mut procs) = self.processes.try_lock() {
            procs.adb_task_running.store(false, Ordering::SeqCst);

            for (_, mut child) in procs.continuous_video_processes.drain() {
                let pid = child.id();
                let _ = child.start_kill();
                if let Some(p) = pid {
                    crate::process_utils::kill_pid_tree_sync(p);
                }
            }

            for (_, mut child) in procs.preview_processes.drain() {
                let pid = child.id();
                let _ = child.start_kill();
                if let Some(p) = pid {
                    crate::process_utils::kill_pid_tree_sync(p);
                }
            }
        }

        crate::process_utils::force_kill_all_registered_pids();
    }
}
