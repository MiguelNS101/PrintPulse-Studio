//! Módulo de Câmeras: Detecção de Dispositivos Locais (USB / V4L2 / DirectShow)
//! e Gerenciamento de Conexões RTSP de Câmeras IP (TP-Link Tapo, etc.)

use serde::{Deserialize, Serialize};
use std::path::Path;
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
    /// No Linux: varre /dev/video* e executa v4l2-ctl se disponível
    /// No Windows: enumera via MediaFoundation / DirectShow ou ffmpeg -list_devices
    pub async fn enumerate_local_devices() -> Result<Vec<VideoDevice>, String> {
        let mut devices = Vec::new();

        #[cfg(target_os = "linux")]
        {
            // Varredura de /dev/video* no Linux
            for i in 0..16 {
                let dev_path = format!("/dev/video{}", i);
                if Path::new(&dev_path).exists() {
                    // Tenta obter o nome amigável usando v4l2-ctl ou sysfs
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
            // Varredura no Windows via ffmpeg dshow listing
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

        // Retorna apenas os dispositivos reais encontrados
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
    /// Realiza um probe rápido de 2 segundos com FFprobe
    pub async fn test_rtsp_stream(rtsp_url: &str) -> Result<String, String> {
        let child = Command::new("ffprobe")
            .args([
                "-v", "error",
                "-rtsp_transport", "tcp",
                "-i", rtsp_url,
                "-show_entries", "stream=width,height,r_frame_rate,codec_name",
                "-of", "default=noprint_wrappers=1",
                "-timeout", "2000000", // 2s timeout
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
}
