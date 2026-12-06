mod ayarlar;
mod indirici;
mod oauth;
mod ses;
mod youtube;

use serde::Serialize;
use tauri::Manager;

#[derive(Serialize)]
struct OrtamBilgisi {
    youtube_anahtari_var: bool,
    google_ayarli: bool,
    indirme_klasoru: String,
    env_yolu: String,
    yt_dlp_var: bool,
    ffmpeg_var: bool,
}

/// Arayüzün açılışta okuduğu genel durum (anahtarların kendisi asla dönmez).
#[tauri::command(rename_all = "snake_case")]
fn ortam_bilgisi() -> OrtamBilgisi {
    OrtamBilgisi {
        youtube_anahtari_var: ayarlar::ayar("YOUTUBE_API_KEY").is_some(),
        google_ayarli: ayarlar::ayar("GOOGLE_CLIENT_ID").is_some()
            && ayarlar::ayar("GOOGLE_CLIENT_SECRET").is_some(),
        indirme_klasoru: ayarlar::indirme_klasoru().display().to_string(),
        env_yolu: ayarlar::env_yolu().display().to_string(),
        yt_dlp_var: ayarlar::sidecar_yolu("yt-dlp").is_some(),
        ffmpeg_var: ayarlar::sidecar_yolu("ffmpeg").is_some(),
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_shell::init())
        .plugin(tauri_plugin_opener::init())
        .setup(|app| {
            ayarlar::yukle();
            // İndirme klasörü özel bir yerdeyse de yerel MP3'ler asset protokolüyle çalınabilsin
            let klasor = ayarlar::indirme_klasoru();
            let _ = std::fs::create_dir_all(&klasor);
            let _ = app.asset_protocol_scope().allow_directory(&klasor, true);
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            ortam_bilgisi,
            // YouTube Data API
            youtube::ara,
            youtube::playlist_getir,
            youtube::playlistlerim,
            youtube::profil,
            // Google OAuth
            oauth::google_giris,
            oauth::giris_durumu,
            oauth::cikis,
            // İndirme kuyruğu
            indirici::indir,
            indirici::indir_toplu,
            indirici::indirme_durum,
            indirici::indir_duraklat,
            indirici::indir_devam,
            indirici::indir_iptal,
            indirici::kuyruk_duraklat,
            indirici::kuyruk_devam,
            indirici::indirmeler_dosyalar,
            indirici::indirmeler_ac,
            indirici::indirmeler_temizle,
            indirici::dosya_yolu,
            // Ses kalitesi
            ses::indirme_ayarlari,
            ses::indirme_ayarlari_kaydet,
            ses::ses_bilgisi,
        ])
        .run(tauri::generate_context!())
        .expect("Senfoni başlatılamadı");
}
