//! Módulo de Câmeras: Detecção de Dispositivos Locais (USB / V4L2 / DirectShow)
//! e Gerenciamento de Conexões RTSP de Câmeras IP (TP-Link Tapo, etc.) com Streaming ao Vivo

use serde::{Deserialize, Serialize};
use std::path::Path;
use tauri::{AppHandle, Emitter};
use tokio::process::Command;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct VideoDevice {
    pub id: String,
    pub name: String,
    pub path: String,
    pub formats: Vec<String>,
    pub is_available: bool,
}

pub struct CameraManager;

impl CameraManager {
    /// Detecta dispositivos de vídeo conectados localmente
    pub async fn enumerate_local_devices() -> Result<Vec<VideoDevice>, String> {
        let mut devices = Vec::new();

        #[cfg(target_os = "linux")]
        {
            for i in 0..16 {
                let dev_path = format!("/dev/video{}", i);
                if Path::new(&dev_path).exists() {
                    let name = Self::get_linux_device_name(i).await
                        .unwrap_or_else(|| format!("Câmera USB /dev/video{}", i));

                    devices.push(VideoDevice {
                        id: format!("usb_{}", i),
                        name,
                        path: dev_path,
                        formats: vec!["YUYV 1920x1080 30fps".into(), "MJPEG 1920x1080 60fps".into()],
                        is_available: true,
                    });
                }
            }
        }

        #[cfg(target_os = "windows")]
        {
            let output = Command::new("ffmpeg")
                .args(["-list_devices", "true", "-f", "dshow", "-i", "dummy"])
                .output()
                .await;

            if let Ok(out) = output {
                let stderr = String::from_utf8_lossy(&out.stderr);
                for line in stderr.lines() {
                    if line.contains("(video)") && line.contains("\"") {
                        if let Some(start) = line.find('\"') {
                            if let Some(end) = line[start + 1..].find('\"') {
                                let dev_name = &line[start + 1..start + 1 + end];
                                devices.push(VideoDevice {
                                    id: format!("dshow_{}", devices.len()),
                                    name: dev_name.to_string(),
                                    path: format!("video={}", dev_name),
                                    formats: vec!["1080p 30fps".into(), "720p 60fps".into()],
                                    is_available: true,
                                });
                            }
                        }
                    }
                }
            }
        }

        Ok(devices)
    }

    #[cfg(target_os = "linux")]
    async fn get_linux_device_name(index: usize) -> Option<String> {
        let sysfs_path = format!("/sys/class/video4linux/video{}/name", index);
        tokio::fs::read_to_string(sysfs_path)
            .await
            .ok()
            .map(|s| s.trim().to_string())
    }

    /// Testa a conectividade com uma Câmera RTSP (ex: TP-Link Tapo C113)
    pub async fn test_rtsp_stream(rtsp_url: &str) -> Result<String, String> {
        let child = Command::new("ffprobe")
            .args([
                "-v", "error",
                "-rtsp_transport", "tcp",
                "-i", rtsp_url,
                "-show_entries", "stream=width,height,r_frame_rate,codec_name",
                "-of", "default=noprint_wrappers=1",
                "-timeout", "2000000",
            ])
            .output()
            .await
            .map_err(|e| format!("Falha ao invocar ffprobe: {}. Verifique se o FFmpeg está instalado.", e))?;

        if child.status.success() {
            let output = String::from_utf8_lossy(&child.stdout).to_string();
            Ok(output)
        } else {
            let err = String::from_utf8_lossy(&child.stderr).to_string();
            Err(format!("Falha na conexão RTSP: {}", if err.is_empty() { "Timeout ou credenciais inválidas" } else { &err }))
        }
    }

    /// Inicia o streaming contínuo de uma câmera RTSP convertendo para frames JPEG e emitindo via Tauri Event
    pub fn start_rtsp_preview_worker(
        app: AppHandle,
        camera_id: String,
        rtsp_url: String,
    ) -> Result<tokio::process::Child, String> {
        let mut cmd = Command::new("ffmpeg");
        cmd.args([
            "-rtsp_transport", "tcp",
            "-i", &rtsp_url,
            "-vf", "fps=15,scale=1280:720:force_original_aspect_ratio=decrease",
            "-f", "image2pipe",
            "-vcodec", "mjpeg",
            "-q:v", "4",
            "pipe:1",
        ])
        .stdout(std::process::Stdio::piped())
        .stderr(std::process::Stdio::null())
        .kill_on_drop(true);

        let mut child = cmd.spawn().map_err(|e| format!("Falha ao iniciar processo FFmpeg de preview: {}", e))?;
        let stdout = child.stdout.take().ok_or_else(|| "Falha ao capturar stdout do FFmpeg".to_string())?;

        let cam_id_clone = camera_id.clone();
        tokio::spawn(async move {
            use tokio::io::AsyncReadExt;
            use base64::prelude::*;

            let mut reader = tokio::io::BufReader::new(stdout);
            let mut buffer = Vec::new();
            let mut temp = [0u8; 16384];

            while let Ok(n) = reader.read(&mut temp).await {
                if n == 0 {
                    break;
                }
                buffer.extend_from_slice(&temp[..n]);

                // Procura pelo delimitador de fim de JPEG: 0xFF, 0xD9
                while let Some(eoi_pos) = find_jpeg_eoi(&buffer) {
                    let jpeg_bytes: Vec<u8> = buffer.drain(..=eoi_pos).collect();
                    if let Some(soi_pos) = find_jpeg_soi(&jpeg_bytes) {
                        let valid_frame = &jpeg_bytes[soi_pos..];
                        let b64 = BASE64_STANDARD.encode(valid_frame);
                        let data_url = format!("data:image/jpeg;base64,{}", b64);
                        let _ = app.emit(&format!("rtsp-frame-{}", cam_id_clone), &data_url);
                    }
                }

                if buffer.len() > 1_000_000 {
                    buffer.clear();
                }
            }
        });

        Ok(child)
    }

    /// Captura um único frame da câmera RTSP
    pub async fn grab_single_frame(source: &str) -> Result<String, String> {
        let output = Command::new("ffmpeg")
            .args([
                "-rtsp_transport", "tcp",
                "-y",
                "-i", source,
                "-vframes", "1",
                "-f", "image2",
                "-vcodec", "mjpeg",
                "-q:v", "3",
                "pipe:1",
            ])
            .output()
            .await
            .map_err(|e| format!("Erro ao capturar frame com FFmpeg: {}", e))?;

        if output.status.success() {
            use base64::prelude::*;
            let b64 = BASE64_STANDARD.encode(&output.stdout);
            Ok(format!("data:image/jpeg;base64,{}", b64))
        } else {
            Err(String::from_utf8_lossy(&output.stderr).to_string())
        }
    }
}

fn find_jpeg_soi(data: &[u8]) -> Option<usize> {
    for i in 0..data.len().saturating_sub(1) {
        if data[i] == 0xFF && data[i + 1] == 0xD8 {
            return Some(i);
        }
    }
    None
}

fn find_jpeg_eoi(data: &[u8]) -> Option<usize> {
    for i in 0..data.len().saturating_sub(1) {
        if data[i] == 0xFF && data[i + 1] == 0xD9 {
            return Some(i + 1);
        }
    }
    None
}
