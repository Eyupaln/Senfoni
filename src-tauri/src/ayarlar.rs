//! Ortak ayarlar: .env yükleme, klasörler, paylaşılan HTTP istemcisi, sidecar yolları.
//!
//! Anahtarlar (YOUTUBE_API_KEY, GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET) kaynak koda
//! yazılmaz; çalışma anında şu sırayla aranan .env dosyasından okunur:
//!   1. exe'nin yanındaki .env
//!   2. %APPDATA%\Senfoni\.env   (yoksa boş bir şablon oluşturulur)
//! Ortam değişkenleri .env'deki değerlerden önceliklidir.

use once_cell::sync::Lazy;
use std::collections::HashMap;
use std::path::PathBuf;

/// .env ilk kullanımda yüklenir: bir komut setup'tan önce çalışsa bile ayarlar boş kalmaz.
static ENV: Lazy<HashMap<String, String>> = Lazy::new(|| {
    let mut harita = HashMap::new();
    if let Ok(iter) = dotenvy::from_path_iter(env_yolu()) {
        for (k, v) in iter.flatten() {
            harita.insert(k, v);
        }
    }
    harita
});

const ENV_SABLON: &str = "# Senfoni ayarları\n\
# YouTube Data API anahtarı (arama ve herkese açık playlistler için)\n\
YOUTUBE_API_KEY=\n\
# Google ile giriş (opsiyonel)\n\
GOOGLE_CLIENT_ID=\n\
GOOGLE_CLIENT_SECRET=\n\
# İndirme klasörü (boşsa Müzik\\Senfoni)\n\
INDIRME_KLASORU=\n";

/// Uygulama ayarlarının ve token dosyasının tutulduğu klasör: %APPDATA%\Senfoni
pub fn veri_klasoru() -> PathBuf {
    let k = dirs::config_dir()
        .unwrap_or_else(|| dirs::home_dir().unwrap_or_else(|| PathBuf::from(".")))
        .join("Senfoni");
    let _ = std::fs::create_dir_all(&k);
    k
}

fn exe_klasoru() -> Option<PathBuf> {
    std::env::current_exe().ok()?.parent().map(|p| p.to_path_buf())
}

/// Kullanılan .env dosyasının yolu (bulunamazsa AppData'daki şablon).
pub fn env_yolu() -> PathBuf {
    if let Some(yan) = exe_klasoru().map(|k| k.join(".env")) {
        if yan.exists() {
            return yan;
        }
    }
    let appdata = veri_klasoru().join(".env");
    if !appdata.exists() {
        let _ = std::fs::write(&appdata, ENV_SABLON);
    }
    appdata
}

/// .env dosyasını hafızaya yükler. Uygulama açılırken bir kez çağrılır.
pub fn yukle() {
    Lazy::force(&ENV);
}

/// Bir ayarı döndürür; boş değerler yok sayılır.
pub fn ayar(anahtar: &str) -> Option<String> {
    if let Ok(v) = std::env::var(anahtar) {
        if !v.trim().is_empty() {
            return Some(v.trim().to_string());
        }
    }
    ENV.get(anahtar)
        .map(|v| v.trim().to_string())
        .filter(|v| !v.is_empty())
}

/// İndirilen MP3'lerin kaydedildiği klasör: INDIRME_KLASORU ya da Müzik\Senfoni
pub fn indirme_klasoru() -> PathBuf {
    if let Some(ozel) = ayar("INDIRME_KLASORU") {
        return PathBuf::from(ozel);
    }
    dirs::audio_dir()
        .unwrap_or_else(|| dirs::home_dir().unwrap_or_else(|| PathBuf::from(".")).join("Music"))
        .join("Senfoni")
}

/// Tüm modüllerin paylaştığı HTTP istemcisi (bağlantılar açık kalır, istekler hızlanır).
pub fn http() -> &'static reqwest::Client {
    static ISTEMCI: Lazy<reqwest::Client> = Lazy::new(|| {
        reqwest::Client::builder()
            .timeout(std::time::Duration::from_secs(15))
            .pool_max_idle_per_host(10)
            .gzip(true)
            .user_agent("Senfoni/0.1 (gzip)")
            .build()
            .expect("HTTP istemcisi kurulamadı")
    });
    &ISTEMCI
}

/// Sidecar programın (yt-dlp, ffmpeg) tam yolu.
///
/// Tauri, `externalBin` dosyalarını hem `tauri dev` hem de kurulu uygulamada exe'nin
/// yanına uzantısız hedef üçlüsü olmadan kopyalar (ör. `yt-dlp.exe`). Bulunamazsa
/// geliştirme klasöründeki `binaries/<ad>-x86_64-pc-windows-msvc.exe`, en son PATH denenir.
pub fn sidecar_yolu(ad: &str) -> Option<PathBuf> {
    let dosya = format!("{ad}.exe");
    if let Some(k) = exe_klasoru() {
        let p = k.join(&dosya);
        if p.exists() {
            return Some(p);
        }
    }
    let gelistirme = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("binaries")
        .join(format!("{ad}-x86_64-pc-windows-msvc.exe"));
    if gelistirme.exists() {
        return Some(gelistirme);
    }
    std::env::var_os("PATH").and_then(|yollar| {
        std::env::split_paths(&yollar)
            .map(|k| k.join(&dosya))
            .find(|p| p.exists())
    })
}
