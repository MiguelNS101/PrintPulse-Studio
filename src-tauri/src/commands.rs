//! Comandos invocáveis pelo Frontend Tauri (#[tauri::command])
//! Implementa a ponte de comunicação de alta performance entre o frontend e o backend Rust.

use crate::adb::{AdbDeviceInfo, AdbManager, AdbPhotoEvent};
use crate::camera::{CameraManager, VideoDevice};
use crate::cloud_storage::{CloudConfig, CloudStorageManager};
use crate::ffmpeg::{FfmpegManager, TimelapseRenderRequest};
use crate::printer_api::{PrinterAction, PrinterApiManager, PrinterConfig, PrinterTelemetry};
use crate::state::{AppState, CameraConfig, SessionMetadata};
use base64::Engine;
use chrono::Local;
use std::fs;
use std::path::PathBuf;
use std::sync::atomic::Ordering;
use tauri::{AppHandle, Emitter, State};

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

/// Garante que o motor ADB (adb.exe + DLLs) esteja instalado automaticamente e retorna o caminho
#[tauri::command]
pub async fn ensure_adb_ready() -> Result<String, String> {
    crate::process_utils::ensure_adb_installed().await
}

/// Procura e conecta automaticamente ao celular Android via USB ou varredura inteligente de rede Wi-Fi (porta 5555)
#[tauri::command]
pub async fn auto_discover_adb(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
    wifi_hint: Option<String>,
) -> Result<AdbDeviceInfo, String> {
    let dev = AdbManager::auto_discover_and_connect(&state, wifi_hint.as_deref()).await?;
    *state.adb_active_serial.write().await = Some(dev.serial.clone());

    let procs = state.processes.lock().await;
    if !procs.adb_task_running.load(Ordering::SeqCst) {
        procs.adb_task_running.store(true, Ordering::SeqCst);
        AdbManager::start_polling_worker(app.clone(), (*state).clone());
    }

    Ok(dev)
}

/// Descobre todos os celulares Android conectados via USB ou disponíveis na rede Wi-Fi (porta 5555) simultaneamente
#[tauri::command]
pub async fn discover_all_adb_devices(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
) -> Result<Vec<AdbDeviceInfo>, String> {
    let devs = AdbManager::discover_all_devices(&state).await?;

    let procs = state.processes.lock().await;
    if !procs.adb_task_running.load(Ordering::SeqCst) && !devs.is_empty() {
        procs.adb_task_running.store(true, Ordering::SeqCst);
        AdbManager::start_polling_worker(app.clone(), (*state).clone());
    }

    Ok(devs)
}

/// Testa conexão com celular Android via ADB (Cabo ou Wi-Fi)
#[tauri::command]
pub async fn test_adb_connection(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
    wifi_address: Option<String>,
    set_as_primary: Option<bool>,
) -> Result<AdbDeviceInfo, String> {
    let is_primary = set_as_primary.unwrap_or(true);
    let dev = AdbManager::test_connection(wifi_address.as_deref(), is_primary).await?;
    if is_primary {
        *state.adb_active_serial.write().await = Some(dev.serial.clone());

        // Se o worker não estiver rodando, inicia automaticamente
        let procs = state.processes.lock().await;
        if !procs.adb_task_running.load(Ordering::SeqCst) {
            procs.adb_task_running.store(true, Ordering::SeqCst);
            AdbManager::start_polling_worker(app.clone(), (*state).clone());
        }
    }

    Ok(dev)
}

/// Ativa o modo Wi-Fi (porta TCP 5555) no celular via cabo USB
#[tauri::command]
pub async fn enable_adb_tcpip(port: Option<u16>) -> Result<String, String> {
    AdbManager::enable_tcpip(port).await
}

/// Dispara o obturador do aplicativo de câmera no celular via ADB
#[tauri::command]
pub async fn trigger_adb_shutter(state: State<'_, Arc<AppState>>) -> Result<String, String> {
    let mut serial = state.adb_active_serial.read().await.clone();
    if serial.is_none() {
        serial = AdbManager::try_auto_reconnect(&state).await;
    }
    AdbManager::trigger_shutter(serial.as_deref()).await
}

/// Testa captura de foto e download imediato do celular via ADB (suporta serial específico para múltiplos celulares)
#[tauri::command]
pub async fn test_adb_photo_capture(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
    remote_path: Option<String>,
    serial_override: Option<String>,
    camera_id: Option<String>,
    camera_name: Option<String>,
) -> Result<AdbPhotoEvent, String> {
    let mut serial = serial_override
        .filter(|s| !s.trim().is_empty())
        .or(state.adb_active_serial.read().await.clone());
    if serial.is_none() {
        serial = AdbManager::try_auto_reconnect(&state).await;
    }

    let counter_before = state.snapshot_counter.load(Ordering::SeqCst);

    // 1. Envia sinal de disparo para o celular selecionado
    let _ = AdbManager::trigger_shutter(serial.as_deref()).await;

    // 2. Aguarda 1.5s para o celular processar e salvar a imagem
    tokio::time::sleep(std::time::Duration::from_millis(1500)).await;

    let cam_id_clean = camera_id.clone().unwrap_or_else(|| "celular_adb".to_string());
    let folder_name = if cam_id_clean == "celular_adb" || cam_id_clean == "celular" {
        "fotos_celular".to_string()
    } else if cam_id_clean.starts_with("fotos_") {
        cam_id_clean.clone()
    } else {
        format!("fotos_{}", cam_id_clean)
    };

    let target_dir = match &*state.current_session.read().await {
        Some(s) if s.is_active => FfmpegManager::resolve_path(&s.session_path).join(&folder_name),
        _ => {
            let base_raw = state.base_output_dir.read().await.to_string_lossy().to_string();
            FfmpegManager::resolve_path(&base_raw).join("fotos_teste_celular")
        }
    };
    let _ = fs::create_dir_all(&target_dir);

    let counter_after = state.snapshot_counter.load(Ordering::SeqCst);
    let idx = if counter_after > counter_before {
        counter_after
    } else {
        state.snapshot_counter.fetch_add(1, Ordering::SeqCst) + 1
    };

    let mut event = AdbManager::pull_latest_photo(&target_dir, remote_path.as_deref(), idx, serial.as_deref()).await?;
    event.camera_id = Some(cam_id_clean);
    event.camera_name = Some(camera_name.unwrap_or_else(|| "Celular Android (ADB)".to_string()));

    // Registra tanto o nome remoto original quanto o nome local em seen_adb_photos para o polling worker não puxar duplicado
    {
        let mut seen = state.seen_adb_photos.lock().await;
        seen.insert(event.filename.clone());
        if let Some(ref rem) = event.remote_filename {
            seen.insert(rem.clone());
        }
    }

    // Emite para o frontend
    let _ = app.emit("adb-new-photo", &event);
    Ok(event)
}


/// Inicia o monitoramento inteligente e contínuo de fotos do celular via ADB
#[tauri::command]
pub async fn start_adb_monitoring(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
) -> Result<String, String> {
    let procs = state.processes.lock().await;
    if procs.adb_task_running.load(Ordering::SeqCst) {
        return Ok("Monitoramento ADB já está em execução.".into());
    }
    procs.adb_task_running.store(true, Ordering::SeqCst);
    AdbManager::start_polling_worker(app.clone(), (*state).clone());
    Ok("Monitoramento contínuo de fotos do celular via ADB ativado com sucesso.".into())
}

/// Pausa o monitoramento de fotos via ADB
#[tauri::command]
pub async fn stop_adb_monitoring(state: State<'_, Arc<AppState>>) -> Result<String, String> {
    let procs = state.processes.lock().await;
    procs.adb_task_running.store(false, Ordering::SeqCst);
    Ok("Monitoramento ADB desativado.".into())
}

/// Inicia uma Sessão de Gravação Multicâmera e Monitoramento ADB
#[tauri::command]
pub async fn start_session(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
    cameras: Vec<CameraConfig>,
    base_dir: Option<String>,
    _power_saving: bool,
) -> Result<SessionMetadata, String> {
    if state.is_session_active.load(Ordering::SeqCst) {
        return Err("Já existe uma sessão de gravação ativa em andamento.".into());
    }

    let timestamp = Local::now().format("%Y-%m-%d_%H-%M-%S").to_string();
    let session_name = format!("sessao_{}", timestamp);

    let base_path = match base_dir {
        Some(dir) if !dir.trim().is_empty() && dir.trim() != "~" => {
            let resolved = FfmpegManager::resolve_path(&dir);
            *state.base_output_dir.write().await = resolved.clone();
            resolved
        }
        _ => {
            let current = state.base_output_dir.read().await.to_string_lossy().to_string();
            FfmpegManager::resolve_path(&current)
        }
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

    // Salva as câmeras configuradas no estado global para que todos os workers tenham acesso
    {
        let mut cams_guard = state.cameras.write().await;
        cams_guard.clear();
        for cam in &cameras {
            cams_guard.insert(cam.id.clone(), cam.clone());
        }
    }

    // Inicia gravação contínua de vídeo bruto para todas as câmeras habilitadas (exceto se marcadas como apenas Live View)
    for cam in &cameras {
        let is_rtsp = matches!(cam.camera_type, crate::state::CameraType::Rtsp);

        // Garante que o worker RTSP esteja ativo para alimentar tanto o preview quanto a gravação contínua e snapshots
        if cam.enabled && is_rtsp {
            let needs_worker = match procs.preview_processes.get_mut(&cam.id) {
                Some(child) => !matches!(child.try_wait(), Ok(None)),
                None => true,
            };
            if needs_worker {
                if let Ok(worker_child) = CameraManager::start_rtsp_preview_worker(app.clone(), (*state).clone(), cam.id.clone(), cam.source.clone()) {
                    procs.preview_processes.insert(cam.id.clone(), worker_child);
                }
            }
        }

        if cam.enabled && cam.record_continuous_video && !cam.live_view_only {
            let output_video_file = videos_dir.join(format!("{}.mp4", cam.id));
            
            match FfmpegManager::start_continuous_recording(&cam.id, &cam.source, is_rtsp, &output_video_file) {
                Ok(child) => {
                    procs.continuous_video_processes.insert(cam.id.clone(), child);
                    cameras_recorded.push(cam.name.clone());
                    log::info!("Iniciada gravação contínua para câmera: {} em {}", cam.name, output_video_file.display());
                }
                Err(e) => {
                    log::error!("Erro ao iniciar FFmpeg para câmera {}: {}", cam.name, e);
                }
            }
        }

        // Se a câmera captura fotos para timelapse (ou se não for apenas live view), cria diretório exclusivo
        if cam.enabled && (cam.capture_timelapse_photo || !cam.live_view_only) {
            let cam_photos_dir = session_dir.join(format!("fotos_{}", cam.id));
            let _ = fs::create_dir_all(&cam_photos_dir);
        }
    }

    // Configura e inicia o worker de monitoramento ADB se o celular estiver habilitado e cria pastas para celulares extras
    let adb_conf = state.adb_config.read().await.clone();
    for extra_dev in &adb_conf.devices {
        if extra_dev.enabled {
            let extra_dir = session_dir.join(format!("fotos_{}", extra_dev.id));
            let _ = fs::create_dir_all(&extra_dir);
        }
    }
    if adb_conf.enabled || adb_conf.devices.iter().any(|d| d.enabled) {
        if !procs.adb_task_running.load(Ordering::SeqCst) {
            procs.adb_task_running.store(true, Ordering::SeqCst);
            AdbManager::start_polling_worker(app.clone(), (*state).clone());
        }
    }

    state.is_session_active.store(true, Ordering::SeqCst);
    state.snapshot_counter.store(0, Ordering::SeqCst);

    // Garante que o daemon de monitoramento em segundo plano esteja ativo
    crate::notifications::NotificationsManager::start_background_monitor(app.clone(), (*state).clone());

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

/// Encerra a sessão ativa com segurança e finaliza todos os vídeos brutos no disco
#[tauri::command]
pub async fn stop_session(state: State<'_, Arc<AppState>>) -> Result<String, String> {
    if !state.is_session_active.load(Ordering::SeqCst) {
        return Err("Nenhuma sessão ativa para encerrar.".into());
    }

    state.terminate_all_subprocesses().await;

    let mut session_path_to_finalize: Option<PathBuf> = None;
    if let Some(ref mut session) = *state.current_session.write().await {
        session.is_active = false;
        session.total_snapshots = state.snapshot_counter.load(Ordering::SeqCst);
        session_path_to_finalize = Some(FfmpegManager::resolve_path(&session.session_path));
    }

    if let Some(s_dir) = session_path_to_finalize {
        FfmpegManager::finalize_raw_videos_in_session(&s_dir).await;
    }

    Ok("Sessão finalizada com sucesso. Todos os vídeos brutos e fotos foram salvos no disco.".into())
}

#[derive(Debug, Clone, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CameraPhotoEvent {
    pub camera_id: String,
    pub camera_name: String,
    pub filename: String,
    pub local_path: String,
    pub timestamp: String,
    pub snapshot_index: u32,
    pub size_bytes: u64,
    pub preview_url: Option<String>,
}

#[derive(Debug, Clone, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SessionPhotoItem {
    pub camera_id: String,
    pub filename: String,
    pub full_path: String,
    pub size_bytes: u64,
    pub modified_timestamp: u64,
    pub preview_url: Option<String>,
    pub is_valid: bool,
}

/// Disparo Manual de Foto (simulação de camada da impressora ou pulso de teste)
/// Dispara celular via ADB e todas as câmeras habilitadas em PARALELO SIMULTÂNEO
#[tauri::command]
pub async fn trigger_manual_snapshot(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
    cameras: Vec<CameraConfig>,
) -> Result<u32, String> {
    if !state.is_session_active.load(Ordering::SeqCst) {
        return Err("Inicie uma sessão antes de realizar disparos.".into());
    }

    let idx = state.snapshot_counter.fetch_add(1, Ordering::SeqCst) + 1;
    // Clona apenas o caminho da sessão e solta o RwLock imediatamente para não bloquear stop_session / delete_project
    let session_path_opt = {
        let session_guard = state.current_session.read().await;
        session_guard.as_ref().map(|s| s.session_path.clone())
    };
    
    if let Some(session_path) = session_path_opt {
        let session_dir = FfmpegManager::resolve_path(&session_path);
        let timestamp_str = Local::now().format("%Y%m%d_%H%M%S%.3f").to_string();

        // 1. Disparo de celular principal e celulares extras via ADB em paralelo
        let adb_conf = state.adb_config.read().await.clone();
        let serial = state.adb_active_serial.read().await.clone();
        let app_adb = app.clone();
        let state_adb = (*state).clone();
        let s_dir_adb = session_dir.clone();
        let adb_fut = async move {
            if adb_conf.enabled {
                if let Err(err) = AdbManager::trigger_shutter(serial.as_deref()).await {
                    crate::notifications::NotificationsManager::notify(
                        Some(&app_adb),
                        &state_adb,
                        "🚨 Erro no Disparo ADB (Celular Principal)",
                        &format!("Não foi possível acionar o obturador do celular no disparo #{}: {}", idx, err),
                        "error",
                        "adb_error",
                        Some("adb_shutter_err"),
                    )
                    .await;
                }
            }

            // Dispara e coleta fotos dos celulares secundários habilitados (evitando duplicar o celular principal)
            for extra_dev in adb_conf.devices {
                if extra_dev.enabled && extra_dev.sync_shutter_on_trigger {
                    let app_extra = app_adb.clone();
                    let s_dir_extra = s_dir_adb.clone();
                    let primary_serial_clone = serial.clone();
                    tauri::async_runtime::spawn(async move {
                        let target_serial = extra_dev
                            .serial
                            .as_deref()
                            .filter(|s| !s.trim().is_empty())
                            .or_else(|| {
                                let w = extra_dev.wifi_address.trim();
                                if !w.is_empty() { Some(w) } else { None }
                            });
                        if let (Some(ts), Some(ps)) = (target_serial, primary_serial_clone.as_deref()) {
                            if ts == ps {
                                return;
                            }
                        }
                        if let Some(serial_str) = target_serial {
                            let _ = AdbManager::trigger_shutter(Some(serial_str)).await;
                            tokio::time::sleep(std::time::Duration::from_millis(1400)).await;
                            let dev_dir = s_dir_extra.join(format!("fotos_{}", extra_dev.id));
                            let _ = tokio::fs::create_dir_all(&dev_dir).await;
                            if let Ok(mut evt) = AdbManager::pull_latest_photo(
                                &dev_dir,
                                Some(&extra_dev.remote_path),
                                idx,
                                Some(serial_str),
                            )
                            .await
                            {
                                evt.camera_id = Some(extra_dev.id.clone());
                                evt.camera_name = Some(extra_dev.name.clone());
                                let _ = app_extra.emit("adb-new-photo", &evt);
                            }
                        }
                    });
                }
            }
        };

        // 2. Disparo de todas as câmeras em paralelo absoluto
        let cameras_to_use: Vec<CameraConfig> = if !cameras.is_empty() {
            let mut cams_guard = state.cameras.write().await;
            for c in &cameras {
                cams_guard.insert(c.id.clone(), c.clone());
            }
            cameras
        } else {
            state.cameras.read().await.values().cloned().collect()
        };

        let active_cams: Vec<_> = cameras_to_use
            .into_iter()
            .filter(|c| c.enabled && (c.capture_timelapse_photo || !c.live_view_only))
            .collect();

        let cam_futs = active_cams.into_iter().map(|cam| {
            let s_dir = session_dir.clone();
            let ts = timestamp_str.clone();
            let app_h = app.clone();
            let state_c = (*state).clone();
            tauri::async_runtime::spawn(async move {
                let cam_dir = s_dir.join(format!("fotos_{}", cam.id));
                let filename = format!("{}_frame_{:05}_{}.jpg", cam.id, idx, ts);
                let snapshot_file = cam_dir.join(&filename);
                let is_rtsp = matches!(cam.camera_type, crate::state::CameraType::Rtsp);

                match FfmpegManager::capture_snapshot_frame(&cam.id, &cam.source, is_rtsp, &snapshot_file).await {
                    Ok(()) => {
                        if let Ok(meta) = tokio::fs::metadata(&snapshot_file).await {
                            let size = meta.len();
                            let preview_url = if size > 0 && size < 2_000_000 {
                                tokio::fs::read(&snapshot_file).await.ok().map(|b| {
                                    format!("data:image/jpeg;base64,{}", base64::prelude::BASE64_STANDARD.encode(&b))
                                })
                            } else {
                                None
                            };

                            let evt = CameraPhotoEvent {
                                camera_id: cam.id.clone(),
                                camera_name: cam.name.clone(),
                                filename,
                                local_path: snapshot_file.to_string_lossy().to_string(),
                                timestamp: Local::now().format("%H:%M:%S").to_string(),
                                snapshot_index: idx,
                                size_bytes: size,
                                preview_url,
                            };
                            let _ = app_h.emit("camera-new-photo", &evt);
                        }
                    }
                    Err(e) => {
                        log::warn!("Aviso: Falha ao capturar snapshot da câmera {} ({}): {}", cam.name, cam.id, e);
                        let dedupe = format!("cam_manual_snap_err_{}", cam.id);
                        crate::notifications::NotificationsManager::notify(
                            Some(&app_h),
                            &state_c,
                            "🚨 Erro na Captura da Câmera",
                            &format!("Falha ao capturar foto da câmera '{}' (Disparo #{}): {}", cam.name, idx, e),
                            "error",
                            "camera_error",
                            Some(&dedupe),
                        )
                        .await;
                    }
                }
            })
        });

        // Aguarda celular e câmeras simultaneamente
        let _ = tokio::join!(adb_fut, async {
            for f in cam_futs {
                let _ = f.await;
            }
        });
    }

    Ok(idx)
}

/// Renderiza o timelapse com FFmpeg multithread seguro, controle de RAM, progresso em tempo real e notificação desktop
#[tauri::command]
pub async fn render_timelapse(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
    req: TimelapseRenderRequest,
) -> Result<String, String> {
    match FfmpegManager::render_timelapse(Some(app.clone()), req).await {
        Ok(out_path) => {
            let fname = std::path::Path::new(&out_path)
                .file_name()
                .and_then(|s| s.to_str())
                .unwrap_or(&out_path);
            crate::notifications::NotificationsManager::notify(
                Some(&app),
                &state,
                "🎬 Timelapse Renderizado com Sucesso!",
                &format!("O vídeo '{}' foi exportado e salvo no projeto.", fname),
                "success",
                "render_complete",
                None,
            )
            .await;
            Ok(out_path)
        }
        Err(err) => {
            let short_err = err.lines().last().unwrap_or(&err);
            crate::notifications::NotificationsManager::notify(
                Some(&app),
                &state,
                "❌ Falha na Renderização do Timelapse",
                &format!("Ocorreu um erro durante a codificação FFmpeg: {}", short_err),
                "error",
                "render_complete",
                None,
            )
            .await;
            Err(err)
        }
    }
}

/// Lista todas as fotos de uma sessão no disco com metadados para a aba Estúdio
#[tauri::command]
pub async fn list_session_photos(session_path: String) -> Result<Vec<SessionPhotoItem>, String> {
    let session_dir = FfmpegManager::resolve_path(&session_path);
    if !session_dir.exists() {
        return Ok(Vec::new());
    }

    let mut items = Vec::new();
    let mut entries = tokio::fs::read_dir(&session_dir)
        .await
        .map_err(|e| format!("Erro ao ler pasta da sessão: {}", e))?;

    while let Ok(Some(entry)) = entries.next_entry().await {
        let path = entry.path();
        if path.is_dir() {
            let folder_name = entry.file_name().to_string_lossy().to_string();
            if folder_name.starts_with("fotos_") {
                let raw_cam_id = folder_name.strip_prefix("fotos_").unwrap_or(&folder_name);
                let cam_id = if raw_cam_id == "celular" {
                    "celular_adb".to_string()
                } else {
                    raw_cam_id.to_string()
                };
                if let Ok(mut sub_entries) = tokio::fs::read_dir(&path).await {
                    while let Ok(Some(file_entry)) = sub_entries.next_entry().await {
                        let fpath = file_entry.path();
                        if let Some(ext) = fpath.extension().and_then(|s| s.to_str()) {
                            let ext_lower = ext.to_lowercase();
                            if ext_lower == "jpg" || ext_lower == "jpeg" || ext_lower == "png" {
                                if let Ok(meta) = file_entry.metadata().await {
                                    let size = meta.len();
                                    let modified = meta.modified()
                                        .ok()
                                        .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
                                        .map(|d| d.as_secs())
                                        .unwrap_or(0);

                                    // Para os primeiros 8 frames leves, gera preview em base64 direto (os demais são carregados sob demanda)
                                    let mime = if ext_lower == "png" { "image/png" } else { "image/jpeg" };
                                    let preview_url = if items.len() < 8 && size > 0 && size < 600_000 {
                                        tokio::fs::read(&fpath).await.ok().map(|b| {
                                            format!("data:{};base64,{}", mime, base64::prelude::BASE64_STANDARD.encode(&b))
                                        })
                                    } else {
                                        None
                                    };

                                    items.push(SessionPhotoItem {
                                        camera_id: cam_id.clone(),
                                        filename: file_entry.file_name().to_string_lossy().to_string(),
                                        full_path: fpath.to_string_lossy().to_string(),
                                        size_bytes: size,
                                        modified_timestamp: modified,
                                        preview_url,
                                        is_valid: size > 1024,
                                    });
                                }
                            }
                        }
                    }
                }
            }
        }
    }

    // Ordena as fotos por nome de arquivo para sequência correta de timeline
    items.sort_by(|a, b| a.filename.cmp(&b.filename));
    Ok(items)
}

/// Carrega uma foto do disco local e converte em Data URL base64 sob demanda
#[tauri::command]
pub async fn get_photo_data_url(file_path: String) -> Result<String, String> {
    let p = FfmpegManager::resolve_path(&file_path);
    if !p.exists() {
        return Err("Arquivo não existe".into());
    }
    let bytes = tokio::fs::read(&p)
        .await
        .map_err(|e| format!("Erro ao ler imagem: {}", e))?;
    let ext = p.extension().and_then(|s| s.to_str()).unwrap_or("jpeg").to_lowercase();
    let mime = if ext == "png" { "image/png" } else { "image/jpeg" };
    Ok(format!("data:{};base64,{}", mime, base64::prelude::BASE64_STANDARD.encode(&bytes)))
}

/// Carrega um vídeo MP4 do disco local e converte em Data URL base64 para reprodução em Blob URL no WebView2 (com proteção de RAM)
#[tauri::command]
pub async fn get_video_data_url(file_path: String) -> Result<String, String> {
    let p = FfmpegManager::resolve_path(&file_path);
    if !p.exists() {
        return Err(format!("Arquivo de vídeo não encontrado: {}", p.display()));
    }
    let meta = tokio::fs::metadata(&p)
        .await
        .map_err(|e| format!("Erro ao ler metadados do vídeo: {}", e))?;
    if meta.len() > 150 * 1024 * 1024 {
        return Err("Vídeo acima de 150 MB: usando stream direto do disco para economizar memória RAM.".into());
    }
    let bytes = tokio::fs::read(&p)
        .await
        .map_err(|e| format!("Erro ao ler vídeo do disco: {}", e))?;
    Ok(format!(
        "data:video/mp4;base64,{}",
        base64::prelude::BASE64_STANDARD.encode(&bytes)
    ))
}

/// Inspeciona arquivo de vídeo e valida integridade, átomo moov e duração
#[tauri::command]
pub async fn verify_video_file(file_path: String) -> Result<crate::ffmpeg::VideoIntegrityResult, String> {
    let p = FfmpegManager::resolve_path(&file_path);
    FfmpegManager::verify_video_file(&p).await
}

/// Repara vídeo corrompido ou sem fechamento de container MP4
#[tauri::command]
pub async fn repair_video_file(file_path: String) -> Result<String, String> {
    let p = FfmpegManager::resolve_path(&file_path);
    FfmpegManager::repair_corrupted_video(&p).await
}

/// Consulta telemetria em tempo real da impressora 3D e sincroniza no monitor em segundo plano
#[tauri::command]
pub async fn get_printer_telemetry(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
    config: PrinterConfig,
) -> Result<PrinterTelemetry, String> {
    *state.printer_config.write().await = Some(config.clone());
    crate::notifications::NotificationsManager::start_background_monitor(app, (*state).clone());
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

    // Se já houver um preview rodando e ativo para essa câmera, reaproveita sem matar a conexão RTSP
    if let Some(existing) = procs.preview_processes.get_mut(&camera_id) {
        if let Ok(None) = existing.try_wait() {
            return Ok("Preview RTSP já ativo".into());
        }
    }
    if let Some(mut existing) = procs.preview_processes.remove(&camera_id) {
        let pid = existing.id();
        let _ = existing.kill().await;
        let _ = existing.wait().await;
        if let Some(p) = pid {
            crate::process_utils::unregister_child_pid(p);
        }
    }

    match CameraManager::start_rtsp_preview_worker(app, (*state).clone(), camera_id.clone(), source) {
        Ok(child) => {
            procs.preview_processes.insert(camera_id, child);
            Ok("Preview RTSP iniciado com sucesso".into())
        }
        Err(e) => Err(format!("Falha ao iniciar preview RTSP: {}", e)),
    }
}

/// Encerra o streaming de preview de uma câmera RTSP (exceto se houver gravação de sessão ativa)
#[tauri::command]
pub async fn stop_camera_preview(
    state: State<'_, Arc<AppState>>,
    camera_id: String,
) -> Result<String, String> {
    if state.is_session_active.load(Ordering::SeqCst) {
        return Ok("Mantendo worker RTSP em execução para a sessão ativa".into());
    }
    let mut procs = state.processes.lock().await;
    if let Some(mut child) = procs.preview_processes.remove(&camera_id) {
        let pid = child.id();
        let _ = child.kill().await;
        let _ = child.wait().await;
        if let Some(p) = pid {
            crate::process_utils::unregister_child_pid(p);
        }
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
    #[serde(default)]
    pub notification_config: Option<crate::notifications::NotificationConfig>,
    #[serde(default)]
    pub printer_config: Option<crate::printer_api::PrinterConfig>,
}

/// Salva permanentemente as configurações de câmeras, ADB e notificações no disco e sincroniza com o AppState
#[tauri::command]
pub async fn save_app_config(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
    cameras: Vec<crate::state::CameraConfig>,
    adb_config: crate::state::AdbConfig,
    base_output_dir: Option<String>,
    notification_config: Option<crate::notifications::NotificationConfig>,
    printer_config: Option<crate::printer_api::PrinterConfig>,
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
        *state.base_output_dir.write().await = FfmpegManager::resolve_path(dir);
    }
    if let Some(ref n_cfg) = notification_config {
        *state.notification_config.write().await = n_cfg.clone();
    }
    if let Some(ref p_cfg) = printer_config {
        *state.printer_config.write().await = Some(p_cfg.clone());
    }

    // Garante que o daemon em segundo plano esteja ativo
    crate::notifications::NotificationsManager::start_background_monitor(app, (*state).clone());

    // 2. Persistir no diretório de configuração do usuário
    let config_dir = dirs::config_dir()
        .unwrap_or_else(|| PathBuf::from("."))
        .join("PrintPulseStudio");
    let _ = fs::create_dir_all(&config_dir);
    let config_path = config_dir.join("config.json");

    let current_notif = state.notification_config.read().await.clone();
    let current_printer = state.printer_config.read().await.clone();

    let payload = AppConfigFile {
        cameras: Some(cameras),
        adb_config: Some(adb_config),
        base_output_dir,
        notification_config: Some(current_notif),
        printer_config: current_printer,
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
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
) -> Result<AppConfigFile, String> {
    let config_dir = dirs::config_dir()
        .unwrap_or_else(|| PathBuf::from("."))
        .join("PrintPulseStudio");
    let config_path = config_dir.join("config.json");

    crate::notifications::NotificationsManager::start_background_monitor(app, (*state).clone());

    if !config_path.exists() {
        return Ok(AppConfigFile {
            cameras: None,
            adb_config: None,
            base_output_dir: None,
            notification_config: Some(state.notification_config.read().await.clone()),
            printer_config: None,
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
        *state.base_output_dir.write().await = FfmpegManager::resolve_path(dir);
    }
    if let Some(ref n_cfg) = config.notification_config {
        *state.notification_config.write().await = n_cfg.clone();
    }
    if let Some(ref p_cfg) = config.printer_config {
        *state.printer_config.write().await = Some(p_cfg.clone());
    }

    Ok(config)
}

#[derive(Debug, Clone, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProjectItem {
    pub id: String,
    pub name: String,
    pub path: String,
    pub created_time: String,
    pub total_photos: u32,
    pub camera_folders: Vec<String>,
    pub rendered_videos: Vec<String>,
    pub size_bytes: u64,
    pub is_active: bool,
}

/// Lista todos os projetos e sessões de timelapses no disco nativo
#[tauri::command]
pub async fn list_projects(state: State<'_, Arc<AppState>>) -> Result<Vec<ProjectItem>, String> {
    let raw_base = state.base_output_dir.read().await.to_string_lossy().to_string();
    let base_dir = FfmpegManager::resolve_path(&raw_base);
    if !base_dir.exists() {
        let _ = tokio::fs::create_dir_all(&base_dir).await;
    }

    let active_session_path = {
        let s_guard = state.current_session.read().await;
        s_guard.as_ref().map(|s| s.session_path.clone())
    };

    let mut projects = Vec::new();
    let mut entries = match tokio::fs::read_dir(&base_dir).await {
        Ok(e) => e,
        Err(e) => return Err(format!("Erro ao ler diretório de projetos: {}", e)),
    };

    while let Ok(Some(entry)) = entries.next_entry().await {
        let path = entry.path();
        if path.is_dir() {
            let folder_name = entry.file_name().to_string_lossy().to_string();
            // Ignora pastas internas do sistema, pastas ocultas, lixeira segura e pasta de fotos de teste
            if folder_name.starts_with('_')
                || folder_name.starts_with('.')
                || folder_name.eq_ignore_ascii_case("fotos_teste_celular")
            {
                continue;
            }
            let mut total_photos = 0u32;
            let mut camera_folders = Vec::new();
            let mut rendered_videos = Vec::new();
            let mut total_size = 0u64;

            if let Ok(mut sub_entries) = tokio::fs::read_dir(&path).await {
                while let Ok(Some(sub)) = sub_entries.next_entry().await {
                    let sub_path = sub.path();
                    let sub_name = sub.file_name().to_string_lossy().to_string();

                    if sub_path.is_dir() {
                        if sub_name.starts_with("fotos_") {
                            camera_folders.push(sub_name);
                            if let Ok(mut photo_entries) = tokio::fs::read_dir(&sub_path).await {
                                while let Ok(Some(p)) = photo_entries.next_entry().await {
                                    if let Ok(m) = p.metadata().await {
                                        total_size += m.len();
                                        total_photos += 1;
                                    }
                                }
                            }
                        } else if sub_name == "videos_brutos" {
                            if let Ok(mut v_entries) = tokio::fs::read_dir(&sub_path).await {
                                while let Ok(Some(v)) = v_entries.next_entry().await {
                                    if let Ok(m) = v.metadata().await {
                                        total_size += m.len();
                                        let vname = v.file_name().to_string_lossy().to_string();
                                        if m.len() > 256
                                            && m.len() < 150 * 1024 * 1024
                                            && !vname.starts_with("fixed_")
                                            && !vname.starts_with("_tmp_")
                                            && !vname.ends_with("_fixing_tmp.mp4")
                                        {
                                            rendered_videos.push(format!("videos_brutos/{}", vname));
                                        }
                                    }
                                }
                            }
                        }
                    } else if let Some(ext) = sub_path.extension().and_then(|s| s.to_str()) {
                        let ext_l = ext.to_lowercase();
                        if (ext_l == "mp4" || ext_l == "mkv")
                            && !sub_name.starts_with("_tmp_")
                            && !sub_name.ends_with("_fixing_tmp.mp4")
                        {
                            if let Ok(m) = sub.metadata().await {
                                total_size += m.len();
                                if m.len() > 128 {
                                    rendered_videos.push(sub_name);
                                }
                            }
                        }
                    }
                }
            }

            // Ordena vídeos para que as renderizações principais fiquem no topo (mais recentes primeiro) e vídeos brutos depois
            rendered_videos.sort_by(|a, b| {
                let a_raw = a.starts_with("videos_brutos/");
                let b_raw = b.starts_with("videos_brutos/");
                match (a_raw, b_raw) {
                    (false, true) => std::cmp::Ordering::Less,
                    (true, false) => std::cmp::Ordering::Greater,
                    _ => b.cmp(a),
                }
            });

            let path_str = path.to_string_lossy().to_string();
            let is_active = active_session_path.as_deref() == Some(&path_str);

            let created_time = entry.metadata().await
                .ok()
                .and_then(|m| m.created().or_else(|_| m.modified()).ok())
                .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
                .map(|d| {
                    chrono::DateTime::from_timestamp(d.as_secs() as i64, 0)
                        .map(|dt| dt.format("%d/%m/%Y %H:%M").to_string())
                        .unwrap_or_else(|| "Recente".into())
                })
                .unwrap_or_else(|| "Recente".into());

            projects.push(ProjectItem {
                id: folder_name.clone(),
                name: folder_name,
                path: path_str,
                created_time,
                total_photos,
                camera_folders,
                rendered_videos,
                size_bytes: total_size,
                is_active,
            });
        }
    }

    projects.sort_by(|a, b| b.id.cmp(&a.id));
    Ok(projects)
}

/// Abre pasta no Explorador de Arquivos do Sistema Operacional (Windows Explorer, Finder ou XDG)
#[tauri::command]
pub async fn open_folder_in_os(folder_path: String) -> Result<String, String> {
    let p = FfmpegManager::resolve_path(&folder_path);
    if !p.exists() {
        return Err(format!("A pasta informada não existe no disco: {}", p.display()));
    }

    let target_str = p.to_string_lossy().to_string();

    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        std::process::Command::new("explorer")
            .arg(&target_str)
            .creation_flags(0x08000000)
            .spawn()
            .map_err(|e| format!("Falha ao abrir Explorer: {}", e))?;
    }

    #[cfg(target_os = "linux")]
    {
        std::process::Command::new("xdg-open")
            .arg(&target_str)
            .spawn()
            .map_err(|e| format!("Falha ao abrir gerenciador de arquivos: {}", e))?;
    }

    #[cfg(target_os = "macos")]
    {
        std::process::Command::new("open")
            .arg(&target_str)
            .spawn()
            .map_err(|e| format!("Falha ao abrir Finder: {}", e))?;
    }

    Ok("Pasta aberta no sistema operacional".into())
}

/// Move um projeto/sessão com segurança para a Lixeira do Windows (ou pasta _Lixeira_Projetos)
/// liberando antes quaisquer processos ou handles abertos — nunca apaga permanentemente por acidente
#[tauri::command]
pub async fn delete_project(
    state: State<'_, Arc<AppState>>,
    project_path: String,
) -> Result<String, String> {
    let target_dir = FfmpegManager::resolve_path(&project_path);
    if !target_dir.exists() {
        return Ok("A pasta do projeto já foi removida.".into());
    }

    // Proteção contra exclusão acidental de diretórios raiz ou da própria pasta base de projetos
    if target_dir.parent().is_none() {
        return Err("Operação bloqueada por segurança: não é permitido excluir um diretório raiz.".into());
    }
    let raw_base = state.base_output_dir.read().await.to_string_lossy().to_string();
    let base_dir = FfmpegManager::resolve_path(&raw_base);
    if target_dir == base_dir {
        return Err("Operação bloqueada por segurança: não é permitido excluir a pasta raiz de projetos.".into());
    }

    // Se a sessão a ser excluída for a sessão atual, encerra os subprocessos de gravação primeiro
    let is_target_current = {
        let s_guard = state.current_session.read().await;
        if let Some(ref s) = *s_guard {
            FfmpegManager::resolve_path(&s.session_path) == target_dir
        } else {
            false
        }
    };

    if is_target_current {
        state.terminate_all_subprocesses().await;
        *state.current_session.write().await = None;
    }

    let orig_name = target_dir
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("projeto")
        .to_string();

    // 1. No Windows, envia com segurança para a Lixeira do Windows (Recycle Bin) via Shell API (.NET VisualBasic)
    #[cfg(target_os = "windows")]
    {
        let escaped = target_dir.to_string_lossy().replace('\'', "''");
        let ps_script = format!(
            "Add-Type -AssemblyName Microsoft.VisualBasic; [Microsoft.VisualBasic.FileIO.FileSystem]::DeleteDirectory('{}', 'OnlyErrorDialogs', 'SendToRecycleBin')",
            escaped
        );
        for attempt in 0..3 {
            let out = crate::process_utils::create_async_command("powershell")
                .args([
                    "-NoProfile",
                    "-NonInteractive",
                    "-WindowStyle",
                    "Hidden",
                    "-Command",
                    &ps_script,
                ])
                .output()
                .await;

            if let Ok(res) = out {
                if res.status.success() || !target_dir.exists() {
                    return Ok(format!(
                        "Projeto '{}' movido com segurança para a Lixeira do Windows (restaurável a qualquer momento).",
                        orig_name
                    ));
                }
            }
            if attempt < 2 {
                tokio::time::sleep(std::time::Duration::from_millis(250)).await;
            }
        }
    }

    // 2. Fallback seguro (Linux/macOS ou se a Lixeira do Windows estiver desativada/em unidade de rede):
    //    move para uma pasta interna '_Lixeira_Projetos' em vez de apagar permanentemente
    let trash_root = target_dir
        .parent()
        .map(|p| p.join("_Lixeira_Projetos"))
        .unwrap_or_else(|| base_dir.join("_Lixeira_Projetos"));
    let _ = tokio::fs::create_dir_all(&trash_root).await;

    let stamp = Local::now().format("%Y%m%d_%H%M%S").to_string();
    let trash_dest = trash_root.join(format!("{}_{}", orig_name, stamp));

    for attempt in 0..4 {
        match tokio::fs::rename(&target_dir, &trash_dest).await {
            Ok(()) => {
                return Ok(format!(
                    "Projeto '{}' movido com segurança para a lixeira interna '{}'.",
                    orig_name,
                    trash_dest.display()
                ));
            }
            Err(e) => {
                if attempt == 3 {
                    return Err(format!(
                        "Não foi possível mover a pasta {} para a lixeira (verifique se algum vídeo está aberto em outro programa): {}",
                        target_dir.display(),
                        e
                    ));
                }
                tokio::time::sleep(std::time::Duration::from_millis(250)).await;
            }
        }
    }

    Ok("Projeto movido para a lixeira.".into())
}

/// Abre o seletor nativo de pastas do sistema operacional para escolher onde salvar todos os projetos e timelapses
#[tauri::command]
pub async fn pick_output_folder(
    state: State<'_, Arc<AppState>>,
) -> Result<Option<String>, String> {
    let mut selected: Option<String> = None;

    #[cfg(target_os = "windows")]
    {
        let ps_script = "Add-Type -AssemblyName System.Windows.Forms; $f = New-Object System.Windows.Forms.FolderBrowserDialog; $f.Description = 'Selecione a pasta onde salvar os projetos e timelapses do PrintPulse Studio'; $f.ShowNewFolderButton = $true; $top = New-Object System.Windows.Forms.Form; $top.TopMost = $true; if ($f.ShowDialog($top) -eq 'OK') { [Console]::OutputEncoding = [System.Text.Encoding]::UTF8; Write-Output $f.SelectedPath }";
        let mut cmd = crate::process_utils::create_async_command("powershell");
        cmd.args(["-NoProfile", "-STA", "-Command", ps_script]);
        if let Ok(out) = cmd.output().await {
            if out.status.success() {
                let path_str = String::from_utf8_lossy(&out.stdout).trim().to_string();
                if !path_str.is_empty() {
                    selected = Some(path_str);
                }
            }
        }
    }

    #[cfg(target_os = "linux")]
    {
        let mut cmd = crate::process_utils::create_async_command("zenity");
        cmd.args(["--file-selection", "--directory", "--title=Selecionar pasta de salvamento"]);
        if let Ok(out) = cmd.output().await {
            if out.status.success() {
                let path_str = String::from_utf8_lossy(&out.stdout).trim().to_string();
                if !path_str.is_empty() {
                    selected = Some(path_str);
                }
            }
        }
    }

    #[cfg(target_os = "macos")]
    {
        let mut cmd = crate::process_utils::create_async_command("osascript");
        cmd.args(["-e", "POSIX path of (choose folder with prompt \"Selecione a pasta de salvamento:\")"]);
        if let Ok(out) = cmd.output().await {
            if out.status.success() {
                let path_str = String::from_utf8_lossy(&out.stdout).trim().to_string();
                if !path_str.is_empty() {
                    selected = Some(path_str);
                }
            }
        }
    }

    if let Some(ref folder) = selected {
        let resolved = FfmpegManager::resolve_path(folder);
        let _ = tokio::fs::create_dir_all(&resolved).await;
        *state.base_output_dir.write().await = resolved;
    }

    Ok(selected)
}

/// Retorna as configurações atuais de notificações desktop
#[tauri::command]
pub async fn get_notification_config(
    state: State<'_, Arc<AppState>>,
) -> Result<crate::notifications::NotificationConfig, String> {
    Ok(state.notification_config.read().await.clone())
}

/// Salva configurações de notificações desktop e monitor em segundo plano
#[tauri::command]
pub async fn save_notification_config(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
    config: crate::notifications::NotificationConfig,
) -> Result<String, String> {
    *state.notification_config.write().await = config;
    crate::notifications::NotificationsManager::start_background_monitor(app, (*state).clone());
    Ok("Configurações de notificação atualizadas com sucesso.".into())
}

/// Retorna o histórico de notificações emitidas na sessão/aplicação
#[tauri::command]
pub async fn get_notification_history(
    state: State<'_, Arc<AppState>>,
) -> Result<Vec<crate::notifications::DesktopNotificationEvent>, String> {
    Ok(state.notification_history.read().await.clone())
}

/// Limpa o histórico de notificações ou marca todas como lidas
#[tauri::command]
pub async fn clear_notification_history(
    state: State<'_, Arc<AppState>>,
) -> Result<String, String> {
    state.notification_history.write().await.clear();
    Ok("Histórico de notificações limpo.".into())
}

/// Dispara manualmente uma notificação nativa no desktop (para testes, conclusão de impressão ou alertas críticos)
#[tauri::command]
pub async fn trigger_desktop_notification(
    app: AppHandle,
    state: State<'_, Arc<AppState>>,
    title: String,
    body: String,
    level: String,
    category: String,
) -> Result<Option<crate::notifications::DesktopNotificationEvent>, String> {
    let evt = crate::notifications::NotificationsManager::notify(
        Some(&app),
        &state,
        &title,
        &body,
        &level,
        &category,
        None,
    )
    .await;
    Ok(evt)
}

/// Detecta automaticamente o contorno da peça impressa (Modo C) combinado com a altura da camada em mm (Modo B)
#[tauri::command]
pub async fn detect_layer_contour(
    session_path: String,
    camera_folder: String,
    layer_height_mm: f32,
) -> Result<crate::ffmpeg::LayerContourResult, String> {
    FfmpegManager::detect_layer_contour(&session_path, &camera_folder, layer_height_mm).await
}

/// Analisa e iguala automaticamente a coloração (Modo B: Histogram Matching CDF + Modo C: ROI da Mesa/Peça)
#[tauri::command]
pub async fn analyze_color_match_roi(
    session_path: String,
    reference_folder: String,
    target_folder: String,
    roi_x: f32,
    roi_y: f32,
    roi_w: f32,
    roi_h: f32,
    strength_pct: f32,
) -> Result<crate::ffmpeg::ColorMatchAnalysisResult, String> {
    FfmpegManager::analyze_color_match_roi(
        &session_path,
        &reference_folder,
        &target_folder,
        roi_x,
        roi_y,
        roi_w,
        roi_h,
        strength_pct,
    )
    .await
}




