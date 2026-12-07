// Komutlar yalnizca Kotlin tarafinda calisir (Rust uygulamasi run_mobile_plugin ile cagirir);
// JS'e acilan komut yok. register_listener/remove_listener Tauri'nin dinleyici altyapisi icin gerekli.
const COMMANDS: &[&str] = &["register_listener", "remove_listener"];

fn main() {
    tauri_plugin::Builder::new(COMMANDS)
        .android_path("android")
        .build();
}
