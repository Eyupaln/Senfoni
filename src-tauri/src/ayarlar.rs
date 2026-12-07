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
use std::sync::RwLock;

/// .env ilk kullanımda yüklenir: bir komut setup'tan önce çalışsa bile ayarlar boş kalmaz.
/// Çalışma anında `ayar_kaydet` ile güncellenebilir.
static ENV: Lazy<RwLock<HashMap<String, String>>> = Lazy::new(|| {
    let mut harita = HashMap::new();
    if let Ok(iter) = dotenvy::from_path_iter(env_yolu()) {
        for (k, v) in iter.flatten() {
            harita.insert(k, v);
        }
    }
    // Özel Android derlemesi: .env'de anahtar yoksa derleme anında gömülen (karıştırılmış) anahtarı kullan
    #[cfg(target_os = "android")]
    for (ad, deger) in gomulu_anahtarlar() {
        if harita.get(&ad).map_or(true, |v| v.trim().is_empty()) {
            harita.insert(ad, deger);
        }
    }
    RwLock::new(harita)
});

#[cfg(target_os = "android")]
mod gomulu {
    include!(concat!(env!("OUT_DIR"), "/gomulu.rs"));
}

/// Derleme anında gömülen anahtarları (YOUTUBE_API_KEY, GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET) çözer.
/// Gömülmemişse boş döner.
#[cfg(target_os = "android")]
fn gomulu_anahtarlar() -> Vec<(String, String)> {
    if gomulu::VERI.is_empty() {
        return Vec::new();
    }
    // VERI ters yazıldı: yeniden çevirip PED ile aynı hizaya getir
    let cozuk: Vec<u8> = gomulu::VERI.iter().rev().zip(gomulu::PED.iter()).map(|(a, b)| a ^ b).collect();
    String::from_utf8(cozuk)
        .unwrap_or_default()
        .lines()
        .filter_map(|l| l.split_once('='))
        .filter(|(_, v)| !v.trim().is_empty())
        .map(|(k, v)| (k.to_string(), v.to_string()))
        .collect()
}

const ENV_SABLON: &str = "# Senfoni ayarları\n\
# YouTube Data API anahtarı (arama ve herkese açık playlistler için)\n\
YOUTUBE_API_KEY=\n\
# Google ile giriş (opsiyonel)\n\
GOOGLE_CLIENT_ID=\n\
GOOGLE_CLIENT_SECRET=\n\
# İndirme klasörü (boşsa Müzik\\Senfoni)\n\
INDIRME_KLASORU=\n";

/// Mobilde uygulamanın özel veri klasörü (Tauri path çözümleyicisinden, setup'ta atanır). `dirs` Android'de
/// HOME/XDG bulamayıp None döndüğü için masaüstü yolları orada kullanılamaz.
#[cfg(mobile)]
static MOBIL_VERI: once_cell::sync::OnceCell<PathBuf> = once_cell::sync::OnceCell::new();

/// Mobilde veri klasörünü ata; `yukle()`'den ve .env okunmadan önce çağrılmalı.
#[cfg(mobile)]
pub fn veri_klasoru_ata(yol: PathBuf) {
    let _ = std::fs::create_dir_all(&yol);
    let _ = MOBIL_VERI.set(yol);
}

/// Uygulama ayarlarının ve token dosyasının tutulduğu klasör: masaüstünde %APPDATA%\Senfoni,
/// mobilde uygulamanın app_data_dir'i.
pub fn veri_klasoru() -> PathBuf {
    #[cfg(mobile)]
    let k = MOBIL_VERI.get().cloned().unwrap_or_else(|| PathBuf::from("."));
    #[cfg(not(mobile))]
    let k = dirs::config_dir()
        .unwrap_or_else(|| dirs::home_dir().unwrap_or_else(|| PathBuf::from(".")))
        .join("Senfoni");
    let _ = std::fs::create_dir_all(&k);
    k
}

#[cfg(not(mobile))]
fn exe_klasoru() -> Option<PathBuf> {
    std::env::current_exe().ok()?.parent().map(|p| p.to_path_buf())
}

/// Kullanılan .env dosyasının yolu (bulunamazsa AppData'daki şablon).
pub fn env_yolu() -> PathBuf {
    #[cfg(not(mobile))]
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
    ENV.read()
        .ok()?
        .get(anahtar)
        .map(|v| v.trim().to_string())
        .filter(|v| !v.is_empty())
}

/// Uygulama içinden girilebilen anahtarlar (beyaz liste).
const IZINLI_ANAHTARLAR: [&str; 4] = [
    "YOUTUBE_API_KEY",
    "GOOGLE_CLIENT_ID",
    "GOOGLE_CLIENT_SECRET",
    "INDIRME_KLASORU",
];

/// Hangi anahtarların tanımlı olduğunu döndürür (değerler asla dönmez).
#[tauri::command]
pub fn ayar_durumu() -> HashMap<String, bool> {
    IZINLI_ANAHTARLAR
        .iter()
        .map(|a| (a.to_string(), ayar(a).is_some()))
        .collect()
}

/// Beyaz listedeki bir anahtarı .env dosyasına yazar (mevcut satır güncellenir, diğerleri korunur)
/// ve bellekteki ayarları günceller.
#[tauri::command]
pub fn ayar_kaydet(anahtar: String, deger: String) -> Result<(), String> {
    if !IZINLI_ANAHTARLAR.contains(&anahtar.as_str()) {
        return Err("Bilinmeyen ayar adı.".into());
    }
    let deger = deger.trim().to_string();
    if deger.contains(['\n', '\r']) {
        return Err("Değer tek satır olmalı.".into());
    }
    let yol = env_yolu();
    let mevcut = std::fs::read_to_string(&yol).unwrap_or_default();
    let yeni_satir = format!("{anahtar}={deger}");
    let mut bulundu = false;
    let mut satirlar: Vec<String> = mevcut
        .lines()
        .map(|l| {
            let ad = l.split('=').next().unwrap_or("").trim();
            if !l.trim_start().starts_with('#') && ad == anahtar {
                bulundu = true;
                yeni_satir.clone()
            } else {
                l.to_string()
            }
        })
        .collect();
    if !bulundu {
        satirlar.push(yeni_satir);
    }
    std::fs::write(&yol, satirlar.join("\n") + "\n")
        .map_err(|e| format!("Ayar dosyası yazılamadı: {e}"))?;
    if let Ok(mut harita) = ENV.write() {
        harita.insert(anahtar, deger);
    }
    Ok(())
}

/// İndirilen MP3'lerin kaydedildiği klasör: INDIRME_KLASORU ya da Müzik\Senfoni
pub fn indirme_klasoru() -> PathBuf {
    if let Some(ozel) = ayar("INDIRME_KLASORU") {
        return PathBuf::from(ozel);
    }
    #[cfg(mobile)]
    return veri_klasoru().join("Muzik");
    #[cfg(not(mobile))]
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
#[cfg(not(mobile))]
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

/// Mobilde yt-dlp/ffmpeg yok.
#[cfg(mobile)]
pub fn sidecar_yolu(_ad: &str) -> Option<PathBuf> {
    None
}
