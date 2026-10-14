//! PrintPulse Studio - Backend Tauri v2 (Rust)
//! Central Multicâmera, Monitoramento e Estúdio de Timelapse para Impressoras 3D

#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod adb;
mod camera;
mod cloud_storage;
mod commands;
mod ffmpeg;
mod printer_api;
mod process_utils;
mod state;

use state::AppState;
use std::sync::Arc;
use tauri::{Manager, WindowEvent};

#[tokio::main]
async fn main() {
    // Inicializa logging
    env_logger::Builder::from_env(env_logger::Env::default().default_filter_or("info")).init();
    log::info!("Iniciando PrintPulse Studio Desktop Engine (Tauri v2)...");

    let app_state = Arc::new(AppState::new());
    let lifecycle_state = app_state.clone();

    tauri::Builder::default()
        .manage(app_state.clone())
        .invoke_handler(tauri::generate_handler![
            commands::scan_usb_cameras,
            commands::test_rtsp_camera,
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
        ])
        // Hook de segurança de Ciclo de Vida: intercepta o fechamento para garantir morte de processos órfãos
        .on_window_event(move |_window, event| {
            if let WindowEvent::Destroyed = event {
                log::warn!("Janela destruída ou aplicação sendo encerrada. Executando limpeza de processos...");
                let cleanup_state = lifecycle_state.clone();
                tauri::async_runtime::block_on(async move {
                    cleanup_state.terminate_all_subprocesses().await;
                });
            }
        })
        .run(tauri::generate_context!())
        .expect("Erro fatal ao inicializar o runtime do Tauri");
}
