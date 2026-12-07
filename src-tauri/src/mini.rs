//! Yüzen mini oynatıcı penceresi (alt çubuktaki düğmeden ya da tepsi menüsünden açılıp kapanır).
//! Üstte kalır; oyun / tam ekran uygulama algılanınca otomatik gizlenir.
use std::sync::Mutex;

use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager, PhysicalPosition, WebviewUrl, WebviewWindowBuilder};

const ETIKET: &str = "mini";
const GENISLIK: f64 = 320.0;
const YUKSEKLIK: f64 = 40.0;
const KENAR: f64 = 12.0; // çalışma alanının sağ ve alt kenarına uzaklık

#[derive(Clone, Serialize, Default)]
pub struct MiniDurum {
    pub caliyor: bool,
    pub baslik: String,
    pub kanal: String,
}

static DURUM: Mutex<MiniDurum> = Mutex::new(MiniDurum {
    caliyor: false,
    baslik: String::new(),
    kanal: String::new(),
});

fn durum_oku() -> MiniDurum {
    DURUM.lock().map(|d| d.clone()).unwrap_or_default()
}

/// Tepsi menüsünden: mini oynatıcıyı göster / gizle.
pub fn degistir(app: &AppHandle) {
    if let Some(w) = app.get_webview_window(ETIKET) {
        let _ = w.destroy();
        return;
    }
    let w = match WebviewWindowBuilder::new(app, ETIKET, WebviewUrl::App("mini.html".into()))
        .title("Senfoni Mini")
        .inner_size(GENISLIK, YUKSEKLIK)
        .decorations(false)
        .always_on_top(true)
        .skip_taskbar(true)
        .resizable(false)
        .shadow(true)
        .focused(false)
        .maximizable(false)
        .minimizable(false)
        // WebView2 ortamı tüm pencerelerde aynı argümanlarla kurulmalı (tauri.conf.json ile birebir aynı)
        .additional_browser_args("--disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection,HardwareMediaKeyHandling,MediaSessionService")
        .background_color(tauri::window::Color(0x14, 0x12, 0x1D, 0xFF))
        .build()
    {
        Ok(w) => w,
        Err(e) => {
            eprintln!("mini pencere açılamadı: {e}");
            return;
        }
    };
    // Sağ alt köşe: çalışma alanının sağ altı, yani görev çubuğunun (bildirim alanının) hemen üstü.
    // Sol altta Başlat / görev çubuğuyla çakışıp arkada kalıyordu; Win32 SetParent ile gömme de
    // Windows 11'de girdiyi engellediği için denenmeyecek.
    if let Ok(Some(m)) = app.primary_monitor() {
        let olcek = m.scale_factor();
        let wa = m.work_area();
        let gen_px = (GENISLIK * olcek).round() as i32;
        let boy_px = (YUKSEKLIK * olcek).round() as i32;
        let kenar_px = (KENAR * olcek).round() as i32;
        let x = wa.position.x + wa.size.width as i32 - gen_px - kenar_px;
        let y = wa.position.y + wa.size.height as i32 - boy_px - kenar_px;
        let _ = w.set_position(PhysicalPosition::new(x, y));
    }
    #[cfg(windows)]
    oyun_izle(app.clone());
    let _ = app.emit("mini-acik", true);
}

/// Oyun / tam ekran uygulama çalışırken mini oynatıcıyı gizler, bitince geri getirir.
/// Windows'un "kullanıcı bildirim durumu"nu (SHQueryUserNotificationState) 1,5 sn'de bir sorgular:
/// tam ekran (BUSY), tam ekran Direct3D oyunu ve sunum modunda mini görünmez.
#[cfg(windows)]
fn oyun_izle(app: AppHandle) {
    use windows::Win32::UI::Shell::{
        SHQueryUserNotificationState, QUNS_BUSY, QUNS_PRESENTATION_MODE, QUNS_RUNNING_D3D_FULL_SCREEN,
    };
    std::thread::spawn(move || {
        let mut gizli = false;
        loop {
            std::thread::sleep(std::time::Duration::from_millis(1500));
            let Some(w) = app.get_webview_window(ETIKET) else { break };
            let tam_ekran = unsafe { SHQueryUserNotificationState() }
                .map(|d| d == QUNS_BUSY || d == QUNS_RUNNING_D3D_FULL_SCREEN || d == QUNS_PRESENTATION_MODE)
                .unwrap_or(false);
            if tam_ekran != gizli {
                gizli = tam_ekran;
                let _ = if gizli { w.hide() } else { w.show() };
            }
        }
    });
}

/// Ana pencerenin alt çubuğundaki düğme: mini oynatıcıyı aç / kapat.
#[tauri::command(rename_all = "snake_case")]
pub fn mini_degistir(app: AppHandle) {
    // Pencere oluşturma, komutun çalıştığı iş parçacığını kilitleyebilir; ayrı iş parçacığında yap
    tauri::async_runtime::spawn_blocking(move || degistir(&app));
}

/// Arayüz açılışta düğmenin durumunu (mini açık mı) öğrenir.
#[tauri::command(rename_all = "snake_case")]
pub fn mini_acik_mi(app: AppHandle) -> bool {
    app.get_webview_window(ETIKET).is_some()
}

/// Arayüz çalma durumu bildirince mini pencereye iletir.
pub fn durum_gonder(app: &AppHandle, caliyor: bool, baslik: &str, kanal: &str) {
    let d = MiniDurum {
        caliyor,
        baslik: baslik.to_string(),
        kanal: kanal.to_string(),
    };
    if let Ok(mut g) = DURUM.lock() {
        *g = d.clone();
    }
    if app.get_webview_window(ETIKET).is_some() {
        let _ = app.emit_to(ETIKET, "mini-durum", d);
    }
}

/// Mini pencere ilk açıldığında son durumu alır.
#[tauri::command(rename_all = "snake_case")]
pub fn mini_durum_al() -> MiniDurum {
    durum_oku()
}

/// Mini pencere düğmeleri: "onceki" | "oynat-duraklat" | "sonraki".
#[tauri::command(rename_all = "snake_case")]
pub fn mini_komut(app: AppHandle, komut: String) {
    match komut.as_str() {
        "onceki" | "oynat-duraklat" | "sonraki" => {
            let _ = app.emit("tepsi-komut", komut);
        }
        _ => {}
    }
}
