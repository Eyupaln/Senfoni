mod ayarlar;
mod gorev_cubugu;
mod guncelleme;
mod indirici;
mod mini;
mod oauth;
mod ses;
mod youtube;

use serde::Serialize;
use std::time::Duration;
use tauri::menu::{Menu, MenuItem, PredefinedMenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Emitter, Manager, State, WindowEvent};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use souvlaki::{MediaControlEvent, MediaControls, MediaMetadata, MediaPlayback, PlatformConfig};

/// Tepsi menüsündeki "Oynat / Duraklat" öğesi; arayüz durumu bildirdikçe yazısı değişir.
struct TepsiOgeleri {
    oynat: MenuItem<tauri::Wry>,
}

/// Windows medya paneli (SMTC) oturumu; ana süreçten yayınlanır (WebView'ın Media Session'ı kapalı).
struct MedyaDurumu {
    kontroller: Mutex<Option<MediaControls>>,
    caliyor: Arc<AtomicBool>,
    son_meta: Mutex<(String, String, String)>,
}

// MediaControls içindeki ham HWND/COM işaretçileri yüzünden otomatik Send/Sync değil; erişim Mutex ile
// serileştiriliyor.
unsafe impl Send for MedyaDurumu {}
unsafe impl Sync for MedyaDurumu {}

const TEPSI_KIMLIGI: &str = "senfoni";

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

/// Ana pencereyi gösterip öne getirir (açılış videosu sürerken dokunmaz).
fn pencereyi_goster(app: &AppHandle) {
    if app.get_webview_window("splashscreen").is_some() {
        return;
    }
    if let Some(ana) = app.get_webview_window("main") {
        let _ = ana.show();
        let _ = ana.unminimize();
        let _ = ana.set_focus();
    }
}

/// Uygulamayı tamamen kapatır: önce inen indirme durdurulur (yt-dlp süreci arkada kalmasın).
fn tamamen_cik(app: AppHandle) {
    tauri::async_runtime::spawn(async move {
        let _ = tokio::time::timeout(Duration::from_secs(3), indirici::kuyruk_duraklat()).await;
        app.exit(0);
    });
}

/// Arayüz çalma durumunu bildirir: tepsi menüsündeki yazı ve simgenin ipucu güncellenir.
#[tauri::command(rename_all = "snake_case")]
fn tepsi_durum(
    app: AppHandle,
    tepsi: State<TepsiOgeleri>,
    medya: State<MedyaDurumu>,
    caliyor: bool,
    baslik: String,
    kanal: String,
    kapak: String,
) {
    let _ = tepsi.oynat.set_text(if caliyor { "Duraklat" } else { "Oynat" });
    let baslik: String = baslik.trim().chars().take(100).collect(); // Windows ipucu sınırı ~127 karakter
    let ipucu = if baslik.is_empty() { "Senfoni".to_string() } else { format!("Senfoni - {baslik}") };
    if let Some(t) = app.tray_by_id(TEPSI_KIMLIGI) {
        let _ = t.set_tooltip(Some(ipucu));
    }

    gorev_cubugu::guncelle(caliyor);
    mini::durum_gonder(&app, caliyor, &baslik, &kanal);

    medya.caliyor.store(caliyor, Ordering::SeqCst);
    let kanal = kanal.trim().to_string();
    let kapak = kapak.trim().to_string();
    if let Ok(mut kilit) = medya.kontroller.lock() {
        if let Some(k) = kilit.as_mut() {
            if let Ok(mut son) = medya.son_meta.lock() {
                let yeni = (baslik.clone(), kanal.clone(), kapak.clone());
                if *son != yeni {
                    let _ = k.set_metadata(MediaMetadata {
                        title: Some(&baslik),
                        artist: Some(&kanal),
                        cover_url: if kapak.starts_with("http") { Some(&kapak) } else { None },
                        ..Default::default()
                    });
                    *son = yeni;
                }
            }
            let durum = if baslik.is_empty() {
                MediaPlayback::Stopped
            } else if caliyor {
                MediaPlayback::Playing { progress: None }
            } else {
                MediaPlayback::Paused { progress: None }
            };
            let _ = k.set_playback(durum);
        }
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

/// Windows'ta medya paneli (SMTC) ve görev çubuğu uygulamayı bu kimlikle tanır; kimlik, kurulumun
/// Başlat Menüsü kısayolundaki AppUserModelID ile (tauri.conf.json `identifier`) aynı olmalı.
#[cfg(windows)]
fn uygulama_kimligi_ata() {
    let kimlik: Vec<u16> = "com.senfoni.app".encode_utf16().chain(Some(0)).collect();
    unsafe {
        windows_sys::Win32::UI::Shell::SetCurrentProcessExplicitAppUserModelID(kimlik.as_ptr());
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    #[cfg(windows)]
    uygulama_kimligi_ata();
    tauri::Builder::default()
        // Tek kopya: uygulama açıkken yeniden başlatılırsa (ör. masaüstü kısayolu) ikinci
        // kopya açılmaz, açık olan pencere öne getirilir. İki kopya aynı WebView2 verisini
        // paylaşınca ikincisi giriş durumunu okuyamıyordu.
        // Bu eklenti ilk sırada kayıtlı olmalı.
        // Pencere tepsideyse (gizliyse) yeniden başlatma onu da geri getirir.
        .plugin(tauri_plugin_single_instance::init(|app, _argv, _cwd| {
            pencereyi_goster(app);
        }))
        .plugin(tauri_plugin_shell::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .setup(|app| {
            ayarlar::yukle();
            // İndirme klasörü özel bir yerdeyse de yerel MP3'ler asset protokolüyle çalınabilsin
            let klasor = ayarlar::indirme_klasoru();
            let _ = std::fs::create_dir_all(&klasor);
            let _ = app.asset_protocol_scope().allow_directory(&klasor, true);
            // Medya paneli (SMTC) ve klavye medya tuşları: ana süreçten souvlaki ile; başarısızsa sessizce geçilir
            let caliyor = Arc::new(AtomicBool::new(false));
            let mut kontroller: Option<MediaControls> = None;
            #[cfg(windows)]
            if let Some(ana) = app.get_webview_window("main") {
                if let Ok(hwnd) = ana.hwnd() {
                    if let Ok(mut k) = MediaControls::new(PlatformConfig {
                        dbus_name: "com.senfoni.app",
                        display_name: "Senfoni",
                        hwnd: Some(hwnd.0 as *mut std::ffi::c_void),
                    }) {
                        let tutamac = app.handle().clone();
                        let durum = caliyor.clone();
                        let bagli = k.attach(move |olay| match olay {
                            MediaControlEvent::Play => {
                                if !durum.load(Ordering::SeqCst) {
                                    let _ = tutamac.emit("tepsi-komut", "oynat-duraklat");
                                }
                            }
                            MediaControlEvent::Pause => {
                                if durum.load(Ordering::SeqCst) {
                                    let _ = tutamac.emit("tepsi-komut", "oynat-duraklat");
                                }
                            }
                            MediaControlEvent::Toggle => {
                                let _ = tutamac.emit("tepsi-komut", "oynat-duraklat");
                            }
                            MediaControlEvent::Next => {
                                let _ = tutamac.emit("tepsi-komut", "sonraki");
                            }
                            MediaControlEvent::Previous => {
                                let _ = tutamac.emit("tepsi-komut", "onceki");
                            }
                            _ => {}
                        });
                        if bagli.is_ok() {
                            kontroller = Some(k);
                        }
                    }
                }
            }
            app.manage(MedyaDurumu {
                kontroller: Mutex::new(kontroller),
                caliyor,
                son_meta: Mutex::new((String::new(), String::new(), String::new())),
            });
            // Sistem tepsisi: pencere kapatılınca müzik çalmaya devam eder, buradan yönetilir
            let goster = MenuItem::with_id(app, "goster", "Uygulamayı Göster", true, None::<&str>)?;
            let oynat = MenuItem::with_id(app, "oynat", "Oynat", true, None::<&str>)?;
            let sonraki = MenuItem::with_id(app, "sonraki", "Sonraki Şarkı", true, None::<&str>)?;
            let mini_ogesi = MenuItem::with_id(app, "mini", "Mini Oynatıcıyı Göster / Gizle", true, None::<&str>)?;
            let guncelle = MenuItem::with_id(app, "guncelle", "Güncellemeleri Denetle", true, None::<&str>)?;
            let cikis = MenuItem::with_id(app, "cikis", "Tamamen Çıkış Yap", true, None::<&str>)?;
            let ayrac = PredefinedMenuItem::separator(app)?;
            let menu = Menu::with_items(app, &[&goster, &oynat, &sonraki, &mini_ogesi, &guncelle, &ayrac, &cikis])?;
            let mut tepsi = TrayIconBuilder::with_id(TEPSI_KIMLIGI)
                .tooltip("Senfoni")
                .menu(&menu)
                .show_menu_on_left_click(false)
                .on_menu_event(|app, olay| match olay.id().as_ref() {
                    "goster" => pencereyi_goster(app),
                    "oynat" => {
                        let _ = app.emit("tepsi-komut", "oynat-duraklat");
                    }
                    "sonraki" => {
                        let _ = app.emit("tepsi-komut", "sonraki");
                    }
                    "mini" => {
                        // Pencere oluşturma menü olayı iş parçacığından (ana iş parçacığı) kilitlenebilir
                        let a = app.clone();
                        tauri::async_runtime::spawn_blocking(move || mini::degistir(&a));
                    }
                    "guncelle" => {
                        pencereyi_goster(app);
                        let _ = app.emit("guncelleme-denetle", ());
                    }
                    "cikis" => tamamen_cik(app.clone()),
                    _ => {}
                })
                .on_tray_icon_event(|tepsi, olay| {
                    if let TrayIconEvent::Click { button: MouseButton::Left, button_state: MouseButtonState::Up, .. } = olay {
                        pencereyi_goster(tepsi.app_handle());
                    }
                });
            if let Some(simge) = app.default_window_icon() {
                tepsi = tepsi.icon(simge.clone());
            }
            tepsi.build(app)?;
            gorev_cubugu::kur(app.handle());
            app.manage(TepsiOgeleri { oynat });
            // Açılış sayfası hiç yüklenemezse bile ana pencere gizli kalmasın
            let tutamac = app.handle().clone();
            tauri::async_runtime::spawn(async move {
                tokio::time::sleep(std::time::Duration::from_secs(8)).await;
                let t = tutamac.clone();
                let _ = tutamac.run_on_main_thread(move || acilisi_bitir(&t));
            });
            Ok(())
        })
        .on_window_event(|pencere, olay| {
            // Mini oynatıcı kapanınca (✕, tepsi, düğme) ana penceredeki düğme söner
            if pencere.label() == "mini" {
                if let WindowEvent::Destroyed = olay {
                    let _ = pencere.app_handle().emit("mini-acik", false);
                }
            }
            // Ana pencerenin X'i uygulamayı kapatmaz, tepsiye indirir (müzik ve indirmeler sürer)
            if pencere.label() == "main" {
                if let WindowEvent::CloseRequested { api, .. } = olay {
                    api.prevent_close();
                    let _ = pencere.hide();
                    let _ = pencere.app_handle().emit("tepsiye-indi", ());
                }
            }
        })
        .invoke_handler(tauri::generate_handler![
            ortam_bilgisi,
            close_splashscreen,
            tepsi_durum,
            mini::mini_komut,
            mini::mini_degistir,
            mini::mini_acik_mi,
            mini::mini_durum_al,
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
            indirici::delete_downloaded_file,
            guncelleme::guncelleme_denetle,
            guncelleme::guncelleme_kur,
            // Ses kalitesi
            ses::indirme_ayarlari,
            ses::indirme_ayarlari_kaydet,
            ses::ses_bilgisi,
        ])
        .run(tauri::generate_context!())
        .expect("Senfoni başlatılamadı");
}
