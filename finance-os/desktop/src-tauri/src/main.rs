// The desktop window. It starts the local backend, shows it, and stops it on exit. It holds no business logic.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use std::io::{BufRead, BufReader};
use std::process::{Child, Command, Stdio};
use std::sync::{Arc, Mutex};
use tauri::webview::DownloadEvent;
use tauri::{Manager, RunEvent, WebviewUrl, WebviewWindow, WebviewWindowBuilder};

struct Backend(Mutex<Option<Child>>);

fn say(w: &WebviewWindow, text: &str) {
    let _ = w.eval(format!("document.getElementById('m').textContent = {}", serde_json::to_string(text).unwrap()));
}

fn start(app: &tauri::AppHandle) -> Result<Child, String> {
    let dir = app.path().resource_dir().map_err(|e| e.to_string())?.join("backend");
    let mut c = Command::new(dir.join(if cfg!(windows) { "apex-backend.exe" } else { "apex-backend" }));
    // The backend stops by itself when this pipe closes, even if the window is killed.
    c.args(["serve", "--die-with-parent"]).stdin(Stdio::piped()).stdout(Stdio::piped()).stderr(Stdio::null());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        c.creation_flags(0x0800_0000); // no console window
    }
    c.spawn().map_err(|e| e.to_string())
}

fn free_name(dir: &std::path::Path, name: &std::path::Path) -> std::path::PathBuf {
    let (stem, ext) = (name.file_stem().unwrap_or_default().to_string_lossy(), name.extension().map(|e| format!(".{}", e.to_string_lossy())).unwrap_or_default());
    (0..).map(|i| dir.join(if i == 0 { format!("{stem}{ext}") } else { format!("{stem} ({i}){ext}") })).find(|p| !p.exists()).unwrap()
}

fn main() {
    let app = tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _, _| {
            if let Some(w) = app.get_webview_window("main") {
                let _ = w.unminimize();
                let _ = w.set_focus();
            }
        }))
        .manage(Backend(Mutex::new(None)))
        .setup(|app| {
            let home: Arc<Mutex<String>> = Arc::default();
            let allowed = home.clone();
            let window = WebviewWindowBuilder::new(app, "main", WebviewUrl::App("index.html".into()))
                .title("APEX")
                .inner_size(1360.0, 860.0)
                .min_inner_size(380.0, 560.0)
                // The window shows the splash page and this computer's own backend. It cannot be sent anywhere else.
                .on_navigation(move |u| {
                    let base = allowed.lock().unwrap();
                    u.scheme() == "tauri" || u.host_str() == Some("tauri.localhost") || u.scheme() == "blob" || (!base.is_empty() && u.as_str().starts_with(base.as_str()))
                })
                .on_download(|w, e| {
                    if let DownloadEvent::Requested { destination, .. } = e {
                        if let Ok(d) = w.path().download_dir() {
                            let name = destination.file_name().map(std::path::PathBuf::from).unwrap_or_else(|| "APEX file".into());
                            *destination = free_name(&d, &name);
                        }
                    }
                    true
                })
                .build()?;
            match start(app.handle()) {
                Err(e) => say(&window, &format!("APEX could not start: {e}. Reinstall it. Your data folder is not affected.")),
                Ok(mut child) => {
                    let out = child.stdout.take().unwrap();
                    *app.state::<Backend>().0.lock().unwrap() = Some(child);
                    std::thread::spawn(move || {
                        for line in BufReader::new(out).lines().map_while(Result::ok) {
                            if let Some(port) = line.strip_prefix("APEX READY ").and_then(|p| p.trim().parse::<u16>().ok()) {
                                let url = format!("http://127.0.0.1:{port}/");
                                *home.lock().unwrap() = url.clone();
                                let _ = window.navigate(url.parse().unwrap());
                            }
                        }
                        say(&window, "APEX stopped unexpectedly. Close this window and open it again. Saved entries are safe.");
                    });
                }
            }
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("APEX could not open its window");
    app.run(|app, e| {
        if let RunEvent::Exit = e {
            if let Some(mut c) = app.state::<Backend>().0.lock().unwrap().take() {
                drop(c.stdin.take()); // ask it to finish the write in hand
                for _ in 0..50 {
                    if let Ok(Some(_)) = c.try_wait() {
                        return;
                    }
                    std::thread::sleep(std::time::Duration::from_millis(100));
                }
                let _ = c.kill();
            }
        }
    });
}
