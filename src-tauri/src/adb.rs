//! Controlador Assíncrono ADB (Android Debug Bridge)
//! Gerencia a comunicação com celulares Android rodando Open Camera
//! Suporta conexão via Cabo USB e ADB over Wi-Fi (IP:Porta)

use serde::{Deserialize, Serialize};
use std::collections::HashSet;
use std::sync::atomic::Ordering;
use std::sync::Arc;
use std::time::Duration;
use tauri::{AppHandle, Emitter};
use tokio::time::sleep;
use crate::process_utils::create_async_command;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AdbDeviceInfo {
    pub serial: String,
    pub state: String,
    pub model: String,
    #[serde(alias = "is_connected", alias = "isConnected")]
    pub is_connected: bool,
    #[serde(alias = "battery_level", alias = "batteryLevel")]
    pub battery_level: Option<u8>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AdbPhotoEvent {
    pub filename: String,
    #[serde(alias = "local_path", alias = "localPath")]
    pub local_path: String,
    pub timestamp: String,
    #[serde(alias = "snapshot_index", alias = "snapshotIndex")]
    pub snapshot_index: u32,
    #[serde(alias = "size_bytes", alias = "sizeBytes")]
    pub size_bytes: u64,
    #[serde(default, alias = "preview_url", alias = "previewUrl")]
    pub preview_url: Option<String>,
}

pub struct AdbManager;

impl AdbManager {
    /// Ativa o modo Wi-Fi (porta TCP 5555) no celular via cabo USB
    pub async fn enable_tcpip(port: Option<u16>) -> Result<String, String> {
        let port_num = port.unwrap_or(5555);
        let port_str = port_num.to_string();

        let output = create_async_command("adb")
            .args(["tcpip", &port_str])
            .output()
            .await
            .map_err(|e| format!("Erro ao executar adb: {}. Certifique-se de que o Platform-Tools do Android está no PATH.", e))?;

        let stdout = String::from_utf8_lossy(&output.stdout);
        let stderr = String::from_utf8_lossy(&output.stderr);
        let combined = format!("{} {}", stdout, stderr);

        if output.status.success() || combined.contains("restarting in TCP mode") {
            Ok(format!("Modo Wi-Fi ativado no celular com sucesso na porta {}! Agora você já pode desconectar o cabo se quiser e conectar via IP.", port_num))
        } else {
            let err = if !stderr.trim().is_empty() { stderr.to_string() } else { stdout.to_string() };
            Err(format!("Falha ao ativar modo Wi-Fi: {}. Certifique-se de que o celular está conectado pelo cabo USB com a Depuração USB autorizada.", err.trim()))
        }
    }

    /// Testa a conexão do ADB e retorna os dispositivos conectados
    pub async fn test_connection(wifi_addr: Option<&str>) -> Result<AdbDeviceInfo, String> {
        // Se houver endereço Wi-Fi especificado, tenta conectar primeiro
        if let Some(addr) = wifi_addr {
            let addr_clean = addr.trim();
            if !addr_clean.is_empty() {
                let target = if addr_clean.contains(':') {
                    addr_clean.to_string()
                } else {
                    format!("{}:5555", addr_clean)
                };

                let conn_output = create_async_command("adb")
                    .args(["connect", &target])
                    .output()
                    .await
                    .map_err(|e| format!("Erro ao executar binário 'adb': {}. Certifique-se de que o Android Platform-Tools está no PATH.", e))?;

                let conn_stdout = String::from_utf8_lossy(&conn_output.stdout);
                let conn_stderr = String::from_utf8_lossy(&conn_output.stderr);
                let combined = format!("{} {}", conn_stdout, conn_stderr);

                log::info!("[ADB connect] {}", combined.trim());

                if combined.contains("Connection refused") || combined.contains("cannot connect") || combined.contains("failed to connect") {
                    return Err(format!(
                        "Falha ao conectar via Wi-Fi ao endereço {}: {}. Dica: Conecte o celular via cabo USB uma vez e clique em 'Ativar Modo Wi-Fi (adb tcpip 5555)' antes de conectar sem fio.",
                        target, combined.trim()
                    ));
                }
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
            if dev.state.to_lowercase() == "unauthorized" {
                return Err(format!(
                    "Celular detectado ({}), mas a Depuração USB está NÃO AUTORIZADA! Desbloqueie a tela do celular e clique em 'Permitir' na janela de autorização do computador.",
                    dev.serial
                ));
            }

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
            Err("Nenhum dispositivo Android detectado via ADB. Verifique se a Depuração USB está ativada no celular ou se o IP do Wi-Fi está correto.".into())
        }
    }

    /// Helper para criar comando ADB direcionado ao serial específico (se disponível)
    pub fn adb_cmd(serial: Option<&str>) -> tokio::process::Command {
        let mut cmd = create_async_command("adb");
        if let Some(s) = serial {
            let s_clean = s.trim();
            if !s_clean.is_empty() {
                cmd.args(["-s", s_clean]);
            }
        }
        cmd
    }

    /// Dispara o obturador do aplicativo de câmera no celular (Open Camera ou Câmera padrão)
    pub async fn trigger_shutter(serial: Option<&str>) -> Result<String, String> {
        let _ = Self::adb_cmd(serial)
            .args(["shell", "input", "keyevent", "27"])
            .output()
            .await;

        let vol_out = Self::adb_cmd(serial)
            .args(["shell", "input", "keyevent", "24"])
            .output()
            .await
            .map_err(|e| format!("Erro ao enviar comando de disparo via ADB: {}", e))?;

        if vol_out.status.success() {
            Ok("Comando de disparo enviado com sucesso ao celular!".into())
        } else {
            Err(String::from_utf8_lossy(&vol_out.stderr).to_string())
        }
    }

    /// Procura a foto mais recente nas pastas de câmera do Android e faz o download imediato
    pub async fn pull_latest_photo(
        dest_dir: &std::path::Path,
        remote_path_hint: Option<&str>,
        snapshot_index: u32,
        serial: Option<&str>,
    ) -> Result<AdbPhotoEvent, String> {
        let mut candidate_dirs = Vec::new();
        if let Some(p) = remote_path_hint {
            if !p.trim().is_empty() {
                candidate_dirs.push(p.trim().trim_end_matches('/').to_string());
            }
        }
        candidate_dirs.push("/sdcard/DCIM/Camera".to_string());
        candidate_dirs.push("/sdcard/DCIM/OpenCamera".to_string());
        candidate_dirs.push("/storage/emulated/0/DCIM/Camera".to_string());
        candidate_dirs.push("/storage/emulated/0/DCIM/OpenCamera".to_string());
        candidate_dirs.push("/sdcard/DCIM/100ANDRO".to_string());
        candidate_dirs.push("/storage/emulated/0/DCIM/100ANDRO".to_string());

        let mut newest_file: Option<(String, String)> = None;

        for dir in &candidate_dirs {
            let out = Self::adb_cmd(serial)
                .args(["shell", "ls", "-t", "-1", dir])
                .output()
                .await;

            if let Ok(res) = out {
                if res.status.success() {
                    let stdout = String::from_utf8_lossy(&res.stdout);
                    for line in stdout.lines() {
                        let fname = line.trim();
                        let lower = fname.to_lowercase();
                        if (lower.ends_with(".jpg") || lower.ends_with(".jpeg") || lower.ends_with(".png") || lower.ends_with(".webp") || lower.ends_with(".dng"))
                            && !fname.contains("No such file")
                            && !fname.contains("Permission denied")
                            && !fname.contains("not found")
                            && !fname.ends_with(".tmp")
                            && !fname.starts_with(".pending")
                        {
                            newest_file = Some((dir.clone(), fname.to_string()));
                            break;
                        }
                    }
                }
            }
            if newest_file.is_some() {
                break;
            }
        }

        let (found_dir, found_filename) = newest_file.ok_or_else(|| {
            "Nenhuma foto encontrada nas pastas do celular (/sdcard/DCIM/Camera ou /sdcard/DCIM/OpenCamera). Certifique-se de que o app de câmera tirou e salvou a foto no armazenamento interno.".to_string()
        })?;

        let remote_full_path = format!("{}/{}", found_dir, found_filename);
        let clean_stem = std::path::Path::new(&found_filename)
            .file_stem()
            .and_then(|s| s.to_str())
            .unwrap_or(&found_filename);
        let local_filename = format!("celular_frame_{:05}_{}.jpg", snapshot_index, clean_stem);
        let local_target_path = dest_dir.join(&local_filename);

        let pull_res = Self::adb_cmd(serial)
            .args(["pull", &remote_full_path, local_target_path.to_str().unwrap_or("")])
            .output()
            .await
            .map_err(|e| format!("Erro no adb pull: {}", e))?;

        if !pull_res.status.success() {
            return Err(format!("Falha ao puxar foto do celular: {}", String::from_utf8_lossy(&pull_res.stderr)));
        }

        let size_bytes = tokio::fs::metadata(&local_target_path)
            .await
            .map(|m| m.len())
            .unwrap_or(0);

        let preview_url = match tokio::fs::read(&local_target_path).await {
            Ok(bytes) => {
                use base64::prelude::*;
                Some(format!("data:image/jpeg;base64,{}", BASE64_STANDARD.encode(&bytes)))
            }
            Err(_) => None,
        };

        Ok(AdbPhotoEvent {
            filename: local_filename,
            local_path: local_target_path.to_string_lossy().to_string(),
            timestamp: chrono::Local::now().format("%H:%M:%S%.3f").to_string(),
            snapshot_index,
            size_bytes,
            preview_url,
        })
    }

    /// Inicia o worker assíncrono inteligente de monitoramento da câmera do Android
    /// Monitora tanto Open Camera quanto Câmera Padrão (Samsung, Xiaomi, Motorola, etc.)
    /// Funciona tanto na aba de Monitoramento Ao Vivo quanto durante a Gravação de Sessão
    pub fn start_polling_worker(
        app_handle: AppHandle,
        state: Arc<crate::state::AppState>,
    ) {
        tokio::spawn(async move {
            log::info!("Iniciando monitoramento inteligente e contínuo de fotos do celular via ADB...");

            // 1. Monta lista completa de pastas de câmera no Android
            let mut candidate_paths = Vec::new();
            {
                let adb_conf = state.adb_config.read().await;
                if !adb_conf.remote_path.trim().is_empty() {
                    candidate_paths.push(adb_conf.remote_path.trim().trim_end_matches('/').to_string());
                }
            }
            candidate_paths.push("/sdcard/DCIM/Camera".to_string());
            candidate_paths.push("/sdcard/DCIM/OpenCamera".to_string());
            candidate_paths.push("/storage/emulated/0/DCIM/Camera".to_string());
            candidate_paths.push("/storage/emulated/0/DCIM/OpenCamera".to_string());
            candidate_paths.push("/sdcard/DCIM/100ANDRO".to_string());
            candidate_paths.push("/storage/emulated/0/DCIM/100ANDRO".to_string());
            candidate_paths.push("/sdcard/Pictures".to_string());

            let mut unique_paths = Vec::new();
            let mut seen_p = HashSet::new();
            for p in candidate_paths {
                if !seen_p.contains(&p) {
                    seen_p.insert(p.clone());
                    unique_paths.push(p);
                }
            }

            // Descobre quais pastas realmente existem no celular
            let serial = state.adb_active_serial.read().await.clone();
            let mut active_dirs = Vec::new();
            for p in &unique_paths {
                let test_out = Self::adb_cmd(serial.as_deref())
                    .args(["shell", "ls", "-d", p])
                    .output()
                    .await;
                if let Ok(res) = test_out {
                    let out_str = String::from_utf8_lossy(&res.stdout);
                    if res.status.success() && !out_str.contains("No such file") {
                        active_dirs.push(p.clone());
                    }
                }
            }

            // Fallback caso ls -d não responda
            if active_dirs.is_empty() {
                active_dirs.push("/sdcard/DCIM/Camera".to_string());
                active_dirs.push("/sdcard/DCIM/OpenCamera".to_string());
            }

            log::info!("Pastas ativas de fotos no celular para monitorar: {:?}", active_dirs);

            // Carga inicial dos arquivos já existentes para não disparar fotos antigas da galeria
            if let Ok(initial_list) = Self::list_remote_files_multi(&active_dirs, serial.as_deref()).await {
                let mut seen = state.seen_adb_photos.lock().await;
                for (_, f) in initial_list {
                    seen.insert(f);
                }
                log::info!("ADB Watcher inicializado: {} fotos antigas catalogadas na memória.", seen.len());
            }

            loop {
                // Checa se o worker deve continuar
                let running = {
                    let procs = state.processes.lock().await;
                    procs.adb_task_running.load(Ordering::SeqCst)
                };
                if !running {
                    log::info!("Worker de monitoramento ADB finalizado pelo gerenciador de processos.");
                    break;
                }

                let current_serial = state.adb_active_serial.read().await.clone();

                match Self::list_remote_files_multi(&active_dirs, current_serial.as_deref()).await {
                    Ok(current_files) => {
                        // Filtra apenas fotos que ainda não foram catalogadas/importadas
                        let mut new_unseen = Vec::new();
                        {
                            let seen = state.seen_adb_photos.lock().await;
                            for item in current_files {
                                if !seen.contains(&item.1) {
                                    new_unseen.push(item);
                                }
                            }
                        }

                        // Se mais de uma foto foi detectada (ex: lote ou reconexão), processa em ordem cronológica (antigas primeiro)
                        new_unseen.reverse();

                        for (dir_path, filename) in new_unseen {
                            log::info!("📸 NOVA FOTO DETECTADA DO CELULAR: {}/{}", dir_path, filename);

                            // Descobre onde salvar (sessão ativa ou pasta de testes)
                            let session_opt = state.current_session.read().await.clone();
                            let (target_dir, current_idx) = match session_opt {
                                Some(ref s) if s.is_active => {
                                    let idx = state.snapshot_counter.fetch_add(1, Ordering::SeqCst) + 1;
                                    let s_path = crate::ffmpeg::FfmpegManager::resolve_path(&s.session_path);
                                    (s_path.join("fotos_celular"), idx)
                                }
                                _ => {
                                    let idx = state.snapshot_counter.fetch_add(1, Ordering::SeqCst) + 1;
                                    (state.base_output_dir.read().await.join("fotos_teste_celular"), idx)
                                }
                            };

                            let _ = tokio::fs::create_dir_all(&target_dir).await;

                            // DISPARO SIMULTÂNEO IMEDIATO: Dispara em paralelo todas as outras câmeras ativas no instante da detecção
                            if let Some(ref session_meta) = session_opt {
                                if session_meta.is_active {
                                    let s_path = crate::ffmpeg::FfmpegManager::resolve_path(&session_meta.session_path);
                                    let app_h = app_handle.clone();
                                    let state_c = state.clone();
                                    let ts_str = chrono::Local::now().format("%Y%m%d_%H%M%S%.3f").to_string();
                                    tokio::spawn(async move {
                                        let cameras_list: Vec<_> = {
                                            let c_map = state_c.cameras.read().await;
                                            c_map.values().cloned().collect()
                                        };
                                        for cam in cameras_list {
                                            if cam.enabled && (cam.capture_timelapse_photo || !cam.live_view_only) {
                                                let cam_dir = s_path.join(format!("fotos_{}", cam.id));
                                                let _ = tokio::fs::create_dir_all(&cam_dir).await;
                                                let c_filename = format!("{}_frame_{:05}_{}.jpg", cam.id, current_idx, ts_str);
                                                let snapshot_file = cam_dir.join(&c_filename);
                                                let is_rtsp = matches!(cam.camera_type, crate::state::CameraType::Rtsp);

                                                let app_clone = app_h.clone();
                                                let cam_clone = cam.clone();
                                                let state_inner = state_c.clone();
                                                tokio::spawn(async move {
                                                    match crate::ffmpeg::FfmpegManager::capture_snapshot_frame(&cam_clone.id, &cam_clone.source, is_rtsp, &snapshot_file).await {
                                                        Ok(()) => {
                                                            if let Ok(meta) = tokio::fs::metadata(&snapshot_file).await {
                                                                let size = meta.len();
                                                                let preview_url = if size > 0 && size < 2_000_000 {
                                                                    tokio::fs::read(&snapshot_file).await.ok().map(|b| {
                                                                        use base64::prelude::*;
                                                                        format!("data:image/jpeg;base64,{}", BASE64_STANDARD.encode(&b))
                                                                    })
                                                                } else {
                                                                    None
                                                                };
                                                                let cam_evt = crate::commands::CameraPhotoEvent {
                                                                    camera_id: cam_clone.id.clone(),
                                                                    camera_name: cam_clone.name.clone(),
                                                                    filename: c_filename,
                                                                    local_path: snapshot_file.to_string_lossy().to_string(),
                                                                    timestamp: chrono::Local::now().format("%H:%M:%S").to_string(),
                                                                    snapshot_index: current_idx,
                                                                    size_bytes: size,
                                                                    preview_url,
                                                                };
                                                                let _ = app_clone.emit("camera-new-photo", &cam_evt);
                                                                log::info!("📸 Foto sincronizada gravada para câmera {}: {}", cam_clone.name, snapshot_file.display());
                                                            }
                                                        }
                                                        Err(err) => {
                                                            log::error!("Falha na captura de foto da câmera {}: {}", cam_clone.name, err);
                                                            let dedupe = format!("cam_snap_err_{}", cam_clone.id);
                                                            crate::notifications::NotificationsManager::notify(
                                                                Some(&app_clone),
                                                                &state_inner,
                                                                "🚨 Erro na Captura da Câmera",
                                                                &format!(
                                                                    "Falha ao capturar foto da câmera '{}' no disparo #{}: {}",
                                                                    cam_clone.name, current_idx, err
                                                                ),
                                                                "error",
                                                                "camera_error",
                                                                Some(&dedupe),
                                                            )
                                                            .await;
                                                        }
                                                    }
                                                });
                                            }
                                        }
                                    });
                                }
                            }

                            // Aguarda 200ms para permitir que o encoder JPEG/HDR da câmera do Android finalize a escrita em disco
                            tokio::time::sleep(Duration::from_millis(200)).await;

                            let clean_name = std::path::Path::new(&filename)
                                .file_stem()
                                .and_then(|s| s.to_str())
                                .unwrap_or(&filename);

                            let remote_full_path = format!("{}/{}", dir_path.trim_end_matches('/'), filename);
                            let local_filename = format!("celular_frame_{:05}_{}.jpg", current_idx, clean_name);
                            let local_target_path = target_dir.join(&local_filename);
                            let tmp_path = target_dir.join(format!("{}.tmp", &local_filename));

                            // Executa adb pull para arquivo temporário
                            let pull_res = Self::adb_cmd(current_serial.as_deref())
                                .args(["pull", &remote_full_path, tmp_path.to_str().unwrap_or("")])
                                .output()
                                .await;

                            match pull_res {
                                Ok(res) if res.status.success() => {
                                    let mut is_valid_image = false;
                                    let mut file_bytes = Vec::new();

                                    if let Ok(bytes) = tokio::fs::read(&tmp_path).await {
                                        file_bytes = bytes;
                                        let len = file_bytes.len();
                                        // Mínimo de 4KB para uma foto real do celular
                                        if len > 4096 {
                                            let lower = filename.to_lowercase();
                                            if lower.ends_with(".png") {
                                                // PNG deve terminar com o chunk IEND (0x49, 0x45, 0x4E, 0x44, 0xAE, 0x42, 0x60, 0x82)
                                                is_valid_image = len >= 8 && &file_bytes[len - 4..] == b"IEND" || &file_bytes[len - 8..len - 4] == b"IEND";
                                            } else {
                                                // JPEG padrão: deve começar com SOI (0xFF, 0xD8) e terminar com EOI (0xFF, 0xD9)
                                                // Alguns firmwares adicionam até 4 bytes de padding nulo no final
                                                let has_soi = file_bytes[0] == 0xFF && file_bytes[1] == 0xD8;
                                                let mut has_eoi = false;
                                                for i in 1..=8.min(len) {
                                                    if file_bytes[len - i] == 0xD9 && file_bytes[len - i - 1] == 0xFF {
                                                        has_eoi = true;
                                                        break;
                                                    }
                                                }
                                                is_valid_image = has_soi && has_eoi;
                                            }
                                        }
                                    }

                                    if is_valid_image {
                                        let size_bytes = file_bytes.len() as u64;

                                        // Renomeia o arquivo temporário para o destino final
                                        let _ = tokio::fs::rename(&tmp_path, &local_target_path).await;

                                        // Marca como vista SOMENTE se o arquivo for 100% completo e íntegro
                                        state.seen_adb_photos.lock().await.insert(filename.clone());

                                        let preview_url = {
                                            use base64::prelude::*;
                                            Some(format!("data:image/jpeg;base64,{}", BASE64_STANDARD.encode(&file_bytes)))
                                        };

                                        let event = AdbPhotoEvent {
                                            filename: local_filename,
                                            local_path: local_target_path.to_string_lossy().to_string(),
                                            timestamp: chrono::Local::now().format("%H:%M:%S%.3f").to_string(),
                                            snapshot_index: current_idx,
                                            size_bytes,
                                            preview_url,
                                        };

                                        // Emite para o Frontend Tauri (atualiza o Live Monitoring imediatamente!)
                                        let _ = app_handle.emit("adb-new-photo", &event);
                                        log::info!("Foto do celular importada com sucesso: {} ({} KB) [Snapshot #{}]", filename, size_bytes / 1024, current_idx);
                                    } else {
                                        // Arquivo ainda está sendo salvo pelo aplicativo de câmera do celular (gravando buffers no flash).
                                        // Remove o tmp e NÃO marca como vista — será puxado completamente no próximo ciclo sem perda de fotos!
                                        let _ = tokio::fs::remove_file(&tmp_path).await;
                                        log::info!("Foto {} ainda em gravação no celular (incompleta ou gravando), tentará novamente no próximo ciclo.", filename);
                                    }
                                }
                                Ok(res) => {
                                    let _ = tokio::fs::remove_file(&tmp_path).await;
                                    let err_txt = String::from_utf8_lossy(&res.stderr).to_string();
                                    log::warn!("Falha temporária no adb pull de {}: {}. Tentará no próximo ciclo.", filename, err_txt);
                                    if state.is_session_active.load(Ordering::SeqCst) {
                                        crate::notifications::NotificationsManager::notify(
                                            Some(&app_handle),
                                            &state,
                                            "🚨 Erro na Captura ADB (Celular)",
                                            &format!(
                                                "Falha ao transferir a foto '{}' do celular via ADB: {}. Verifique a conexão USB/Wi-Fi.",
                                                filename,
                                                err_txt.trim()
                                            ),
                                            "error",
                                            "adb_error",
                                            Some("adb_pull_failure"),
                                        )
                                        .await;
                                    }
                                }
                                Err(e) => {
                                    let _ = tokio::fs::remove_file(&tmp_path).await;
                                    if state.is_session_active.load(Ordering::SeqCst) {
                                        crate::notifications::NotificationsManager::notify(
                                            Some(&app_handle),
                                            &state,
                                            "🚨 Erro de Execução ADB",
                                            &format!("Não foi possível executar adb pull para '{}': {}", filename, e),
                                            "error",
                                            "adb_error",
                                            Some("adb_exec_failure"),
                                        )
                                        .await;
                                    }
                                }
                            }
                        }
                    }
                    Err(e) => {
                        log::debug!("Erro no polling ADB: {}", e);
                        if state.is_session_active.load(Ordering::SeqCst) {
                            crate::notifications::NotificationsManager::notify(
                                Some(&app_handle),
                                &state,
                                "🚨 Perda de Conexão ADB (Celular)",
                                &format!(
                                    "A comunicação com o celular Android falhou durante a sessão ativa: {}. Verifique o cabo USB ou a rede Wi-Fi.",
                                    e
                                ),
                                "error",
                                "adb_error",
                                Some("adb_polling_connection_lost"),
                            )
                            .await;
                        }
                    }
                }

                let interval = {
                    let adb_conf = state.adb_config.read().await;
                    if adb_conf.poll_interval_ms < 50 { 250 } else { adb_conf.poll_interval_ms }
                };

                sleep(Duration::from_millis(interval)).await;
            }

            log::info!("Worker de monitoramento ADB finalizado com sucesso.");
        });
    }

    /// Executa `adb shell ls -t -1` em múltiplos caminhos do Android
    pub async fn list_remote_files_multi(paths: &[String], serial: Option<&str>) -> Result<Vec<(String, String)>, String> {
        let mut results = Vec::new();
        let mut checked = HashSet::new();
        let mut fatal_adb_err: Option<String> = None;

        for p in paths {
            let p_clean = p.trim().trim_end_matches('/');
            if p_clean.is_empty() || checked.contains(p_clean) {
                continue;
            }
            checked.insert(p_clean.to_string());

            let output = Self::adb_cmd(serial)
                .args(["shell", "ls", "-t", "-1", p_clean])
                .output()
                .await;

            match output {
                Ok(out) => {
                    if out.status.success() {
                        let stdout = String::from_utf8_lossy(&out.stdout);
                        for line in stdout.lines() {
                            let f = line.trim();
                            if !f.is_empty()
                                && !f.contains("No such file")
                                && !f.contains("Permission denied")
                                && !f.contains("not found")
                                && !f.ends_with(".tmp")
                                && !f.starts_with(".pending")
                            {
                                let lower = f.to_lowercase();
                                if lower.ends_with(".jpg")
                                    || lower.ends_with(".jpeg")
                                    || lower.ends_with(".png")
                                    || lower.ends_with(".webp")
                                    || lower.ends_with(".dng")
                                {
                                    results.push((p_clean.to_string(), f.to_string()));
                                }
                            }
                        }
                    } else {
                        let stderr = String::from_utf8_lossy(&out.stderr).trim().to_string();
                        let lower_err = stderr.to_lowercase();
                        if lower_err.contains("no devices")
                            || lower_err.contains("device offline")
                            || lower_err.contains("device not found")
                            || lower_err.contains("unauthorized")
                            || lower_err.contains("closed")
                        {
                            fatal_adb_err = Some(stderr);
                            break;
                        }
                    }
                }
                Err(e) => {
                    fatal_adb_err = Some(format!("Falha ao executar adb: {}", e));
                    break;
                }
            }
        }

        if let Some(err) = fatal_adb_err {
            if results.is_empty() {
                return Err(err);
            }
        }

        Ok(results)
    }
}

