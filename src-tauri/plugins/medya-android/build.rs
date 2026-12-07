const COMMANDS: &[&str] = &["medya_guncelle", "medya_durdur"];

fn main() {
    tauri_plugin::Builder::new(COMMANDS)
        .android_path("android")
        .build();
}
