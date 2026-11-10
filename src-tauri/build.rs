use std::env;
use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;

fn main() {
    println!("cargo:rustc-check-cfg=cfg(has_embedded_adb)");
    let manifest_dir = env::var("CARGO_MANIFEST_DIR").unwrap_or_else(|_| ".".to_string());
    let embedded_dir = Path::new(&manifest_dir).join("embedded_adb");
    if embedded_dir.join("adb.exe").is_file()
        && embedded_dir.join("AdbWinApi.dll").is_file()
        && embedded_dir.join("AdbWinUsbApi.dll").is_file()
    {
        println!("cargo:rustc-cfg=has_embedded_adb");
        println!("cargo:rerun-if-changed=embedded_adb/adb.exe");
        println!("cargo:rerun-if-changed=embedded_adb/AdbWinApi.dll");
        println!("cargo:rerun-if-changed=embedded_adb/AdbWinUsbApi.dll");
    }

    #[cfg(target_os = "windows")]
    configure_windows_rc_environment();

    tauri_build::build()
}

#[cfg(target_os = "windows")]
fn configure_windows_rc_environment() {
    // 1. Se RC já estiver definido e apontar para um arquivo válido com INCLUDE configurado, mantém
    if let Ok(existing_rc) = env::var("RC") {
        let p = PathBuf::from(&existing_rc);
        if p.is_file() && env::var_os("INCLUDE").is_some() {
            return;
        }
    }

    // 2. Procura rc.exe oficial do Windows SDK + pasta Include (winver.h)
    if let Some((rc_exe, sdk_root, sdk_ver)) = find_windows_sdk_rc() {
        println!("cargo:warning=Windows SDK rc.exe localizado em: {}", rc_exe.display());

        if let Some(rc_dir) = rc_exe.parent() {
            let current_path = env::var("PATH").unwrap_or_default();
            env::set_var("PATH", format!("{};{}", rc_dir.display(), current_path));
        }

        let rc_str = rc_exe.to_string_lossy().to_string();
        env::set_var("RC", &rc_str);
        env::set_var("RC_x86_64_pc_windows_msvc", &rc_str);

        if let (Some(root), Some(ver)) = (sdk_root, sdk_ver) {
            let include_base = root.join("Include").join(&ver);
            let um = include_base.join("um");
            let shared = include_base.join("shared");
            let ucrt = include_base.join("ucrt");
            let winrt = include_base.join("winrt");

            let mut inc_parts: Vec<String> = Vec::new();
            if let Ok(existing_inc) = env::var("INCLUDE") {
                if !existing_inc.trim().is_empty() {
                    inc_parts.push(existing_inc);
                }
            }
            for dir in [&um, &shared, &ucrt, &winrt] {
                if dir.is_dir() {
                    inc_parts.push(dir.to_string_lossy().to_string());
                }
            }
            if !inc_parts.is_empty() {
                env::set_var("INCLUDE", inc_parts.join(";"));
            }

            let mut root_slash = root.to_string_lossy().to_string();
            if !root_slash.ends_with('\\') {
                root_slash.push('\\');
            }
            env::set_var("WindowsSdkDir", root_slash);
            env::set_var("WindowsSDKVersion", format!("{}\\", ver));
        }
        return;
    }

    // 3. Fallback autossuficiente: se o usuário não tiver o Windows SDK rc.exe instalado,
    // compila um gerador nativo de recursos COFF (.res) em Rust usando o próprio rustc
    // para que o tauri-winres nunca falhe e embuta o manifesto Common-Controls v6 e o icon.ico.
    if let Some(shim_rc) = build_fallback_rc_shim() {
        println!(
            "cargo:warning=Usando compilador de recursos embutido (fallback RC.EXE): {}",
            shim_rc.display()
        );
        if let Some(shim_dir) = shim_rc.parent() {
            let current_path = env::var("PATH").unwrap_or_default();
            env::set_var("PATH", format!("{};{}", shim_dir.display(), current_path));
        }
        let shim_str = shim_rc.to_string_lossy().to_string();
        env::set_var("RC", &shim_str);
        env::set_var("RC_x86_64_pc_windows_msvc", &shim_str);
    }
}

#[cfg(target_os = "windows")]
fn find_windows_sdk_rc() -> Option<(PathBuf, Option<PathBuf>, Option<String>)> {
    let mut candidate_roots: Vec<PathBuf> = Vec::new();

    if let Ok(sdk_dir) = env::var("WindowsSdkDir") {
        candidate_roots.push(PathBuf::from(sdk_dir));
    }

    for drive in ["C:", "D:", "E:"] {
        candidate_roots.push(PathBuf::from(format!(
            "{}\\Program Files (x86)\\Windows Kits\\10",
            drive
        )));
        candidate_roots.push(PathBuf::from(format!(
            "{}\\Program Files\\Windows Kits\\10",
            drive
        )));
        candidate_roots.push(PathBuf::from(format!("{}\\Windows Kits\\10", drive)));
        candidate_roots.push(PathBuf::from(format!(
            "{}\\Program Files (x86)\\Windows Kits\\8.1",
            drive
        )));
    }

    for root in candidate_roots {
        let bin_dir = root.join("bin");
        if !bin_dir.is_dir() {
            continue;
        }

        // Coleta subpastas de versão (ex: 10.0.22621.0, 10.0.19041.0) em ordem decrescente
        let mut versions: Vec<String> = Vec::new();
        if let Ok(entries) = fs::read_dir(&bin_dir) {
            for entry in entries.flatten() {
                if let Ok(ft) = entry.file_type() {
                    if ft.is_dir() {
                        let name = entry.file_name().to_string_lossy().to_string();
                        if name.starts_with("10.") || name.starts_with("8.") {
                            versions.push(name);
                        }
                    }
                }
            }
        }
        versions.sort();
        versions.reverse();

        // Primeiro tenta uma versão que possua tanto bin\<ver>\x64\rc.exe quanto Include\<ver>\um\winver.h
        for ver in &versions {
            for arch in ["x64", "x86", "arm64"] {
                let rc_candidate = bin_dir.join(ver).join(arch).join("rc.exe");
                let winver_h = root.join("Include").join(ver).join("um").join("winver.h");
                if rc_candidate.is_file() && winver_h.is_file() {
                    return Some((rc_candidate, Some(root), Some(ver.clone())));
                }
            }
        }

        // Caso winver.h esteja em outra versão do mesmo SDK root, combina o rc.exe com a versão de Include disponível
        let mut include_versions: Vec<String> = Vec::new();
        let include_dir = root.join("Include");
        if let Ok(entries) = fs::read_dir(&include_dir) {
            for entry in entries.flatten() {
                let name = entry.file_name().to_string_lossy().to_string();
                if include_dir.join(&name).join("um").join("winver.h").is_file() {
                    include_versions.push(name);
                }
            }
        }
        include_versions.sort();
        include_versions.reverse();

        if let Some(inc_ver) = include_versions.first() {
            for ver in &versions {
                for arch in ["x64", "x86", "arm64"] {
                    let rc_candidate = bin_dir.join(ver).join(arch).join("rc.exe");
                    if rc_candidate.is_file() {
                        return Some((rc_candidate, Some(root), Some(inc_ver.clone())));
                    }
                }
            }
            for arch in ["x64", "x86"] {
                let direct_rc = bin_dir.join(arch).join("rc.exe");
                if direct_rc.is_file() {
                    return Some((direct_rc, Some(root), Some(inc_ver.clone())));
                }
            }
        }
    }

    None
}

#[cfg(target_os = "windows")]
fn build_fallback_rc_shim() -> Option<PathBuf> {
    let out_dir = PathBuf::from(env::var_os("OUT_DIR")?);
    let shim_src = out_dir.join("printpulse_rc_shim.rs");
    let shim_exe = out_dir.join("rc.exe");

    let manifest_dir = env::var("CARGO_MANIFEST_DIR").unwrap_or_else(|_| ".".to_string());
    let icon_path = Path::new(&manifest_dir).join("icons").join("icon.ico");
    let escaped_icon_path = icon_path.to_string_lossy().replace('\\', "\\\\");

    let shim_code = format!(
        r##"
use std::env;
use std::fs;
use std::path::PathBuf;

const MANIFEST_XML: &[u8] = br#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<assembly xmlns="urn:schemas-microsoft-com:asm.v1" manifestVersion="1.0">
  <dependency>
    <dependentAssembly>
      <assemblyIdentity
        type="win32"
        name="Microsoft.Windows.Common-Controls"
        version="6.0.0.0"
        processorArchitecture="*"
        publicKeyToken="6595b64144ccf1df"
        language="*"
      />
    </dependentAssembly>
  </dependency>
  <compatibility xmlns="urn:schemas-microsoft-com:compatibility.v1">
    <application>
      <supportedOS Id="{{8e0f7a12-bfb3-4fe8-b9a5-48fd50a15a9a}}"/>
      <supportedOS Id="{{1f676c76-80e1-4239-95bb-83d0f6d0da78}}"/>
      <supportedOS Id="{{4a2f28e3-53b9-4441-ba9c-d69d4a4a6e38}}"/>
      <supportedOS Id="{{35138b9a-5d96-4fbd-8e2d-a2440225f93a}}"/>
      <supportedOS Id="{{e2011457-1546-43c5-a5fe-008deee3d3f0}}"/>
    </application>
  </compatibility>
  <application xmlns="urn:schemas-microsoft-com:asm.v3">
    <windowsSettings>
      <dpiAware xmlns="http://schemas.microsoft.com/SMI/2005/WindowsSettings">true/pm</dpiAware>
      <dpiAwareness xmlns="http://schemas.microsoft.com/SMI/2016/WindowsSettings">permonitorv2,permonitor</dpiAwareness>
      <longPathAware xmlns="http://schemas.microsoft.com/SMI/2016/WindowsSettings">true</longPathAware>
    </windowsSettings>
  </application>
</assembly>"#;

fn write_res_record(buf: &mut Vec<u8>, res_type: u16, res_name: u16, mem_flags: u16, lang_id: u16, data: &[u8]) {{
    let data_size = data.len() as u32;
    let header_size: u32 = 32;
    buf.extend_from_slice(&data_size.to_le_bytes());
    buf.extend_from_slice(&header_size.to_le_bytes());
    buf.extend_from_slice(&0xFFFFu16.to_le_bytes());
    buf.extend_from_slice(&res_type.to_le_bytes());
    buf.extend_from_slice(&0xFFFFu16.to_le_bytes());
    buf.extend_from_slice(&res_name.to_le_bytes());
    buf.extend_from_slice(&0u32.to_le_bytes()); // DataVersion
    buf.extend_from_slice(&mem_flags.to_le_bytes());
    buf.extend_from_slice(&lang_id.to_le_bytes());
    buf.extend_from_slice(&0u32.to_le_bytes()); // Version
    buf.extend_from_slice(&0u32.to_le_bytes()); // Characteristics
    buf.extend_from_slice(data);
    let pad = (4 - (data.len() % 4)) % 4;
    for _ in 0..pad {{
        buf.push(0);
    }}
}}

fn main() {{
    let args: Vec<String> = env::args().collect();
    let mut out_file: Option<PathBuf> = None;

    let mut i = 1;
    while i < args.len() {{
        let a = &args[i];
        if a.eq_ignore_ascii_case("/fo") || a.eq_ignore_ascii_case("-fo") {{
            if i + 1 < args.len() {{
                out_file = Some(PathBuf::from(&args[i + 1]));
                i += 2;
                continue;
            }}
        }} else if a.len() > 3 && (a[..3].eq_ignore_ascii_case("/fo") || a[..3].eq_ignore_ascii_case("-fo")) {{
            out_file = Some(PathBuf::from(&a[3..]));
        }}
        i += 1;
    }}

    let target_out = match out_file {{
        Some(p) => p,
        None => return,
    }};

    let mut res = Vec::with_capacity(65536);

    // 1. Cabeçalho obrigatório de 32 bits do formato .RES
    write_res_record(&mut res, 0, 0, 0, 0, &[]);

    // 2. RT_MANIFEST (Type = 24, ID = 1, Lang = 0x0409)
    write_res_record(&mut res, 24, 1, 0x1030, 0x0409, MANIFEST_XML);

    // 3. RT_ICON (Type = 3) e RT_GROUP_ICON (Type = 14) a partir do icon.ico
    let ico_path = PathBuf::from("{escaped_icon_path}");
    if let Ok(ico) = fs::read(&ico_path) {{
        if ico.len() >= 22 && ico[0..4] == [0, 0, 1, 0] {{
            let count = u16::from_le_bytes([ico[4], ico[5]]) as usize;
            if ico.len() >= 6 + count * 16 {{
                let mut grp_data = Vec::with_capacity(6 + count * 14);
                grp_data.extend_from_slice(&[0, 0, 1, 0]);
                grp_data.extend_from_slice(&(count as u16).to_le_bytes());

                let mut valid = true;
                for idx in 0..count {{
                    let entry_off = 6 + idx * 16;
                    let bytes_in_res = u32::from_le_bytes([
                        ico[entry_off + 8],
                        ico[entry_off + 9],
                        ico[entry_off + 10],
                        ico[entry_off + 11],
                    ]) as usize;
                    let img_off = u32::from_le_bytes([
                        ico[entry_off + 12],
                        ico[entry_off + 13],
                        ico[entry_off + 14],
                        ico[entry_off + 15],
                    ]) as usize;

                    if img_off + bytes_in_res <= ico.len() {{
                        let icon_id = (idx + 1) as u16;
                        write_res_record(&mut res, 3, icon_id, 0x1010, 0x0409, &ico[img_off..img_off + bytes_in_res]);
                        grp_data.extend_from_slice(&ico[entry_off..entry_off + 12]);
                        grp_data.extend_from_slice(&icon_id.to_le_bytes());
                    }} else {{
                        valid = false;
                        break;
                    }}
                }}

                if valid && count > 0 {{
                    // ID 32512 (IDI_APPLICATION usado pelo tauri-winres) e ID 1
                    write_res_record(&mut res, 14, 32512, 0x1030, 0x0409, &grp_data);
                    write_res_record(&mut res, 14, 1, 0x1030, 0x0409, &grp_data);
                }}
            }}
        }}
    }}

    let _ = fs::write(&target_out, &res);
}}
"##
    );

    fs::write(&shim_src, shim_code).ok()?;
    let rustc = env::var("RUSTC").unwrap_or_else(|_| "rustc".to_string());
    let status = Command::new(rustc)
        .arg("--edition=2021")
        .arg(&shim_src)
        .arg("-o")
        .arg(&shim_exe)
        .status()
        .ok()?;

    if status.success() && shim_exe.is_file() {
        Some(shim_exe)
    } else {
        None
    }
}
