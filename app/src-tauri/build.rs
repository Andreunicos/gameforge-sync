fn main() {
    // Lista explícita dos comandos do app: só os liberados nas capabilities podem ser chamados
    // (a tela vem do site gameforge-sync.web.app, então nada fica liberado por padrão).
    tauri_build::try_build(
        tauri_build::Attributes::new()
            .app_manifest(tauri_build::AppManifest::new().commands(&["google_login", "open_with", "room_dir", "download_asset", "write_build_file", "reveal_build", "rojo_start", "rojo_stop", "rojo_info", "rojo_install", "unreal_engines", "unreal_open", "unreal_server_start", "unreal_server_stop", "unreal_status", "unreal_prepare", "vpn_addrs","git_content", "close_guard", "app_close", "godot_info", "godot_import", "godot_run", "godot_stop", "godot_status", "godot_export_web", "godot_export_exe", "godot_serve", "godot_capture", "godot_install", "godot_install_cancel", "godot_embed_start", "godot_embed_rect", "godot_embed_stop"])),
    )
    .expect("failed to run tauri-build");
}
