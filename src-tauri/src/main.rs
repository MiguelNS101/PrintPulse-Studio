//! PrintPulse Studio - Backend Tauri v2 (Rust)
//! Central Multicâmera, Monitoramento e Estúdio de Timelapse para Impressoras 3D

#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod adb;
mod camera;
mod cloud_storage;
mod commands;
mod ffmpeg;
mod notifications;
mod printer_api;
mod process_utils;
mod state;

use state::AppState;
use std::io::Write;
use std::sync::Arc;
use tauri::WindowEvent;

/// Grava linha de diagnóstico/erro no disco (tanto na pasta do executável quanto em AppData/PrintPulseStudio)
fn append_diagnostic_log(filename: &str, message: &str) {
    let timestamp = chrono::Local::now().format("%Y-%m-%d %H:%M:%S%.3f");
    let line = format!("[{}] {}\n", timestamp, message);

    // 1. Tenta gravar ao lado do executável (.exe)
    if let Ok(exe_path) = std::env::current_exe() {
        if let Some(exe_dir) = exe_path.parent() {
            let local_log = exe_dir.join(filename);
            if let Ok(mut file) = std::fs::OpenOptions::new()
                .create(true)
                .append(true)
                .open(local_log)
            {
                let _ = file.write_all(line.as_bytes());
            }
        }
    }

    // 2. Grava também na pasta de configuração do usuário
    if let Some(cfg_dir) = dirs::config_dir() {
        let app_dir = cfg_dir.join("PrintPulseStudio");
        let _ = std::fs::create_dir_all(&app_dir);
        let cfg_log = app_dir.join(filename);
        if let Ok(mut file) = std::fs::OpenOptions::new()
            .create(true)
            .append(true)
            .open(cfg_log)
        {
            let _ = file.write_all(line.as_bytes());
        }
    }
}

fn main() {
    // Hook global de captura de Panics: impede fechamento silencioso sem log
    std::panic::set_hook(Box::new(|panic_info| {
        let location = panic_info
            .location()
            .map(|l| format!("{}:{}:{}", l.file(), l.line(), l.column()))
            .unwrap_or_else(|| "local desconhecido".to_string());

        let payload = if let Some(s) = panic_info.payload().downcast_ref::<&str>() {
            (*s).to_string()
        } else if let Some(s) = panic_info.payload().downcast_ref::<String>() {
            s.clone()
        } else {
            "Panic desconhecido".to_string()
        };

        let msg = format!("PANIC CAPTURADO em [{}]: {}", location, payload);
        eprintln!("{}", msg);
        append_diagnostic_log("printpulse_crash.log", &msg);
    }));

    // Inicializa logging sem entrar em pânico caso já exista logger
    let _ = env_logger::Builder::from_env(env_logger::Env::default().default_filter_or("info")).try_init();
    log::info!("Iniciando PrintPulse Studio Desktop Engine (Tauri v2)...");
    append_diagnostic_log(
        "printpulse_startup.log",
        "Iniciando PrintPulse Studio Desktop Engine (Tauri v2)...",
    );

    let app_state = Arc::new(AppState::new());
    let lifecycle_state = app_state.clone();
    let setup_state = app_state.clone();

    let run_result = tauri::Builder::default()
        .manage(app_state.clone())
        .setup(move |app| {
            append_diagnostic_log(
                "printpulse_startup.log",
                "Setup da janela Tauri concluído. Iniciando Daemon de Monitoramento em 2º plano...",
            );
            // Garante que a pasta e os binários do ADB (embutidos ou baixados) estejam prontos logo na abertura do .EXE
            tauri::async_runtime::spawn(async move {
                let _ = process_utils::ensure_adb_installed().await;
            });
            notifications::NotificationsManager::start_background_monitor(
                app.handle().clone(),
                setup_state.clone(),
            );
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::scan_usb_cameras,
            commands::test_rtsp_camera,
            commands::ensure_adb_ready,
            commands::auto_discover_adb,
            commands::discover_all_adb_devices,
            commands::test_adb_connection,
            commands::start_session,
            commands::stop_session,
            commands::trigger_manual_snapshot,
            commands::render_timelapse,
            commands::get_printer_telemetry,
            commands::send_printer_action,
            commands::test_cloud_connection,
            commands::start_camera_preview,
            commands::stop_camera_preview,
            commands::grab_rtsp_frame,
            commands::save_app_config,
            commands::load_app_config,
            commands::enable_adb_tcpip,
            commands::trigger_adb_shutter,
            commands::test_adb_photo_capture,
            commands::start_adb_monitoring,
            commands::stop_adb_monitoring,
            commands::list_session_photos,
            commands::get_photo_data_url,
            commands::get_video_data_url,
            commands::verify_video_file,
            commands::repair_video_file,
            commands::list_projects,
            commands::open_folder_in_os,
            commands::delete_project,
            commands::pick_output_folder,
            commands::get_notification_config,
            commands::save_notification_config,
            commands::get_notification_history,
            commands::clear_notification_history,
            commands::trigger_desktop_notification,
            commands::detect_layer_contour,
            commands::analyze_color_match_roi,
        ])
        // Hook de segurança de Ciclo de Vida: encerra todos os processos filhos (FFmpeg/ADB) e fecha o processo principal ao fechar a janela
        .on_window_event(move |_window, event| {
            match event {
                WindowEvent::CloseRequested { .. } => {
                    log::warn!("Fechamento da janela solicitado. Encerrando todos os subprocessos filhos...");
                    lifecycle_state.shutdown_all_on_exit();
                }
                WindowEvent::Destroyed => {
                    log::warn!("Janela destruída. Finalizando árvore de processos e encerrando aplicação...");
                    lifecycle_state.shutdown_all_on_exit();
                    std::process::exit(0);
                }
                _ => {}
            }
        })
        .run(tauri::generate_context!());

    if let Err(err) = run_result {
        let fatal_msg = format!("Erro fatal ao inicializar o runtime do Tauri: {}", err);
        eprintln!("{}", fatal_msg);
        append_diagnostic_log("printpulse_crash.log", &fatal_msg);
    }
}


