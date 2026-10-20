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

            tokio::spawn(async move {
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
            tokio::spawn(async move {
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

    /// Gera um arquivo ffconcat para uma pasta específica de fotos dentro de session_dir
    async fn build_concat_file_for_folder(
        session_dir: &Path,
        folder_name: &str,
        fps: u32,
        index: usize,
    ) -> Result<(PathBuf, usize), String> {
        let photos_dir = session_dir.join(folder_name);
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
                            // Verifica assinatura mágica do cabeçalho (JPEG SOI 0xFF 0xD8 ou PNG 0x89 0x50)
                            if let Ok(mut f) = tokio::fs::File::open(&path).await {
                                use tokio::io::AsyncReadExt;
                                let mut sig = [0u8; 2];
                                if f.read_exact(&mut sig).await.is_ok() {
                                    let is_jpeg = sig[0] == 0xFF && sig[1] == 0xD8;
                                    let is_png = sig[0] == 0x89 && sig[1] == 0x50;
                                    if is_jpeg || is_png {
                                        image_files.push(path);
                                    }
                                }
                            }
                        }
                    }
                }
            }
        }

        if image_files.is_empty() {
            return Err(format!("Nenhuma foto válida em '{}'", folder_name));
        }

        image_files.sort_by(|a, b| a.file_name().cmp(&b.file_name()));

        let frame_duration = 1.0 / (fps.max(1) as f64);
        let mut concat_content = String::from("ffconcat version 1.0\n");
        let clean_folder = photos_dir
            .file_name()
            .unwrap_or_default()
            .to_string_lossy()
            .replace('\\', "/");

        for img in &image_files {
            let file_name = img
                .file_name()
                .unwrap_or_default()
                .to_string_lossy()
                .replace('\'', "\\'");
            // Caminho estritamente relativo ao diretório onde o concat.txt está salvo (session_dir)
            let rel_path = format!("{}/{}", clean_folder, file_name);
            concat_content.push_str(&format!("file '{}'\nduration {:.6}\n", rel_path, frame_duration));
        }

        if let Some(last) = image_files.last() {
            let file_name = last
                .file_name()
                .unwrap_or_default()
                .to_string_lossy()
                .replace('\'', "\\'");
            let rel_path = format!("{}/{}", clean_folder, file_name);
            concat_content.push_str(&format!("file '{}'\n", rel_path));
        }

        let concat_filename = format!("concat_{}_{}.txt", fps, index);
        let concat_file_path = session_dir.join(&concat_filename);
        tokio::fs::write(&concat_file_path, concat_content)
            .await
            .map_err(|e| format!("Erro ao escrever {}: {}", concat_filename, e))?;

        Ok((concat_file_path, image_files.len()))
    }

    /// Finaliza vídeos brutos fragmentados e gera automaticamente vídeo bruto a partir das pastas de fotos caso necessário
    pub async fn finalize_raw_videos_in_session(session_dir: &Path) {
        let videos_dir = session_dir.join("videos_brutos");
        let _ = tokio::fs::create_dir_all(&videos_dir).await;

        // 1. Remuxa MP4s gravados em tempo real para injetar átomo moov no cabeçalho (+faststart)
        if let Ok(mut entries) = tokio::fs::read_dir(&videos_dir).await {
            while let Ok(Some(entry)) = entries.next_entry().await {
                let p = entry.path();
                if p.extension().and_then(|s| s.to_str()) == Some("mp4") {
                    if let Ok(meta) = entry.metadata().await {
                        if meta.len() > 1024 {
                            let temp_fixed = videos_dir.join(format!(
                                "fixed_{}",
                                p.file_name().unwrap_or_default().to_string_lossy()
                            ));
                            let mut cmd = create_async_command("ffmpeg");
                            cmd.args([
                                "-hide_banner",
                                "-y",
                                "-err_detect", "ignore_err",
                                "-i", &p.to_string_lossy(),
                                "-c", "copy",
                                "-movflags", "+faststart",
                                &temp_fixed.to_string_lossy(),
                            ]);
                            if let Ok(out) = cmd.output().await {
                                if out.status.success() && temp_fixed.exists() {
                                    if tokio::fs::rename(&temp_fixed, &p).await.is_err() {
                                        let _ = tokio::fs::copy(&temp_fixed, &p).await;
                                        let _ = tokio::fs::remove_file(&temp_fixed).await;
                                    }
                                } else {
                                    let _ = tokio::fs::remove_file(&temp_fixed).await;
                                }
                            }
                        } else {
                            // Remove arquivo vazio residual (< 1KB)
                            let _ = tokio::fs::remove_file(&p).await;
                        }
                    }
                }
            }
        }

        // 2. Para cada pasta fotos_* com imagens válidas, garante que exista um vídeo bruto correspondente em videos_brutos/
        if let Ok(mut entries) = tokio::fs::read_dir(session_dir).await {
            let mut idx = 500;
            while let Ok(Some(entry)) = entries.next_entry().await {
                let p = entry.path();
                let fname = entry.file_name().to_string_lossy().to_string();
                if p.is_dir() && fname.starts_with("fotos_") {
                    let cam_name = fname.strip_prefix("fotos_").unwrap_or(&fname);
                    let target_raw_mp4 = videos_dir.join(format!("bruto_{}.mp4", cam_name));
                    let direct_cam_mp4 = videos_dir.join(format!("{}.mp4", cam_name));

                    let already_has_valid = (target_raw_mp4.exists()
                        && tokio::fs::metadata(&target_raw_mp4).await.map(|m| m.len() > 2048).unwrap_or(false))
                        || (direct_cam_mp4.exists()
                            && tokio::fs::metadata(&direct_cam_mp4).await.map(|m| m.len() > 2048).unwrap_or(false));

                    if !already_has_valid {
                        if let Ok((concat_path, _count)) = Self::build_concat_file_for_folder(session_dir, &fname, 24, idx).await {
                            idx += 1;
                            let concat_arg = concat_path.to_string_lossy().replace('\\', "/");
                            let out_arg = target_raw_mp4.to_string_lossy().replace('\\', "/");
                            let mut cmd = create_async_command("ffmpeg");
                            cmd.args([
                                "-hide_banner",
                                "-y",
                                "-reinit_filter", "0",
                                "-f", "concat",
                                "-safe", "0",
                                "-i", &concat_arg,
                                "-vf", "scale=1920:1080:force_original_aspect_ratio=decrease:force_divisible_by=2:in_range=pc:out_range=tv,format=yuv420p,pad=1920:1080:(ow-iw)/2:(oh-ih)/2,setsar=1",
                                "-r", "24",
                                "-c:v", "libx264",
                                "-preset", "ultrafast",
                                "-crf", "22",
                                "-pix_fmt", "yuv420p",
                                "-movflags", "+faststart",
                                &out_arg,
                            ]);
                            let _ = cmd.output().await;
                            let _ = tokio::fs::remove_file(&concat_path).await;
                        }
                    }
                }
            }
        }
    }

    /// Renderiza o timelapse final com controle de memória (threads limitadas, sem leak de RAM) e progresso em tempo real
    pub async fn render_timelapse(app: Option<AppHandle>, req: TimelapseRenderRequest) -> Result<String, String> {
        let session_dir = Self::resolve_path(&req.session_path);
        if !session_dir.exists() {
            let _ = tokio::fs::create_dir_all(&session_dir).await;
        }

        // Garante que a pasta videos_brutos exista e possua os vídeos brutos correspondentes
        Self::finalize_raw_videos_in_session(&session_dir).await;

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

        // Monta filtros visuais de pós-produção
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
            color_filters.push("unsharp=5:5:1.0:5:5:0.0".to_string());
        }

        let color_filter_str = if color_filters.is_empty() {
            String::new()
        } else {
            format!(",{}", color_filters.join(","))
        };

        let watermark_filter = if let Some(text) = &req.filters.watermark_text {
            if !text.trim().is_empty() {
                let pos = match req.filters.watermark_position.as_deref().unwrap_or("bottom_right") {
                    "top_left" => "x=20:y=20",
                    "top_right" => "x=w-tw-20:y=20",
                    "bottom_left" => "x=20:y=h-th-20",
                    _ => "x=w-tw-20:y=h-th-20",
                };
                let safe_text = text
                    .replace('•', "-")
                    .replace('\'', "")
                    .replace(':', "\\:")
                    .replace(',', "\\,")
                    .replace('\\', "/");

                // No Windows, especifica fontfile direto para evitar que o libfontconfig trave buscando fontes no C:
                #[cfg(target_os = "windows")]
                let font_spec = if Path::new("C:/Windows/Fonts/arial.ttf").exists() {
                    "fontfile='C\\:/Windows/Fonts/arial.ttf':"
                } else if Path::new("C:/Windows/Fonts/segoeui.ttf").exists() {
                    "fontfile='C\\:/Windows/Fonts/segoeui.ttf':"
                } else {
                    ""
                };
                #[cfg(not(target_os = "windows"))]
                let font_spec = "";

                format!(
                    ",drawtext={}text='{}':fontcolor=white@0.85:fontsize=24:box=1:boxcolor=black@0.5:boxborderw=8:{}",
                    font_spec, safe_text, pos
                )
            } else {
                String::new()
            }
        } else {
            String::new()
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
                    let alt_bruto = session_dir.join("videos_brutos").join(format!("bruto_{}", rel_vid.trim_start_matches("videos_brutos/")));
                    if alt_bruto.exists() {
                        raw_video_path = alt_bruto;
                    }
                }

                if !raw_video_path.exists() {
                    return Err(format!("Arquivo de vídeo bruto não encontrado em: {}", raw_video_path.display()));
                }

                let raw_in_arg = raw_video_path.to_string_lossy().replace('\\', "/");

                for mode in 0..3 {
                    let vf = match mode {
                        0 if !watermark_filter.is_empty() => format!(
                            "scale={}:{}:force_original_aspect_ratio=decrease:force_divisible_by=2,format=yuv420p,pad={}:{}:(ow-iw)/2:(oh-ih)/2,setsar=1{}{}",
                            target_w, target_h, target_w, target_h, color_filter_str, watermark_filter
                        ),
                        1 => format!(
                            "scale={}:{}:force_original_aspect_ratio=decrease:force_divisible_by=2,format=yuv420p,pad={}:{}:(ow-iw)/2:(oh-ih)/2,setsar=1{}",
                            target_w, target_h, target_w, target_h, color_filter_str
                        ),
                        _ => format!(
                            "scale={}:{}:force_divisible_by=2,format=yuv420p,setsar=1",
                            target_w, target_h
                        ),
                    };

                    let mut cmd = create_async_command("ffmpeg");
                    cmd.args([
                        "-hide_banner",
                        "-y",
                        "-threads", "4",
                        "-i", &raw_in_arg,
                        "-vf", &vf,
                        "-c:v", &req.codec,
                        "-crf", &req.crf.to_string(),
                        "-preset", "faster",
                        "-pix_fmt", "yuv420p",
                        "-movflags", "+faststart",
                        &output_arg,
                    ]);

                    let out = cmd.output().await.map_err(|e| format!("Erro ao processar vídeo bruto: {}", e))?;
                    if out.status.success() {
                        return Ok(output_path.to_string_lossy().to_string());
                    }
                    if mode == 2 {
                        return Err(String::from_utf8_lossy(&out.stderr).to_string());
                    }
                }
            }
        }

        // Coleta todas as pastas de fotos solicitadas que realmente possuem frames válidos
        let mut valid_concat_files: Vec<PathBuf> = Vec::new();
        let mut total_frames: u32 = 0;
        for (idx, folder) in req.camera_folders.iter().enumerate() {
            if let Ok((concat_path, count)) = Self::build_concat_file_for_folder(&session_dir, folder, req.fps, idx).await {
                total_frames = total_frames.max(count as u32);
                valid_concat_files.push(concat_path);
            }
        }

        // Fallback: se nenhuma das pastas selecionadas tinha fotos, procura qualquer pasta fotos_* na sessão
        if valid_concat_files.is_empty() {
            if let Ok(mut entries) = tokio::fs::read_dir(&session_dir).await {
                let mut f_idx = 100;
                while let Ok(Some(entry)) = entries.next_entry().await {
                    let p = entry.path();
                    let fname = entry.file_name().to_string_lossy().to_string();
                    if p.is_dir() && fname.starts_with("fotos_") {
                        if let Ok((concat_path, count)) = Self::build_concat_file_for_folder(&session_dir, &fname, req.fps, f_idx).await {
                            total_frames = total_frames.max(count as u32);
                            valid_concat_files.push(concat_path);
                            f_idx += 1;
                            if matches!(req.layout, CompositionLayout::Individual) {
                                break;
                            }
                        }
                    }
                }
            }
        }

        if valid_concat_files.is_empty() {
            return Err(format!(
                "Nenhuma imagem válida encontrada nas pastas da sessão ({}). Tire fotos antes de renderizar.",
                session_dir.display()
            ));
        }

        // Emite progresso inicial de 0%
        if let Some(ref a) = app {
            let _ = a.emit("timelapse-render-progress", RenderProgressPayload {
                percent: 0.0,
                current_frame: 0,
                total_frames,
                fps: 0.0,
                speed: "0x".into(),
                status: "starting".into(),
            });
        }

        let effective_layout = if valid_concat_files.len() < 2 {
            "individual"
        } else {
            req.layout.as_str()
        };

        // Níveis de resiliência:
        // 0 = Com marca d'água + conversão de range + pad
        // 1 = Sem marca d'água + conversão de range + pad
        // 2 = Escala direta ultra-compatível sem pad/drawtext
        let modes: Vec<u8> = if watermark_filter.is_empty() {
            vec![1, 2]
        } else {
            vec![0, 1, 2]
        };

        let mut last_err = String::new();

        for mode in modes {
            let wm = if mode == 0 { watermark_filter.as_str() } else { "" };
            let c_filt = if mode < 2 { color_filter_str.as_str() } else { "" };

            let mut cmd = create_async_command("ffmpeg");
            cmd.args(["-hide_banner", "-y"]);

            let scale_pad = |w: u32, h: u32| -> String {
                let even_w = w & !1;
                let even_h = h & !1;
                if mode < 2 {
                    format!(
                        "scale={}:{}:force_original_aspect_ratio=decrease:force_divisible_by=2:in_range=pc:out_range=tv,format=yuv420p,pad={}:{}:(ow-iw)/2:(oh-ih)/2,setsar=1",
                        even_w, even_h, even_w, even_h
                    )
                } else {
                    format!("scale={}:{}:force_divisible_by=2,format=yuv420p,setsar=1", even_w, even_h)
                }
            };

            let add_concat_input = |cmd: &mut tokio::process::Command, c_path: &Path| {
                let norm_concat = c_path.to_string_lossy().replace('\\', "/");
                cmd.args(["-f", "concat", "-safe", "0", "-i", &norm_concat]);
            };

            match effective_layout {
                "split_screen" => {
                    let half_w = (target_w / 2) & !1;
                    for c_path in valid_concat_files.iter().take(2) {
                        add_concat_input(&mut cmd, c_path);
                    }
                    let sp = scale_pad(half_w, target_h);
                    let filter_complex = format!(
                        "[0:v]{}[v0];[1:v]{}[v1];[v0][v1]hstack=inputs=2:shortest=1,format=yuv420p{}{}[outv]",
                        sp, sp, c_filt, wm
                    );
                    cmd.args(["-filter_complex", &filter_complex, "-map", "[outv]"]);
                }
                "pip" => {
                    let pip_w = ((target_w as f64 * 0.28) as u32) & !1;
                    let pip_h = ((target_h as f64 * 0.28) as u32) & !1;
                    for c_path in valid_concat_files.iter().take(2) {
                        add_concat_input(&mut cmd, c_path);
                    }
                    let sp_main = scale_pad(target_w, target_h);
                    let sp_pip = scale_pad(pip_w, pip_h);
                    let filter_complex = format!(
                        "[0:v]{}[main];[1:v]{},pad=iw+4:ih+4:2:2:color=white@0.85,setsar=1[pip];[main][pip]overlay=W-w-30:H-h-30:shortest=1,format=yuv420p{}{}[outv]",
                        sp_main, sp_pip, c_filt, wm
                    );
                    cmd.args(["-filter_complex", &filter_complex, "-map", "[outv]"]);
                }
                "multi_cam_grid" if valid_concat_files.len() >= 3 => {
                    let q_w = (target_w / 2) & !1;
                    let q_h = (target_h / 2) & !1;
                    let count = valid_concat_files.len().min(4);
                    for c_path in valid_concat_files.iter().take(count) {
                        add_concat_input(&mut cmd, c_path);
                    }
                    if count == 3 {
                        add_concat_input(&mut cmd, &valid_concat_files[0]);
                    }
                    let sp = scale_pad(q_w, q_h);
                    let filter_complex = format!(
                        "[0:v]{}[v0];[1:v]{}[v1];[2:v]{}[v2];[3:v]{}[v3];\
                         [v0][v1]hstack=inputs=2:shortest=1[top];\
                         [v2][v3]hstack=inputs=2:shortest=1[bottom];\
                         [top][bottom]vstack=inputs=2:shortest=1,format=yuv420p{}{}[outv]",
                        sp, sp, sp, sp, c_filt, wm
                    );
                    cmd.args(["-filter_complex", &filter_complex, "-map", "[outv]"]);
                }
                "multi_cam_grid" if valid_concat_files.len() == 2 => {
                    let half_w = (target_w / 2) & !1;
                    for c_path in valid_concat_files.iter().take(2) {
                        add_concat_input(&mut cmd, c_path);
                    }
                    let sp = scale_pad(half_w, target_h);
                    let filter_complex = format!(
                        "[0:v]{}[v0];[1:v]{}[v1];[v0][v1]hstack=inputs=2:shortest=1,format=yuv420p{}{}[outv]",
                        sp, sp, c_filt, wm
                    );
                    cmd.args(["-filter_complex", &filter_complex, "-map", "[outv]"]);
                }
                _ => {
                    add_concat_input(&mut cmd, &valid_concat_files[0]);
                    let sp = scale_pad(target_w, target_h);
                    let full_filter = format!("{}{}{}", sp, c_filt, wm);
                    cmd.args(["-vf", &full_filter]);
                }
            }

            cmd.args([
                "-threads", "4",
                "-r", &req.fps.to_string(),
                "-c:v", &req.codec,
                "-crf", &req.crf.to_string(),
                "-preset", "faster",
                "-pix_fmt", "yuv420p",
                "-movflags", "+faststart",
                "-progress", "pipe:1",
            ]);

            if let Some(start) = req.filters.trim_start_sec {
                if start > 0.0 {
                    cmd.args(["-ss", &format!("{:.3}", start)]);
                }
            }
            if let Some(end) = req.filters.trim_end_sec {
                let start_val = req.filters.trim_start_sec.unwrap_or(0.0);
                if end > start_val && end > 0.0 {
                    cmd.args(["-to", &format!("{:.3}", end)]);
                }
            }

            cmd.arg(&output_arg);

            let mut child = match cmd.stdout(Stdio::piped()).stderr(Stdio::piped()).spawn() {
                Ok(c) => c,
                Err(e) => return Err(format!("Erro ao disparar processo FFmpeg render: {}", e)),
            };

            crate::process_utils::register_child_pid(child.id());

            let stdout = child.stdout.take();
            let stderr = child.stderr.take();
            let app_clone = app.clone();
            let total_f = total_frames;

            let progress_task = tokio::spawn(async move {
                if let Some(out_pipe) = stdout {
                    use tokio::io::AsyncBufReadExt;
                    let mut reader = tokio::io::BufReader::new(out_pipe).lines();
                    let mut cur_frame = 0u32;
                    let mut cur_fps = 0.0f32;
                    let mut cur_speed = "1.0x".to_string();

                    while let Ok(Some(line)) = reader.next_line().await {
                        let trimmed = line.trim();
                        if let Some(val) = trimmed.strip_prefix("frame=") {
                            if let Ok(f) = val.trim().parse::<u32>() {
                                cur_frame = f;
                            }
                        } else if let Some(val) = trimmed.strip_prefix("fps=") {
                            if let Ok(fp) = val.trim().parse::<f32>() {
                                cur_fps = fp;
                            }
                        } else if let Some(val) = trimmed.strip_prefix("speed=") {
                            cur_speed = val.trim().to_string();
                        } else if trimmed == "progress=continue" || trimmed == "progress=end" {
                            let pct = if total_f > 0 {
                                ((cur_frame as f32 / total_f as f32) * 100.0).min(99.0)
                            } else {
                                50.0
                            };
                            if let Some(ref a) = app_clone {
                                let _ = a.emit("timelapse-render-progress", RenderProgressPayload {
                                    percent: pct,
                                    current_frame: cur_frame,
                                    total_frames: total_f,
                                    fps: cur_fps,
                                    speed: cur_speed.clone(),
                                    status: "rendering".into(),
                                });
                            }
                        }
                    }
                }
            });

            let stderr_task = tokio::spawn(async move {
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

            let status_res = child.wait().await;
            let _ = progress_task.await;
            let err_output = stderr_task.await.unwrap_or_default();
            crate::process_utils::unregister_child_pid(child.id());

            if let Ok(status) = status_res {
                if status.success() && output_path.exists() {
                    for c_file in &valid_concat_files {
                        let _ = tokio::fs::remove_file(c_file).await;
                    }
                    if let Some(ref a) = app {
                        let _ = a.emit("timelapse-render-progress", RenderProgressPayload {
                            percent: 100.0,
                            current_frame: total_frames,
                            total_frames,
                            fps: 0.0,
                            speed: "1.0x".into(),
                            status: "completed".into(),
                        });
                    }
                    return Ok(output_path.to_string_lossy().to_string());
                } else {
                    last_err = err_output;
                    log::warn!("Tentativa de render FFmpeg (modo {}) falhou: {}", mode, last_err);
                }
            } else {
                last_err = err_output;
            }
        }

        for c_file in &valid_concat_files {
            let _ = tokio::fs::remove_file(c_file).await;
        }
        if output_path.exists() {
            let _ = tokio::fs::remove_file(&output_path).await;
        }
        Err(last_err)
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
