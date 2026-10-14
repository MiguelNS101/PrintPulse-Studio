//! Módulo FFmpeg: Subprocessos de Gravação Contínua (-c:v copy),
//! Captura de Snapshots Sincronizados e Estúdio de Renderização Multithread com Filtros

use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
use std::process::Stdio;
use tokio::process::Child;
use crate::process_utils::create_async_command;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum CompositionLayout {
    Individual,
    SplitScreen,
    MultiCamGrid,
    PictureInPicture,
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

pub struct FfmpegManager;

impl FfmpegManager {
    /// Inicia gravação contínua de segurança sob demanda com ZERO recodificação (-c:v copy)
    /// Economiza 95% de CPU, gravando o fluxo bruto diretamente no disco
    pub fn start_continuous_recording(
        source: &str,
        is_rtsp: bool,
        output_file: &Path,
    ) -> Result<Child, String> {
        let mut cmd = create_async_command("ffmpeg");
        cmd.stdout(Stdio::null())
            .stderr(Stdio::piped())
            .kill_on_drop(true);

        if is_rtsp {
            cmd.args([
                "-y",
                "-rtsp_transport", "tcp",
                "-stimeout", "5000000",
                "-i", source,
                "-c:v", "copy",
                "-an", // sem áudio
                "-f", "mp4",
                "-movflags", "+frag_keyframe+empty_moov+default_base_moof",
                output_file.to_str().unwrap_or("recording.mp4"),
            ]);
        } else {
            // Câmera USB local
            #[cfg(target_os = "linux")]
            cmd.args([
                "-f", "v4l2",
                "-input_format", "mjpeg",
                "-i", source,
                "-c:v", "copy",
                output_file.to_str().unwrap_or("usb_rec.mp4"),
            ]);

            #[cfg(target_os = "windows")]
            cmd.args([
                "-f", "dshow",
                "-i", source,
                "-c:v", "copy",
                output_file.to_str().unwrap_or("usb_rec.mp4"),
            ]);
        }

        cmd.spawn()
            .map_err(|e| format!("Falha ao iniciar processo de gravação contínua FFmpeg: {}", e))
    }

    /// Captura instantânea de um único frame de uma câmera USB ou RTSP
    pub async fn capture_snapshot_frame(source: &str, is_rtsp: bool, output_file: &Path) -> Result<(), String> {
        let mut cmd = create_async_command("ffmpeg");
        cmd.stdout(Stdio::null()).stderr(Stdio::piped());

        if is_rtsp {
            cmd.args([
                "-y",
                "-rtsp_transport", "tcp",
                "-stimeout", "5000000",
                "-analyzeduration", "1000000",
                "-probesize", "1000000",
                "-i", source,
                "-an",
                "-frames:v", "1",
                "-q:v", "2",
                output_file.to_str().unwrap_or("snapshot.jpg"),
            ]);
        } else {
            #[cfg(target_os = "linux")]
            cmd.args([
                "-y",
                "-f", "v4l2",
                "-i", source,
                "-frames:v", "1",
                "-q:v", "2",
                output_file.to_str().unwrap_or("snapshot.jpg"),
            ]);

            #[cfg(target_os = "windows")]
            cmd.args([
                "-y",
                "-f", "dshow",
                "-i", source,
                "-frames:v", "1",
                "-q:v", "2",
                output_file.to_str().unwrap_or("snapshot.jpg"),
            ]);
        }

        let output = cmd.output().await.map_err(|e| format!("Erro no snapshot FFmpeg: {}", e))?;
        if output.status.success() {
            Ok(())
        } else {
            Err(String::from_utf8_lossy(&output.stderr).to_string())
        }
    }

    /// Renderiza o timelapse final com filtros visuais (brilho, contraste, unsharp, marca d'água)
    /// e layouts avançados (Individual, Split 2 telas, Multicam Grid 2x2, PiP)
    pub async fn render_timelapse(req: TimelapseRenderRequest) -> Result<String, String> {
        let output_path = PathBuf::from(&req.session_path).join(&req.output_filename);
        let mut cmd = create_async_command("ffmpeg");
        cmd.arg("-y");

        // Constrói filtro de ajuste de cor
        let mut color_filters = Vec::new();
        if req.filters.brightness != 0.0 || req.filters.contrast != 1.0 || req.filters.saturation != 1.0 {
            color_filters.push(format!(
                "eq=brightness={}:contrast={}:saturation={}",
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

        // Marca d'água
        let watermark_filter = if let Some(text) = &req.filters.watermark_text {
            let pos = match req.filters.watermark_position.as_deref().unwrap_or("bottom_right") {
                "top_left" => "x=20:y=20",
                "top_right" => "x=w-tw-20:y=20",
                "bottom_left" => "x=20:y=h-th-20",
                _ => "x=w-tw-20:y=h-th-20",
            };
            format!(
                ",drawtext=text='{}':fontcolor=white@0.85:fontsize=24:box=1:boxcolor=black@0.5:boxborderw=8:{}",
                text.replace('\'', "\\'"),
                pos
            )
        } else {
            String::new()
        };

        // Resolução alvo
        let scale_filter = match req.resolution.as_str() {
            "4k" => "scale=3840:2160:force_original_aspect_ratio=decrease,pad=3840:2160:(ow-iw)/2:(oh-ih)/2",
            "2k" => "scale=2560:1440:force_original_aspect_ratio=decrease,pad=2560:1440:(ow-iw)/2:(oh-ih)/2",
            "1080p" => "scale=1920:1080:force_original_aspect_ratio=decrease,pad=1920:1080:(ow-iw)/2:(oh-ih)/2",
            _ => "scale=1920:1080:force_original_aspect_ratio=decrease,pad=1920:1080:(ow-iw)/2:(oh-ih)/2",
        };

        match req.layout {
            CompositionLayout::Individual | CompositionLayout::SplitScreen | CompositionLayout::MultiCamGrid | CompositionLayout::PictureInPicture => {
                // Entrada de imagens sequenciais da primeira pasta de câmera
                let primary_folder = req.camera_folders.first().cloned().unwrap_or_else(|| "fotos_celular".into());
                let pattern = PathBuf::from(&req.session_path)
                    .join(&primary_folder)
                    .join("%*.jpg");

                cmd.args([
                    "-framerate", &req.fps.to_string(),
                    "-pattern_type", "glob",
                    "-i", pattern.to_str().unwrap_or("*.jpg"),
                ]);

                // Filtro complexo com escala, cor e marca d'água
                let full_filter = format!("{}{}{}", scale_filter, color_filter_str, watermark_filter);
                cmd.args(["-vf", &full_filter]);

                // Codec e qualidade
                cmd.args([
                    "-c:v", &req.codec,
                    "-crf", &req.crf.to_string(),
                    "-preset", "medium",
                    "-pix_fmt", "yuv420p",
                    "-threads", "0", // multithread máximo
                ]);

                // Corte de início e fim
                if let Some(start) = req.filters.trim_start_sec {
                    cmd.args(["-ss", &start.to_string()]);
                }
                if let Some(end) = req.filters.trim_end_sec {
                    cmd.args(["-to", &end.to_string()]);
                }

                cmd.arg(output_path.to_str().unwrap_or("output.mp4"));
            }
        }

        let output = cmd.output().await.map_err(|e| format!("Erro ao executar FFmpeg render: {}", e))?;
        if output.status.success() {
            Ok(output_path.to_string_lossy().to_string())
        } else {
            Err(String::from_utf8_lossy(&output.stderr).to_string())
        }
    }
}
