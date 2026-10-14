//! Módulo de Câmeras: Detecção de Dispositivos Locais (USB / V4L2 / DirectShow)
//! e Gerenciamento de Conexões RTSP de Câmeras IP (TP-Link Tapo, Bambu Lab, etc.) com Streaming ao Vivo

use serde::{Deserialize, Serialize};
use std::path::Path;
use tauri::{AppHandle, Emitter};
use crate::process_utils::create_async_command;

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
            let mut cmd = create_async_command("ffmpeg");
            let output = cmd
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

    /// Testa a conectividade com uma Câmera RTSP (ex: TP-Link Tapo ou Bambu Lab)
    pub async fn test_rtsp_stream(rtsp_url: &str) -> Result<String, String> {
        let mut cmd = create_async_command("ffprobe");
        cmd.args([
            "-v", "error",
            "-rtsp_transport", "tcp",
            "-stimeout", "5000000",
            "-analyzeduration", "1000000",
            "-probesize", "1000000",
            "-i", rtsp_url,
            "-show_entries", "stream=width,height,r_frame_rate,codec_name",
            "-of", "default=noprint_wrappers=1",
        ]);
        let probe_fut = cmd.output();

        let child = match tokio::time::timeout(std::time::Duration::from_secs(8), probe_fut).await {
            Ok(res) => res.map_err(|e| format!("Falha ao invocar ffprobe: {}. Verifique se o FFmpeg/ffprobe está instalado no sistema.", e))?,
            Err(_) => return Err("Tempo limite esgotado (8s) ao testar stream RTSP. Verifique o IP e a porta da câmera.".into()),
        };

        if child.status.success() {
            let output = String::from_utf8_lossy(&child.stdout).trim().to_string();
            if output.is_empty() {
                Ok("Conexão RTSP bem-sucedida! Stream ativo.".into())
            } else {
                Ok(output)
            }
        } else {
            let err = String::from_utf8_lossy(&child.stderr).trim().to_string();
            let friendly = if err.to_lowercase().contains("401") || err.to_lowercase().contains("unauthorized") {
                "Falha de autenticação: credenciais RTSP incorretas.".to_string()
            } else if err.to_lowercase().contains("refused") {
                "Conexão recusada pela câmera na porta 554.".to_string()
            } else if err.is_empty() {
                "Timeout ou credenciais incorretas.".to_string()
            } else {
                err
            };
            Err(format!("Falha na conexão RTSP: {}", friendly))
        }
    }

    /// Inicia o streaming contínuo de uma câmera RTSP convertendo para frames JPEG e emitindo via Tauri Event
    pub fn start_rtsp_preview_worker(
        app: AppHandle,
        camera_id: String,
        rtsp_url: String,
    ) -> Result<tokio::process::Child, String> {
        let mut cmd = create_async_command("ffmpeg");
        cmd.args([
            "-y",
            "-rtsp_transport", "tcp",
            "-stimeout", "5000000",
            "-fflags", "nobuffer",
            "-analyzeduration", "1000000",
            "-probesize", "1000000",
            "-i", &rtsp_url,
            "-vf", "fps=15,scale=1280:720:force_original_aspect_ratio=decrease",
            "-an",
            "-f", "image2pipe",
            "-vcodec", "mjpeg",
            "-q:v", "4",
            "-flush_packets", "1",
            "pipe:1",
        ])
        .stdout(std::process::Stdio::piped())
        .stderr(std::process::Stdio::piped())
        .kill_on_drop(true);

        let mut child = cmd.spawn().map_err(|e| format!("Falha ao iniciar processo FFmpeg de preview: {}. Verifique se o FFmpeg está instalado no PATH do sistema.", e))?;
        let stdout = child.stdout.take().ok_or_else(|| "Falha ao capturar stdout do FFmpeg".to_string())?;
        let stderr = child.stderr.take();

        let cam_id_clone = camera_id.clone();
        let app_clone = app.clone();

        // Task de leitura e emissão de frames JPEG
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

                // Extrai frames JPEG delimitados por SOI (0xFF, 0xD8) e EOI (0xFF, 0xD9)
                while let Some(frame_bytes) = extract_one_jpeg_frame(&mut buffer) {
                    let b64 = BASE64_STANDARD.encode(&frame_bytes);
                    let data_url = format!("data:image/jpeg;base64,{}", b64);
                    let _ = app_clone.emit(&format!("rtsp-frame-{}", cam_id_clone), &data_url);
                }

                // Proteção contra vazamento de memória se buffer crescer sem encontrar delimitadores
                if buffer.len() > 2_000_000 {
                    buffer.clear();
                }
            }
        });

        // Task para monitorar stderr do FFmpeg e relatar erros reais e fatais de rede
        if let Some(err_pipe) = stderr {
            let cam_id_err = camera_id.clone();
            let app_err = app.clone();
            tokio::spawn(async move {
                use tokio::io::AsyncBufReadExt;
                let mut err_reader = tokio::io::BufReader::new(err_pipe).lines();
                while let Ok(Some(line)) = err_reader.next_line().await {
                    let lower = line.to_lowercase();
                    let is_fatal = lower.contains("connection refused")
                        || lower.contains("connection timed out")
                        || lower.contains("timed out")
                        || lower.contains("401 unauthorized")
                        || lower.contains("server returned 401")
                        || lower.contains("server returned 404")
                        || lower.contains("network is unreachable")
                        || lower.contains("no route to host")
                        || lower.contains("could not find stream")
                        || lower.contains("option not found")
                        || lower.contains("unrecognized option");

                    if is_fatal {
                        let friendly = if lower.contains("401") || lower.contains("unauthorized") {
                            "Falha de autenticação: usuário ou senha RTSP incorretos.".to_string()
                        } else if lower.contains("refused") {
                            "Conexão recusada pela câmera (porta RTSP 554 fechada ou ocupada).".to_string()
                        } else if lower.contains("timed out") || lower.contains("timeout") {
                            "Tempo de resposta esgotado (timeout ao conectar à câmera).".to_string()
                        } else {
                            line.clone()
                        };
                        let _ = app_err.emit(&format!("rtsp-error-{}", cam_id_err), &friendly);
                        log::warn!("[FFmpeg RTSP {}] {}", cam_id_err, line);
                    }
                }
            });
        }

        Ok(child)
    }

    /// Captura um único frame estático da câmera RTSP de forma segura com timeout
    pub async fn grab_single_frame(source: &str) -> Result<String, String> {
        let mut cmd = create_async_command("ffmpeg");
        cmd.args([
            "-y",
            "-rtsp_transport", "tcp",
            "-stimeout", "5000000",
            "-analyzeduration", "1000000",
            "-probesize", "1000000",
            "-i", source,
            "-an",
            "-vframes", "1",
            "-f", "image2",
            "-vcodec", "mjpeg",
            "-q:v", "3",
            "pipe:1",
        ]);
        let ffmpeg_fut = cmd.output();

        let child = match tokio::time::timeout(std::time::Duration::from_secs(8), ffmpeg_fut).await {
            Ok(res) => res.map_err(|e| format!("Erro ao executar FFmpeg: {}. Certifique-se de que o FFmpeg está instalado no PATH do sistema.", e))?,
            Err(_) => return Err("Tempo limite esgotado (8s) ao tentar capturar frame da câmera RTSP. Verifique se a câmera está online e acessível na rede.".to_string()),
        };

        if child.status.success() && !child.stdout.is_empty() {
            use base64::prelude::*;
            let b64 = BASE64_STANDARD.encode(&child.stdout);
            Ok(format!("data:image/jpeg;base64,{}", b64))
        } else {
            let stderr_str = String::from_utf8_lossy(&child.stderr);
            let relevant_err = stderr_str
                .lines()
                .filter(|l| {
                    let s = l.to_lowercase();
                    s.contains("error") || s.contains("fail") || s.contains("refused") || s.contains("401") || s.contains("404") || s.contains("unauthorized") || s.contains("invalid")
                })
                .collect::<Vec<_>>()
                .join(" | ");

            let final_err = if relevant_err.is_empty() {
                format!("FFmpeg retornou código de erro ({}) ao capturar frame.", child.status)
            } else if relevant_err.to_lowercase().contains("401") || relevant_err.to_lowercase().contains("unauthorized") {
                "Autenticação RTSP rejeitada: usuário ou senha incorretos.".to_string()
            } else if relevant_err.to_lowercase().contains("refused") {
                "Conexão recusada pela câmera IP.".to_string()
            } else if relevant_err.to_lowercase().contains("timed out") {
                "Conexão com a câmera expirou (timeout).".to_string()
            } else {
                relevant_err
            };

            Err(final_err)
        }
    }
}

/// Extrai com precisão um frame JPEG completo de um buffer contínuo
fn extract_one_jpeg_frame(buffer: &mut Vec<u8>) -> Option<Vec<u8>> {
    // 1. Encontra SOI (0xFF, 0xD8)
    let soi_pos = find_jpeg_soi(buffer)?;

    // Descarta quaisquer bytes corrompidos que tenham chegado antes do SOI
    if soi_pos > 0 {
        buffer.drain(..soi_pos);
    }

    // Precisa ter pelo menos os bytes de início e fim
    if buffer.len() < 4 {
        return None;
    }

    // 2. Encontra EOI (0xFF, 0xD9) estritamente após o SOI
    let mut eoi_pos = None;
    for i in 2..buffer.len() - 1 {
        if buffer[i] == 0xFF && buffer[i + 1] == 0xD9 {
            eoi_pos = Some(i + 2);
            break;
        }
    }

    if let Some(end) = eoi_pos {
        let frame = buffer.drain(..end).collect();
        Some(frame)
    } else {
        None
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
