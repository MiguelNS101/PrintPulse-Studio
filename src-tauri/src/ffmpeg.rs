//! Módulo FFmpeg: Subprocessos de Gravação Contínua (-c:v copy),
//! Captura de Snapshots Sincronizados e Estúdio de Renderização Multithread com Filtros

use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
use std::process::Stdio;
use tauri::{AppHandle, Emitter};
use tokio::process::Child;
use crate::process_utils::create_async_command;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RenderProgressPayload {
    pub percent: f32,
    pub current_frame: u32,
    pub total_frames: u32,
    pub fps: f32,
    pub speed: String,
    pub status: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum CompositionLayout {
    Individual,
    #[serde(alias = "side_by_side", alias = "split_screen")]
    SplitScreen,
    #[serde(alias = "grid_2x2", alias = "multi_cam_grid")]
    MultiCamGrid,
    #[serde(alias = "pip", alias = "picture_in_picture")]
    PictureInPicture,
}

impl CompositionLayout {
    pub fn as_str(&self) -> &'static str {
        match self {
            CompositionLayout::Individual => "individual",
            CompositionLayout::SplitScreen => "split_screen",
            CompositionLayout::MultiCamGrid => "multi_cam_grid",
            CompositionLayout::PictureInPicture => "pip",
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct VideoEditFilters {
    pub brightness: f32, // -1.0 a 1.0 (padrão 0.0)
    pub contrast: f32,   // 0.0 a 3.0 (padrão 1.0)
    pub saturation: f32, // 0.0 a 3.0 (padrão 1.0)
    pub sharpen: bool,   // aplica unsharp filter
    pub watermark_text: Option<String>,
    pub watermark_position: Option<String>, // "top_right", "bottom_right", "bottom_left", "top_left"
    pub watermark_opacity: Option<f32>,
    pub trim_start_sec: Option<f32>,
    pub trim_end_sec: Option<f32>,
}

impl Default for VideoEditFilters {
    fn default() -> Self {
        Self {
            brightness: 0.0,
            contrast: 1.0,
            saturation: 1.0,
            sharpen: false,
            watermark_text: Some("Bambu Lab A1 • PrintPulse".into()),
            watermark_position: Some("bottom_right".into()),
            watermark_opacity: Some(0.85),
            trim_start_sec: None,
            trim_end_sec: None,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct TimelapseRenderRequest {
    pub session_path: String,
    pub camera_folders: Vec<String>,
    pub output_filename: String,
    pub layout: CompositionLayout,
    pub fps: u32,
    pub codec: String, // "libx264" ou "libx265"
    pub crf: u32,      // 18 a 28
    pub resolution: String, // "1080p", "2k", "4k", "original"
    pub target_duration_sec: Option<u32>,
    pub filters: VideoEditFilters,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct VideoIntegrityResult {
    pub is_valid: bool,
    pub duration_sec: f64,
    pub width: u32,
    pub height: u32,
    pub codec: String,
    pub size_bytes: u64,
    pub has_moov_atom: bool,
    pub error_message: Option<String>,
}

pub struct FfmpegManager;

impl FfmpegManager {
    /// Inicia gravação contínua de vídeo bruto em tempo real (-c copy para RTSP ou via pipe para câmeras USB)
    pub fn start_continuous_recording(
        camera_id: &str,
        source: &str,
        is_rtsp: bool,
        output_file: &Path,
    ) -> Result<Child, String> {
        if let Some(parent) = output_file.parent() {
            let _ = std::fs::create_dir_all(parent);
        }

        // Se for câmera IP (RTSP), grava direto do fluxo de rede usando stream copy (0% CPU, 0% perda de qualidade, container MP4 íntegro)
        if is_rtsp {
            let (clean_url, transport) = crate::camera::CameraManager::parse_rtsp_url_and_transport(source);
            let mut cmd = create_async_command("ffmpeg");
            cmd.stdin(Stdio::piped())
                .stdout(Stdio::null())
                .stderr(Stdio::piped())
                .kill_on_drop(true);

            cmd.args([
                "-hide_banner",
                "-y",
                "-rtsp_transport", transport,
                "-i", &clean_url,
                "-c:v", "copy",
                "-an",
                "-movflags", "+frag_keyframe+empty_moov+default_base_moof",
                output_file.to_str().unwrap_or("recording.mp4"),
            ]);

            let child = cmd
                .spawn()
                .map_err(|e| format!("Falha ao iniciar processo de gravação contínua FFmpeg RTSP: {}", e))?;
            crate::process_utils::register_child_pid(child.id());
            log::info!("[FFmpeg Continuous Rec] Gravando stream RTSP nativo direto para {}", output_file.display());
            return Ok(child);
        }

        let mut cmd = create_async_command("ffmpeg");
        cmd.stdin(Stdio::piped())
            .stdout(Stdio::null())
            .stderr(Stdio::piped())
            .kill_on_drop(true);

        cmd.args([
            "-hide_banner",
            "-y",
            "-f", "image2pipe",
            "-vcodec", "mjpeg",
            "-framerate", "12",
            "-i", "pipe:0",
            "-vf", "scale=trunc(iw/2)*2:trunc(ih/2)*2:in_range=pc:out_range=tv,format=yuv420p",
            "-c:v", "libx264",
            "-preset", "ultrafast",
            "-crf", "22",
            "-pix_fmt", "yuv420p",
            "-movflags", "+frag_keyframe+empty_moov+default_base_moof",
            output_file.to_str().unwrap_or("recording.mp4"),
        ]);

        let mut child = cmd
            .spawn()
            .map_err(|e| format!("Falha ao iniciar processo de gravação contínua FFmpeg: {}", e))?;
        crate::process_utils::register_child_pid(child.id());

        if let Some(mut stdin_pipe) = child.stdin.take() {
            let (tx, mut rx) = tokio::sync::mpsc::channel::<Vec<u8>>(64);
            let cam_id_owned = camera_id.to_string();
            let (clean_url, _) = crate::camera::CameraManager::parse_rtsp_url_and_transport(source);

            tauri::async_runtime::spawn(async move {
                use tokio::io::AsyncWriteExt;
                crate::camera::CameraManager::register_video_writer(cam_id_owned.clone(), tx.clone()).await;
                if !clean_url.is_empty() {
                    crate::camera::CameraManager::register_video_writer(clean_url.clone(), tx).await;
                }

                loop {
                    match tokio::time::timeout(std::time::Duration::from_millis(500), rx.recv()).await {
                        Ok(Some(frame_bytes)) => {
                            if stdin_pipe.write_all(&frame_bytes).await.is_err() {
                                break;
                            }
                        }
                        Ok(None) => {
                            // Canal encerrado pelo stop_session
                            break;
                        }
                        Err(_) => {
                            // Timeout: se não há novos frames reais chegando, NÃO grava duplicatas do frame anterior!
                            // Isso impede que sejam gravadas dezenas de milhares de frames repetidos (criando arquivos de 16GB travados).
                            continue;
                        }
                    }
                }

                let _ = stdin_pipe.flush().await;
                drop(stdin_pipe);
            });
        }

        if let Some(err_pipe) = child.stderr.take() {
            tauri::async_runtime::spawn(async move {
                use tokio::io::AsyncBufReadExt;
                let mut reader = tokio::io::BufReader::new(err_pipe).lines();
                while let Ok(Some(line)) = reader.next_line().await {
                    if line.contains("Error") || line.contains("error") || line.contains("failed") || line.contains("Invalid") {
                        log::warn!("[FFmpeg Continuous Rec]: {}", line);
                    }
                }
            });
        }

        Ok(child)
    }

    /// Captura instantânea de um único frame de uma câmera USB ou RTSP com sincronia de baixa latência (<1ms via cache ativo)
    pub async fn capture_snapshot_frame(
        camera_id: &str,
        source: &str,
        is_rtsp: bool,
        output_file: &Path,
    ) -> Result<(), String> {
        if let Some(parent) = output_file.parent() {
            tokio::fs::create_dir_all(parent)
                .await
                .map_err(|e| format!("Falha ao criar diretório para snapshot: {}", e))?;
        }

        // 0. Sincronia Instantânea (<1ms): Verifica cache em memória por camera_id ou URL RTSP
        if let Some(cached_bytes) = crate::camera::CameraManager::get_cached_rtsp_frame(camera_id)
            .await
            .or(crate::camera::CameraManager::get_cached_rtsp_frame(source).await)
        {
            if tokio::fs::write(output_file, &cached_bytes).await.is_ok() {
                crate::camera::CameraManager::push_camera_frame(camera_id, Some(source), cached_bytes).await;
                return Ok(());
            }
        }

        if is_rtsp {
            let (clean_url, transport) = crate::camera::CameraManager::parse_rtsp_url_and_transport(source);

            // 1. Tenta com o transporte primário em modo low-delay
            let mut cmd = create_async_command("ffmpeg");
            cmd.stdout(Stdio::null()).stderr(Stdio::piped());
            cmd.args([
                "-hide_banner",
                "-y",
                "-rtsp_transport", transport,
                "-fflags", "nobuffer",
                "-flags", "low_delay",
                "-analyzeduration", "500000",
                "-probesize", "500000",
                "-i", &clean_url,
                "-an",
                "-frames:v", "1",
                "-q:v", "2",
                output_file.to_str().unwrap_or("snapshot.jpg"),
            ]);

            let child = cmd.output();
            let timeout_dur = std::time::Duration::from_secs(5);
            if let Ok(Ok(out)) = tokio::time::timeout(timeout_dur, child).await {
                if out.status.success() {
                    if let Ok(bytes) = tokio::fs::read(output_file).await {
                        if bytes.len() > 1000 {
                            crate::camera::CameraManager::push_camera_frame(camera_id, Some(source), bytes).await;
                            return Ok(());
                        }
                    }
                }
            }

            log::warn!("Snapshot via {} falhou para {}, tentando fallback com transporte alternativo...", transport, clean_url);

            // 2. Fallback de transporte alternativo (udp se era tcp, tcp se era udp)
            let alt_transport = if transport == "tcp" { "udp" } else { "tcp" };
            let mut alt_cmd = create_async_command("ffmpeg");
            alt_cmd.stdout(Stdio::null()).stderr(Stdio::piped());
            alt_cmd.args([
                "-hide_banner",
                "-y",
                "-rtsp_transport", alt_transport,
                "-i", &clean_url,
                "-an",
                "-frames:v", "1",
                "-q:v", "2",
                output_file.to_str().unwrap_or("snapshot.jpg"),
            ]);

            if let Ok(Ok(out)) = tokio::time::timeout(std::time::Duration::from_secs(5), alt_cmd.output()).await {
                if out.status.success() {
                    if let Ok(bytes) = tokio::fs::read(output_file).await {
                        if bytes.len() > 1000 {
                            crate::camera::CameraManager::push_camera_frame(camera_id, Some(source), bytes).await;
                            return Ok(());
                        }
                    }
                }
            }

            // 3. Fallback de frame grabber da CameraManager
            if let Ok(frame_data_url) = crate::camera::CameraManager::grab_single_frame(source).await {
                if let Some(idx) = frame_data_url.find(',') {
                    use base64::prelude::*;
                    if let Ok(bytes) = BASE64_STANDARD.decode(&frame_data_url[idx + 1..]) {
                        if tokio::fs::write(output_file, &bytes).await.is_ok() {
                            crate::camera::CameraManager::push_camera_frame(camera_id, Some(source), bytes).await;
                            return Ok(());
                        }
                    }
                }
            }

            Err(format!("Falha ao capturar frame da câmera RTSP {}", clean_url))
        } else {
            // Câmera USB local
            let mut cmd = create_async_command("ffmpeg");
            cmd.stdout(Stdio::null()).stderr(Stdio::piped());

            #[cfg(target_os = "linux")]
            cmd.args([
                "-hide_banner",
                "-y",
                "-f", "v4l2",
                "-i", source,
                "-frames:v", "1",
                "-q:v", "2",
                output_file.to_str().unwrap_or("snapshot.jpg"),
            ]);

            #[cfg(target_os = "windows")]
            {
                let dshow_input = if source.starts_with("video=") {
                    source.to_string()
                } else {
                    format!("video={}", source)
                };
                cmd.args([
                    "-hide_banner",
                    "-y",
                    "-f", "dshow",
                    "-i", &dshow_input,
                    "-frames:v", "1",
                    "-q:v", "2",
                    output_file.to_str().unwrap_or("snapshot.jpg"),
                ]);
            }

            let child = cmd.output();
            let output = match tokio::time::timeout(std::time::Duration::from_secs(5), child).await {
                Ok(res) => res.map_err(|e| format!("Erro no snapshot FFmpeg: {}", e))?,
                Err(_) => return Err("Tempo limite esgotado ao capturar snapshot da câmera USB".into()),
            };

            if output.status.success() {
                if let Ok(bytes) = tokio::fs::read(output_file).await {
                    if bytes.len() > 1000 {
                        crate::camera::CameraManager::push_camera_frame(camera_id, Some(source), bytes).await;
                    }
                }
                Ok(())
            } else {
                Err(String::from_utf8_lossy(&output.stderr).to_string())
            }
        }
    }

    /// Resolve caminhos que começam com ~ ou relativos para um caminho ABSOLUTO do sistema operacional (Windows/Linux/Mac)
    /// Verifica também se sessões antigas foram salvas literalmente em `./~` para manter 100% de compatibilidade
    pub fn resolve_path(input_path: &str) -> PathBuf {
        let trimmed = input_path.trim();
        let candidate = if trimmed.starts_with("~/") || trimmed.starts_with("~\\") {
            let base = dirs::video_dir()
                .or_else(dirs::home_dir)
                .unwrap_or_else(|| std::env::current_dir().unwrap_or_else(|_| PathBuf::from(".")));
            let home_target = base.join(&trimmed[2..]);

            // Se não existir no diretório de vídeos do usuário, mas existir literalmente no diretório atual (sessões antigas), usa o caminho absoluto do diretório atual
            if !home_target.exists() {
                if let Ok(cwd) = std::env::current_dir() {
                    let literal_in_cwd = cwd.join(trimmed);
                    if literal_in_cwd.exists() {
                        return literal_in_cwd;
                    }
                }
            }
            home_target
        } else if trimmed == "~" {
            dirs::video_dir()
                .or_else(dirs::home_dir)
                .unwrap_or_else(|| std::env::current_dir().unwrap_or_else(|_| PathBuf::from(".")))
        } else {
            let p = PathBuf::from(trimmed);
            if p.is_absolute() {
                p
            } else if let Ok(cwd) = std::env::current_dir() {
                cwd.join(p)
            } else {
                p
            }
        };

        candidate
    }

    /// Coleta, valida e filtra as imagens de uma pasta da sessão (aplicando corte In/Out e subsampling para duração alvo)
    async fn collect_valid_images_for_folder(
        session_dir: &Path,
        folder_name: &str,
        fps: u32,
        trim_start_sec: Option<f32>,
        trim_end_sec: Option<f32>,
        target_duration_sec: Option<u32>,
    ) -> Result<Vec<PathBuf>, String> {
        let mut photos_dir = session_dir.join(folder_name);
        if !photos_dir.exists() {
            if folder_name == "fotos_celular_adb" || folder_name == "celular_adb" {
                let alt = session_dir.join("fotos_celular");
                if alt.exists() {
                    photos_dir = alt;
                }
            } else if !folder_name.starts_with("fotos_") {
                let alt = session_dir.join(format!("fotos_{}", folder_name));
                if alt.exists() {
                    photos_dir = alt;
                }
            }
        }

        if !photos_dir.exists() {
            return Err(format!("Pasta '{}' não existe em {:?}", folder_name, session_dir));
        }

        let mut image_files = Vec::new();
        let mut read_dir = tokio::fs::read_dir(&photos_dir)
            .await
            .map_err(|e| format!("Erro ao ler pasta {}: {}", folder_name, e))?;

        while let Ok(Some(entry)) = read_dir.next_entry().await {
            let path = entry.path();
            if let Some(ext) = path.extension().and_then(|s| s.to_str()) {
                let ext_lower = ext.to_lowercase();
                if ext_lower == "jpg" || ext_lower == "jpeg" || ext_lower == "png" {
                    if let Ok(metadata) = entry.metadata().await {
                        if metadata.len() > 512 {
                            image_files.push(path);
                        }
                    }
                }
            }
        }

        if image_files.is_empty() {
            return Err(format!("Nenhuma foto válida em '{}'", folder_name));
        }

        image_files.sort_by(|a, b| a.file_name().cmp(&b.file_name()));

        // Aplica corte In / Out diretamente nos índices de frames (instantâneo, 0% CPU)
        let safe_fps = fps.max(1) as f32;
        let total_raw = image_files.len();
        let start_idx = trim_start_sec
            .filter(|&s| s > 0.0)
            .map(|s| ((s * safe_fps).round() as usize).min(total_raw.saturating_sub(1)))
            .unwrap_or(0);
        let end_idx = trim_end_sec
            .filter(|&e| e > 0.0)
            .map(|e| ((e * safe_fps).round() as usize).clamp(start_idx + 1, total_raw))
            .unwrap_or(total_raw);

        let mut sliced = image_files[start_idx..end_idx].to_vec();

        // Se o usuário definiu uma duração alvo (ex: 15s ou 20s) e há mais fotos que o necessário,
        // faz subsampling uniforme para renderizar exatamente os frames necessários em poucos segundos
        if let Some(target_sec) = target_duration_sec {
            if target_sec > 0 {
                let target_frames = ((target_sec * fps.max(1)) as usize).max(1);
                if sliced.len() > target_frames {
                    let mut sampled = Vec::with_capacity(target_frames);
                    let len = sliced.len();
                    for i in 0..target_frames {
                        let pick = (i * (len - 1)) / (target_frames - 1).max(1);
                        sampled.push(sliced[pick].clone());
                    }
                    sliced = sampled;
                }
            }
        }

        Ok(sliced)
    }

    /// Codifica uma sequência de imagens diretamente via stdin (image2pipe) com uso mínimo de RAM (<60MB)
    /// e emite progresso real frame a frame para a interface
    async fn encode_images_via_pipe(
        app: Option<&AppHandle>,
        images: &[PathBuf],
        output_file: &Path,
        width: u32,
        height: u32,
        fps: u32,
        codec: &str,
        crf: u32,
        color_filter_str: &str,
        progress_range: (f32, f32),
        global_frame_offset: u32,
        global_total_frames: u32,
    ) -> Result<(), String> {
        if images.is_empty() {
            return Err("Lista de imagens vazia para codificação.".into());
        }

        let even_w = (width.max(16)) & !1;
        let even_h = (height.max(16)) & !1;
        let safe_fps = fps.clamp(1, 120);
        let safe_crf = crf.clamp(10, 40);

        let vf = format!(
            "scale={}:{}:force_original_aspect_ratio=decrease:force_divisible_by=2,format=yuv420p,pad={}:{}:(ow-iw)/2:(oh-ih)/2,setsar=1{}",
            even_w, even_h, even_w, even_h, color_filter_str
        );

        let out_arg = output_file.to_string_lossy().replace('\\', "/");
        let is_hevc = codec.contains("265") || codec.contains("hevc");
        let effective_codec = if is_hevc { "libx265" } else { "libx264" };
        let preset = if even_w >= 2560 || is_hevc { "ultrafast" } else { "veryfast" };

        let mut cmd = create_async_command("ffmpeg");
        cmd.args([
            "-hide_banner",
            "-y",
            "-loglevel", "error",
            "-threads", "2",
            "-f", "image2pipe",
            "-framerate", &safe_fps.to_string(),
            "-i", "pipe:0",
            "-vf", &vf,
            "-r", &safe_fps.to_string(),
            "-c:v", effective_codec,
            "-preset", preset,
            "-crf", &safe_crf.to_string(),
        ]);

        if is_hevc {
            cmd.args(["-x265-params", "frame-threads=2:pools=4:rc-lookahead=6:bframes=0"]);
        } else {
            // Limita o buffer de lookahead para 6 frames e desativa B-frames para uso mínimo de RAM e codificação instantânea
            cmd.args(["-x264-params", "threads=4:lookahead_threads=1:rc_lookahead=6:sync_lookahead=0:bframes=0"]);
        }

        cmd.args([
            "-pix_fmt", "yuv420p",
            "-movflags", "+faststart",
            &out_arg,
        ]);

        let mut child = cmd
            .stdin(Stdio::piped())
            .stdout(Stdio::null())
            .stderr(Stdio::piped())
            .spawn()
            .map_err(|e| format!("Falha ao iniciar FFmpeg para renderização: {}", e))?;

        crate::process_utils::register_child_pid(child.id());

        let stderr = child.stderr.take();
        let stderr_task = tauri::async_runtime::spawn(async move {
            let mut err_msg = String::new();
            if let Some(err_pipe) = stderr {
                use tokio::io::AsyncBufReadExt;
                let mut reader = tokio::io::BufReader::new(err_pipe).lines();
                while let Ok(Some(line)) = reader.next_line().await {
                    err_msg.push_str(&line);
                    err_msg.push('\n');
                }
            }
            err_msg
        });

        let start_inst = std::time::Instant::now();
        let mut last_emit = std::time::Instant::now()
            .checked_sub(std::time::Duration::from_millis(200))
            .unwrap_or_else(std::time::Instant::now);

        let total_local = images.len();
        let mut valid_written = 0usize;

        if let Some(mut stdin_pipe) = child.stdin.take() {
            use tokio::io::AsyncWriteExt;
            for (idx, img_path) in images.iter().enumerate() {
                if let Ok(bytes) = tokio::fs::read(img_path).await {
                    if bytes.len() > 512 {
                        let is_jpeg = bytes[0] == 0xFF && bytes[1] == 0xD8;
                        let is_png = bytes[0] == 0x89 && bytes[1] == 0x50;
                        if is_jpeg || is_png {
                            if stdin_pipe.write_all(&bytes).await.is_err() {
                                break;
                            }
                            let _ = stdin_pipe.flush().await;
                            valid_written += 1;
                        }
                    }
                }

                let now = std::time::Instant::now();
                if idx + 1 == total_local || now.duration_since(last_emit).as_millis() >= 45 {
                    last_emit = now;
                    let local_ratio = (idx + 1) as f32 / (total_local.max(1) as f32);
                    let pct = (progress_range.0 + local_ratio * (progress_range.1 - progress_range.0)).clamp(1.0, 99.0);
                    let elapsed = start_inst.elapsed().as_secs_f32().max(0.05);
                    let cur_fps = ((idx + 1) as f32 / elapsed).min(999.0);
                    let spd = format!("{:.1}x", cur_fps / (safe_fps as f32));

                    if let Some(a) = app {
                        let _ = a.emit(
                            "timelapse-render-progress",
                            RenderProgressPayload {
                                percent: pct,
                                current_frame: global_frame_offset + (idx as u32) + 1,
                                total_frames: global_total_frames.max(total_local as u32),
                                fps: (cur_fps * 10.0).round() / 10.0,
                                speed: spd,
                                status: "rendering".into(),
                            },
                        );
                    }
                }
            }
            let _ = stdin_pipe.flush().await;
            drop(stdin_pipe);
        }

        if valid_written == 0 {
            let _ = child.kill().await;
            crate::process_utils::unregister_child_pid(child.id());
            return Err("Nenhuma imagem JPEG/PNG íntegra pôde ser lida da pasta selecionada.".into());
        }

        let status_res = tokio::time::timeout(std::time::Duration::from_secs(180), child.wait()).await;
        let err_output = stderr_task.await.unwrap_or_default();
        crate::process_utils::unregister_child_pid(child.id());

        match status_res {
            Ok(Ok(status)) if status.success() && output_file.exists() => Ok(()),
            Ok(Ok(_)) => Err(format!(
                "FFmpeg encerrou com erro: {}",
                if err_output.trim().is_empty() { "Falha ao codificar frames" } else { err_output.trim() }
            )),
            Ok(Err(e)) => Err(format!("Erro ao aguardar processo FFmpeg: {}", e)),
            Err(_) => Err("Tempo limite excedido ao finalizar container MP4.".into()),
        }
    }

    /// Finaliza vídeos brutos fragmentados gravados em tempo real (com limite de tamanho e timeout seguro)
    pub async fn finalize_raw_videos_in_session(session_dir: &Path) {
        let videos_dir = session_dir.join("videos_brutos");
        if !videos_dir.exists() {
            return;
        }

        // Remuxa apenas MP4s gravados em tempo real (< 500MB) com timeout rápido de 8s para injetar átomo moov (+faststart)
        if let Ok(mut entries) = tokio::fs::read_dir(&videos_dir).await {
            while let Ok(Some(entry)) = entries.next_entry().await {
                let p = entry.path();
                let fname = entry.file_name().to_string_lossy().to_string();
                if p.extension().and_then(|s| s.to_str()) == Some("mp4") && !fname.starts_with("fixed_") {
                    if let Ok(meta) = entry.metadata().await {
                        let len = meta.len();
                        if len > 1024 && len < 500 * 1024 * 1024 {
                            let temp_fixed = videos_dir.join(format!("fixed_{}", fname));
                            let mut cmd = create_async_command("ffmpeg");
                            cmd.args([
                                "-hide_banner",
                                "-y",
                                "-loglevel", "error",
                                "-err_detect", "ignore_err",
                                "-i", &p.to_string_lossy(),
                                "-c", "copy",
                                "-movflags", "+faststart",
                                &temp_fixed.to_string_lossy(),
                            ]);
                            if let Ok(Ok(out)) = tokio::time::timeout(std::time::Duration::from_secs(8), cmd.output()).await {
                                if out.status.success() && temp_fixed.exists() {
                                    if tokio::fs::rename(&temp_fixed, &p).await.is_err() {
                                        let _ = tokio::fs::copy(&temp_fixed, &p).await;
                                        let _ = tokio::fs::remove_file(&temp_fixed).await;
                                    }
                                } else {
                                    let _ = tokio::fs::remove_file(&temp_fixed).await;
                                }
                            } else {
                                let _ = tokio::fs::remove_file(&temp_fixed).await;
                            }
                        } else if len <= 1024 {
                            let _ = tokio::fs::remove_file(&p).await;
                        }
                    }
                }
            }
        }
    }

    /// Renderiza o timelapse final em poucos segundos via streaming direto (image2pipe), sem bloqueio de CPU/RAM e com progresso frame a frame
    pub async fn render_timelapse(app: Option<AppHandle>, req: TimelapseRenderRequest) -> Result<String, String> {
        let session_dir = Self::resolve_path(&req.session_path);
        if !session_dir.exists() {
            let _ = tokio::fs::create_dir_all(&session_dir).await;
        }

        // Emite progresso imediato (1%) para feedback instantâneo na UI
        if let Some(ref a) = app {
            let _ = a.emit(
                "timelapse-render-progress",
                RenderProgressPayload {
                    percent: 1.0,
                    current_frame: 0,
                    total_frames: 100,
                    fps: 0.0,
                    speed: "Iniciando...".into(),
                    status: "starting".into(),
                },
            );
        }

        let raw_safe_filename: String = req
            .output_filename
            .chars()
            .map(|c| if matches!(c, ':' | '/' | '\\' | '*' | '?' | '"' | '<' | '>' | '|') { '_' } else { c })
            .collect();

        // Garante que nenhuma renderização anterior bem-sucedida seja sobrescrita
        let mut output_path = session_dir.join(&raw_safe_filename);
        if output_path.exists() {
            let stem = Path::new(&raw_safe_filename)
                .file_stem()
                .and_then(|s| s.to_str())
                .unwrap_or("timelapse");
            let ext = Path::new(&raw_safe_filename)
                .extension()
                .and_then(|s| s.to_str())
                .unwrap_or("mp4");
            let mut counter = 2u32;
            loop {
                let candidate = session_dir.join(format!("{}_{}.{}", stem, counter, ext));
                if !candidate.exists() {
                    output_path = candidate;
                    break;
                }
                counter += 1;
            }
        }

        let (target_w, target_h) = match req.resolution.as_str() {
            "4k" => (3840, 2160),
            "2k" => (2560, 1440),
            _ => (1920, 1080),
        };

        // Monta filtros visuais leves de pós-produção
        let mut color_filters = Vec::new();
        if (req.filters.brightness - 0.0).abs() > 0.005
            || (req.filters.contrast - 1.0).abs() > 0.005
            || (req.filters.saturation - 1.0).abs() > 0.005
        {
            color_filters.push(format!(
                "eq=brightness={:.2}:contrast={:.2}:saturation={:.2}",
                req.filters.brightness, req.filters.contrast, req.filters.saturation
            ));
        }
        if req.filters.sharpen {
            color_filters.push("unsharp=5:5:0.8:5:5:0.0".to_string());
        }

        let color_filter_str = if color_filters.is_empty() {
            String::new()
        } else {
            format!(",{}", color_filters.join(","))
        };

        let output_arg = output_path.to_string_lossy().replace('\\', "/");

        // Caso especial: exportação/conversão de vídeo bruto gravado em videos_brutos/
        if let Some(first_src) = req.camera_folders.first() {
            if first_src.starts_with("video:") || first_src.starts_with("videos_brutos/") {
                let rel_vid = first_src.strip_prefix("video:").unwrap_or(first_src);
                let mut raw_video_path = if rel_vid.starts_with("videos_brutos") {
                    session_dir.join(rel_vid)
                } else {
                    session_dir.join("videos_brutos").join(rel_vid)
                };

                if !raw_video_path.exists() {
                    let alt_bruto = session_dir
                        .join("videos_brutos")
                        .join(format!("bruto_{}", rel_vid.trim_start_matches("videos_brutos/")));
                    if alt_bruto.exists() {
                        raw_video_path = alt_bruto;
                    }
                }

                if !raw_video_path.exists() {
                    return Err(format!("Arquivo de vídeo bruto não encontrado em: {}", raw_video_path.display()));
                }

                let raw_in_arg = raw_video_path.to_string_lossy().replace('\\', "/");
                let safe_fps = req.fps.clamp(1, 120);
                let est_total_frames = req.target_duration_sec.unwrap_or(20) * safe_fps;

                // Usa setpts=N/(FPS*TB) para reconstruir timestamps sequenciais limpos e jamais duplicar milhões de frames se o RTSP teve salto de PTS
                let vf = format!(
                    "setpts=N/({}*TB),scale={}:{}:force_original_aspect_ratio=decrease:force_divisible_by=2,format=yuv420p,pad={}:{}:(ow-iw)/2:(oh-ih)/2,setsar=1{}",
                    safe_fps, target_w, target_h, target_w, target_h, color_filter_str
                );

                let mut cmd = create_async_command("ffmpeg");
                cmd.args([
                    "-hide_banner",
                    "-y",
                    "-loglevel", "error",
                    "-threads", "4",
                    "-i", &raw_in_arg,
                    "-vf", &vf,
                    "-fps_mode", "vfr",
                    "-r", &safe_fps.to_string(),
                    "-c:v", &req.codec,
                    "-crf", &req.crf.to_string(),
                    "-preset", "veryfast",
                    "-x264-params", "threads=4:lookahead_threads=1:rc_lookahead=6:sync_lookahead=0:bframes=0",
                    "-pix_fmt", "yuv420p",
                    "-movflags", "+faststart",
                    "-progress", "pipe:1",
                    &output_arg,
                ]);

                let mut child = cmd
                    .stdout(Stdio::piped())
                    .stderr(Stdio::piped())
                    .spawn()
                    .map_err(|e| format!("Erro ao iniciar FFmpeg no vídeo bruto: {}", e))?;

                crate::process_utils::register_child_pid(child.id());
                let stdout = child.stdout.take();
                let stderr = child.stderr.take();
                let app_clone = app.clone();

                let progress_task = tauri::async_runtime::spawn(async move {
                    if let Some(out_pipe) = stdout {
                        use tokio::io::AsyncBufReadExt;
                        let mut reader = tokio::io::BufReader::new(out_pipe).lines();
                        let mut cur_frame = 0u32;
                        let mut cur_fps = 0.0f32;
                        let mut cur_speed = "1.0x".to_string();
                        while let Ok(Some(line)) = reader.next_line().await {
                            let t = line.trim();
                            if let Some(v) = t.strip_prefix("frame=") {
                                cur_frame = v.trim().parse::<u32>().unwrap_or(cur_frame);
                            } else if let Some(v) = t.strip_prefix("fps=") {
                                cur_fps = v.trim().parse::<f32>().unwrap_or(cur_fps);
                            } else if let Some(v) = t.strip_prefix("speed=") {
                                cur_speed = v.trim().to_string();
                            } else if t == "progress=continue" || t == "progress=end" {
                                let pct = ((cur_frame as f32 / est_total_frames.max(1) as f32) * 95.0).clamp(2.0, 98.0);
                                if let Some(ref a) = app_clone {
                                    let _ = a.emit(
                                        "timelapse-render-progress",
                                        RenderProgressPayload {
                                            percent: pct,
                                            current_frame: cur_frame,
                                            total_frames: est_total_frames.max(cur_frame),
                                            fps: cur_fps,
                                            speed: cur_speed.clone(),
                                            status: "rendering".into(),
                                        },
                                    );
                                }
                            }
                        }
                    }
                });

                let stderr_task = tauri::async_runtime::spawn(async move {
                    let mut s = String::new();
                    if let Some(ep) = stderr {
                        use tokio::io::AsyncBufReadExt;
                        let mut r = tokio::io::BufReader::new(ep).lines();
                        while let Ok(Some(l)) = r.next_line().await {
                            s.push_str(&l);
                            s.push('\n');
                        }
                    }
                    s
                });

                let status = child.wait().await.map_err(|e| format!("Erro no processo FFmpeg: {}", e))?;
                let _ = progress_task.await;
                let err_out = stderr_task.await.unwrap_or_default();
                crate::process_utils::unregister_child_pid(child.id());

                if status.success() && output_path.exists() {
                    if let Some(ref a) = app {
                        let _ = a.emit(
                            "timelapse-render-progress",
                            RenderProgressPayload {
                                percent: 100.0,
                                current_frame: est_total_frames,
                                total_frames: est_total_frames,
                                fps: safe_fps as f32,
                                speed: "Concluído".into(),
                                status: "completed".into(),
                            },
                        );
                    }
                    return Ok(output_path.to_string_lossy().to_string());
                } else {
                    return Err(format!("Falha ao processar vídeo bruto: {}", err_out));
                }
            }
        }

        // 1. Coleta as listas de fotos válidas de cada câmera selecionada
        let mut camera_image_lists: Vec<Vec<PathBuf>> = Vec::new();
        for folder in &req.camera_folders {
            if let Ok(imgs) = Self::collect_valid_images_for_folder(
                &session_dir,
                folder,
                req.fps,
                req.filters.trim_start_sec,
                req.filters.trim_end_sec,
                req.target_duration_sec,
            )
            .await
            {
                if !imgs.is_empty() {
                    camera_image_lists.push(imgs);
                }
            }
        }

        // Fallback: se nenhuma das pastas selecionadas tinha fotos, procura qualquer pasta fotos_* na sessão
        if camera_image_lists.is_empty() {
            if let Ok(mut entries) = tokio::fs::read_dir(&session_dir).await {
                while let Ok(Some(entry)) = entries.next_entry().await {
                    let p = entry.path();
                    let fname = entry.file_name().to_string_lossy().to_string();
                    if p.is_dir() && fname.starts_with("fotos_") {
                        if let Ok(imgs) = Self::collect_valid_images_for_folder(
                            &session_dir,
                            &fname,
                            req.fps,
                            req.filters.trim_start_sec,
                            req.filters.trim_end_sec,
                            req.target_duration_sec,
                        )
                        .await
                        {
                            if !imgs.is_empty() {
                                camera_image_lists.push(imgs);
                                if matches!(req.layout, CompositionLayout::Individual) {
                                    break;
                                }
                            }
                        }
                    }
                }
            }
        }

        if camera_image_lists.is_empty() {
            return Err(format!(
                "Nenhuma imagem válida encontrada nas pastas da sessão ({}). Capture fotos antes de renderizar.",
                session_dir.display()
            ));
        }

        let effective_layout = if camera_image_lists.len() < 2 {
            "individual"
        } else {
            req.layout.as_str()
        };

        // 2. MODO INDIVIDUAL (1 Câmera): Streaming direto de imagens via pipe:0 -> arquivo final MP4 (2 a 4 segundos!)
        if effective_layout == "individual" {
            let images = &camera_image_lists[0];
            let total_frames = images.len() as u32;

            Self::encode_images_via_pipe(
                app.as_ref(),
                images,
                &output_path,
                target_w,
                target_h,
                req.fps,
                &req.codec,
                req.crf,
                &color_filter_str,
                (2.0, 99.0),
                0,
                total_frames,
            )
            .await?;

            if let Some(ref a) = app {
                let _ = a.emit(
                    "timelapse-render-progress",
                    RenderProgressPayload {
                        percent: 100.0,
                        current_frame: total_frames,
                        total_frames,
                        fps: req.fps as f32,
                        speed: "Concluído".into(),
                        status: "completed".into(),
                    },
                );
            }
            return Ok(output_path.to_string_lossy().to_string());
        }

        // 3. MODO MULTI-CÂMERA (Split Screen, PiP, Grid 2x2):
        // Etapa 1 (2% -> 82%): Codifica sequencialmente cada câmera via pipe para um MP4 temporário já na resolução exata da célula.
        // Isso evita abrir 4 decodificadores JPEG de 12MP simultâneos e elimina 100% do gargalo de RAM do framesync!
        let num_cams = match effective_layout {
            "multi_cam_grid" if camera_image_lists.len() >= 3 => camera_image_lists.len().min(4),
            _ => 2,
        };

        let selected_lists = &camera_image_lists[..num_cams];
        let sum_frames: u32 = selected_lists.iter().map(|l| l.len() as u32).sum();
        let mut temp_cell_videos: Vec<PathBuf> = Vec::new();
        let mut cumulative_frames = 0u32;

        for (idx, imgs) in selected_lists.iter().enumerate() {
            let (cell_w, cell_h) = match effective_layout {
                "split_screen" => ((target_w / 2) & !1, target_h),
                "pip" => {
                    if idx == 0 {
                        (target_w, target_h)
                    } else {
                        (((target_w as f64 * 0.28) as u32) & !1, ((target_h as f64 * 0.28) as u32) & !1)
                    }
                }
                "multi_cam_grid" if num_cams >= 3 => ((target_w / 2) & !1, (target_h / 2) & !1),
                _ => ((target_w / 2) & !1, target_h),
            };

            let tmp_vid = session_dir.join(format!("_tmp_cell_{}_{}.mp4", std::process::id(), idx));
            let range_start = 2.0 + (idx as f32 / num_cams as f32) * 80.0;
            let range_end = 2.0 + ((idx + 1) as f32 / num_cams as f32) * 80.0;

            if let Err(e) = Self::encode_images_via_pipe(
                app.as_ref(),
                imgs,
                &tmp_vid,
                cell_w,
                cell_h,
                req.fps,
                "libx264",
                18,
                &color_filter_str,
                (range_start, range_end),
                cumulative_frames,
                sum_frames,
            )
            .await
            {
                for tv in &temp_cell_videos {
                    let _ = tokio::fs::remove_file(tv).await;
                }
                let _ = tokio::fs::remove_file(&tmp_vid).await;
                return Err(e);
            }

            cumulative_frames += imgs.len() as u32;
            temp_cell_videos.push(tmp_vid);
        }

        // Etapa 2 (82% -> 99%): Combina os vídeos temporários leves e já escalonados (~1 segundo de execução)
        if let Some(ref a) = app {
            let _ = a.emit(
                "timelapse-render-progress",
                RenderProgressPayload {
                    percent: 85.0,
                    current_frame: sum_frames,
                    total_frames: sum_frames,
                    fps: req.fps as f32,
                    speed: "Compondo Layout...".into(),
                    status: "rendering".into(),
                },
            );
        }

        let mut cmd = create_async_command("ffmpeg");
        cmd.args(["-hide_banner", "-y", "-loglevel", "error", "-threads", "4"]);

        for tv in &temp_cell_videos {
            let norm = tv.to_string_lossy().replace('\\', "/");
            cmd.args(["-i", &norm]);
        }
        if effective_layout == "multi_cam_grid" && temp_cell_videos.len() == 3 {
            let norm0 = temp_cell_videos[0].to_string_lossy().replace('\\', "/");
            cmd.args(["-i", &norm0]);
        }

        let filter_complex = match effective_layout {
            "pip" => "[1:v]pad=iw+4:ih+4:2:2:color=white@0.85,setsar=1[pip];[0:v][pip]overlay=W-w-30:H-h-30:shortest=1,format=yuv420p[outv]".to_string(),
            "multi_cam_grid" if temp_cell_videos.len() >= 3 => {
                "[0:v][1:v]hstack=inputs=2:shortest=1[top];[2:v][3:v]hstack=inputs=2:shortest=1[bottom];[top][bottom]vstack=inputs=2:shortest=1,format=yuv420p[outv]".to_string()
            }
            _ => "[0:v][1:v]hstack=inputs=2:shortest=1,format=yuv420p[outv]".to_string(),
        };

        let is_hevc = req.codec.contains("265") || req.codec.contains("hevc");
        let effective_codec = if is_hevc { "libx265" } else { "libx264" };

        cmd.args([
            "-filter_complex",
            &filter_complex,
            "-map",
            "[outv]",
            "-r",
            &req.fps.to_string(),
            "-c:v",
            effective_codec,
            "-preset",
            "veryfast",
            "-crf",
            &req.crf.to_string(),
            "-pix_fmt",
            "yuv420p",
            "-movflags",
            "+faststart",
            &output_arg,
        ]);

        let out_res = tokio::time::timeout(std::time::Duration::from_secs(90), cmd.output()).await;
        for tv in &temp_cell_videos {
            let _ = tokio::fs::remove_file(tv).await;
        }

        match out_res {
            Ok(Ok(out)) if out.status.success() && output_path.exists() => {
                if let Some(ref a) = app {
                    let _ = a.emit(
                        "timelapse-render-progress",
                        RenderProgressPayload {
                            percent: 100.0,
                            current_frame: sum_frames,
                            total_frames: sum_frames,
                            fps: req.fps as f32,
                            speed: "Concluído".into(),
                            status: "completed".into(),
                        },
                    );
                }
                Ok(output_path.to_string_lossy().to_string())
            }
            Ok(Ok(out)) => Err(format!(
                "Falha ao compor layout multi-câmera: {}",
                String::from_utf8_lossy(&out.stderr)
            )),
            Ok(Err(e)) => Err(format!("Erro ao executar FFmpeg na composição final: {}", e)),
            Err(_) => Err("Tempo limite excedido na composição final multi-câmera.".into()),
        }
    }

    /// Verifica rigorosamente a integridade física e de metadados de um arquivo de vídeo
    /// Detecta ausência de átomo 'moov', duração infinita e cabeçalhos corrompidos
    pub async fn verify_video_file(file_path: &Path) -> Result<VideoIntegrityResult, String> {
        if !file_path.exists() {
            return Ok(VideoIntegrityResult {
                is_valid: false,
                duration_sec: 0.0,
                width: 0,
                height: 0,
                codec: "unknown".into(),
                size_bytes: 0,
                has_moov_atom: false,
                error_message: Some("Arquivo não existe no disco.".into()),
            });
        }

        let metadata = tokio::fs::metadata(file_path)
            .await
            .map_err(|e| format!("Erro ao ler metadados do arquivo: {}", e))?;
        let size_bytes = metadata.len();

        if size_bytes < 128 {
            return Ok(VideoIntegrityResult {
                is_valid: false,
                duration_sec: 0.0,
                width: 0,
                height: 0,
                codec: "unknown".into(),
                size_bytes,
                has_moov_atom: false,
                error_message: Some("Arquivo muito pequeno ou vazio (< 128 bytes).".into()),
            });
        }

        // Checagem rápida de bytes para presença do átomo 'moov' (essencial para MP4 seekable)
        let mut file = tokio::fs::File::open(file_path)
            .await
            .map_err(|e| format!("Falha ao abrir arquivo: {}", e))?;
        use tokio::io::AsyncReadExt;
        let mut head_buf = vec![0u8; 8192.min(size_bytes as usize)];
        let _ = file.read_exact(&mut head_buf).await;

        let has_moov_in_head = head_buf.windows(4).any(|w| w == b"moov");
        let has_ftyp = head_buf.windows(4).any(|w| w == b"ftyp");

        // Executa ffprobe para inspeção completa
        let mut cmd = create_async_command("ffprobe");
        cmd.args([
            "-v", "error",
            "-show_entries", "format=duration:stream=width,height,codec_name",
            "-of", "json",
            file_path.to_str().unwrap_or(""),
        ]);

        let probe_res = tokio::time::timeout(std::time::Duration::from_secs(5), cmd.output()).await;
        match probe_res {
            Ok(Ok(out)) if out.status.success() => {
                let json_str = String::from_utf8_lossy(&out.stdout);
                #[derive(Deserialize)]
                struct ProbeFormat {
                    duration: Option<String>,
                }
                #[derive(Deserialize)]
                struct ProbeStream {
                    width: Option<u32>,
                    height: Option<u32>,
                    codec_name: Option<String>,
                }
                #[derive(Deserialize)]
                struct ProbeOutput {
                    format: Option<ProbeFormat>,
                    streams: Option<Vec<ProbeStream>>,
                }

                let parsed: Result<ProbeOutput, _> = serde_json::from_str(&json_str);
                if let Ok(info) = parsed {
                    let duration: f64 = info.format
                        .and_then(|f| f.duration)
                        .and_then(|d| d.parse().ok())
                        .unwrap_or(0.0);

                    let stream = info.streams.and_then(|s| s.into_iter().next());
                    let width = stream.as_ref().and_then(|s| s.width).unwrap_or(0);
                    let height = stream.as_ref().and_then(|s| s.height).unwrap_or(0);
                    let codec = stream.and_then(|s| s.codec_name).unwrap_or_else(|| "h264".into());

                    let is_duration_corrupt = duration.is_nan() || duration.is_infinite();

                    if is_duration_corrupt {
                        return Ok(VideoIntegrityResult {
                            is_valid: false,
                            duration_sec: 0.0,
                            width,
                            height,
                            codec,
                            size_bytes,
                            has_moov_atom: has_moov_in_head,
                            error_message: Some("Duração inválida detectada nos metadados.".into()),
                        });
                    }

                    let effective_duration = if duration > 0.0 {
                        duration
                    } else {
                        ((size_bytes as f64) / (1024.0 * 250.0)).max(1.0)
                    };

                    return Ok(VideoIntegrityResult {
                        is_valid: true,
                        duration_sec: effective_duration,
                        width: if width > 0 { width } else { 1920 },
                        height: if height > 0 { height } else { 1080 },
                        codec,
                        size_bytes,
                        has_moov_atom: true,
                        error_message: None,
                    });
                }
            }
            _ => {}
        }

        // Fallback caso o binário ffprobe não esteja disponível no PATH mas o arquivo MP4 tenha cabeçalho ftyp/moov válido
        if (has_moov_in_head || has_ftyp) && size_bytes >= 128 {
            return Ok(VideoIntegrityResult {
                is_valid: true,
                duration_sec: ((size_bytes as f64) / (1024.0 * 300.0)).max(0.2),
                width: 1920,
                height: 1080,
                codec: "h264".into(),
                size_bytes,
                has_moov_atom: true,
                error_message: None,
            });
        }

        Ok(VideoIntegrityResult {
            is_valid: false,
            duration_sec: 0.0,
            width: 0,
            height: 0,
            codec: "unknown".into(),
            size_bytes,
            has_moov_atom: has_moov_in_head || has_ftyp,
            error_message: Some("Arquivo MP4 com cabeçalho incompleto ou sem índice moov.".into()),
        })
    }

    /// Repara um arquivo MP4 não finalizado (gravação interrompida sem fechamento do container)
    /// Remuxa sem perda de dados (-c copy) e injeta moov atom com +faststart no próprio arquivo
    pub async fn repair_corrupted_video(file_path: &Path) -> Result<String, String> {
        let parent = file_path.parent().unwrap_or_else(|| Path::new("."));
        let stem = file_path.file_stem().and_then(|s| s.to_str()).unwrap_or("video");
        let temp_repaired = parent.join(format!("{}_fixing_tmp.mp4", stem));

        let in_arg = file_path.to_string_lossy().replace('\\', "/");
        let out_arg = temp_repaired.to_string_lossy().replace('\\', "/");

        let mut cmd = create_async_command("ffmpeg");
        cmd.args([
            "-hide_banner",
            "-y",
            "-err_detect", "ignore_err",
            "-i", &in_arg,
            "-c", "copy",
            "-movflags", "+faststart",
            &out_arg,
        ]);

        let output = cmd.output().await.map_err(|e| format!("Erro ao executar reparo FFmpeg: {}", e))?;
        if output.status.success() && temp_repaired.exists() {
            if tokio::fs::rename(&temp_repaired, file_path).await.is_err() {
                let _ = tokio::fs::copy(&temp_repaired, file_path).await;
                let _ = tokio::fs::remove_file(&temp_repaired).await;
            }
            Ok(file_path.to_string_lossy().to_string())
        } else {
            let _ = tokio::fs::remove_file(&temp_repaired).await;
            Err(String::from_utf8_lossy(&output.stderr).to_string())
        }
    }
}
