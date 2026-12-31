use tauri::{AppHandle, Emitter, Manager};

#[cfg(target_os = "macos")]
fn reveal(app: &AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.unminimize();
        let _ = window.show();
        let _ = window.set_focus();
    }
}

#[cfg(target_os = "macos")]
pub fn setup(app: &tauri::App) -> tauri::Result<()> {
    app.handle()
        .plugin(tauri_plugin_global_shortcut::Builder::new().build())?;
    let menu = tauri::menu::MenuBuilder::new(app)
        .text("show", "打开 Botyard")
        .text("new", "新建会话")
        .text("mini", "迷你对话")
        .separator()
        .text("tasks", "查看任务")
        .text("stop", "停止当前会话…")
        .build()?;
    tauri::tray::TrayIconBuilder::with_id("tasks")
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_menu_event(|app, event| {
            reveal(app);
            let _ = app.emit_to("main", "menu-action", event.id().as_ref());
        })
        .title("BY")
        .tooltip("Botyard · 空闲")
        .on_tray_icon_event(|tray, event| {
            if matches!(
                event,
                tauri::tray::TrayIconEvent::Click {
                    button_state: tauri::tray::MouseButtonState::Up,
                    ..
                }
            ) {
                reveal(tray.app_handle());
            }
        })
        .build(app)?;
    Ok(())
}

#[tauri::command]
pub fn menu_status(app: AppHandle, running: u32, queued: u32, waiting: u32) -> Result<(), String> {
    #[cfg(target_os = "macos")]
    if let Some(icon) = app.tray_by_id("tasks") {
        if let Some(window) = app.get_webview_window("main") {
            let _ = window.set_badge_count(if waiting > 0 {
                Some(waiting as i64)
            } else {
                None
            });
        }
        let mut title = String::from("BY");
        if running > 0 {
            title.push_str(&format!(" ▶{running}"));
        }
        if queued > 0 {
            title.push_str(&format!(" ◷{queued}"));
        }
        if waiting > 0 {
            title.push_str(&format!(" !{waiting}"));
        }
        icon.set_title(Some(title)).map_err(|e| e.to_string())?;
        icon.set_tooltip(Some(format!(
            "Botyard · {running} 正在运行 · {queued} 排队 · {waiting} 待确认"
        )))
        .map_err(|e| e.to_string())?;
    }
    Ok(())
}

#[tauri::command]
pub fn wake_binding(app: AppHandle, key: String) -> Result<(), String> {
    #[cfg(target_os = "macos")]
    {
        use tauri_plugin_global_shortcut::{GlobalShortcutExt, ShortcutState};
        static ACTIVE: std::sync::Mutex<String> = std::sync::Mutex::new(String::new());
        let mut old = ACTIVE.lock().map_err(|e| e.to_string())?;
        if *old == key {
            return Ok(());
        }
        let shortcuts = app.global_shortcut();
        if !key.is_empty() {
            if key.len() != 1 || !key.as_bytes()[0].is_ascii_uppercase() {
                return Err("请选择 A 至 Z".into());
            }
            let binding = format!("Command+Shift+{key}");
            shortcuts
                .on_shortcut(binding.as_str(), |app, _, event| {
                    if event.state() == ShortcutState::Pressed {
                        let _ = app.emit_to("main", "menu-action", "wake");
                    }
                })
                .map_err(|_| "组合键不可用，请尝试其他字母".to_owned())?;
        }
        if !old.is_empty() {
            let binding = format!("Command+Shift+{old}");
            if let Err(e) = shortcuts.unregister(binding.as_str()) {
                if !key.is_empty() {
                    let _ = shortcuts.unregister(format!("Command+Shift+{key}").as_str());
                }
                return Err(e.to_string());
            }
        }
        *old = key;
    }
    Ok(())
}

const MAX_COMPANION_WINDOWS: usize = 8;

#[tauri::command]
pub async fn open_companion(app: AppHandle, mini: bool) -> Result<(), String> {
    let open_count = app
        .webview_windows()
        .keys()
        .filter(|label| label.starts_with("companion-"))
        .count();
    if open_count >= MAX_COMPANION_WINDOWS {
        return Err("已达到伴侣窗口数量上限，请先关闭部分窗口".into());
    }
    let id = format!(
        "companion-{}",
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap_or_default()
            .as_nanos()
    );
    tauri::WebviewWindowBuilder::new(
        &app,
        id,
        tauri::WebviewUrl::App("index.html?companion=1".into()),
    )
    .title(if mini {
        "Botyard · 迷你对话"
    } else {
        "Botyard · 会话窗口"
    })
    .inner_size(
        if mini { 520. } else { 900. },
        if mini { 380. } else { 720. },
    )
    .always_on_top(mini)
    .center()
    .build()
    .map_err(|e| e.to_string())?;
    Ok(())
}
#[tauri::command]
pub fn show_main(app: AppHandle) -> Result<(), String> {
    let window = app.get_webview_window("main").ok_or("主窗口未启动")?;
    window.show().map_err(|e| e.to_string())?;
    let _ = window.unminimize();
    window.set_focus().map_err(|e| e.to_string())
}
#[tauri::command]
pub fn hide_main(app: AppHandle) -> Result<(), String> {
    let window = app.get_webview_window("main").ok_or("主窗口未启动")?;
    window.hide().map_err(|e| e.to_string())
}
