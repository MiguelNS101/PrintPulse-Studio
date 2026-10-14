//! Comandos invocáveis pelo Frontend Tauri (#[tauri::command])
//! Implementa a ponte de comunicação de alta performance entre o frontend e o backend Rust.

use crate::adb::{AdbDeviceInfo, AdbManager};
use crate::camera::{CameraManager, VideoDevice};
use crate::cloud_storage::{CloudConfig, CloudStorageManager};
use crate::ffmpeg::{FfmpegManager, TimelapseRenderRequest};
use crate::printer_api::{PrinterAction, PrinterApiManager, PrinterConfig, PrinterTelemetry};
use crate::state::{AppState, CameraConfig, SessionMetadata};
use chrono::Local;
use std::fs;
use std::path::PathBuf;
use std::sync::atomic::Ordering;
use tauri::{AppHandle, State};

use std::sync::Arc;

/// Varre e enumera dispositivos de vídeo locais (USB / V4L2 / DirectShow)
#[tauri::command]
pub async fn scan_usb_cameras() -> Result<Vec<VideoDevice>, String> {
    CameraManager::enumerate_local_devices().await
}

/// Testa conectividade e stream de uma câmera RTSP
#[tauri::command]
pub async fn test_rtsp_camera(rtsp_url: String) -> Result<String, String> {
    CameraManager::test_rtsp_stream(&rtsp_url).await
}

/// Testa conexão com celular Android via ADB (Cabo ou Wi-Fi)
#[tauri::command]
pub async fn test_adb_connection(wifi_address: Option<String>) -> Result<AdbDeviceInfo, String> {
    AdbManager::test_connection(wifi_address.as_deref()).await
}

/// Inicia uma Sessão de Gravação Multicâmera e Monitoramento ADB
#[tauri::command]
pub async fn start_session(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
    cameras: Vec<CameraConfig>,
    base_dir: Option<String>,
    power_saving: bool,
) -> Result<SessionMetadata, String> {
    if state.is_session_active.load(Ordering::SeqCst) {
        return Err("Já existe uma sessão de gravação ativa em andamento.".into());
    }

    let timestamp = Local::now().format("%Y-%m-%d_%H-%M-%S").to_string();
    let session_name = format!("sessao_{}", timestamp);

    let base_path = match base_dir {
        Some(dir) => PathBuf::from(dir),
        None => state.base_output_dir.read().await.clone(),
    };

    let session_dir = base_path.join(&session_name);
    let videos_dir = session_dir.join("videos_brutos");
    let fotos_celular_dir = session_dir.join("fotos_celular");

    // Cria estrutura de diretórios em disco
    fs::create_dir_all(&videos_dir)
        .map_err(|e| format!("Falha ao criar diretório videos_brutos: {}", e))?;
    fs::create_dir_all(&fotos_celular_dir)
        .map_err(|e| format!("Falha ao criar diretório fotos_celular: {}", e))?;

    let mut cameras_recorded = Vec::new();
    let mut procs = state.processes.lock().await;

    // Inicia gravação contínua APENAS para câmeras com checkbox marcado
    for cam in &cameras {
        if cam.enabled && cam.record_continuous_video && !cam.live_view_only {
            let output_video_file = videos_dir.join(format!("{}.mp4", cam.id));
            let is_rtsp = matches!(cam.camera_type, crate::state::CameraType::Rtsp);
            
            match FfmpegManager::start_continuous_recording(&cam.source, is_rtsp, &output_video_file) {
                Ok(child) => {
                    procs.continuous_video_processes.insert(cam.id.clone(), child);
                    cameras_recorded.push(cam.name.clone());
                    log::info!("Iniciada gravação contínua (-c:v copy) para câmera: {}", cam.name);
                }
                Err(e) => {
                    log::error!("Erro ao iniciar FFmpeg para câmera {}: {}", cam.name, e);
                }
            }
        }

        // Se a câmera captura fotos para timelapse, cria diretório exclusivo
        if cam.enabled && cam.capture_timelapse_photo && !cam.live_view_only {
            let cam_photos_dir = session_dir.join(format!("fotos_{}", cam.id));
            let _ = fs::create_dir_all(&cam_photos_dir);
        }
    }

    // Configura e inicia o worker de monitoramento ADB se o celular estiver habilitado
    let adb_conf = state.adb_config.read().await.clone();
    if adb_conf.enabled {
        procs.adb_task_running.store(true, Ordering::SeqCst);
        let poll_interval = if power_saving { 1000 } else { adb_conf.poll_interval_ms };
        
        AdbManager::start_polling_worker(
            app.clone(),
            procs.adb_task_running.clone(),
            adb_conf.remote_path,
            fotos_celular_dir,
            poll_interval,
            state.snapshot_counter.clone(),
        );
    }

    state.is_session_active.store(true, Ordering::SeqCst);
    state.snapshot_counter.store(0, Ordering::SeqCst);

    let session = SessionMetadata {
        session_id: session_name,
        start_time: Local::now().to_rfc3339(),
        session_path: session_dir.to_string_lossy().to_string(),
        total_snapshots: 0,
        is_active: true,
        cameras_recorded,
    };

    *state.current_session.write().await = Some(session.clone());
    Ok(session)
}

/// Encerra a sessão ativa com segurança e mata todos os subprocessos filhos
#[tauri::command]
pub async fn stop_session(state: State<'_, Arc<AppState>>) -> Result<String, String> {
    if !state.is_session_active.load(Ordering::SeqCst) {
        return Err("Nenhuma sessão ativa para encerrar.".into());
    }

    state.terminate_all_subprocesses().await;

    if let Some(ref mut session) = *state.current_session.write().await {
        session.is_active = false;
        session.total_snapshots = state.snapshot_counter.load(Ordering::SeqCst);
    }

    Ok("Sessão finalizada com sucesso. Todos os arquivos foram sincronizados no disco.".into())
}

/// Disparo Manual de Foto (simulação de camada da impressora ou pulso de teste)
#[tauri::command]
pub async fn trigger_manual_snapshot(
    state: State<'_, Arc<AppState>>,
    cameras: Vec<CameraConfig>,
) -> Result<u32, String> {
    if !state.is_session_active.load(Ordering::SeqCst) {
        return Err("Inicie uma sessão antes de realizar disparos.".into());
    }

    let idx = state.snapshot_counter.fetch_add(1, Ordering::SeqCst) + 1;
    let session_guard = state.current_session.read().await;
    
    if let Some(session) = &*session_guard {
        let session_dir = PathBuf::from(&session.session_path);
        let timestamp_str = Local::now().format("%Y%m%d_%H%M%S%.3f").to_string();

        for cam in cameras {
            if cam.enabled && cam.capture_timelapse_photo && !cam.live_view_only {
                let cam_dir = session_dir.join(format!("fotos_{}", cam.id));
                let snapshot_file = cam_dir.join(format!("{}_frame_{:05}_{}.jpg", cam.id, idx, timestamp_str));
                let is_rtsp = matches!(cam.camera_type, crate::state::CameraType::Rtsp);
                
                let _ = FfmpegManager::capture_snapshot_frame(&cam.source, is_rtsp, &snapshot_file).await;
            }
        }
    }

    Ok(idx)
}

/// Renderiza o timelapse com FFmpeg multithread e filtros de pós-produção
#[tauri::command]
pub async fn render_timelapse(req: TimelapseRenderRequest) -> Result<String, String> {
    FfmpegManager::render_timelapse(req).await
}

/// Consulta telemetria em tempo real da impressora 3D
#[tauri::command]
pub async fn get_printer_telemetry(config: PrinterConfig) -> Result<PrinterTelemetry, String> {
    PrinterApiManager::fetch_status(&config).await
}

/// Envia comando remoto para a impressora 3D
#[tauri::command]
pub async fn send_printer_action(config: PrinterConfig, action: PrinterAction) -> Result<String, String> {
    PrinterApiManager::execute_action(&config, action).await
}

/// Inicia o streaming de preview em tempo real de uma câmera RTSP
#[tauri::command]
pub async fn start_camera_preview(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
    camera_id: String,
    source: String,
) -> Result<String, String> {
    let mut procs = state.processes.lock().await;

    // Se já houver um preview rodando para essa câmera, encerra o anterior
    if let Some(mut existing) = procs.preview_processes.remove(&camera_id) {
        let _ = existing.kill().await;
    }

    match CameraManager::start_rtsp_preview_worker(app, camera_id.clone(), source) {
        Ok(child) => {
            procs.preview_processes.insert(camera_id, child);
            Ok("Preview RTSP iniciado com sucesso".into())
        }
        Err(e) => Err(format!("Falha ao iniciar preview RTSP: {}", e)),
    }
}

/// Encerra o streaming de preview de uma câmera RTSP
#[tauri::command]
pub async fn stop_camera_preview(
    state: State<'_, Arc<AppState>>,
    camera_id: String,
) -> Result<String, String> {
    let mut procs = state.processes.lock().await;
    if let Some(mut child) = procs.preview_processes.remove(&camera_id) {
        let _ = child.kill().await;
        Ok("Preview RTSP finalizado".into())
    } else {
        Ok("Nenhum preview ativo para essa câmera".into())
    }
}

/// Captura um frame estático de uma câmera RTSP
#[tauri::command]
pub async fn grab_rtsp_frame(source: String) -> Result<String, String> {
    CameraManager::grab_single_frame(&source).await
}

/// Testa integração com Nuvem (S3, Dropbox, Google Drive)
#[tauri::command]
pub async fn test_cloud_connection(config: CloudConfig) -> Result<String, String> {
    CloudStorageManager::test_cloud_connection(&config).await
}

#[derive(Debug, Clone, serde::Serialize, serde::Deserialize)]
pub struct AppConfigFile {
    pub cameras: Option<Vec<crate::state::CameraConfig>>,
    pub adb_config: Option<crate::state::AdbConfig>,
    pub base_output_dir: Option<String>,
}

/// Salva permanentemente as configurações de câmeras e ADB no disco e sincroniza com o AppState
#[tauri::command]
pub async fn save_app_config(
    state: State<'_, Arc<AppState>>,
    cameras: Vec<crate::state::CameraConfig>,
    adb_config: crate::state::AdbConfig,
    base_output_dir: Option<String>,
) -> Result<String, String> {
    // 1. Atualizar o estado em memória
    {
        let mut cam_map = state.cameras.write().await;
        cam_map.clear();
        for cam in &cameras {
            cam_map.insert(cam.id.clone(), cam.clone());
        }
    }
    {
        *state.adb_config.write().await = adb_config.clone();
    }
    if let Some(ref dir) = base_output_dir {
        *state.base_output_dir.write().await = PathBuf::from(dir);
    }

    // 2. Persistir no diretório de configuração do usuário
    let config_dir = dirs::config_dir()
        .unwrap_or_else(|| PathBuf::from("."))
        .join("PrintPulseStudio");
    let _ = fs::create_dir_all(&config_dir);
    let config_path = config_dir.join("config.json");

    let payload = AppConfigFile {
        cameras: Some(cameras),
        adb_config: Some(adb_config),
        base_output_dir,
    };

    let json_str = serde_json::to_string_pretty(&payload)
        .map_err(|e| format!("Erro ao serializar configurações: {}", e))?;
    fs::write(&config_path, json_str)
        .map_err(|e| format!("Erro ao salvar arquivo de configuração: {}", e))?;

    log::info!("Configurações persistidas com sucesso em: {:?}", config_path);
    Ok(config_path.to_string_lossy().to_string())
}

/// Carrega configurações salvas do disco e sincroniza com o AppState
#[tauri::command]
pub async fn load_app_config(
    state: State<'_, Arc<AppState>>,
) -> Result<AppConfigFile, String> {
    let config_dir = dirs::config_dir()
        .unwrap_or_else(|| PathBuf::from("."))
        .join("PrintPulseStudio");
    let config_path = config_dir.join("config.json");

    if !config_path.exists() {
        return Ok(AppConfigFile {
            cameras: None,
            adb_config: None,
            base_output_dir: None,
        });
    }

    let contents = fs::read_to_string(&config_path)
        .map_err(|e| format!("Erro ao ler arquivo de configuração: {}", e))?;
    let config: AppConfigFile = serde_json::from_str(&contents)
        .map_err(|e| format!("Erro ao decodificar JSON de configuração: {}", e))?;

    if let Some(ref cams) = config.cameras {
        let mut cam_map = state.cameras.write().await;
        cam_map.clear();
        for cam in cams {
            cam_map.insert(cam.id.clone(), cam.clone());
        }
    }
    if let Some(ref adb) = config.adb_config {
        *state.adb_config.write().await = adb.clone();
    }
    if let Some(ref dir) = config.base_output_dir {
        *state.base_output_dir.write().await = PathBuf::from(dir);
    }

    Ok(config)
}

