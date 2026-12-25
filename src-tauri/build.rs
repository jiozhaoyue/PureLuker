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
            ]),
        ),
    )
    .expect("failed to run tauri build");
}
