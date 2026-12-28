use crate::shell_server::UnifiedShellState;
use std::sync::atomic::Ordering;
use tauri::menu::{Menu, MenuItem, PredefinedMenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Manager, WindowEvent};

pub fn setup_tray(app: &AppHandle) -> Result<(), String> {
    let show_item = MenuItem::with_id(app, "pl_tray_show", "显示 / 隐藏窗口 (Show / Hide)", true, None::<&str>)
        .map_err(|e| e.to_string())?;
    let open_browser = MenuItem::with_id(app, "pl_tray_browser", "在浏览器打开本地地址 (Open in Browser)", true, None::<&str>)
        .map_err(|e| e.to_string())?;
    let reload_item = MenuItem::with_id(app, "pl_tray_reload", "重新加载页面 (Reload)", true, None::<&str>)
        .map_err(|e| e.to_string())?;
    let sep = PredefinedMenuItem::separator(app).map_err(|e| e.to_string())?;
    let quit_item = MenuItem::with_id(app, "pl_tray_quit", "退出 (Quit)", true, None::<&str>)
        .map_err(|e| e.to_string())?;

    let menu = Menu::with_items(app, &[&show_item, &open_browser, &reload_item, &sep, &quit_item])
        .map_err(|e| e.to_string())?;

    let mut builder = TrayIconBuilder::with_id("pureluker-tray")
        .menu(&menu)
        .tooltip(&app.package_info().name)
        .show_menu_on_left_click(false)
        .on_menu_event(|app, event| match event.id.as_ref() {
            "pl_tray_show" => toggle_main_window(app),
            "pl_tray_browser" => {
                let url = app
                    .state::<UnifiedShellState>()
                    .status
                    .lock()
                    .ok()
                    .map(|s| s.local_url.clone())
                    .unwrap_or_default();
                if !url.is_empty() {
                    let _ = open::that(url);
                }
            }
            "pl_tray_reload" => {
                if let Some(win) = app.get_webview_window("main") {
                    let _ = win.eval("window.location.reload()");
                }
            }
            "pl_tray_quit" => {
                let st = app.state::<UnifiedShellState>();
                st.quitting.store(true, Ordering::SeqCst);
                st.stop_server();
                app.exit(0);
            }
            _ => {}
        })
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = event
            {
                show_main_window(tray.app_handle());
            }
        });

    if let Some(icon) = app.default_window_icon().cloned() {
        builder = builder.icon(icon);
    }

    builder.build(app).map_err(|e| e.to_string())?;
    Ok(())
}

pub fn handle_window_event(window: &tauri::Window, event: &WindowEvent) {
    if let WindowEvent::CloseRequested { api, .. } = event {
        if window.label() != "main" {
            return;
        }
        let app = window.app_handle();
        let st = app.state::<UnifiedShellState>();
        if st.quitting.load(Ordering::SeqCst) {
            st.stop_server();
            return;
        }
        let close_to_tray = st.config.lock().map(|c| c.close_to_tray).unwrap_or(false);
        if close_to_tray {
            api.prevent_close();
            let _ = window.hide();
        } else {
            st.quitting.store(true, Ordering::SeqCst);
            st.stop_server();
        }
    }
}

fn show_main_window(app: &AppHandle) {
    if let Some(win) = app.get_webview_window("main") {
        let _ = win.unminimize();
        let _ = win.show();
        let _ = win.set_focus();
    }
}

fn toggle_main_window(app: &AppHandle) {
    if let Some(win) = app.get_webview_window("main") {
        if win.is_visible().unwrap_or(true) {
            let _ = win.hide();
        } else {
            let _ = win.unminimize();
            let _ = win.show();
            let _ = win.set_focus();
        }
    }
}
