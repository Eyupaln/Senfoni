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

/// Açılış penceresini kapatıp gizli hazırlanan ana pencereyi gösterir. Birden çok kez
/// çağrılması (video bitişi + yedek zamanlayıcılar) zararsızdır.
#[tauri::command(rename_all = "snake_case")]
fn close_splashscreen(app: tauri::AppHandle) {
    acilisi_bitir(&app);
}

fn acilisi_bitir(app: &tauri::AppHandle) {
    if let Some(ana) = app.get_webview_window("main") {
        if !ana.is_visible().unwrap_or(false) {
            let _ = ana.show();
            let _ = ana.unminimize();
            let _ = ana.set_focus();
        }
    }
    if let Some(acilis) = app.get_webview_window("splashscreen") {
        let _ = acilis.close();
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        // Tek kopya: uygulama açıkken yeniden başlatılırsa (ör. masaüstü kısayolu) ikinci
        // kopya açılmaz, açık olan pencere öne getirilir. İki kopya aynı WebView2 verisini
        // paylaşınca ikincisi giriş durumunu okuyamıyordu.
        // Bu eklenti ilk sırada kayıtlı olmalı.
        .plugin(tauri_plugin_single_instance::init(|app, _argv, _cwd| {
            if let Some(ana) = app.get_webview_window("main") {
                if ana.is_visible().unwrap_or(false) {
                    let _ = ana.unminimize();
                    let _ = ana.set_focus();
                }
            }
        }))
        .plugin(tauri_plugin_shell::init())
        .plugin(tauri_plugin_opener::init())
        .setup(|app| {
            ayarlar::yukle();
            // İndirme klasörü özel bir yerdeyse de yerel MP3'ler asset protokolüyle çalınabilsin
            let klasor = ayarlar::indirme_klasoru();
            let _ = std::fs::create_dir_all(&klasor);
            let _ = app.asset_protocol_scope().allow_directory(&klasor, true);
            // Açılış sayfası hiç yüklenemezse bile ana pencere gizli kalmasın
            let tutamac = app.handle().clone();
            tauri::async_runtime::spawn(async move {
                tokio::time::sleep(std::time::Duration::from_secs(8)).await;
                let t = tutamac.clone();
                let _ = tutamac.run_on_main_thread(move || acilisi_bitir(&t));
            });
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            ortam_bilgisi,
            close_splashscreen,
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
