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
    #[serde(default, skip_serializing_if = "Option::is_none", alias = "remote_filename", alias = "remoteFilename")]
    pub remote_filename: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none", alias = "camera_id", alias = "cameraId")]
    pub camera_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none", alias = "camera_name", alias = "cameraName")]
    pub camera_name: Option<String>,
}

pub struct AdbManager;

impl AdbManager {
    /// Ativa o modo Wi-Fi (porta TCP 5555) no celular via cabo USB
    pub async fn enable_tcpip(port: Option<u16>) -> Result<String, String> {
        let _ = crate::process_utils::ensure_adb_installed().await;
        let port_num = port.unwrap_or(5555);
        let port_str = port_num.to_string();

        let output = create_async_command("adb")
            .args(["tcpip", &port_str])
            .output()
            .await
            .map_err(|e| format!("Erro ao executar adb: {}.", e))?;

        let stdout = String::from_utf8_lossy(&output.stdout);
        let stderr = String::from_utf8_lossy(&output.stderr);
        let combined = format!("{} {}", stdout, stderr);

        if output.status.success() || combined.contains("restarting in TCP mode") {
            Ok(format!("Modo Wi-Fi ativado no celular com sucesso na porta {}! Agora você já pode desconectar o cabo se quiser e conectar automaticamente via Wi-Fi.", port_num))
        } else {
            let err = if !stderr.trim().is_empty() { stderr.to_string() } else { stdout.to_string() };
            Err(format!("Falha ao ativar modo Wi-Fi: {}. Certifique-se de que o celular está conectado pelo cabo USB com a Depuração USB autorizada.", err.trim()))
        }
    }

    /// Lista todos os dispositivos reportados por `adb devices -l`
    async fn query_adb_devices() -> Result<Vec<AdbDeviceInfo>, String> {
        let output = create_async_command("adb")
            .args(["devices", "-l"])
            .output()
            .await
            .map_err(|e| format!("Erro ao executar binário 'adb': {}.", e))?;

        let stdout = String::from_utf8_lossy(&output.stdout);
        let mut devices = Vec::new();

        for line in stdout.lines().skip(1) {
            let line = line.trim();
            if line.is_empty() || line.starts_with('*') {
                continue;
            }

            let parts: Vec<&str> = line.split_whitespace().collect();
            if parts.len() >= 2 {
                let serial = parts[0].to_string();
                let state = parts[1].to_string();

                let mut model = "Dispositivo Android".to_string();
                for part in &parts[2..] {
                    if let Some(stripped) = part.strip_prefix("model:") {
                        model = stripped.replace('_', " ");
                    }
                }

                let is_online = state.eq_ignore_ascii_case("device");
                devices.push(AdbDeviceInfo {
                    serial,
                    state,
                    model,
                    is_connected: is_online,
                    battery_level: None,
                });
            }
        }

        Ok(devices)
    }

    /// Preenche o nível de bateria de um dispositivo conectado via dumpsys battery
    async fn populate_battery_level(dev: &mut AdbDeviceInfo) {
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
                            dev.battery_level = Some(val);
                        }
                    }
                }
            }
        }
    }

    /// Descobre o IP Wi-Fi de um celular conectado via USB (`ip route` / `ip addr show wlan0`)
    async fn detect_phone_wifi_ip_via_usb(usb_serial: &str) -> Option<String> {
        if let Ok(out) = create_async_command("adb")
            .args(["-s", usb_serial, "shell", "ip", "-f", "inet", "addr", "show", "wlan0"])
            .output()
            .await
        {
            let stdout = String::from_utf8_lossy(&out.stdout);
            for line in stdout.lines() {
                let trimmed = line.trim();
                if let Some(rest) = trimmed.strip_prefix("inet ") {
                    if let Some(ip_cidr) = rest.split_whitespace().next() {
                        let ip = ip_cidr.split('/').next().unwrap_or("").trim();
                        if !ip.is_empty() && !ip.starts_with("127.") {
                            return Some(ip.to_string());
                        }
                    }
                }
            }
        }

        if let Ok(out) = create_async_command("adb")
            .args(["-s", usb_serial, "shell", "ip", "route"])
            .output()
            .await
        {
            let stdout = String::from_utf8_lossy(&out.stdout);
            for line in stdout.lines() {
                if line.contains("wlan0") && line.contains("src ") {
                    let parts: Vec<&str> = line.split_whitespace().collect();
                    for idx in 0..parts.len() {
                        if parts[idx] == "src" && idx + 1 < parts.len() {
                            let ip = parts[idx + 1].trim();
                            if !ip.is_empty() && !ip.starts_with("127.") {
                                return Some(ip.to_string());
                            }
                        }
                    }
                }
            }
        }
        None
    }

    /// Detecta os prefixos de sub-rede local /24 do computador (ex: "192.168.1", "192.168.0")
    fn get_local_subnet_prefixes(hint_ip: Option<&str>) -> Vec<String> {
        let mut prefixes = Vec::new();

        // 1. Se houver um IP salvo anteriormente, prioriza a sub-rede dele primeiro
        if let Some(h) = hint_ip {
            let clean = h.trim().split(':').next().unwrap_or("").trim();
            let octets: Vec<&str> = clean.split('.').collect();
            if octets.len() == 4 {
                let pref = format!("{}.{}.{}", octets[0], octets[1], octets[2]);
                if !prefixes.contains(&pref) {
                    prefixes.push(pref);
                }
            }
        }

        // 2. Descobre o IP local da placa de rede ativa via socket UDP sem enviar pacotes
        if let Ok(sock) = std::net::UdpSocket::bind("0.0.0.0:0") {
            if sock.connect("8.8.8.8:80").is_ok() {
                if let Ok(local_addr) = sock.local_addr() {
                    if let std::net::IpAddr::V4(ipv4) = local_addr.ip() {
                        let octs = ipv4.octets();
                        if octs[0] != 127 {
                            let pref = format!("{}.{}.{}", octs[0], octs[1], octs[2]);
                            if !prefixes.contains(&pref) {
                                prefixes.push(pref);
                            }
                        }
                    }
                }
            }
        }

        prefixes
    }

    /// Varre em paralelo a rede local (sub-rede /24) procurando dispositivos Android com porta TCP 5555 aberta
    pub async fn scan_lan_for_adb_port(hint_ip: Option<&str>) -> Vec<String> {
        let mut open_targets = Vec::new();

        // 1. Tenta mDNS nativo do ADB (Android 11+)
        if let Ok(mdns_out) = create_async_command("adb")
            .args(["mdns", "services"])
            .output()
            .await
        {
            let stdout = String::from_utf8_lossy(&mdns_out.stdout);
            for line in stdout.lines() {
                for token in line.split_whitespace() {
                    if token.contains(':') && token.chars().next().map(|c| c.is_ascii_digit()).unwrap_or(false) {
                        if !open_targets.contains(&token.to_string()) {
                            open_targets.push(token.to_string());
                        }
                    }
                }
            }
        }

        // 2. Varredura TCP paralela ultrarrápida (1..=254) na porta 5555 das sub-redes locais
        let prefixes = Self::get_local_subnet_prefixes(hint_ip);
        for prefix in prefixes {
            let mut handles = Vec::with_capacity(254);
            for host in 1..=254u8 {
                let target_addr = format!("{}.{}:5555", prefix, host);
                handles.push(tokio::spawn(async move {
                    if let Ok(addr) = target_addr.parse::<std::net::SocketAddr>() {
                        if tokio::time::timeout(
                            Duration::from_millis(300),
                            tokio::net::TcpStream::connect(&addr),
                        )
                        .await
                        .map(|r| r.is_ok())
                        .unwrap_or(false)
                        {
                            return Some(target_addr);
                        }
                    }
                    None
                }));
            }

            for h in handles {
                if let Ok(Some(found)) = h.await {
                    if !open_targets.contains(&found) {
                        open_targets.push(found);
                    }
                }
            }

            if !open_targets.is_empty() {
                break;
            }
        }

        open_targets
    }

    /// Descobre e conecta TODOS os celulares Android disponíveis simultaneamente (USB + Varredura Wi-Fi na sub-rede local)
    pub async fn discover_all_devices(state: &crate::state::AppState) -> Result<Vec<AdbDeviceInfo>, String> {
        let _ = crate::process_utils::ensure_adb_installed().await?;

        let saved_wifi = {
            let cfg = state.adb_config.read().await;
            cfg.wifi_address.clone()
        };
        let hint = if !saved_wifi.trim().is_empty() {
            Some(saved_wifi.as_str())
        } else {
            None
        };

        // 1. Checa aparelhos USB já conectados e abre porta 5555 em cada um
        if let Ok(existing) = Self::query_adb_devices().await {
            for dev in existing.iter().filter(|d| d.is_connected && !d.serial.contains(':')) {
                if let Some(ip) = Self::detect_phone_wifi_ip_via_usb(&dev.serial).await {
                    let target = format!("{}:5555", ip);
                    let _ = create_async_command("adb")
                        .args(["-s", &dev.serial, "tcpip", "5555"])
                        .output()
                        .await;
                    sleep(Duration::from_millis(250)).await;
                    let _ = create_async_command("adb")
                        .args(["connect", &target])
                        .output()
                        .await;
                }
            }
        }

        // 2. Conecta a todos os IPs configurados na lista de múltiplos celulares
        let extra_ips: Vec<String> = {
            let cfg = state.adb_config.read().await;
            cfg.devices
                .iter()
                .filter_map(|d| {
                    let w = d.wifi_address.trim();
                    if !w.is_empty() {
                        Some(if w.contains(':') { w.to_string() } else { format!("{}:5555", w) })
                    } else {
                        None
                    }
                })
                .collect()
        };
        for ip_target in extra_ips {
            let _ = create_async_command("adb")
                .args(["connect", &ip_target])
                .output()
                .await;
        }

        // 3. Varre a sub-rede local procurando quaisquer outros celulares com porta 5555 aberta
        let lan_targets = Self::scan_lan_for_adb_port(hint).await;
        for target in lan_targets {
            let _ = create_async_command("adb")
                .args(["connect", &target])
                .output()
                .await;
        }

        let mut all_devs = Self::query_adb_devices().await?;
        let mut online_devs = Vec::new();
        for dev in all_devs.iter_mut() {
            if dev.is_connected {
                Self::populate_battery_level(dev).await;
                online_devs.push(dev.clone());
            }
        }

        if let Some(first) = online_devs.first() {
            *state.adb_active_serial.write().await = Some(first.serial.clone());
        }

        Ok(online_devs)
    }

    /// Procura e conecta automaticamente ao celular Android via USB ou varredura inteligente de Wi-Fi (sem precisar digitar o IP)
    pub async fn auto_discover_and_connect(
        state: &crate::state::AppState,
        hint_ip: Option<&str>,
    ) -> Result<AdbDeviceInfo, String> {
        // 0. Garante que o motor ADB (adb.exe + DLLs) esteja instalado automaticamente
        let _ = crate::process_utils::ensure_adb_installed().await?;

        let saved_wifi = {
            let cfg = state.adb_config.read().await;
            cfg.wifi_address.clone()
        };
        let effective_hint = hint_ip
            .filter(|s| !s.trim().is_empty())
            .or_else(|| if !saved_wifi.trim().is_empty() { Some(saved_wifi.as_str()) } else { None });

        // 1. Verifica dispositivos que já estão conectados via USB ou Wi-Fi
        if let Ok(mut existing) = Self::query_adb_devices().await {
            if existing.iter().any(|d| d.state.eq_ignore_ascii_case("offline"))
                && !existing.iter().any(|d| d.is_connected)
            {
                let _ = create_async_command("adb").args(["reconnect", "offline"]).output().await;
                sleep(Duration::from_millis(300)).await;
                if let Ok(refreshed) = Self::query_adb_devices().await {
                    existing = refreshed;
                }
            }

            // Se houver um aparelho conectado por cabo USB, descobre o IP Wi-Fi dele automaticamente e já habilita TCP 5555!
            if let Some(mut usb_dev) = existing
                .iter()
                .find(|d| d.is_connected && !d.serial.contains(':'))
                .cloned()
            {
                if let Some(phone_ip) = Self::detect_phone_wifi_ip_via_usb(&usb_dev.serial).await {
                    let wifi_target = format!("{}:5555", phone_ip);
                    let _ = create_async_command("adb")
                        .args(["-s", &usb_dev.serial, "tcpip", "5555"])
                        .output()
                        .await;
                    sleep(Duration::from_millis(400)).await;
                    let _ = create_async_command("adb")
                        .args(["connect", &wifi_target])
                        .output()
                        .await;
                    let mut cfg = state.adb_config.write().await;
                    cfg.wifi_address = wifi_target;
                }
                Self::populate_battery_level(&mut usb_dev).await;
                *state.adb_active_serial.write().await = Some(usb_dev.serial.clone());
                return Ok(usb_dev);
            }

            // Se já houver um dispositivo Wi-Fi online
            if let Some(mut wifi_dev) = existing.iter().find(|d| d.is_connected).cloned() {
                Self::populate_battery_level(&mut wifi_dev).await;
                *state.adb_active_serial.write().await = Some(wifi_dev.serial.clone());
                if wifi_dev.serial.contains(':') {
                    let mut cfg = state.adb_config.write().await;
                    cfg.wifi_address = wifi_dev.serial.clone();
                }
                return Ok(wifi_dev);
            }
        }

        // 2. Tenta primeiro o último IP conhecido (se houver) com timeout rápido
        if let Some(hint) = effective_hint {
            let clean = hint.trim();
            if !clean.is_empty() {
                let target = if clean.contains(':') {
                    clean.to_string()
                } else {
                    format!("{}:5555", clean)
                };
                if let Ok(addr) = target.parse::<std::net::SocketAddr>() {
                    if tokio::time::timeout(
                        Duration::from_millis(400),
                        tokio::net::TcpStream::connect(&addr),
                    )
                    .await
                    .map(|r| r.is_ok())
                    .unwrap_or(false)
                    {
                        let _ = create_async_command("adb").args(["connect", &target]).output().await;
                        if let Ok(devs) = Self::query_adb_devices().await {
                            if let Some(mut online) = devs.into_iter().find(|d| d.is_connected) {
                                Self::populate_battery_level(&mut online).await;
                                *state.adb_active_serial.write().await = Some(online.serial.clone());
                                let mut cfg = state.adb_config.write().await;
                                cfg.wifi_address = online.serial.clone();
                                return Ok(online);
                            }
                        }
                    }
                }
            }
        }

        // 3. Faz varredura automática na rede local (sub-rede /24 na porta 5555 + mDNS)
        log::info!("Iniciando varredura automática da rede local para localizar o celular Android via ADB...");
        let candidates = Self::scan_lan_for_adb_port(effective_hint).await;
        for target in candidates {
            let _ = create_async_command("adb")
                .args(["connect", &target])
                .output()
                .await;
        }

        let devices = Self::query_adb_devices().await?;
        if let Some(mut online) = devices.iter().find(|d| d.is_connected).cloned() {
            Self::populate_battery_level(&mut online).await;
            *state.adb_active_serial.write().await = Some(online.serial.clone());
            if online.serial.contains(':') {
                let mut cfg = state.adb_config.write().await;
                cfg.wifi_address = online.serial.clone();
            }
            return Ok(online);
        }

        if let Some(unauth) = devices.iter().find(|d| d.state.eq_ignore_ascii_case("unauthorized")) {
            return Err(format!(
                "Celular encontrado automaticamente em {}, mas aguarda autorização! Desbloqueie a tela do celular e toque em 'Sempre permitir deste computador' -> 'Permitir'.",
                unauth.serial
            ));
        }

        Err("Nenhum celular Android foi encontrado via USB ou na rede Wi-Fi (porta 5555). Dica: Se você reiniciou o celular recentemente, conecte-o 1 vez pelo cabo USB para que o PrintPulse ative a porta 5555 e descubra o novo IP automaticamente.".into())
    }

    /// Testa a conexão do ADB e retorna o dispositivo conectado e online
    pub async fn test_connection(wifi_addr: Option<&str>, allow_lan_fallback: bool) -> Result<AdbDeviceInfo, String> {
        let _ = crate::process_utils::ensure_adb_installed().await?;
        let mut target_wifi: Option<String> = None;

        // Se houver endereço Wi-Fi especificado, tenta conectar primeiro
        if let Some(addr) = wifi_addr {
            let addr_clean = addr.trim();
            if !addr_clean.is_empty() {
                let target = if addr_clean.contains(':') {
                    addr_clean.to_string()
                } else {
                    format!("{}:5555", addr_clean)
                };
                target_wifi = Some(target.clone());

                let conn_output = create_async_command("adb")
                    .args(["connect", &target])
                    .output()
                    .await
                    .map_err(|e| format!("Erro ao executar binário 'adb': {}.", e))?;

                let conn_stdout = String::from_utf8_lossy(&conn_output.stdout);
                let conn_stderr = String::from_utf8_lossy(&conn_output.stderr);
                let combined = format!("{} {}", conn_stdout, conn_stderr);

                log::info!("[ADB connect] {}", combined.trim());

                // Se o IP informado recusar ou mudar via DHCP, tenta buscar automaticamente na sub-rede apenas no modo principal
                if combined.contains("Connection refused")
                    || combined.contains("cannot connect")
                    || combined.contains("failed to connect")
                    || combined.contains("No route to host")
                {
                    if allow_lan_fallback {
                        let discovered = Self::scan_lan_for_adb_port(Some(&target)).await;
                        for cand in &discovered {
                            let _ = create_async_command("adb").args(["connect", cand]).output().await;
                        }
                        if let Some(first_found) = discovered.first() {
                            target_wifi = Some(first_found.clone());
                        } else {
                            return Err(format!(
                                "Não foi possível conectar ao IP {} e nenhum outro IP respondeu na porta 5555. Conecte o celular via cabo USB uma vez e clique em 'Auto-Detectar Celular' para ativar o modo sem fio automaticamente.",
                                target
                            ));
                        }
                    } else {
                        return Err(format!(
                            "Não foi possível conectar ao celular extra em {}. Verifique o IP/porta 5555 e se o aparelho está na mesma rede Wi-Fi.",
                            target
                        ));
                    }
                }
            }
        }

        let mut devices = Self::query_adb_devices().await?;

        // Se algum dispositivo estiver em estado "offline", tenta reconectar automaticamente
        if devices.iter().any(|d| d.state.eq_ignore_ascii_case("offline")) && !devices.iter().any(|d| d.is_connected) {
            let _ = create_async_command("adb").args(["reconnect", "offline"]).output().await;
            if let Some(ref target) = target_wifi {
                let _ = create_async_command("adb").args(["disconnect", target]).output().await;
                let _ = create_async_command("adb").args(["connect", target]).output().await;
            }
            sleep(Duration::from_millis(350)).await;
            if let Ok(refreshed) = Self::query_adb_devices().await {
                devices = refreshed;
            }
        }

        // Se ainda não houver nenhum online, faz varredura rápida na rede local (apenas se fallback habilitado)
        if allow_lan_fallback && !devices.iter().any(|d| d.is_connected) {
            let discovered = Self::scan_lan_for_adb_port(target_wifi.as_deref()).await;
            for cand in &discovered {
                let _ = create_async_command("adb").args(["connect", cand]).output().await;
            }
            if !discovered.is_empty() {
                if let Ok(refreshed) = Self::query_adb_devices().await {
                    devices = refreshed;
                }
            }
        }

        // 1. Prioriza dispositivo ONLINE ("device") que corresponda ao IP Wi-Fi solicitado (se informado)
        let selected_online = if let Some(ref target) = target_wifi {
            if allow_lan_fallback {
                devices
                    .iter()
                    .find(|d| d.is_connected && d.serial == *target)
                    .or_else(|| devices.iter().find(|d| d.is_connected))
                    .cloned()
            } else {
                devices
                    .iter()
                    .find(|d| d.is_connected && d.serial == *target)
                    .cloned()
            }
        } else {
            devices
                .iter()
                .find(|d| d.is_connected && !d.serial.contains(':'))
                .or_else(|| devices.iter().find(|d| d.is_connected))
                .cloned()
        };

        if let Some(mut dev_clone) = selected_online {
            Self::populate_battery_level(&mut dev_clone).await;
            return Ok(dev_clone);
        }

        // 2. Verifica se há dispositivo não autorizado
        if let Some(unauth) = devices.iter().find(|d| d.state.eq_ignore_ascii_case("unauthorized")) {
            return Err(format!(
                "Celular detectado ({}), mas a Depuração USB está NÃO AUTORIZADA! Desbloqueie a tela do celular e toque em 'Permitir' na janela de autorização USB.",
                unauth.serial
            ));
        }

        // 3. Verifica se há dispositivo offline
        if let Some(off) = devices.iter().find(|d| d.state.eq_ignore_ascii_case("offline")) {
            return Err(format!(
                "Celular detectado ({}), porém está OFFLINE no ADB. Reconecte o cabo USB ou reative a Depuração USB no celular.",
                off.serial
            ));
        }

        Err("Nenhum dispositivo Android detectado via USB ou na rede Wi-Fi (porta 5555). Conecte o cabo USB com Depuração USB ativa ou ative a porta 5555 no aparelho.".into())
    }

    /// Tenta descobrir ou recuperar automaticamente o serial de um dispositivo Android online (incluindo busca de novo IP na LAN)
    pub async fn try_auto_reconnect(state: &crate::state::AppState) -> Option<String> {
        let adb_conf = state.adb_config.read().await.clone();
        if !adb_conf.enabled {
            return None;
        }

        let _ = crate::process_utils::ensure_adb_installed().await;

        if let Ok(dev) = Self::auto_discover_and_connect(state, Some(&adb_conf.wifi_address)).await {
            return Some(dev.serial);
        }

        *state.adb_active_serial.write().await = None;
        None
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

    /// Descobre as pastas reais de câmera existentes no celular evitando symlinks duplicados
    pub async fn discover_camera_dirs(remote_path_hint: Option<&str>, serial: Option<&str>) -> Vec<String> {
        let mut primary_candidates = Vec::new();
        if let Some(p) = remote_path_hint {
            let clean = p.trim().trim_end_matches('/');
            if !clean.is_empty() {
                primary_candidates.push(clean.to_string());
            }
        }
        for default_dir in ["/sdcard/DCIM/OpenCamera", "/sdcard/DCIM/Camera", "/sdcard/DCIM/100ANDRO"] {
            if !primary_candidates.iter().any(|c| c == default_dir) {
                primary_candidates.push(default_dir.to_string());
            }
        }

        let mut active_dirs = Vec::new();
        for dir in &primary_candidates {
            if let Ok(res) = Self::adb_cmd(serial)
                .args(["shell", "ls", "-d", dir])
                .output()
                .await
            {
                let out_str = String::from_utf8_lossy(&res.stdout);
                let err_str = String::from_utf8_lossy(&res.stderr);
                if res.status.success() && !out_str.contains("No such file") && !err_str.contains("No such file") {
                    active_dirs.push(dir.clone());
                }
            }
        }

        // Apenas se /sdcard/... não existir na ROM, testa /storage/emulated/0/...
        if active_dirs.is_empty() {
            for fallback_dir in ["/storage/emulated/0/DCIM/OpenCamera", "/storage/emulated/0/DCIM/Camera"] {
                if let Ok(res) = Self::adb_cmd(serial)
                    .args(["shell", "ls", "-d", fallback_dir])
                    .output()
                    .await
                {
                    let out_str = String::from_utf8_lossy(&res.stdout);
                    if res.status.success() && !out_str.contains("No such file") {
                        active_dirs.push(fallback_dir.to_string());
                    }
                }
            }
        }

        active_dirs
    }

    /// Procura a foto mais recente nas pastas de câmera do Android e faz o download imediato
    pub async fn pull_latest_photo(
        dest_dir: &std::path::Path,
        remote_path_hint: Option<&str>,
        snapshot_index: u32,
        serial: Option<&str>,
    ) -> Result<AdbPhotoEvent, String> {
        let mut candidate_dirs = Self::discover_camera_dirs(remote_path_hint, serial).await;
        if candidate_dirs.is_empty() {
            candidate_dirs.push("/sdcard/DCIM/OpenCamera".to_string());
            candidate_dirs.push("/sdcard/DCIM/Camera".to_string());
        }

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
                        if (lower.ends_with(".jpg")
                            || lower.ends_with(".jpeg")
                            || lower.ends_with(".png")
                            || lower.ends_with(".webp")
                            || lower.ends_with(".dng"))
                            && !fname.starts_with('.')
                            && !fname.starts_with('~')
                            && !fname.contains("No such file")
                            && !fname.contains("Permission denied")
                            && !fname.contains("not found")
                            && !fname.ends_with(".tmp")
                            && !fname.contains(".pending")
                            && !fname.contains(".trashed")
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
            "Nenhuma foto encontrada nas pastas do celular (/sdcard/DCIM/OpenCamera ou /sdcard/DCIM/Camera). Certifique-se de que o app de câmera tirou e salvou a foto no armazenamento interno.".to_string()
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

        let found_ext = std::path::Path::new(&found_filename)
            .extension()
            .and_then(|s| s.to_str())
            .unwrap_or("jpg")
            .to_lowercase();
        let preview_mime = if found_ext == "png" { "image/png" } else { "image/jpeg" };

        let preview_url = match tokio::fs::read(&local_target_path).await {
            Ok(bytes) => {
                use base64::prelude::*;
                Some(format!("data:{};base64,{}", preview_mime, BASE64_STANDARD.encode(&bytes)))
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
            remote_filename: Some(found_filename),
            camera_id: Some("celular_adb".to_string()),
            camera_name: Some("Celular Principal (ADB)".to_string()),
        })
    }

    /// Inicia o worker assíncrono inteligente de monitoramento da câmera do Android.
    /// Garante catalogação prévia (baseline) em qualquer conexão/reconexão para NUNCA puxar fotos antigas da galeria de uma vez.
    pub fn start_polling_worker(
        app_handle: AppHandle,
        state: Arc<crate::state::AppState>,
    ) {
        tauri::async_runtime::spawn(async move {
            log::info!("Iniciando monitoramento inteligente e contínuo de fotos do celular via ADB...");

            let mut active_dirs: Vec<String> = Vec::new();
            let mut baseline_initialized = false;
            let mut last_session_id: Option<String> = None;
            let mut consecutive_errors: u32 = 0;
            let mut notified_disconnect = false;

            loop {
                // 1. Checa se o worker deve continuar rodando
                let running = {
                    let procs = state.processes.lock().await;
                    procs.adb_task_running.load(Ordering::SeqCst)
                };
                if !running {
                    log::info!("Worker de monitoramento ADB finalizado pelo gerenciador de processos.");
                    break;
                }

                let adb_conf = state.adb_config.read().await.clone();
                if !adb_conf.enabled {
                    sleep(Duration::from_millis(1000)).await;
                    continue;
                }

                // 2. Verifica se houve início de uma nova sessão para atualizar a baseline com segurança
                let current_session_id = {
                    let s_guard = state.current_session.read().await;
                    s_guard.as_ref().and_then(|s| if s.is_active { Some(s.session_id.clone()) } else { None })
                };
                if current_session_id != last_session_id {
                    if current_session_id.is_some() {
                        // Nova sessão acabou de iniciar: força re-catalogação silenciosa do estado atual da galeria
                        baseline_initialized = false;
                        consecutive_errors = 0;
                        notified_disconnect = false;
                    }
                    last_session_id = current_session_id.clone();
                }

                // 3. Obtém serial ativo ou tenta reconectar automaticamente se estiver None
                let mut current_serial = state.adb_active_serial.read().await.clone();
                if current_serial.is_none() {
                    current_serial = Self::try_auto_reconnect(&state).await;
                }

                // 4. Se a baseline ainda não foi inicializada (ex: celular acabou de conectar ou sessão iniciou),
                //    descobre as pastas reais do aparelho e cataloga TODAS as fotos existentes sem disparar!
                if !baseline_initialized {
                    let discovered = Self::discover_camera_dirs(Some(&adb_conf.remote_path), current_serial.as_deref()).await;
                    if !discovered.is_empty() {
                        active_dirs = discovered;
                        if let Ok(initial_list) = Self::list_remote_files_multi(&active_dirs, current_serial.as_deref()).await {
                            let mut seen = state.seen_adb_photos.lock().await;
                            for (_, f) in initial_list {
                                seen.insert(f);
                            }
                            baseline_initialized = true;
                            consecutive_errors = 0;
                            notified_disconnect = false;
                            log::info!(
                                "ADB Watcher sincronizado (pastas {:?}): {} fotos existentes catalogadas na base para ignorar histórico antigo.",
                                active_dirs,
                                seen.len()
                            );
                        }
                    } else {
                        // Celular ainda não está conectado ou pastas inacessíveis; aguarda sem gerar falso erro
                        sleep(Duration::from_millis(1000)).await;
                    }
                    continue;
                }

                // 5. Ciclo normal de leitura das pastas ativas do celular
                match Self::list_remote_files_multi(&active_dirs, current_serial.as_deref()).await {
                    Ok(current_files) => {
                        consecutive_errors = 0;
                        notified_disconnect = false;

                        let mut new_unseen = Vec::new();
                        {
                            let seen = state.seen_adb_photos.lock().await;
                            for item in current_files {
                                if !seen.contains(&item.1) {
                                    new_unseen.push(item);
                                }
                            }
                        }

                        if new_unseen.is_empty() {
                            let interval = adb_conf.poll_interval_ms.clamp(150, 5000);
                            sleep(Duration::from_millis(interval)).await;
                            continue;
                        }

                        // PROTEÇÃO ANTI-AVALANCHE:
                        // Se aparecerem > 4 fotos "novas" de uma só vez (ex: reconexão, montagem de SD card ou troca de pasta),
                        // catalogamos todas imediatamente na memória como vistas para NUNCA puxar a galeria inteira de uma vez!
                        if new_unseen.len() > 4 {
                            log::warn!(
                                "Detectado lote de {} fotos pré-existentes no celular; catalogando na base para evitar disparos em massa.",
                                new_unseen.len()
                            );
                            let mut seen = state.seen_adb_photos.lock().await;
                            for (_, fname) in new_unseen {
                                seen.insert(fname);
                            }
                            let interval = adb_conf.poll_interval_ms.clamp(150, 5000);
                            sleep(Duration::from_millis(interval)).await;
                            continue;
                        }

                        // Marca IMEDIATAMENTE como vistas antes de puxar ou disparar câmeras!
                        // Isso impede que uma foto ainda sendo salva no flash seja detectada repetidamente nos ciclos seguintes.
                        {
                            let mut seen = state.seen_adb_photos.lock().await;
                            for (_, fname) in &new_unseen {
                                seen.insert(fname.clone());
                            }
                        }

                        // Ordem cronológica caso 2 fotos tenham sido tiradas muito próximas
                        new_unseen.reverse();

                        for (dir_path, filename) in new_unseen {
                            log::info!("📸 NOVA FOTO DETECTADA DO CELULAR: {}/{}", dir_path, filename);

                            let session_opt = state.current_session.read().await.clone();
                            let (target_dir, current_idx) = match session_opt {
                                Some(ref s) if s.is_active => {
                                    let idx = state.snapshot_counter.fetch_add(1, Ordering::SeqCst) + 1;
                                    let s_path = crate::ffmpeg::FfmpegManager::resolve_path(&s.session_path);
                                    (s_path.join("fotos_celular"), idx)
                                }
                                _ => {
                                    let idx = state.snapshot_counter.fetch_add(1, Ordering::SeqCst) + 1;
                                    let base_raw = state.base_output_dir.read().await.to_string_lossy().to_string();
                                    let base_resolved = crate::ffmpeg::FfmpegManager::resolve_path(&base_raw);
                                    (base_resolved.join("fotos_teste_celular"), idx)
                                }
                            };

                            let _ = tokio::fs::create_dir_all(&target_dir).await;

                            // DISPARO SIMULTÂNEO IMEDIATO DAS CÂMERAS (exatamente 1 vez por foto detectada)
                            if let Some(ref session_meta) = session_opt {
                                if session_meta.is_active {
                                    let s_path = crate::ffmpeg::FfmpegManager::resolve_path(&session_meta.session_path);
                                    let app_h = app_handle.clone();
                                    let state_c = state.clone();
                                    let ts_str = chrono::Local::now().format("%Y%m%d_%H%M%S%.3f").to_string();
                                    let current_serial_for_spawn = current_serial.clone();
                                    tauri::async_runtime::spawn(async move {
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
                                                tauri::async_runtime::spawn(async move {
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

                                        // Disparo simultâneo dos celulares ADB secundários cadastrados (Multi-ADB)
                                        let extra_adb_devices = {
                                            let cfg = state_c.adb_config.read().await;
                                            cfg.devices.clone()
                                        };
                                        for extra_dev in extra_adb_devices {
                                            if extra_dev.enabled && extra_dev.sync_shutter_on_trigger {
                                                let s_path_extra = s_path.clone();
                                                let app_extra = app_h.clone();
                                                let primary_serial_clone = current_serial_for_spawn.clone();
                                                tauri::async_runtime::spawn(async move {
                                                    let target_serial = extra_dev
                                                        .serial
                                                        .as_deref()
                                                        .filter(|s| !s.trim().is_empty())
                                                        .or_else(|| {
                                                            let w = extra_dev.wifi_address.trim();
                                                            if !w.is_empty() { Some(w) } else { None }
                                                        });
                                                    // Evita disparar duas vezes no mesmo aparelho caso o usuário tenha cadastrado o mesmo serial
                                                    if let (Some(ts), Some(ps)) = (target_serial, primary_serial_clone.as_deref()) {
                                                        if ts == ps {
                                                            return;
                                                        }
                                                    }
                                                    if let Some(serial_str) = target_serial {
                                                        let _ = Self::trigger_shutter(Some(serial_str)).await;
                                                        sleep(Duration::from_millis(1400)).await;
                                                        let dev_dir = s_path_extra.join(format!("fotos_{}", extra_dev.id));
                                                        let _ = tokio::fs::create_dir_all(&dev_dir).await;
                                                        if let Ok(mut evt) = Self::pull_latest_photo(
                                                            &dev_dir,
                                                            Some(&extra_dev.remote_path),
                                                            current_idx,
                                                            Some(serial_str),
                                                        )
                                                        .await
                                                        {
                                                            evt.camera_id = Some(extra_dev.id.clone());
                                                            evt.camera_name = Some(extra_dev.name.clone());
                                                            let _ = app_extra.emit("adb-new-photo", &evt);
                                                        }
                                                    }
                                                });
                                            }
                                        }
                                    });
                                }
                            }

                            let clean_name = std::path::Path::new(&filename)
                                .file_stem()
                                .and_then(|s| s.to_str())
                                .unwrap_or(&filename);

                            let remote_full_path = format!("{}/{}", dir_path.trim_end_matches('/'), filename);
                            let local_filename = format!("celular_frame_{:05}_{}.jpg", current_idx, clean_name);
                            let local_target_path = target_dir.join(&local_filename);

                            // Faz o download direto para o destino (igual ao pull_latest_photo), aguardando o celular finalizar a escrita
                            // e aceitando JPEGs modernos que possuem blocos XMP / UltraHDR / MotionPhoto após o marcador EOI.
                            let mut imported_ok = false;
                            let mut last_size: usize = 0;

                            for attempt in 0..8 {
                                sleep(Duration::from_millis(if attempt == 0 { 450 } else { 350 })).await;

                                let pull_res = Self::adb_cmd(current_serial.as_deref())
                                    .args(["pull", &remote_full_path, local_target_path.to_str().unwrap_or("")])
                                    .output()
                                    .await;

                                if let Ok(res) = pull_res {
                                    if res.status.success() {
                                        if let Ok(file_bytes) = tokio::fs::read(&local_target_path).await {
                                            let len = file_bytes.len();
                                            if len > 4096 {
                                                let lower = filename.to_lowercase();
                                                let has_valid_header = if lower.ends_with(".jpg") || lower.ends_with(".jpeg") {
                                                    file_bytes[0] == 0xFF && file_bytes[1] == 0xD8
                                                } else if lower.ends_with(".png") {
                                                    file_bytes.starts_with(&[0x89, b'P', b'N', b'G'])
                                                } else {
                                                    true
                                                };

                                                // Verifica se o marcador EOI (FF D9) aparece nos últimos 64KB OU se o tamanho estabilizou
                                                let tail_start = len.saturating_sub(65536);
                                                let has_eoi_in_tail = file_bytes[tail_start..]
                                                    .windows(2)
                                                    .any(|w| w[0] == 0xFF && w[1] == 0xD9);
                                                let size_stabilized = last_size > 4096 && len == last_size;

                                                if has_valid_header && (has_eoi_in_tail || size_stabilized || attempt >= 1) {
                                                    let size_bytes = len as u64;
                                                    let preview_mime = if lower.ends_with(".png") { "image/png" } else { "image/jpeg" };
                                                    let preview_url = {
                                                        use base64::prelude::*;
                                                        Some(format!("data:{};base64,{}", preview_mime, BASE64_STANDARD.encode(&file_bytes)))
                                                    };

                                                    let event = AdbPhotoEvent {
                                                        filename: local_filename.clone(),
                                                        local_path: local_target_path.to_string_lossy().to_string(),
                                                        timestamp: chrono::Local::now().format("%H:%M:%S%.3f").to_string(),
                                                        snapshot_index: current_idx,
                                                        size_bytes,
                                                        preview_url,
                                                        remote_filename: Some(filename.clone()),
                                                        camera_id: Some("celular_adb".to_string()),
                                                        camera_name: Some("Celular Principal (ADB)".to_string()),
                                                    };

                                                    let _ = app_handle.emit("adb-new-photo", &event);
                                                    log::info!(
                                                        "Foto do celular importada com sucesso: {} ({} KB) [Snapshot #{}]",
                                                        filename,
                                                        size_bytes / 1024,
                                                        current_idx
                                                    );
                                                    imported_ok = true;
                                                    break;
                                                }
                                            }
                                            last_size = len;
                                        }
                                    } else {
                                        log::debug!(
                                            "Tentativa #{} de adb pull para {} aguardando finalização: {}",
                                            attempt + 1,
                                            remote_full_path,
                                            String::from_utf8_lossy(&res.stderr).trim()
                                        );
                                    }
                                }
                            }

                            // Fallback: caso o app de câmera do celular tenha renomeado um arquivo temporário ao finalizar o HDR,
                            // busca a foto mais recente da pasta via pull_latest_photo!
                            if !imported_ok {
                                log::info!("Executando fallback via pull_latest_photo para garantir transferência da foto do celular...");
                                if let Ok(fallback_evt) = Self::pull_latest_photo(
                                    &target_dir,
                                    Some(&dir_path),
                                    current_idx,
                                    current_serial.as_deref(),
                                )
                                .await
                                {
                                    if let Some(ref rem_name) = fallback_evt.remote_filename {
                                        let mut seen = state.seen_adb_photos.lock().await;
                                        seen.insert(rem_name.clone());
                                    }
                                    let _ = app_handle.emit("adb-new-photo", &fallback_evt);
                                    log::info!(
                                        "Foto do celular importada via fallback: {} [Snapshot #{}]",
                                        fallback_evt.filename,
                                        current_idx
                                    );
                                } else {
                                    log::warn!("Não foi possível transferir a foto '{}' após múltiplas tentativas.", filename);
                                }
                            }
                        }
                    }
                    Err(e) => {
                        consecutive_errors += 1;
                        log::debug!("Falha temporária no polling ADB (tentativa #{}): {}", consecutive_errors, e);

                        // Tenta reconectar automaticamente via USB ou Wi-Fi
                        if consecutive_errors >= 2 {
                            let reconnected = Self::try_auto_reconnect(&state).await;
                            if reconnected.is_some() {
                                // Se reconectou, re-sincroniza a baseline para não puxar fotos acumuladas durante a queda
                                baseline_initialized = false;
                                consecutive_errors = 0;
                                continue;
                            }
                        }

                        // Só emite alerta desktop se o celular estava REALMENTE conectado e caiu por vários ciclos seguidos durante sessão ativa
                        if state.is_session_active.load(Ordering::SeqCst)
                            && baseline_initialized
                            && consecutive_errors >= 8
                            && !notified_disconnect
                        {
                            notified_disconnect = true;
                            crate::notifications::NotificationsManager::notify(
                                Some(&app_handle),
                                &state,
                                "🚨 Perda de Conexão ADB (Celular)",
                                &format!(
                                    "A comunicação com o celular Android caiu durante a sessão ativa ({}). Tentando reconexão automática via USB/Wi-Fi...",
                                    e
                                ),
                                "error",
                                "adb_error",
                                Some("adb_polling_connection_lost"),
                            )
                            .await;
                        }

                        sleep(Duration::from_millis(1000)).await;
                        continue;
                    }
                }

                let interval = adb_conf.poll_interval_ms.clamp(150, 5000);
                sleep(Duration::from_millis(interval)).await;
            }

            log::info!("Worker de monitoramento ADB finalizado com sucesso.");
        });
    }

    /// Executa `adb shell ls -t -1` nas pastas ativas e retorna apenas as fotos mais recentes de cada pasta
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
                        let mut per_dir_count = 0usize;
                        for line in stdout.lines() {
                            let f = line.trim();
                            if !f.is_empty()
                                && !f.starts_with('.')
                                && !f.starts_with('~')
                                && !f.contains("No such file")
                                && !f.contains("Permission denied")
                                && !f.contains("not found")
                                && !f.ends_with(".tmp")
                                && !f.contains(".pending")
                                && !f.contains(".trashed")
                            {
                                let lower = f.to_lowercase();
                                if lower.ends_with(".jpg")
                                    || lower.ends_with(".jpeg")
                                    || lower.ends_with(".png")
                                    || lower.ends_with(".webp")
                                    || lower.ends_with(".dng")
                                {
                                    results.push((p_clean.to_string(), f.to_string()));
                                    per_dir_count += 1;
                                    // `ls -t -1` já ordena das mais recentes para as mais antigas.
                                    // Limitar às 25 mais recentes evita transferir/processar milhares de fotos antigas da galeria.
                                    if per_dir_count >= 25 {
                                        break;
                                    }
                                }
                            }
                        }
                    } else {
                        let stderr = String::from_utf8_lossy(&out.stderr).trim().to_string();
                        let lower_err = stderr.to_lowercase();
                        if lower_err.contains("no devices")
                            || lower_err.contains("device offline")
                            || lower_err.contains("device not found")
                            || lower_err.contains("more than one device")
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


