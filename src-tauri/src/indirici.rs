//! yt-dlp + ffmpeg indirme kuyruğu (MuzikApp/indirici.py'nin Rust karşılığı).
//!
//! Tek bir arka plan işçisi "bekliyor" durumundaki işleri eklenme sırasıyla indirir.
//! Duraklatma/iptal, işin yt-dlp sürecini öldürerek yapılır; yt-dlp `--continue` ile
//! .part dosyasından kaldığı yerden sürer.

use once_cell::sync::Lazy;
use regex::Regex;
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, MutexGuard};
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use tokio::io::{AsyncBufReadExt, AsyncRead, BufReader};
use tokio::process::Command;
use tokio::sync::Notify;

/// Kuyruktaki bir iş. durum: "bekliyor" | "indiriliyor" | "duraklatildi" | "bitti" | "hata"
#[derive(Serialize, Clone, Debug)]
pub struct Is {
    pub id: String,
    pub baslik: String,
    pub kanal: String,
    pub durum: String,
    pub yuzde: u32,
    /// "1.2 MB/s" gibi
    pub hiz: Option<String>,
    /// kalan saniye
    pub kalan: Option<u64>,
    pub dosya: Option<String>,
    pub hata: Option<String>,
    pub boyut: Option<u64>,
    /// unix saniye
    pub eklendi: f64,
    pub bitti: Option<f64>,
    /// Dosya klasörde zaten vardı, yeniden indirilmedi ("Zaten mevcut")
    pub zaten_vardi: bool,
}

#[derive(Deserialize, Clone, Debug)]
pub struct SarkiGirdi {
    pub id: String,
    pub baslik: Option<String>,
    pub kanal: Option<String>,
}

#[derive(Serialize, Clone, Debug)]
pub struct TopluSonuc {
    pub isler: Vec<Is>,
    pub hatalar: Vec<String>,
}

#[derive(Serialize, Clone, Debug)]
pub struct IndirmeDurumu {
    pub isler: Vec<Is>,
    /// Klasörde dosyası bulunan video kimlikleri
    pub indirilen: Vec<String>,
    pub kuyruk_durdu: bool,
}

#[derive(Serialize, Clone, Debug)]
pub struct Dosya {
    pub ad: String,
    pub boyut: u64,
    /// unix saniye
    pub tarih: f64,
}

#[derive(Serialize, Clone, Debug)]
pub struct DosyaListesi {
    pub dosyalar: Vec<Dosya>,
    pub klasor: String,
}

// ---------------------------------------------------------------------------
// Global durum
// ---------------------------------------------------------------------------

struct Durum {
    /// Eklenme sırasıyla işler
    isler: Vec<Is>,
    kuyruk_durdu: bool,
    /// Şu an inen iş ve onun sürecini durdurma sinyali
    aktif: Option<(String, Arc<Notify>)>,
}

static DURUM: Lazy<Mutex<Durum>> = Lazy::new(|| {
    Mutex::new(Durum { isler: Vec::new(), kuyruk_durdu: false, aktif: None })
});
/// İşçiye "yeni iş var / kuyruk açıldı" sinyali
static UYANDIR: Lazy<Notify> = Lazy::new(Notify::new);
static ISCI_CALISIYOR: AtomicBool = AtomicBool::new(false);

static KIMLIK_RE: Lazy<Regex> = Lazy::new(|| Regex::new(r"^[\w-]{6,}$").unwrap());
static DOSYA_ID_RE: Lazy<Regex> = Lazy::new(|| Regex::new(r"\[([\w-]{6,})\]\.[^.]+$").unwrap());
static ARA_FORMAT_RE: Lazy<Regex> = Lazy::new(|| Regex::new(r"\.f\d+\.").unwrap());
static ANSI_RE: Lazy<Regex> = Lazy::new(|| Regex::new(r"\x1b\[[0-9;]*m").unwrap());

/// Yalnızca testte: indirme hızını sınırla (duraklatmayı yakalayabilmek için)
#[cfg(test)]
static TEST_HIZ_SINIRI: Mutex<Option<String>> = Mutex::new(None);

const CREATE_NO_WINDOW: u32 = 0x0800_0000;
const GECICI_UZANTILAR: [&str; 3] = ["part", "ytdl", "temp"];
/// Listelenen / çalınabilen ses dosyası uzantıları
const SES_UZANTILARI: [&str; 9] = ["mp3", "m4a", "opus", "ogg", "webm", "aac", "flac", "wav", "mka"];
/// Normalleştirme öncesi indirilen kaynak dosyanın ad işareti
const KAYNAK_ISARETI: &str = ".kaynak.";

fn ses_dosyasi_mi(ad: &str, yol: &Path) -> bool {
    // Kaynak (normalleştirilmemiş) ve yarım kalmış ara dosyalar (.f251.webm, .temp.m4a ...) sayılmaz
    SES_UZANTILARI.contains(&uzanti(yol).as_str()) && !ara_dosya_mi(ad, yol)
}

fn kilit() -> MutexGuard<'static, Durum> {
    // Zehirlenmiş kilit de kullanılabilir; işçi panik yapsa bile kuyruk kilitlenmesin
    DURUM.lock().unwrap_or_else(|e| e.into_inner())
}

fn simdi() -> f64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_secs_f64()).unwrap_or(0.0)
}

fn klasor() -> PathBuf {
    crate::ayarlar::indirme_klasoru()
}

fn klasor_hazir() -> Result<PathBuf, String> {
    let k = klasor();
    std::fs::create_dir_all(&k)
        .map_err(|e| format!("İndirme klasörü oluşturulamadı: {} ({e})", k.display()))?;
    Ok(k)
}

fn uzanti(p: &Path) -> String {
    p.extension().and_then(|e| e.to_str()).unwrap_or("").to_lowercase()
}

fn gecici_mi(p: &Path) -> bool {
    GECICI_UZANTILAR.contains(&uzanti(p).as_str())
}

fn mtime(m: &std::fs::Metadata) -> f64 {
    m.modified()
        .ok()
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map(|d| d.as_secs_f64())
        .unwrap_or(0.0)
}

/// Klasördeki dosyalar (ad, yol, metadata)
fn klasor_dosyalari() -> Vec<(String, PathBuf, std::fs::Metadata)> {
    let Ok(okuyucu) = std::fs::read_dir(klasor()) else { return Vec::new() };
    okuyucu
        .flatten()
        .filter_map(|g| {
            let m = g.metadata().ok()?;
            if !m.is_file() {
                return None;
            }
            Some((g.file_name().to_string_lossy().into_owned(), g.path(), m))
        })
        .collect()
}

/// Bu videoya ait indirilmiş (boş olmayan, geçici olmayan) dosya; en yenisi.
fn dosya_bul(video_id: &str) -> Option<(String, u64, f64)> {
    let isaret = format!("[{video_id}]");
    klasor_dosyalari()
        .into_iter()
        .filter(|(ad, yol, m)| ad.contains(&isaret) && ses_dosyasi_mi(ad, yol) && m.len() > 0)
        .map(|(ad, _, m)| (ad, m.len(), mtime(&m)))
        .max_by(|a, b| a.2.partial_cmp(&b.2).unwrap_or(std::cmp::Ordering::Equal))
}

/// Yarım kalmış indirmenin ara dosyası mı (.part, .ytdl, .temp, .webm.part, .f140.m4a ...)
fn ara_dosya_mi(ad: &str, yol: &Path) -> bool {
    let kucuk = ad.to_lowercase();
    gecici_mi(yol)
        || kucuk.contains(".part")
        || kucuk.contains(".temp.")
        || kucuk.contains(KAYNAK_ISARETI)
        || ["jpg", "jpeg", "webp", "png"].contains(&uzanti(yol).as_str())
        || ARA_FORMAT_RE.is_match(&kucuk)
}

/// İptal edilen indirmenin ara dosyalarını siler (Windows dosya kilidi için tekrar dener).
async fn parca_temizle(video_id: &str) {
    let isaret = format!("[{video_id}]");
    for deneme in 0..15 {
        let mut kalan = 0;
        for (ad, yol, _) in klasor_dosyalari() {
            if ad.contains(&isaret) && ara_dosya_mi(&ad, &yol) && std::fs::remove_file(&yol).is_err()
            {
                kalan += 1;
            }
        }
        if kalan == 0 || deneme == 14 {
            return;
        }
        tokio::time::sleep(Duration::from_millis(200)).await;
    }
}

/// "1.2 MB/s" biçimi (indirici.py _insan_hiz)
fn insan_hiz(byte_sn: f64) -> Option<String> {
    if !(byte_sn > 0.0) {
        return None;
    }
    let birimler = ["B/s", "KB/s", "MB/s", "GB/s"];
    let mut hiz = byte_sn;
    let mut i = 0;
    while hiz >= 1024.0 && i < birimler.len() - 1 {
        hiz /= 1024.0;
        i += 1;
    }
    Some(if i == 0 { format!("{hiz:.0} {}", birimler[i]) } else { format!("{hiz:.1} {}", birimler[i]) })
}

/// yt-dlp hata satırını kullanıcıya gösterilecek metne çevirir (indirici.py _hata_metni)
fn hata_metni(ham: &str) -> String {
    let mut m = ANSI_RE.replace_all(ham, "").trim().to_string();
    if let Some(kalan) = m.strip_prefix("ERROR:") {
        m = kalan.trim().to_string();
    }
    // "[youtube] abc123: ..." önekini at
    if m.starts_with('[') {
        if let Some(i) = m.find("]: ") {
            m = m[i + 3..].trim().to_string();
        } else if let Some(i) = m.find(": ") {
            m = m[i + 2..].trim().to_string();
        }
    }
    let k = m.to_lowercase();
    if k.contains("failed to extract any player response") {
        return "YouTube bu bağlantıdan indirmeye izin vermiyor. Biraz sonra yeniden deneyin.".into();
    }
    if k.contains("private video") {
        return "Bu video gizli; indirilemiyor.".into();
    }
    if k.contains("sign in to confirm your age") {
        return "Yaş doğrulaması isteyen video indirilemiyor.".into();
    }
    if k.contains("video unavailable") || k.contains("is not available") {
        return "Video kullanılamıyor.".into();
    }
    if k.contains("unable to download") && (k.contains("getaddrinfo") || k.contains("connection")) {
        return "İnternet bağlantısı kurulamadı.".into();
    }
    if m.is_empty() {
        "İndirme başarısız oldu.".into()
    } else {
        m
    }
}

fn sayi(s: &str) -> Option<f64> {
    s.trim().parse::<f64>().ok().filter(|v| v.is_finite())
}

/// "SENFONI|inen|toplam|tahmini|hız|kalan" satırını işe uygular
fn ilerleme_isle(video_id: &str, satir: &str) {
    let Some(govde) = satir.trim().strip_prefix("SENFONI|") else { return };
    let p: Vec<&str> = govde.split('|').collect();
    if p.len() < 5 {
        return;
    }
    let inen = sayi(p[0]).unwrap_or(0.0);
    let toplam = sayi(p[1]).or_else(|| sayi(p[2])).unwrap_or(0.0);
    let mut d = kilit();
    let Some(is_) = d.isler.iter_mut().find(|i| i.id == video_id) else { return };
    if is_.durum != "indiriliyor" {
        return;
    }
    let yuzde = if toplam > 0.0 { (inen * 100.0 / toplam) as u32 } else { 0 };
    // Ses ve video ayrı inerse yüzde geri sıçramasın
    is_.yuzde = is_.yuzde.max(yuzde.min(99));
    is_.hiz = sayi(p[3]).and_then(insan_hiz);
    is_.kalan = sayi(p[4]).map(|v| v.max(0.0) as u64);
    if toplam > 0.0 {
        is_.boyut = Some(toplam as u64);
    }
}

/// Akışı satır satır okur (geçersiz UTF-8'e dayanıklı)
async fn satir_oku<R: AsyncRead + Unpin>(r: &mut BufReader<R>) -> Option<String> {
    let mut tampon = Vec::new();
    match r.read_until(b'\n', &mut tampon).await {
        Ok(0) | Err(_) => None,
        Ok(_) => Some(String::from_utf8_lossy(&tampon).trim_end().to_string()),
    }
}

/// yt-dlp sürecini (ve PyInstaller'ın açtığı alt süreci) öldürür
async fn sureci_oldur(child: &mut tokio::process::Child) {
    if let Some(pid) = child.id() {
        let mut k = Command::new("taskkill");
        k.args(["/PID", &pid.to_string(), "/T", "/F"])
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null());
        #[cfg(windows)]
        k.creation_flags(CREATE_NO_WINDOW);
        let _ = k.status().await;
    }
    let _ = child.start_kill();
}

fn ytdlp_komutu(video_id: &str, klasor: &Path, ayar: &crate::ses::IndirmeAyarlari) -> Result<Command, String> {
    let ytdlp = crate::ayarlar::sidecar_yolu("yt-dlp")
        .ok_or_else(|| "yt-dlp bulunamadı; uygulamayı yeniden kurun.".to_string())?;
    let ffmpeg = crate::ayarlar::sidecar_yolu("ffmpeg");
    let mut c = Command::new(ytdlp);
    let mut ad_eki = "";
    match &ffmpeg {
        Some(f) => {
            c.args(["-f", "bestaudio/best", "-x", "--embed-metadata", "--ffmpeg-location"]).arg(f);
            match ayar.mp3_bit_hizi() {
                // MP3 + seviyeleme: önce orijinal ses indirilir, sonra ffmpeg iki geçişle kodlar
                Some(_) if ayar.normalize() => {
                    c.args(["--audio-format", "best", "--write-thumbnail", "--convert-thumbnails", "jpg"]);
                    ad_eki = ".kaynak";
                }
                Some(b) => {
                    c.args(["--audio-format", "mp3", "--audio-quality", &format!("{b}K")])
                        .args(["--embed-thumbnail", "--convert-thumbnails", "jpg"]);
                }
                // Orijinal: Opus/M4A yeniden kodlanmadan (yalnızca kapsayıcı değişir)
                None => {
                    c.args(["--audio-format", "best", "--embed-thumbnail", "--convert-thumbnails", "jpg"]);
                }
            }
        }
        // ffmpeg yoksa dönüştürme yapılamaz; en iyi ses dosyası olduğu gibi saklanır
        None => {
            c.args(["-f", "bestaudio[ext=m4a]/bestaudio/best"]);
        }
    }
    c.args([
        "--no-playlist",
        "--windows-filenames",
        "--trim-filenames",
        "120",
        "--continue",
        "--newline",
        "--no-color",
        "--progress-template",
        "download:SENFONI|%(progress.downloaded_bytes)s|%(progress.total_bytes)s|%(progress.total_bytes_estimate)s|%(progress.speed)s|%(progress.eta)s",
    ]);
    #[cfg(test)]
    if let Some(sinir) = TEST_HIZ_SINIRI.lock().unwrap().clone() {
        c.args(["--limit-rate", &sinir]);
    }
    // Klasör -P ile verilir: --trim-filenames yalnızca dosya adını kısaltsın, [id] işareti kesilmesin
    c.arg("-P")
        .arg(klasor)
        .arg("-o")
        .arg(format!("%(title)s [{video_id}]{ad_eki}.%(ext)s"))
        .arg(format!("https://www.youtube.com/watch?v={video_id}"))
        .env("PYTHONIOENCODING", "utf-8")
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .kill_on_drop(true);
    #[cfg(windows)]
    c.creation_flags(CREATE_NO_WINDOW);
    Ok(c)
}

/// İş hâlâ iniyorsa son işlem aşamasını gösterir (yüzde 99, hız alanında açıklama)
fn asama_goster(video_id: &str, metin: &str) {
    let mut d = kilit();
    if let Some(is_) = d.isler.iter_mut().find(|i| i.id == video_id && i.durum == "indiriliyor") {
        is_.yuzde = 99;
        is_.hiz = Some(metin.into());
        is_.kalan = None;
    }
}

/// Bu videonun eksiksiz inmiş, normalleştirilmeyi bekleyen kaynak ses dosyası
/// (`[id].kaynak.<ses uzantısı>`). Yarım dosya (.part/.temp/.ytdl/.f251.) ya da birden çok
/// kaynak ses dosyası (ör. ses çıkarma yarıda kalmış) varsa None.
fn kaynak_bul(video_id: &str) -> Option<PathBuf> {
    let isaret = format!("[{video_id}]");
    let mut kaynaklar = Vec::new();
    for (ad, yol, m) in klasor_dosyalari() {
        if !ad.contains(&isaret) {
            continue;
        }
        let kucuk = ad.to_lowercase();
        let resim = ["jpg", "jpeg", "webp", "png"].contains(&uzanti(&yol).as_str());
        // Yarıda kesilmiş seviyelemenin çıktısı; ffmpeg -y ile üzerine yazar
        if kucuk.ends_with(".mp3.part") {
            continue;
        }
        if gecici_mi(&yol) || kucuk.contains(".part") || kucuk.contains(".temp.") || ARA_FORMAT_RE.is_match(&kucuk) {
            return None;
        }
        if kucuk.contains(KAYNAK_ISARETI) && !resim && SES_UZANTILARI.contains(&uzanti(&yol).as_str()) && m.len() > 0 {
            kaynaklar.push(yol);
        }
    }
    if kaynaklar.len() == 1 { kaynaklar.pop() } else { None }
}

/// yt-dlp bittikten sonra: gerekirse iki geçişli seviyeleme + MP3, ardından ses yüksekliği ölçümü.
/// Ok(true): durduruldu (kaynak dosya kalır; devamda yeniden indirilmez, doğrudan buradan sürer).
async fn son_islem(
    video_id: &str,
    klasor: &Path,
    ayar: &crate::ses::IndirmeAyarlari,
    durdur: &Notify,
) -> Result<bool, String> {
    if let (true, Some(bit_hizi)) = (ayar.normalize(), ayar.mp3_bit_hizi()) {
        if let Some(kaynak) = kaynak_bul(video_id) {
            asama_goster(video_id, "normalleştiriliyor");
            let ad = kaynak.file_name().map(|a| a.to_string_lossy().into_owned()).unwrap_or_default();
            let i = ad.rfind(KAYNAK_ISARETI).unwrap_or(ad.len());
            let kok = &ad[..i];
            let hedef = klasor.join(format!("{kok}.mp3"));
            let kapak = ["jpg", "jpeg"]
                .iter()
                .map(|u| klasor.join(format!("{kok}{KAYNAK_ISARETI}{u}")))
                .find(|p| p.is_file());
            if !crate::ses::normalize_mp3(&kaynak, kapak.as_deref(), &hedef, bit_hizi, durdur).await? {
                return Ok(true);
            }
            let _ = std::fs::remove_file(&kaynak);
            if let Some(k) = &kapak {
                let _ = std::fs::remove_file(k);
            }
        } else if dosya_bul(video_id).is_none() {
            return Err("İndirilen ses dosyası bulunamadı.".into());
        }
    }
    if let Some((ad, _, _)) = dosya_bul(video_id) {
        asama_goster(video_id, "ses seviyesi ölçülüyor");
        match crate::ses::olc(&klasor.join(&ad)).await {
            Ok(bilgi) => crate::ses::seviye_kaydet(&ad, bilgi),
            // Ölçüm başarısızsa iş yine biter; oynatıcı gerekirse sonra ölçer
            Err(e) => eprintln!("ses seviyesi ölçülemedi ({ad}): {e}"),
        }
    }
    Ok(false)
}

/// Tek bir işi indirir ve durumunu günceller. `durdur` sinyali gelirse süreci öldürür.
async fn tek_is(video_id: String, durdur: Arc<Notify>) {
    // Ayarlar iş başlarken alınır; indirme sürerken değişse de bu işi etkilemez
    let ayar = crate::ses::ayarlar();
    let sonuc: Result<bool, String> = async {
        let k = klasor_hazir()?;
        // Seviyeleme sırasında duraklatılmış iş: kaynak zaten tam inmiş, yt-dlp'yi atla
        // (yt-dlp "--audio-format best" ile bitmiş dosyayı tanımaz, baştan indirirdi)
        if ayar.normalize() && kaynak_bul(&video_id).is_some() {
            return son_islem(&video_id, &k, &ayar, &durdur).await;
        }
        let mut child = ytdlp_komutu(&video_id, &k, &ayar)?
            .spawn()
            .map_err(|e| format!("yt-dlp başlatılamadı: {e}"))?;
        let mut out = BufReader::new(child.stdout.take().expect("stdout"));
        let mut err = BufReader::new(child.stderr.take().expect("stderr"));
        // stderr ayrı okunur ki boru dolup süreç takılmasın; son ERROR satırı saklanır
        let hata_gorevi = tokio::spawn(async move {
            let (mut son_hata, mut son_satir) = (None::<String>, None::<String>);
            while let Some(s) = satir_oku(&mut err).await {
                if s.contains("ERROR") {
                    son_hata = Some(s);
                } else if !s.trim().is_empty() && !s.starts_with("WARNING") {
                    son_satir = Some(s);
                }
            }
            son_hata.or(son_satir)
        });
        let mut olduruldu = false;
        loop {
            tokio::select! {
                satir = satir_oku(&mut out) => match satir {
                    Some(s) => ilerleme_isle(&video_id, &s),
                    None => break,
                },
                _ = durdur.notified() => {
                    olduruldu = true;
                    sureci_oldur(&mut child).await;
                    break;
                }
            }
        }
        let durum = child.wait().await.map_err(|e| e.to_string())?;
        let hata = hata_gorevi.await.ok().flatten();
        if olduruldu {
            Ok(true)
        } else if !durum.success() {
            Err(hata_metni(hata.as_deref().unwrap_or("")))
        } else {
            // Ok(true): son işlem sırasında durduruldu (öldürülmüş gibi davranılır)
            son_islem(&video_id, &k, &ayar, &durdur).await
        }
    }
    .await;

    let mut temizle = false;
    {
        let dosya = if matches!(sonuc, Ok(false)) { dosya_bul(&video_id) } else { None };
        let mut d = kilit();
        let kuyruk_durdu = d.kuyruk_durdu;
        match d.isler.iter_mut().find(|i| i.id == video_id) {
            // İş listeden kaldırılmış: iptal edildi
            None => temizle = true,
            Some(is_) => {
                is_.hiz = None;
                is_.kalan = None;
                match sonuc {
                    Ok(false) => {
                        is_.durum = "bitti".into();
                        is_.yuzde = 100;
                        is_.bitti = Some(simdi());
                        is_.hata = None;
                        if let Some((ad, boyut, _)) = dosya {
                            is_.dosya = Some(ad);
                            is_.boyut = Some(boyut);
                        }
                    }
                    Ok(true) | Err(_) if is_.durum == "duraklatildi" => {}
                    // Kuyruk durdu: iş sıraya döner, açılınca kaldığı yerden sürer
                    Ok(true) | Err(_) if kuyruk_durdu => is_.durum = "bekliyor".into(),
                    Ok(true) => is_.durum = "bekliyor".into(),
                    Err(e) => {
                        is_.durum = "hata".into();
                        is_.hata = Some(e);
                    }
                }
            }
        }
    }
    if temizle {
        parca_temizle(&video_id).await;
    }
    kilit().aktif = None;
}

/// İşçi görevi ölünce bayrağı indirir (yeniden başlatılabilsin)
struct IsciBekcisi;
impl Drop for IsciBekcisi {
    fn drop(&mut self) {
        ISCI_CALISIYOR.store(false, Ordering::SeqCst);
        kilit().aktif = None;
    }
}

async fn isci_dongusu() {
    let _bekci = IsciBekcisi;
    loop {
        let secilen = {
            let mut d = kilit();
            if d.kuyruk_durdu {
                None
            } else if let Some(is_) = d.isler.iter_mut().find(|i| i.durum == "bekliyor") {
                is_.durum = "indiriliyor".into();
                is_.hata = None;
                let id = is_.id.clone();
                let sinyal = Arc::new(Notify::new());
                d.aktif = Some((id.clone(), sinyal.clone()));
                Some((id, sinyal))
            } else {
                None
            }
        };
        match secilen {
            Some((id, sinyal)) => tek_is(id, sinyal).await,
            None => {
                let _ = tokio::time::timeout(Duration::from_secs(30), UYANDIR.notified()).await;
            }
        }
    }
}

/// İşçiyi gerekirse (ilk ihtiyaçta) başlatır ve uyandırır
fn isciyi_uyandir() {
    if !ISCI_CALISIYOR.swap(true, Ordering::SeqCst) {
        // Önceki işçi ölmüşse yarıda kalan işler sıraya döner
        for is_ in kilit().isler.iter_mut().filter(|i| i.durum == "indiriliyor") {
            is_.durum = "bekliyor".into();
        }
        tauri::async_runtime::spawn(isci_dongusu());
    }
    UYANDIR.notify_one();
}

/// Aktif iş `id` ise sürecinin kapanıp işçinin işi bırakmasını bekler (en çok ~15 sn)
async fn aktif_bitmesini_bekle(id: &str) {
    for _ in 0..150 {
        if !matches!(&kilit().aktif, Some((a, _)) if a == id) {
            return;
        }
        tokio::time::sleep(Duration::from_millis(100)).await;
    }
}

fn yeni_is(id: &str, baslik: Option<String>, kanal: Option<String>) -> Is {
    Is {
        id: id.to_string(),
        baslik: baslik.filter(|b| !b.trim().is_empty()).unwrap_or_else(|| id.to_string()),
        kanal: kanal.unwrap_or_default(),
        durum: "bekliyor".into(),
        yuzde: 0,
        hiz: None,
        kalan: None,
        dosya: None,
        hata: None,
        boyut: None,
        eklendi: simdi(),
        bitti: None,
        zaten_vardi: false,
    }
}

/// Videoyu kuyruğa ekler. Zaten kuyrukta/indirilmişse mevcut durumu döndürür.
fn ekle(id: &str, baslik: Option<String>, kanal: Option<String>) -> Result<Is, String> {
    let id = id.trim();
    if !KIMLIK_RE.is_match(id) {
        return Err("Geçersiz video kimliği.".into());
    }
    klasor_hazir()?;
    let dosya = dosya_bul(id);
    let mut d = kilit();
    if let Some(i) = d.isler.iter().position(|i| i.id == id) {
        let mevcut = &mut d.isler[i];
        match mevcut.durum.as_str() {
            "bitti" if dosya.is_some() => {
                let (ad, _, _) = dosya.unwrap();
                mevcut.dosya = Some(ad);
                let mut kopya = mevcut.clone();
                kopya.zaten_vardi = true;
                return Ok(kopya);
            }
            "bekliyor" | "indiriliyor" => return Ok(mevcut.clone()),
            "duraklatildi" => {
                mevcut.durum = "bekliyor".into();
                mevcut.hata = None;
                let kopya = mevcut.clone();
                drop(d);
                isciyi_uyandir();
                return Ok(kopya);
            }
            // Hatalı ya da dosyası silinmiş bitmiş iş: yeniden eklenir
            _ => {
                d.isler.remove(i);
            }
        }
    }
    if let Some((ad, boyut, tarih)) = dosya {
        let mut is_ = yeni_is(id, baslik, kanal);
        is_.durum = "bitti".into();
        is_.yuzde = 100;
        is_.dosya = Some(ad);
        is_.boyut = Some(boyut);
        is_.bitti = Some(tarih);
        is_.zaten_vardi = true;
        d.isler.push(is_.clone());
        return Ok(is_);
    }
    let is_ = yeni_is(id, baslik, kanal);
    d.isler.push(is_.clone());
    drop(d);
    isciyi_uyandir();
    Ok(is_)
}

/// Tek tek duraklatılmış işleri (id None ise hepsini) sıraya alır
fn devam_et(id: Option<&str>) -> u32 {
    let mut degisen = 0;
    {
        let mut d = kilit();
        for is_ in d.isler.iter_mut() {
            if id.map_or(true, |x| x == is_.id) && is_.durum == "duraklatildi" {
                is_.durum = "bekliyor".into();
                is_.hata = None;
                degisen += 1;
            }
        }
    }
    if degisen > 0 {
        isciyi_uyandir();
    }
    degisen
}

// ---------------------------------------------------------------------------
// Komutlar
// ---------------------------------------------------------------------------

#[tauri::command(rename_all = "snake_case")]
pub async fn indir(id: String, baslik: Option<String>, kanal: Option<String>) -> Result<Is, String> {
    ekle(&id, baslik, kanal)
}

#[tauri::command(rename_all = "snake_case")]
pub async fn indir_toplu(sarkilar: Vec<SarkiGirdi>) -> Result<TopluSonuc, String> {
    let mut isler = Vec::new();
    let mut hatalar = Vec::new();
    for s in sarkilar.into_iter().take(500) {
        match ekle(&s.id, s.baslik, s.kanal) {
            Ok(is_) => isler.push(is_),
            Err(e) => hatalar.push(format!("{}: {e}", s.id)),
        }
    }
    if isler.is_empty() {
        if let Some(ilk) = hatalar.first() {
            return Err(ilk.clone());
        }
    }
    Ok(TopluSonuc { isler, hatalar })
}

#[tauri::command(rename_all = "snake_case")]
pub async fn indirme_durum() -> Result<IndirmeDurumu, String> {
    let (isler, kuyruk_durdu) = {
        let d = kilit();
        (d.isler.clone(), d.kuyruk_durdu)
    };
    // İşçi bir nedenle ölmüşse ve bekleyen iş varsa yeniden başlat
    if !kuyruk_durdu
        && !ISCI_CALISIYOR.load(Ordering::SeqCst)
        && isler.iter().any(|i| i.durum == "bekliyor")
    {
        isciyi_uyandir();
    }
    let mut indirilen: Vec<String> = klasor_dosyalari()
        .into_iter()
        .filter(|(ad, yol, m)| ses_dosyasi_mi(ad, yol) && m.len() > 0)
        .filter_map(|(ad, _, _)| DOSYA_ID_RE.captures(&ad).map(|c| c[1].to_string()))
        .collect();
    indirilen.sort();
    indirilen.dedup();
    Ok(IndirmeDurumu { isler, indirilen, kuyruk_durdu })
}

/// id None ise tüm aktif işler
#[tauri::command(rename_all = "snake_case")]
pub async fn indir_duraklat(id: Option<String>) -> Result<u32, String> {
    let mut degisen = 0;
    let mut bekle = None;
    {
        let mut d = kilit();
        let aktif = d.aktif.clone();
        for is_ in d.isler.iter_mut() {
            if id.as_deref().map_or(true, |x| x == is_.id)
                && (is_.durum == "bekliyor" || is_.durum == "indiriliyor")
            {
                is_.durum = "duraklatildi".into();
                is_.hiz = None;
                is_.kalan = None;
                degisen += 1;
                if let Some((a, sinyal)) = &aktif {
                    if *a == is_.id {
                        sinyal.notify_one();
                        bekle = Some(a.clone());
                    }
                }
            }
        }
    }
    if let Some(a) = bekle {
        aktif_bitmesini_bekle(&a).await;
    }
    Ok(degisen)
}

#[tauri::command(rename_all = "snake_case")]
pub async fn indir_devam(id: Option<String>) -> Result<u32, String> {
    Ok(devam_et(id.as_deref()))
}

#[tauri::command(rename_all = "snake_case")]
pub async fn indir_iptal(id: Option<String>) -> Result<u32, String> {
    let mut degisen = 0;
    let mut temizlenecek = Vec::new();
    let mut bekle = None;
    {
        let mut d = kilit();
        let aktif = d.aktif.clone();
        d.isler.retain(|is_| {
            if !id.as_deref().map_or(true, |x| x == is_.id) {
                return true;
            }
            degisen += 1;
            match &aktif {
                // İnen iş: süreci öldürülür, ara dosyaları işçi kapanıştan sonra siler
                Some((a, sinyal)) if *a == is_.id => {
                    sinyal.notify_one();
                    bekle = Some(a.clone());
                }
                // Bitmiş işin dosyasına dokunulmaz
                _ if is_.durum == "bitti" => {}
                _ => temizlenecek.push(is_.id.clone()),
            }
            false
        });
    }
    if let Some(a) = bekle {
        aktif_bitmesini_bekle(&a).await;
    }
    for vid in temizlenecek {
        parca_temizle(&vid).await;
    }
    Ok(degisen)
}

#[tauri::command(rename_all = "snake_case")]
pub async fn kuyruk_duraklat() -> Result<bool, String> {
    let bekle = {
        let mut d = kilit();
        d.kuyruk_durdu = true;
        d.aktif.clone()
    };
    // İnen iş yarıda kesilir ve "bekliyor"a döner
    if let Some((a, sinyal)) = bekle {
        sinyal.notify_one();
        aktif_bitmesini_bekle(&a).await;
    }
    Ok(true)
}

#[tauri::command(rename_all = "snake_case")]
pub async fn kuyruk_devam() -> Result<bool, String> {
    kilit().kuyruk_durdu = false;
    devam_et(None);
    isciyi_uyandir();
    Ok(false)
}

#[tauri::command(rename_all = "snake_case")]
pub async fn indirmeler_dosyalar() -> Result<DosyaListesi, String> {
    let mut dosyalar: Vec<Dosya> = klasor_dosyalari()
        .into_iter()
        .filter(|(ad, yol, m)| ses_dosyasi_mi(ad, yol) && m.len() > 0)
        .map(|(ad, _, m)| Dosya { ad, boyut: m.len(), tarih: mtime(&m) })
        .collect();
    dosyalar.sort_by(|a, b| b.tarih.partial_cmp(&a.tarih).unwrap_or(std::cmp::Ordering::Equal));
    Ok(DosyaListesi { dosyalar, klasor: klasor().display().to_string() })
}

/// Telefondaki müzikleri tarama yalnız Android'de var; masaüstünde boş liste döner (invoke her yerde tanımlı olsun).
#[tauri::command(rename_all = "snake_case")]
pub async fn yerel_muzikleri_tara() -> Result<serde_json::Value, String> {
    Ok(serde_json::json!({ "sarkilar": [] }))
}

#[tauri::command(rename_all = "snake_case")]
pub async fn indirmeler_ac() -> Result<(), String> {
    let k = klasor_hazir()?;
    std::process::Command::new("explorer.exe")
        .arg(&k)
        .spawn()
        .map_err(|e| format!("Klasör açılamadı: {e}"))?;
    Ok(())
}

#[tauri::command(rename_all = "snake_case")]
pub async fn indirmeler_temizle() -> Result<(), String> {
    kilit().isler.retain(|i| i.durum != "bitti" && i.durum != "hata");
    Ok(())
}

/// Klasördeki dosyanın tam yolu (arayüz convertFileSrc ile çalar). Klasör dışına çıkmayı reddeder.
#[tauri::command(rename_all = "snake_case")]
pub async fn dosya_yolu(ad: String) -> Result<String, String> {
    if ad.trim().is_empty() || ad.contains('/') || ad.contains('\\') || ad.contains("..") || ad.contains(':')
    {
        return Err("Geçersiz dosya adı.".into());
    }
    let yol = klasor().join(&ad);
    if yol.is_file() {
        Ok(yol.display().to_string())
    } else {
        Err("Dosya bulunamadı.".into())
    }
}

/// Dosyayı Windows Geri Dönüşüm Kutusu'na gönderir (olmazsa kalıcı siler).
#[cfg(windows)]
fn geri_donusume_gonder(yol: &Path) -> Result<(), String> {
    use std::os::windows::ffi::OsStrExt;
    use windows_sys::Win32::UI::Shell::{
        SHFileOperationW, FOF_ALLOWUNDO, FOF_NOCONFIRMATION, FOF_NOERRORUI, FOF_SILENT, FO_DELETE,
        SHFILEOPSTRUCTW,
    };
    // Çift sıfırla biten yol listesi
    let mut ham: Vec<u16> = yol.as_os_str().encode_wide().collect();
    ham.push(0);
    ham.push(0);
    let mut islem: SHFILEOPSTRUCTW = unsafe { std::mem::zeroed() };
    islem.wFunc = FO_DELETE;
    islem.pFrom = ham.as_ptr();
    islem.fFlags = (FOF_ALLOWUNDO | FOF_NOCONFIRMATION | FOF_NOERRORUI | FOF_SILENT) as u16;
    let kod = unsafe { SHFileOperationW(&mut islem) };
    if kod == 0 && islem.fAnyOperationsAborted == 0 && !yol.exists() {
        Ok(())
    } else {
        Err(format!("Geri Dönüşüm Kutusu'na gönderilemedi (kod {kod})."))
    }
}

#[cfg(not(windows))]
fn geri_donusume_gonder(_yol: &Path) -> Result<(), String> {
    Err("Geri Dönüşüm Kutusu desteklenmiyor.".into())
}

/// İndirme klasöründeki bir ses dosyasını siler. Klasör dışındaki yolları reddeder.
#[tauri::command(rename_all = "snake_case")]
pub async fn delete_downloaded_file(file_path: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        let istenen = std::fs::canonicalize(&file_path).map_err(|_| "Dosya bulunamadı.".to_string())?;
        let kok = std::fs::canonicalize(klasor()).map_err(|_| "İndirme klasörü bulunamadı.".to_string())?;
        // Yalnızca klasörün doğrudan içindeki dosyalar (alt klasör / sembolik kaçış yok)
        if istenen.parent() != Some(kok.as_path()) || !istenen.is_file() {
            return Err("Yalnızca indirme klasöründeki dosyalar silinebilir.".to_string());
        }
        let ad = istenen
            .file_name()
            .map(|a| a.to_string_lossy().to_string())
            .unwrap_or_default();
        if !ses_dosyasi_mi(&ad, &istenen) {
            return Err("Bu bir ses dosyası değil.".to_string());
        }
        if geri_donusume_gonder(&istenen).is_err() {
            std::fs::remove_file(&istenen).map_err(|e| format!("Dosya silinemedi: {e}"))?;
        }
        Ok(())
    })
    .await
    .map_err(|e| e.to_string())?
}

// ---------------------------------------------------------------------------
// Uçtan uca test (gerçek indirme; `cargo test --lib indirici -- --ignored --nocapture`)
// ---------------------------------------------------------------------------

#[cfg(test)]
mod testler {
    use super::*;

    const KLASOR: &str = r"C:\Users\eypal\AppData\Local\Temp\claude\s\429617636929\scratchpad\indirme-test";

    fn is_al(id: &str) -> Option<Is> {
        kilit().isler.iter().find(|i| i.id == id).cloned()
    }

    fn id_dosyalari(id: &str) -> Vec<String> {
        klasor_dosyalari()
            .into_iter()
            .map(|(ad, _, _)| ad)
            .filter(|ad| ad.contains(&format!("[{id}]")))
            .collect()
    }

    async fn bekle_kosul(saniye: u64, mut f: impl FnMut() -> bool) -> bool {
        for _ in 0..saniye * 10 {
            if f() {
                return true;
            }
            tokio::time::sleep(Duration::from_millis(100)).await;
        }
        false
    }

    #[test]
    fn yardimcilar() {
        assert_eq!(insan_hiz(500.0).as_deref(), Some("500 B/s"));
        assert_eq!(insan_hiz(1.2 * 1024.0 * 1024.0).as_deref(), Some("1.2 MB/s"));
        assert_eq!(insan_hiz(0.0), None);
        assert_eq!(hata_metni("ERROR: [youtube] abcdefgh: Video unavailable"), "Video kullanılamıyor.");
        assert_eq!(hata_metni("ERROR: bir şey"), "bir şey");
        assert!(KIMLIK_RE.is_match("jNQXAC9IVRw"));
        assert!(!KIMLIK_RE.is_match("a b"));
        let ses = |ad: &str| ses_dosyasi_mi(ad, Path::new(ad));
        assert!(ses("Şarkı [jNQXAC9IVRw].opus") && ses("a [jNQXAC9IVRw].m4a") && ses("a [x1234567].mp3"));
        assert!(!ses("a [jNQXAC9IVRw].kaynak.opus"));
        assert!(!ses("a [jNQXAC9IVRw].webm.part") && !ses("a [jNQXAC9IVRw].f251.webm"));
        assert!(!ses("a [jNQXAC9IVRw].jpg") && !ses("a [jNQXAC9IVRw].mp3.part"));
        assert_eq!(&DOSYA_ID_RE.captures("a b [jNQXAC9IVRw].opus").unwrap()[1], "jNQXAC9IVRw");
        assert!(DOSYA_ID_RE.captures("a [jNQXAC9IVRw].kaynak.opus").is_none());
    }

    #[tokio::test]
    #[ignore]
    async fn uctan_uca() {
        let _ = std::fs::remove_dir_all(KLASOR);
        std::fs::create_dir_all(KLASOR).unwrap();
        std::env::set_var("INDIRME_KLASORU", KLASOR);
        *TEST_HIZ_SINIRI.lock().unwrap() = Some("40K".into());

        // 0) Geçersiz kimlik
        assert_eq!(indir("a b".into(), None, None).await.unwrap_err(), "Geçersiz video kimliği.");
        println!("[ok] geçersiz kimlik reddedildi");

        // 1) İndir, yüzde artarken duraklat
        let id = "jNQXAC9IVRw";
        let is_ = indir(id.into(), Some("Me at the zoo".into()), None).await.unwrap();
        assert!(!is_.zaten_vardi);
        let mut yuzde_goruldu = 0;
        assert!(
            bekle_kosul(90, || {
                let i = is_al(id).unwrap();
                if i.yuzde > 0 && yuzde_goruldu == 0 {
                    println!("  ilerleme: %{} hız={:?} kalan={:?}", i.yuzde, i.hiz, i.kalan);
                }
                yuzde_goruldu = i.yuzde;
                i.yuzde >= 15
            })
            .await,
            "yüzde artmadı: {:?}",
            is_al(id)
        );
        let i = is_al(id).unwrap();
        println!("[ok] indiriliyor: %{} hız={:?} kalan={:?}", i.yuzde, i.hiz, i.kalan);
        assert_eq!(indir_duraklat(Some(id.into())).await.unwrap(), 1);
        let i = is_al(id).unwrap();
        assert_eq!(i.durum, "duraklatildi");
        assert!(i.hiz.is_none() && i.kalan.is_none());
        let parcalar: Vec<_> = id_dosyalari(id).into_iter().filter(|a| a.ends_with(".part")).collect();
        println!("[ok] duraklatıldı (%{}), .part dosyaları: {:?}", i.yuzde, parcalar);
        assert!(!parcalar.is_empty(), ".part kalmadı: {:?}", id_dosyalari(id));
        let boyut1 = std::fs::metadata(Path::new(KLASOR).join(&parcalar[0])).unwrap().len();
        tokio::time::sleep(Duration::from_secs(2)).await;
        let boyut2 = std::fs::metadata(Path::new(KLASOR).join(&parcalar[0])).unwrap().len();
        assert_eq!(boyut1, boyut2, "duraklatılmışken .part büyümeye devam etti (öksüz süreç?)");
        println!("[ok] duraklatılmışken .part sabit: {boyut1} bayt");

        // 2) Devam: .part'tan sürer, biter
        *TEST_HIZ_SINIRI.lock().unwrap() = None;
        assert_eq!(indir_devam(Some(id.into())).await.unwrap(), 1);
        assert!(
            bekle_kosul(120, || matches!(is_al(id).map(|i| i.durum), Some(d) if d == "bitti" || d == "hata")).await,
            "bitmedi"
        );
        let i = is_al(id).unwrap();
        assert_eq!(i.durum, "bitti", "hata: {:?}", i.hata);
        assert_eq!(i.yuzde, 100);
        let mp3 = i.dosya.clone().unwrap();
        let mp3_boyut = std::fs::metadata(Path::new(KLASOR).join(&mp3)).unwrap().len();
        assert!(ses_dosyasi_mi(&mp3, Path::new(&mp3)) && mp3_boyut > 0);
        println!("[ok] bitti: {mp3} ({mp3_boyut} bayt); klasör: {:?}", id_dosyalari(id));
        assert!(dosya_yolu(mp3.clone()).await.is_ok());
        assert!(dosya_yolu("..\\x.mp3".into()).await.is_err());

        // 3) Aynı id tekrar: zaten mevcut (listeyi temizleyip diskten de bulmalı)
        let tekrar = indir(id.into(), None, None).await.unwrap();
        assert!(tekrar.zaten_vardi && tekrar.durum == "bitti");
        indirmeler_temizle().await.unwrap();
        let tekrar = indir(id.into(), None, None).await.unwrap();
        assert!(tekrar.zaten_vardi && tekrar.durum == "bitti" && tekrar.yuzde == 100);
        println!("[ok] tekrar ekleme: zaten_vardi=true");
        let durum = indirme_durum().await.unwrap();
        assert!(durum.indirilen.contains(&id.to_string()));
        println!("[ok] indirme_durum.indirilen = {:?}", durum.indirilen);

        // 4) Başka kısa video: inerken iptal, .part silinmeli
        *TEST_HIZ_SINIRI.lock().unwrap() = Some("40K".into());
        let id2 = "9bZkp7q19f0"; // ilk saniyelerde iptal edilecek
        indir(id2.into(), None, None).await.unwrap();
        assert!(
            bekle_kosul(90, || is_al(id2).map_or(false, |i| i.yuzde >= 1)
                && id_dosyalari(id2).iter().any(|a| a.contains(".part")))
            .await,
            "ikinci video inmeye başlamadı: {:?}",
            is_al(id2)
        );
        println!("[ok] ikinci video iniyor: {:?}", id_dosyalari(id2));
        assert_eq!(indir_iptal(Some(id2.into())).await.unwrap(), 1);
        assert!(is_al(id2).is_none());
        let kalan = id_dosyalari(id2);
        println!("[ok] iptal sonrası [{id2}] dosyaları: {kalan:?}");
        assert!(kalan.is_empty());
        assert!(!id_dosyalari(id).is_empty(), "bitmiş MP3 silinmemeli");

        // 5) Kuyruk duraklat/devam
        indir(id2.into(), None, None).await.unwrap();
        assert!(bekle_kosul(90, || is_al(id2).map_or(false, |i| i.yuzde >= 1)).await);
        assert!(kuyruk_duraklat().await.unwrap());
        let i = is_al(id2).unwrap();
        assert_eq!(i.durum, "bekliyor");
        assert!(indirme_durum().await.unwrap().kuyruk_durdu);
        let parca = id_dosyalari(id2);
        println!("[ok] kuyruk durdu: iş '{}' (%{}), dosyalar {:?}", i.durum, i.yuzde, parca);
        tokio::time::sleep(Duration::from_secs(2)).await;
        assert_eq!(is_al(id2).unwrap().durum, "bekliyor", "kuyruk durmuşken iş başladı");
        assert!(!kuyruk_devam().await.unwrap());
        assert!(
            bekle_kosul(30, || is_al(id2).map_or(false, |i| i.durum == "indiriliyor")).await,
            "kuyruk açılınca iş sürmedi"
        );
        println!("[ok] kuyruk devam: iş yeniden indiriliyor (%{})", is_al(id2).unwrap().yuzde);

        // Temizlik: hepsini iptal et (bitmiş MP3 kalır)
        indir_iptal(None).await.unwrap();
        assert!(id_dosyalari(id2).is_empty());
        assert!(!id_dosyalari(id).is_empty());
        println!("[ok] toplu iptal; kalan dosyalar: {:?}", indirmeler_dosyalar().await.unwrap().dosyalar.iter().map(|d| &d.ad).collect::<Vec<_>>());
    }
}
