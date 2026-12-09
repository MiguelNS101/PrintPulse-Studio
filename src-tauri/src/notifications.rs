//! Sistema Nativo de Notificações Desktop e Monitoramento em Segundo Plano (Tauri v2)
//! Garante alertas imediatos no Sistema Operacional (Windows Action Center, Linux notify-send, macOS)
//! mesmo quando a janela principal está minimizada ou em segundo plano (onde o WebView2 aplica throttling em timers JS).

use chrono::Local;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::sync::atomic::Ordering;
use std::sync::Arc;
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter};
use uuid::Uuid;

use crate::printer_api::PrinterApiManager;
use crate::process_utils::create_async_command;
use crate::state::AppState;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NotificationConfig {
    pub enabled: bool,
    #[serde(alias = "notify_on_print_complete")]
    pub notify_on_print_complete: bool,
    #[serde(alias = "notify_on_camera_error")]
    pub notify_on_camera_error: bool,
    #[serde(alias = "notify_on_adb_error")]
    pub notify_on_adb_error: bool,
    #[serde(alias = "notify_on_render_complete")]
    pub notify_on_render_complete: bool,
    #[serde(alias = "sound_enabled")]
    pub sound_enabled: bool,
    #[serde(default = "default_monitor_interval", alias = "background_monitor_interval_sec")]
    pub background_monitor_interval_sec: u64,
    #[serde(default = "default_cooldown", alias = "cooldown_seconds")]
    pub cooldown_seconds: u64,
}

fn default_monitor_interval() -> u64 {
    5
}

fn default_cooldown() -> u64 {
    45
}

impl Default for NotificationConfig {
    fn default() -> Self {
        Self {
            enabled: true,
            notify_on_print_complete: true,
            notify_on_camera_error: true,
            notify_on_adb_error: true,
            notify_on_render_complete: true,
            sound_enabled: true,
            background_monitor_interval_sec: 5,
            cooldown_seconds: 45,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DesktopNotificationEvent {
    pub id: String,
    pub title: String,
    pub body: String,
    pub level: String,    // "success" | "error" | "warn" | "info"
    pub category: String, // "print_complete" | "camera_error" | "adb_error" | "render_complete" | "test"
    pub timestamp: String,
    pub read: bool,
}

pub struct NotificationsManager;

static DEDUPE_COOLDOWN: std::sync::OnceLock<tokio::sync::Mutex<HashMap<String, Instant>>> =
    std::sync::OnceLock::new();

fn cooldown_map() -> &'static tokio::sync::Mutex<HashMap<String, Instant>> {
    DEDUPE_COOLDOWN.get_or_init(|| tokio::sync::Mutex::new(HashMap::new()))
}

impl NotificationsManager {
    /// Dispara uma notificação nativa no desktop e emite evento para o frontend Tauri
    pub async fn notify(
        app: Option<&AppHandle>,
        state: &AppState,
        title: &str,
        body: &str,
        level: &str,
        category: &str,
        dedupe_key: Option<&str>,
    ) -> Option<DesktopNotificationEvent> {
        let cfg = state.notification_config.read().await.clone();
        if !cfg.enabled && category != "test" {
            return None;
        }

        // Verifica filtros por categoria
        match category {
            "print_complete" if !cfg.notify_on_print_complete => return None,
            "camera_error" if !cfg.notify_on_camera_error => return None,
            "adb_error" if !cfg.notify_on_adb_error => return None,
            "render_complete" if !cfg.notify_on_render_complete => return None,
            _ => {}
        }

        // Controle anti-spam (cooldown) para erros repetitivos em segundo plano
        if let Some(key) = dedupe_key {
            let mut map = cooldown_map().lock().await;
            let cooldown_dur = Duration::from_secs(cfg.cooldown_seconds.max(5));
            if let Some(last_time) = map.get(key) {
                if last_time.elapsed() < cooldown_dur {
                    log::debug!(
                        "[Notificações] Alerta '{}' suprimido pelo cooldown anti-spam ({}s restantes).",
                        key,
                        (cooldown_dur - last_time.elapsed()).as_secs()
                    );
                    return None;
                }
            }
            map.insert(key.to_string(), Instant::now());
        }

        let event = DesktopNotificationEvent {
            id: Uuid::new_v4().to_string(),
            title: title.to_string(),
            body: body.to_string(),
            level: level.to_string(),
            category: category.to_string(),
            timestamp: Local::now().format("%H:%M:%S").to_string(),
            read: false,
        };

        // Armazena no histórico em memória (máximo 50 registros mais recentes)
        {
            let mut history = state.notification_history.write().await;
            history.insert(0, event.clone());
            if history.len() > 50 {
                history.truncate(50);
            }
        }

        // Emite para a interface gráfica React (atualiza badge, toca alerta sonoro WebAudio e dispara Web Notification)
        if let Some(app_handle) = app {
            let _ = app_handle.emit("desktop-notification", &event);
        }

        // Dispara notificação nativa do Sistema Operacional em background (independente do estado da janela WebView2)
        let title_owned = title.to_string();
        let body_owned = body.to_string();
        let level_owned = level.to_string();
        let play_sound = cfg.sound_enabled;

        tauri::async_runtime::spawn(async move {
            Self::dispatch_native_os_toast(&title_owned, &body_owned, &level_owned, play_sound).await;
        });

        log::info!("[Desktop Notification - {}] {}: {}", level.to_uppercase(), title, body);
        Some(event)
    }

    /// Executa a chamada nativa do Sistema Operacional para exibir o banner no Desktop mesmo com o app minimizado
    async fn dispatch_native_os_toast(title: &str, body: &str, level: &str, play_sound: bool) {
        #[cfg(target_os = "windows")]
        {
            // Escapa caracteres especiais para XML e PowerShell
            let safe_title = title
                .replace('&', "&amp;")
                .replace('<', "&lt;")
                .replace('>', "&gt;")
                .replace('\'', "''")
                .replace('"', "'");
            let safe_body = body
                .replace('&', "&amp;")
                .replace('<', "&lt;")
                .replace('>', "&gt;")
                .replace('\'', "''")
                .replace('"', "'");

            let sound_xml = if play_sound {
                "<audio src=\"ms-winsoundevent:Notification.Default\"/>"
            } else {
                "<audio silent=\"true\"/>"
            };

            let ps_script = format!(
                r#"
$ErrorActionPreference = 'SilentlyContinue'
[Windows.UI.Notifications.ToastNotificationManager, Windows.UI.Notifications, ContentType = WindowsRuntime] | Out-Null
[Windows.Data.Xml.Dom.XmlDocument, Windows.Data.Xml.Dom.XmlDocument, ContentType = WindowsRuntime] | Out-Null
$template = @"
<toast>
    <visual>
        <binding template="ToastGeneric">
            <text>{}</text>
            <text>{}</text>
        </binding>
    </visual>
    {}
</toast>
"@
$xml = New-Object Windows.Data.Xml.Dom.XmlDocument
$xml.LoadXml($template)
$toast = [Windows.UI.Notifications.ToastNotification]::new($xml)
[Windows.UI.Notifications.ToastNotificationManager]::CreateToastNotifier('PrintPulse Studio').Show($toast)
"#,
                safe_title, safe_body, sound_xml
            );

            let mut cmd = create_async_command("powershell");
            cmd.args([
                "-NoProfile",
                "-NonInteractive",
                "-WindowStyle",
                "Hidden",
                "-Command",
                &ps_script,
            ]);
            let _ = cmd.output().await;
            let _ = level;
        }

        #[cfg(target_os = "linux")]
        {
            let urgency = match level {
                "error" => "critical",
                "warn" => "normal",
                _ => "normal",
            };
            let mut cmd = create_async_command("notify-send");
            cmd.args([
                "-a",
                "PrintPulse Studio",
                "-u",
                urgency,
                title,
                body,
            ]);
            let _ = cmd.output().await;
            let _ = play_sound;
        }

        #[cfg(target_os = "macos")]
        {
            let safe_title = title.replace('"', "\\\"");
            let safe_body = body.replace('"', "\\\"");
            let script = if play_sound {
                format!(
                    "display notification \"{}\" with title \"PrintPulse Studio\" subtitle \"{}\" sound name \"Glass\"",
                    safe_body, safe_title
                )
            } else {
                format!(
                    "display notification \"{}\" with title \"PrintPulse Studio\" subtitle \"{}\"",
                    safe_body, safe_title
                )
            };
            let mut cmd = create_async_command("osascript");
            cmd.args(["-e", &script]);
            let _ = cmd.output().await;
            let _ = level;
        }
    }

    /// Inicia o Daemon Assíncrono de Monitoramento em Segundo Plano (Rust Tokio Runtime).
    /// Opera sem sofrer throttling do navegador/WebView2 quando o aplicativo está minimizado.
    pub fn start_background_monitor(app_handle: AppHandle, state: Arc<AppState>) {
        if state.background_monitor_running.swap(true, Ordering::SeqCst) {
            return;
        }

        tauri::async_runtime::spawn(async move {
            log::info!("🛡️ Daemon de Monitoramento em Segundo Plano (Impressora & Câmeras) iniciado.");
            let mut last_printer_state = String::new();
            let mut shutdown_rx = state.shutdown_tx.subscribe();

            loop {
                let interval_secs = {
                    let cfg = state.notification_config.read().await;
                    cfg.background_monitor_interval_sec.clamp(2, 60)
                };

                tokio::select! {
                    _ = tokio::time::sleep(Duration::from_secs(interval_secs)) => {}
                    _ = shutdown_rx.recv() => {
                        // Verifica se a aplicação está encerrando ou apenas parando uma sessão
                        if !state.background_monitor_running.load(Ordering::SeqCst) {
                            break;
                        }
                    }
                }

                if !state.background_monitor_running.load(Ordering::SeqCst) {
                    break;
                }

                // 1. Monitoramento de Saúde dos Processos de Gravação Contínua de Câmeras (durante sessão ativa)
                if state.is_session_active.load(Ordering::SeqCst) {
                    let mut crashed_cameras = Vec::new();
                    let mut exited_ids = Vec::new();
                    {
                        let mut procs = state.processes.lock().await;
                        for (cam_id, child) in procs.continuous_video_processes.iter_mut() {
                            if let Ok(Some(exit_status)) = child.try_wait() {
                                exited_ids.push(cam_id.clone());
                                if !exit_status.success() {
                                    crashed_cameras.push((cam_id.clone(), exit_status.to_string()));
                                }
                            }
                        }
                        for dead_id in exited_ids {
                            if let Some(child) = procs.continuous_video_processes.remove(&dead_id) {
                                if let Some(pid) = child.id() {
                                    crate::process_utils::unregister_child_pid(pid);
                                }
                            }
                        }
                    }

                    for (cam_id, status_str) in crashed_cameras {
                        let cam_name = {
                            let cams = state.cameras.read().await;
                            cams.get(&cam_id)
                                .map(|c| c.name.clone())
                                .unwrap_or_else(|| cam_id.clone())
                        };
                        let dedupe = format!("cam_proc_crash_{}", cam_id);
                        Self::notify(
                            Some(&app_handle),
                            &state,
                            "🚨 Erro na Gravação de Câmera",
                            &format!(
                                "O fluxo de vídeo contínuo da câmera '{}' caiu inesperadamente ({}). Verifique a conexão USB/RTSP.",
                                cam_name, status_str
                            ),
                            "error",
                            "camera_error",
                            Some(&dedupe),
                        )
                        .await;
                    }
                }

                // 2. Monitoramento em Segundo Plano de Conclusão / Falha da Impressora 3D
                let printer_opt = state.printer_config.read().await.clone();
                if let Some(printer_cfg) = printer_opt {
                    if printer_cfg.is_connected && !printer_cfg.host_address.trim().is_empty() {
                        match PrinterApiManager::fetch_status(&printer_cfg).await {
                            Ok(telemetry) => {
                                let curr_state = telemetry.state.to_uppercase();

                                // Emite telemetria atualizada para a UI caso esteja aberta
                                let _ = app_handle.emit("printer-telemetry-update", &telemetry);

                                // Detecta transição para FINISHED ou 100% concluído
                                let finished_now = (curr_state == "FINISHED"
                                    || (curr_state == "PRINTING" && telemetry.print_progress >= 100.0))
                                    && last_printer_state != "FINISHED"
                                    && !last_printer_state.is_empty();

                                if finished_now {
                                    let total_snaps = state.snapshot_counter.load(Ordering::SeqCst);
                                    Self::notify(
                                        Some(&app_handle),
                                        &state,
                                        "🎉 Impressão 3D Concluída!",
                                        &format!(
                                            "O arquivo '{}' finalizou todas as {} camadas com sucesso ({} fotos capturadas na sessão).",
                                            telemetry.current_file, telemetry.total_layers, total_snaps
                                        ),
                                        "success",
                                        "print_complete",
                                        Some("printer_job_finished"),
                                    )
                                    .await;
                                } else if curr_state == "ERROR" && last_printer_state != "ERROR" {
                                    Self::notify(
                                        Some(&app_handle),
                                        &state,
                                        "⚠️ Erro Detectado na Impressora 3D",
                                        &format!(
                                            "A impressora '{}' reportou uma falha na camada #{}/{}. Verifique o equipamento imediatamente!",
                                            printer_cfg.name, telemetry.current_layer, telemetry.total_layers
                                        ),
                                        "error",
                                        "print_complete",
                                        Some("printer_job_error"),
                                    )
                                    .await;
                                }

                                last_printer_state = if telemetry.print_progress >= 100.0 {
                                    "FINISHED".to_string()
                                } else {
                                    curr_state
                                };
                            }
                            Err(err) => {
                                log::debug!("[Background Monitor] Falha ao consultar impressora: {}", err);
                            }
                        }
                    }
                }
            }

            log::info!("Daemon de Monitoramento em Segundo Plano finalizado.");
        });
    }
}
