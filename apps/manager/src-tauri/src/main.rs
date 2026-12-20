#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use std::env;
use std::fs::{self, OpenOptions};
use std::io::Write;
use std::net::{SocketAddr, TcpStream};
use std::path::PathBuf;
use std::process::{Child, Command, Stdio};
use std::sync::Mutex;
use std::thread;
use std::time::{Duration, Instant};
use tauri::Manager;

#[cfg(windows)]
use std::os::windows::process::CommandExt;

fn manager_addr() -> String {
    let port = env::var("VICEDOCK_MANAGER_PORT")
        .ok()
        .and_then(|s| s.trim().parse::<u16>().ok())
        .unwrap_or(4175);
    format!("127.0.0.1:{port}")
}

struct DaemonGuard(Mutex<Option<Child>>);

fn request_daemon_shutdown() {
    let mgr_addr = manager_addr();
    let addr: SocketAddr = mgr_addr.parse().expect("valid addr");
    if let Ok(mut stream) = TcpStream::connect_timeout(&addr, Duration::from_millis(250)) {
        let _ = stream.set_write_timeout(Some(Duration::from_millis(250)));
        let req = format!(
            "POST /api/shutdown HTTP/1.1\r\nHost: {mgr_addr}\r\nContent-Length: 0\r\nConnection: close\r\n\r\n"
        );
        let _ = stream.write_all(req.as_bytes());
        let _ = stream.flush();
    }
    thread::sleep(Duration::from_millis(120));
}

fn shutdown_owned_daemon(slot: &mut Option<Child>) {
    if let Some(mut child) = slot.take() {
        request_daemon_shutdown();
        let _ = child.kill();
        let _ = child.wait();
    }
}

impl Drop for DaemonGuard {
    fn drop(&mut self) {
        if let Ok(mut guard) = self.0.lock() {
            shutdown_owned_daemon(&mut *guard);
        }
    }
}

fn resolve_repo_root() -> Option<PathBuf> {
    if let Ok(explicit) = env::var("VICEDOCK_ROOT") {
        let p = PathBuf::from(explicit);
        if p.join("apps/manager/server/index.ts").exists() {
            return Some(p);
        }
    }
    if let Ok(exe) = env::current_exe() {
        for anc in exe.ancestors() {
            if anc.join("apps/manager/server/index.ts").exists() {
                return Some(anc.to_path_buf());
            }
        }
    }
    if let Ok(cwd) = env::current_dir() {
        for anc in cwd.ancestors() {
            if anc.join("apps/manager/server/index.ts").exists() {
                return Some(anc.to_path_buf());
            }
        }
    }
    None
}

fn resolve_standalone_resources(tauri_resource_dir: Option<&PathBuf>) -> Option<PathBuf> {
    let mut candidates: Vec<PathBuf> = Vec::new();
    if let Some(res) = tauri_resource_dir {
        candidates.push(res.join("resources"));
        candidates.push(res.clone());
    }
    if let Some(appdir) = env::var_os("APPDIR").filter(|s| !s.is_empty()) {
        let root = PathBuf::from(appdir);
        candidates.push(root.join("usr/lib/Play 'n' Mod/resources"));
        candidates.push(root.join("usr/lib/play-n-mod/resources"));
        candidates.push(root.join("usr/share/play-n-mod/resources"));
    }
    if let Ok(exe) = env::current_exe() {
        if let Some(dir) = exe.parent() {
            candidates.push(dir.join("resources"));
            candidates.push(dir.join("../lib/Play 'n' Mod/resources"));
            candidates.push(dir.join("../lib/play-n-mod/resources"));
            candidates.push(dir.join("../share/play-n-mod/resources"));
            candidates.push(dir.join("../resources"));
        }
    }
    candidates
        .into_iter()
        .find(|p| p.join("server.mjs").is_file() && p.join("dist").join("index.html").is_file())
}

fn resolve_pnpm_binary() -> PathBuf {
    if let Ok(path_var) = env::var("PATH") {
        let exe_name = if cfg!(windows) { "pnpm.cmd" } else { "pnpm" };
        for dir in env::split_paths(&path_var) {
            let candidate = dir.join(exe_name);
            if candidate.is_file() {
                return candidate;
            }
        }
    }
    if cfg!(windows) {
        return PathBuf::from("pnpm.cmd");
    }
    let home = env::var("HOME").unwrap_or_default();
    let candidates = [
        PathBuf::from("/usr/bin/pnpm"),
        PathBuf::from("/usr/local/bin/pnpm"),
        PathBuf::from(&home).join(".local/share/pnpm/pnpm"),
        PathBuf::from(&home).join(".local/bin/pnpm"),
    ];
    for c in candidates {
        if c.is_file() {
            return c;
        }
    }
    PathBuf::from("pnpm")
}

fn resolve_node_binary(bundled_dirs: &[&PathBuf]) -> PathBuf {
    let exe_name = if cfg!(windows) { "node.exe" } else { "node" };
    for dir in bundled_dirs {
        let bundled = dir.join(exe_name);
        if bundled.is_file() {
            return bundled;
        }
    }
    if let Ok(path_var) = env::var("PATH") {
        for dir in env::split_paths(&path_var) {
            let candidate = dir.join(exe_name);
            if candidate.is_file() {
                return candidate;
            }
        }
    }
    if !cfg!(windows) {
        for c in [
            PathBuf::from("/usr/bin/node"),
            PathBuf::from("/usr/local/bin/node"),
        ] {
            if c.is_file() {
                return c;
            }
        }
    }
    PathBuf::from(exe_name)
}

fn is_appimage_mount_path(val: &str, appdir: Option<&str>) -> bool {
    if val.is_empty() {
        return false;
    }
    if val.contains("/tmp/.mount_") {
        return true;
    }
    if let Some(dir) = appdir {
        if !dir.is_empty() && val.contains(dir) {
            return true;
        }
    }
    false
}

fn scrub_appimage_env(cmd: &mut Command) {
    let appdir_opt = env::var("APPDIR").ok().filter(|s| !s.trim().is_empty());
    let appdir_ref = appdir_opt.as_deref();
    let has_mount_vars = appdir_ref.is_some()
        || env::var("PYTHONHOME")
            .map(|v| is_appimage_mount_path(&v, None))
            .unwrap_or(false)
        || env::var("LD_LIBRARY_PATH")
            .map(|v| is_appimage_mount_path(&v, None))
            .unwrap_or(false);

    if !has_mount_vars {
        return;
    }

    for key in ["APPDIR", "APPIMAGE", "OWD", "ARGV0", "PYTHONDONTWRITEBYTECODE"] {
        cmd.env_remove(key);
    }

    for key in [
        "PYTHONHOME",
        "PYTHONPATH",
        "PERLLIB",
        "GSETTINGS_SCHEMA_DIR",
        "GDK_PIXBUF_MODULE_FILE",
        "GIO_MODULE_DIR",
        "GTK_DATA_PREFIX",
        "GTK_EXE_PREFIX",
        "GTK_IM_MODULE_FILE",
        "GTK_PATH",
        "QT_PLUGIN_PATH",
        "QML2_IMPORT_PATH",
        "GST_PLUGIN_SYSTEM_PATH",
    ] {
        if let Ok(val) = env::var(key) {
            if is_appimage_mount_path(&val, appdir_ref) {
                cmd.env_remove(key);
            }
        }
    }

    for list_key in ["LD_LIBRARY_PATH", "XDG_DATA_DIRS"] {
        if let Some(raw) = env::var_os(list_key) {
            let kept: Vec<PathBuf> = env::split_paths(&raw)
                .filter(|p| {
                    let s = p.to_string_lossy();
                    !is_appimage_mount_path(&s, appdir_ref)
                })
                .collect();
            if kept.is_empty() {
                cmd.env_remove(list_key);
            } else if let Ok(joined) = env::join_paths(&kept) {
                cmd.env(list_key, joined);
            }
        }
    }
}

fn augmented_path_env() -> String {
    let appdir_opt = env::var("APPDIR").ok().filter(|s| !s.trim().is_empty());
    let appdir_ref = appdir_opt.as_deref();
    let mut parts: Vec<PathBuf> = env::var_os("PATH")
        .map(|p| {
            env::split_paths(&p)
                .filter(|entry| {
                    let s = entry.to_string_lossy();
                    !is_appimage_mount_path(&s, appdir_ref)
                })
                .collect()
        })
        .unwrap_or_default();

    if !cfg!(windows) {
        let home = env::var("HOME").unwrap_or_default();
        let fallbacks = [
            PathBuf::from("/usr/local/bin"),
            PathBuf::from("/usr/bin"),
            PathBuf::from(&home).join(".local/share/pnpm/bin"),
            PathBuf::from(&home).join(".local/share/pnpm"),
            PathBuf::from(&home).join(".local/bin"),
        ];
        for f in fallbacks {
            if !parts.contains(&f) {
                parts.push(f);
            }
        }
    }

    env::join_paths(parts)
        .unwrap_or_default()
        .to_string_lossy()
        .to_string()
}

fn configure_background_command(cmd: &mut Command) {
    #[cfg(windows)]
    {
        const CREATE_NO_WINDOW: u32 = 0x08000000;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    let _ = cmd;
}

fn server_command(
    extra_args: &[&str],
    tauri_resource_dir: Option<&PathBuf>,
) -> Result<Command, String> {
    let current_exe_str = env::var("APPIMAGE")
        .ok()
        .filter(|s| !s.is_empty())
        .or_else(|| {
            env::current_exe()
                .ok()
                .map(|p| p.to_string_lossy().to_string())
        })
        .unwrap_or_default();

    // Tier 1: Standalone packaged release (resources/server.mjs + resources/dist + bundled node)
    if let Some(res_dir) = resolve_standalone_resources(tauri_resource_dir) {
        let rt_dir = res_dir.join("runtime");
        let node_bin = resolve_node_binary(&[&rt_dir, &res_dir]);
        let mut cmd = Command::new(node_bin);
        scrub_appimage_env(&mut cmd);
        cmd.env("PATH", augmented_path_env())
            .env("PLAYNMOD_DIST_DIR", res_dir.join("dist"))
            .env("PLAYNMOD_EXE_PATH", &current_exe_str)
            .arg(res_dir.join("server.mjs"));
        for arg in extra_args {
            cmd.arg(arg);
        }
        return Ok(cmd);
    }

    // Tier 2 & 3: Local repo checkout (compiled dist-server/server.mjs preferred, tsx fallback)
    if let Some(repo_root) = resolve_repo_root() {
        let bundled_server = repo_root.join("apps/manager/dist-server/server.mjs");
        let dist_dir = repo_root.join("apps/manager/dist");
        if bundled_server.is_file() && dist_dir.is_dir() {
            let node_bin = resolve_node_binary(&[]);
            let mut cmd = Command::new(node_bin);
            scrub_appimage_env(&mut cmd);
            cmd.env("PATH", augmented_path_env())
                .env("PLAYNMOD_DIST_DIR", &dist_dir)
                .env("PLAYNMOD_EXE_PATH", &current_exe_str)
                .arg(bundled_server);
            for arg in extra_args {
                cmd.arg(arg);
            }
            return Ok(cmd);
        }

        let pnpm_bin = resolve_pnpm_binary();
        let mut cmd = if cfg!(windows) {
            let mut c = Command::new("cmd");
            c.arg("/C").arg(pnpm_bin);
            c
        } else {
            Command::new(pnpm_bin)
        };
        scrub_appimage_env(&mut cmd);
        cmd.env("PATH", augmented_path_env())
            .env("PLAYNMOD_EXE_PATH", &current_exe_str)
            .arg("--dir")
            .arg(&repo_root)
            .arg("--filter")
            .arg("@vicedock/manager")
            .arg("exec")
            .arg("tsx")
            .arg("server/index.ts");
        for arg in extra_args {
            cmd.arg(arg);
        }
        return Ok(cmd);
    }

    Err("Unable to locate Play 'n' Mod backend resources or repository root.".to_string())
}

fn daemon_log_path() -> Option<PathBuf> {
    if let Ok(explicit) = env::var("VICEDOCK_DATA_DIR") {
        if !explicit.trim().is_empty() {
            let p = PathBuf::from(explicit).join("daemon.log");
            let _ = p.parent().map(fs::create_dir_all);
            return Some(p);
        }
    }
    let base = if cfg!(windows) {
        env::var_os("APPDATA")
            .or_else(|| env::var_os("USERPROFILE"))
            .map(PathBuf::from)?
            .join("ViceDock")
    } else {
        PathBuf::from(env::var_os("HOME")?)
            .join(".local/share/vicedock")
    };
    let _ = fs::create_dir_all(&base);
    Some(base.join("daemon.log"))
}

fn is_port_listening(addr: SocketAddr) -> bool {
    TcpStream::connect_timeout(&addr, Duration::from_millis(150)).is_ok()
}

fn ensure_backend_daemon(tauri_resource_dir: Option<&PathBuf>) -> Option<Child> {
    let addr: SocketAddr = manager_addr().parse().expect("valid addr");
    if is_port_listening(addr) {
        return None;
    }

    let mut cmd = match server_command(&[], tauri_resource_dir) {
        Ok(c) => c,
        Err(err) => {
            if let Some(log_path) = daemon_log_path() {
                if let Ok(mut f) = OpenOptions::new().create(true).append(true).open(&log_path) {
                    let _ = writeln!(f, "[play-n-mod] server_command failed: {err}");
                }
            }
            return None;
        }
    };
    configure_background_command(&mut cmd);

    let (stdout_cfg, stderr_cfg) = if let Some(log_path) = daemon_log_path() {
        let out = OpenOptions::new()
            .create(true)
            .write(true)
            .truncate(true)
            .open(&log_path)
            .ok();
        let err = OpenOptions::new()
            .create(true)
            .append(true)
            .open(&log_path)
            .ok();
        match (out, err) {
            (Some(o), Some(e)) => (Stdio::from(o), Stdio::from(e)),
            _ => (Stdio::null(), Stdio::null()),
        }
    } else {
        (Stdio::null(), Stdio::null())
    };

    cmd.stdin(Stdio::null())
        .stdout(stdout_cfg)
        .stderr(stderr_cfg);

    let mut child = cmd.spawn().ok()?;
    let deadline = Instant::now() + Duration::from_secs(12);
    while Instant::now() < deadline {
        if is_port_listening(addr) {
            return Some(child);
        }
        if let Ok(Some(_status)) = child.try_wait() {
            return None;
        }
        thread::sleep(Duration::from_millis(100));
    }
    Some(child)
}

fn main() {
    let args: Vec<String> = env::args().collect();

    // Headless Steam / Default Launcher mode:
    //   play-n-mod --launch   (stages active mod profile, backs up saves if needed, runs game, auto-reverts)
    for flag in ["--launch", "--apply", "--revert"] {
        if args.iter().any(|a| a == flag) {
            let status = server_command(&[flag], None)
                .expect("failed to configure Play 'n' Mod backend command")
                .status()
                .unwrap_or_else(|e| panic!("failed to execute play-n-mod {flag}: {e}"));
            std::process::exit(status.code().unwrap_or(1));
        }
    }

    tauri::Builder::default()
        .setup(|app| {
            let res_dir = app.path().resource_dir().ok();
            let spawned_daemon = ensure_backend_daemon(res_dir.as_ref());
            app.manage(DaemonGuard(Mutex::new(spawned_daemon)));

            let url = format!("http://{}", manager_addr())
                .parse()
                .expect("valid url");
            tauri::WebviewWindowBuilder::new(app, "main", tauri::WebviewUrl::External(url))
                .title("Play 'n' Mod — Local Mod Manager")
                .inner_size(1280.0, 840.0)
                .min_inner_size(980.0, 640.0)
                .build()?;
            Ok(())
        })
        .on_window_event(|window, event| match event {
            tauri::WindowEvent::DragDrop(drag_event) => {
                if let Some(wv) = window.app_handle().get_webview_window(window.label()) {
                    match drag_event {
                        tauri::DragDropEvent::Enter { paths, .. } => {
                            let names: Vec<String> = paths
                                .iter()
                                .filter_map(|p| p.file_name().map(|n| n.to_string_lossy().to_string()))
                                .collect();
                            let detail = serde_json::json!({
                                "count": paths.len(),
                                "names": names,
                            });
                            if let Ok(json) = serde_json::to_string(&detail) {
                                let script = format!(
                                    "window.dispatchEvent(new CustomEvent('playnmod:drag-enter', {{ detail: {json} }}));"
                                );
                                let _ = wv.eval(&script);
                            }
                        }
                        tauri::DragDropEvent::Leave => {
                            let _ = wv.eval(
                                "window.dispatchEvent(new CustomEvent('playnmod:drag-leave'));",
                            );
                        }
                        tauri::DragDropEvent::Drop { paths, .. } => {
                            let path_strs: Vec<String> = paths
                                .iter()
                                .map(|p| p.to_string_lossy().to_string())
                                .collect();
                            let detail = serde_json::json!({
                                "paths": path_strs,
                            });
                            if let Ok(json) = serde_json::to_string(&detail) {
                                let script = format!(
                                    "window.dispatchEvent(new CustomEvent('playnmod:drag-drop', {{ detail: {json} }}));"
                                );
                                let _ = wv.eval(&script);
                            }
                        }
                        tauri::DragDropEvent::Over { .. } | _ => {}
                    }
                }
            }
            tauri::WindowEvent::Destroyed => {
                let app_handle = window.app_handle();
                if let Some(guard) = app_handle.try_state::<DaemonGuard>() {
                    if let Ok(mut slot) = guard.0.lock() {
                        shutdown_owned_daemon(&mut *slot);
                    }
                }
            }
            _ => {}
        })
        .run(tauri::generate_context!())
        .expect("error while running Play 'n' Mod desktop app");
}
