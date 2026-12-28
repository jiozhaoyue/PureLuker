fn main() {
    tauri_build::try_build(
        tauri_build::Attributes::new().app_manifest(
            tauri_build::AppManifest::new().commands(&[
                "pureluker_http_forward",
                "pureluker_sse_forward",
                "host_wv_open",
                "host_wv_show",
                "host_wv_hide",
                "host_wv_close",
                "host_wv_inject_script",
                "host_wv_post_message",
                "host_wv_emit_host",
                "desktop_shell_get_state",
                "desktop_shell_update_config",
                "desktop_shell_restart_server",
                "desktop_shell_open_external",
                "desktop_shell_get_lan_ips",
            ]),
        ),
    )
    .expect("failed to run tauri build");
}
