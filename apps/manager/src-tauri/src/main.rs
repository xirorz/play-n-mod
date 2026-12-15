#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use std::env;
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

const DEFAULT_MANAGER_ADDR: &str = "127.0.0.1:4175";

struct DaemonGuard(Mutex<Option<Child>>);

fn request_daemon_shutdown() {
    let addr: SocketAddr = DEFAULT_MANAGER_ADDR.parse().expect("valid addr");
    if let Ok(mut stream) = TcpStream::connect_timeout(&addr, Duration::from_millis(250)) {
        let _ = stream.set_write_timeout(Some(Duration::from_millis(250)));
        let _ = stream.write_all(
            b"POST /api/shutdown HTTP/1.1\r\nHost: 127.0.0.1:4175\r\nContent-Length: 0\r\nConnection: close\r\n\r\n",
        );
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

fn resolve_standalone_resources() -> Option<PathBuf> {
    let mut candidates: Vec<PathBuf> = Vec::new();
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
        .find(|p| p.join("server.mjs").is_file() && p.join("dist").is_dir())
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

fn resolve_node_binary(bundled_runtime_dir: Option<&PathBuf>) -> PathBuf {
    let exe_name = if cfg!(windows) { "node.exe" } else { "node" };
    if let Some(rt_dir) = bundled_runtime_dir {
        let bundled = rt_dir.join(exe_name);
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

fn augmented_path_env() -> String {
    let mut parts: Vec<PathBuf> = env::var_os("PATH")
        .map(|p| env::split_paths(&p).collect())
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

fn server_command(extra_args: &[&str]) -> Result<Command, String> {
    let current_exe_str = env::current_exe()
        .ok()
        .map(|p| p.to_string_lossy().to_string())
        .unwrap_or_default();

    // Tier 1: Standalone packaged release (resources/server.mjs + resources/dist + bundled node)
    if let Some(res_dir) = resolve_standalone_resources() {
        let rt_dir = res_dir.join("runtime");
        let node_bin = resolve_node_binary(Some(&rt_dir));
        let mut cmd = Command::new(node_bin);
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
            let node_bin = resolve_node_binary(None);
            let mut cmd = Command::new(node_bin);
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

fn is_port_listening(addr: SocketAddr) -> bool {
    TcpStream::connect_timeout(&addr, Duration::from_millis(150)).is_ok()
}

fn ensure_backend_daemon() -> Option<Child> {
    let addr: SocketAddr = DEFAULT_MANAGER_ADDR.parse().expect("valid addr");
    if is_port_listening(addr) {
        return None;
    }

    let mut cmd = server_command(&[]).ok()?;
    configure_background_command(&mut cmd);
    cmd.stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null());

    let child = cmd.spawn().ok()?;
    let deadline = Instant::now() + Duration::from_secs(8);
    while Instant::now() < deadline {
        if is_port_listening(addr) {
            return Some(child);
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
            let status = server_command(&[flag])
                .expect("failed to configure Play 'n' Mod backend command")
                .status()
                .unwrap_or_else(|e| panic!("failed to execute play-n-mod {flag}: {e}"));
            std::process::exit(status.code().unwrap_or(1));
        }
    }

    let spawned_daemon = ensure_backend_daemon();

    tauri::Builder::default()
        .manage(DaemonGuard(Mutex::new(spawned_daemon)))
        .setup(|app| {
            let url = format!("http://{DEFAULT_MANAGER_ADDR}")
                .parse()
                .expect("valid url");
            tauri::WebviewWindowBuilder::new(app, "main", tauri::WebviewUrl::External(url))
                .title("Play 'n' Mod — Local Mod Manager")
                .inner_size(1280.0, 840.0)
                .min_inner_size(980.0, 640.0)
                .build()?;
            Ok(())
        })
        .on_window_event(|window, event| {
            if let tauri::WindowEvent::Destroyed = event {
                let app_handle = window.app_handle();
                let guard = app_handle.state::<DaemonGuard>();
                if let Ok(mut slot) = guard.0.lock() {
                    shutdown_owned_daemon(&mut *slot);
                };
            }
        })
        .run(tauri::generate_context!())
        .expect("error while running Play 'n' Mod desktop app");
}
