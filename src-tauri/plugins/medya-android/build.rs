const COMMANDS: &[&str] = &["medya_guncelle", "medya_durdur", "register_listener", "remove_listener", "medya_tani"];

fn main() {
    tauri_plugin::Builder::new(COMMANDS)
        .android_path("android")
        .build();
}
