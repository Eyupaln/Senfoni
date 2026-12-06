//! Ses kalitesi: indirme biçimi ayarları, ses yüksekliği (LUFS) ölçümü ve
//! iki geçişli EBU R128 normalizasyonu (ffmpeg).
//!
//! - "orijinal": YouTube'un en iyi ses akışı (genelde Opus ~160 kbps, yoksa AAC/M4A)
//!   yeniden kodlanmadan kaydedilir. Kalite kaybı olmayan tek seçenek budur.
//! - "mp3_192" / "mp3_320": uyumluluk için MP3. Kaynaktan daha kaliteli olamaz.
//! - loudnorm (yalnızca MP3): iki geçiş; önce ölçülür, sonra linear=true ile -14 LUFS'e getirilir.
//!
//! Her indirilen dosyanın entegre ses yüksekliği ölçülüp %APPDATA%\Senfoni\ses_seviyeleri.json
//! içinde saklanır; oynatıcı bunu -14 LUFS'e denk gelen kazancı hesaplamak için kullanır.

use once_cell::sync::Lazy;
use regex::Regex;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::ffi::OsString;
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::sync::Mutex;
use tokio::io::AsyncReadExt;
use tokio::process::Command;
use tokio::sync::Notify;

pub const HEDEF_LUFS: f64 = -14.0;
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

// ---------------------------------------------------------------------------
// İndirme ayarları
// ---------------------------------------------------------------------------

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct IndirmeAyarlari {
    /// "orijinal" | "mp3_192" | "mp3_320"
    pub format: String,
    /// Yalnızca MP3'te: iki geçişli EBU R128 (-14 LUFS) seviyeleme
    pub loudnorm: bool,
}

impl Default for IndirmeAyarlari {
    fn default() -> Self {
        Self { format: "orijinal".into(), loudnorm: false }
    }
}

impl IndirmeAyarlari {
    pub fn mp3_bit_hizi(&self) -> Option<&'static str> {
        match self.format.as_str() {
            "mp3_192" => Some("192"),
            "mp3_320" => Some("320"),
            _ => None,
        }
    }
    /// MP3 seçili ve loudnorm açık mı
    pub fn normalize(&self) -> bool {
        self.loudnorm && self.mp3_bit_hizi().is_some()
    }
}

fn ayar_yolu() -> PathBuf {
    crate::ayarlar::veri_klasoru().join("ayarlar.json")
}

static AYARLAR: Lazy<Mutex<IndirmeAyarlari>> = Lazy::new(|| {
    let a = std::fs::read_to_string(ayar_yolu())
        .ok()
        .and_then(|m| serde_json::from_str::<IndirmeAyarlari>(m.trim_start_matches('\u{feff}')).ok())
        .filter(|a| ["orijinal", "mp3_192", "mp3_320"].contains(&a.format.as_str()))
        .unwrap_or_default();
    Mutex::new(a)
});

/// O anki ayarların kopyası (bir indirme başlarken alınır; indirme sürerken değişse de etkilenmez)
pub fn ayarlar() -> IndirmeAyarlari {
    AYARLAR.lock().unwrap_or_else(|e| e.into_inner()).clone()
}

#[tauri::command(rename_all = "snake_case")]
pub async fn indirme_ayarlari() -> Result<IndirmeAyarlari, String> {
    Ok(ayarlar())
}

#[tauri::command(rename_all = "snake_case")]
pub async fn indirme_ayarlari_kaydet(format: String, loudnorm: bool) -> Result<IndirmeAyarlari, String> {
    if !["orijinal", "mp3_192", "mp3_320"].contains(&format.as_str()) {
        return Err("Geçersiz indirme biçimi.".into());
    }
    let yeni = IndirmeAyarlari { format, loudnorm };
    let metin = serde_json::to_string_pretty(&yeni).map_err(|e| e.to_string())?;
    std::fs::write(ayar_yolu(), metin).map_err(|e| format!("Ayarlar kaydedilemedi: {e}"))?;
    *AYARLAR.lock().unwrap_or_else(|e| e.into_inner()) = yeni.clone();
    Ok(yeni)
}

// ---------------------------------------------------------------------------
// ffmpeg çalıştırma
// ---------------------------------------------------------------------------

/// ffmpeg'i çalıştırır. Başarılıysa Some(stderr), `durdur` sinyaliyle kesildiyse None.
pub async fn ffmpeg(args: Vec<OsString>, durdur: Option<&Notify>) -> Result<Option<String>, String> {
    let yol = crate::ayarlar::sidecar_yolu("ffmpeg").ok_or("ffmpeg bulunamadı.")?;
    let mut c = Command::new(yol);
    c.args(args)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::piped())
        .kill_on_drop(true);
    #[cfg(windows)]
    c.creation_flags(CREATE_NO_WINDOW);
    let mut child = c.spawn().map_err(|e| format!("ffmpeg başlatılamadı: {e}"))?;
    let mut err = child.stderr.take().expect("stderr");
    let okuma = tokio::spawn(async move {
        let mut v = Vec::new();
        let _ = err.read_to_end(&mut v).await;
        String::from_utf8_lossy(&v).into_owned()
    });
    let bitti = match durdur {
        Some(d) => tokio::select! {
            s = child.wait() => Some(s),
            _ = d.notified() => None,
        },
        None => Some(child.wait().await),
    };
    match bitti {
        None => {
            let _ = child.kill().await;
            Ok(None)
        }
        Some(durum) => {
            let cikti = okuma.await.unwrap_or_default();
            if durum.map(|d| d.success()).unwrap_or(false) {
                Ok(Some(cikti))
            } else {
                let son = cikti.lines().rev().find(|l| !l.trim().is_empty()).unwrap_or("").trim();
                Err(format!("Ses işlenemedi: {son}"))
            }
        }
    }
}

fn os(s: impl Into<OsString>) -> OsString {
    s.into()
}

// ---------------------------------------------------------------------------
// Ses yüksekliği ölçümü (ebur128) ve önbellek
// ---------------------------------------------------------------------------

#[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq)]
pub struct SesBilgisi {
    /// Entegre ses yüksekliği (LUFS)
    pub lufs: f64,
    /// Gerçek tepe (dBTP)
    pub tepe: f64,
    /// -14 LUFS için önerilen kazanç (dB); tepe -1 dBTP'yi aşmayacak şekilde sınırlı
    pub kazanc_db: f64,
}

/// ebur128 özet çıktısından LUFS ve tepe değerini çıkarır.
pub fn ebur128_ayristir(cikti: &str) -> Option<(f64, f64)> {
    static I_RE: Lazy<Regex> = Lazy::new(|| Regex::new(r"I:\s+(-?[\d.]+) LUFS").unwrap());
    static TEPE_RE: Lazy<Regex> = Lazy::new(|| Regex::new(r"Peak:\s+(-?[\d.]+|-inf) dBFS").unwrap());
    let ozet = &cikti[cikti.rfind("Summary:")?..];
    let lufs: f64 = I_RE.captures(ozet)?[1].parse().ok()?;
    let tepe = TEPE_RE
        .captures(ozet)
        .and_then(|c| c[1].parse::<f64>().ok())
        .unwrap_or(-70.0);
    Some((lufs, tepe))
}

/// -14 LUFS'e getirecek kazanç; yükseltmede tepe -1 dBTP'yi geçmesin (limiter yine de var).
pub fn kazanc_hesapla(lufs: f64, tepe: f64) -> f64 {
    if lufs <= -69.0 {
        return 0.0; // Sessiz / ölçülemeyen dosya
    }
    let istenen = HEDEF_LUFS - lufs;
    let tepe_siniri = -1.0 - tepe;
    let k = if istenen > 0.0 { istenen.min(tepe_siniri.max(0.0)) } else { istenen };
    (k.clamp(-20.0, 12.0) * 10.0).round() / 10.0
}

pub async fn olc(dosya: &Path) -> Result<SesBilgisi, String> {
    let cikti = ffmpeg(
        vec![
            os("-hide_banner"), os("-nostats"), os("-i"), os(dosya),
            os("-map"), os("0:a:0"), os("-af"), os("ebur128=peak=true"), os("-f"), os("null"), os("-"),
        ],
        None,
    )
    .await?
    .unwrap_or_default();
    let (lufs, tepe) = ebur128_ayristir(&cikti).ok_or("Ses yüksekliği ölçülemedi.")?;
    Ok(SesBilgisi { lufs, tepe, kazanc_db: kazanc_hesapla(lufs, tepe) })
}

fn seviye_yolu() -> PathBuf {
    crate::ayarlar::veri_klasoru().join("ses_seviyeleri.json")
}

static SEVIYELER: Lazy<Mutex<HashMap<String, SesBilgisi>>> = Lazy::new(|| {
    let h = std::fs::read_to_string(seviye_yolu())
        .ok()
        .and_then(|m| serde_json::from_str(&m).ok())
        .unwrap_or_default();
    Mutex::new(h)
});

pub fn seviye_kaydet(ad: &str, bilgi: SesBilgisi) {
    let mut h = SEVIYELER.lock().unwrap_or_else(|e| e.into_inner());
    h.insert(ad.to_string(), bilgi);
    if let Ok(m) = serde_json::to_string(&*h) {
        let _ = std::fs::write(seviye_yolu(), m);
    }
}

/// Çalınacak yerel dosyanın ses bilgisi. Daha önce ölçülmediyse şimdi ölçer (eski indirmeler).
#[tauri::command(rename_all = "snake_case")]
pub async fn ses_bilgisi(ad: String) -> Result<SesBilgisi, String> {
    if let Some(b) = SEVIYELER.lock().unwrap_or_else(|e| e.into_inner()).get(&ad).copied() {
        return Ok(b);
    }
    let yol = crate::indirici::dosya_yolu(ad.clone()).await?;
    let b = olc(Path::new(&yol)).await?;
    seviye_kaydet(&ad, b);
    Ok(b)
}

// ---------------------------------------------------------------------------
// İki geçişli loudnorm (MP3)
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, PartialEq)]
pub struct LoudnormOlcum {
    pub i: String,
    pub tp: String,
    pub lra: String,
    pub esik: String,
    pub ofset: String,
}

/// loudnorm print_format=json çıktısının son JSON bloğunu ayrıştırır.
pub fn loudnorm_ayristir(cikti: &str) -> Option<LoudnormOlcum> {
    let bas = cikti.rfind('{')?;
    let son = bas + cikti[bas..].find('}')?;
    let v: serde_json::Value = serde_json::from_str(&cikti[bas..=son]).ok()?;
    let al = |k: &str| v[k].as_str().map(String::from).filter(|s| s.parse::<f64>().is_ok());
    Some(LoudnormOlcum {
        i: al("input_i")?,
        tp: al("input_tp")?,
        lra: al("input_lra")?,
        esik: al("input_thresh")?,
        ofset: al("target_offset")?,
    })
}

const LOUDNORM: &str = "loudnorm=I=-14:TP=-1.5:LRA=11";

/// Kaynağı -14 LUFS'e seviyeleyip MP3'e kodlar (kapak varsa ekler). Durdurulursa Ok(false).
pub async fn normalize_mp3(
    kaynak: &Path,
    kapak: Option<&Path>,
    hedef: &Path,
    bit_hizi: &str,
    durdur: &Notify,
) -> Result<bool, String> {
    // 1. geçiş: ölçüm
    let Some(cikti) = ffmpeg(
        vec![
            os("-hide_banner"), os("-nostats"), os("-i"), os(kaynak), os("-map"), os("0:a:0"),
            os("-af"), os(format!("{LOUDNORM}:print_format=json")), os("-f"), os("null"), os("-"),
        ],
        Some(durdur),
    )
    .await?
    else {
        return Ok(false);
    };
    let o = loudnorm_ayristir(&cikti).ok_or("Ses seviyesi ölçülemedi.")?;

    // 2. geçiş: ölçülen değerlerle doğrusal (linear) seviyeleme + MP3
    let ara = hedef.with_extension("mp3.part");
    let mut a = vec![os("-hide_banner"), os("-nostats"), os("-y"), os("-i"), os(kaynak)];
    if let Some(k) = kapak {
        a.extend([os("-i"), os(k)]);
    }
    a.extend([os("-map"), os("0:a:0")]);
    if kapak.is_some() {
        a.extend([
            os("-map"), os("1:v:0"), os("-c:v"), os("mjpeg"), os("-disposition:v:0"), os("attached_pic"),
            os("-metadata:s:v"), os("title=Album cover"), os("-metadata:s:v"), os("comment=Cover (front)"),
        ]);
    }
    // Opus (ogg) etiketleri akış düzeyinde, M4A etiketleri dosya düzeyinde durur
    let ogg = matches!(
        kaynak.extension().and_then(|e| e.to_str()).map(|e| e.to_lowercase()).as_deref(),
        Some("opus") | Some("ogg") | Some("webm")
    );
    a.extend([os("-map_metadata"), os(if ogg { "0:s:a:0" } else { "0" })]);
    a.extend([
        os("-af"),
        os(format!(
            "{LOUDNORM}:measured_I={}:measured_TP={}:measured_LRA={}:measured_thresh={}:offset={}:linear=true",
            o.i, o.tp, o.lra, o.esik, o.ofset
        )),
        os("-ar"), os("48000"),
        os("-c:a"), os("libmp3lame"), os("-b:a"), os(format!("{bit_hizi}k")),
        os("-id3v2_version"), os("3"), os("-f"), os("mp3"), os(&ara),
    ]);
    match ffmpeg(a, Some(durdur)).await {
        Ok(Some(_)) => {}
        Ok(None) => {
            let _ = std::fs::remove_file(&ara);
            return Ok(false);
        }
        Err(e) => {
            let _ = std::fs::remove_file(&ara);
            return Err(e);
        }
    }
    std::fs::rename(&ara, hedef).map_err(|e| format!("Dosya kaydedilemedi: {e}"))?;
    Ok(true)
}

#[cfg(test)]
mod testler {
    use super::*;

    #[test]
    fn ebur128_ozeti() {
        let c = "[Parsed_ebur128_0 @ 0x1] t: 1 ...\n[Parsed_ebur128_0 @ 0x1] Summary:\n\n  Integrated loudness:\n    I:          -9.3 LUFS\n    Threshold: -19.6 LUFS\n\n  Loudness range:\n    LRA:         5.1 LU\n\n  True peak:\n    Peak:        0.4 dBFS\n";
        assert_eq!(ebur128_ayristir(c), Some((-9.3, 0.4)));
        assert_eq!(ebur128_ayristir("ozet yok"), None);
    }

    #[test]
    fn kazanc() {
        // Yüksek şarkı kısılır
        assert_eq!(kazanc_hesapla(-9.3, 0.4), -4.7);
        // Sessiz şarkı yükseltilir ama tepe -1 dBTP'yi geçmez
        assert_eq!(kazanc_hesapla(-20.0, -6.0), 5.0);
        assert_eq!(kazanc_hesapla(-20.0, -0.5), 0.0);
        // Sessiz / ölçülemeyen
        assert_eq!(kazanc_hesapla(-70.0, -70.0), 0.0);
    }

    #[test]
    fn loudnorm_json() {
        let c = "bla\n[Parsed_loudnorm_0 @ 0x1] \n{\n\t\"input_i\" : \"-9.32\",\n\t\"input_tp\" : \"0.41\",\n\t\"input_lra\" : \"5.10\",\n\t\"input_thresh\" : \"-19.62\",\n\t\"output_i\" : \"-14.0\",\n\t\"normalization_type\" : \"dynamic\",\n\t\"target_offset\" : \"0.05\"\n}\n";
        let o = loudnorm_ayristir(c).unwrap();
        assert_eq!((o.i.as_str(), o.tp.as_str(), o.ofset.as_str()), ("-9.32", "0.41", "0.05"));
        assert!(loudnorm_ayristir("{ \"input_i\": \"-inf\" }").is_none());
    }

    #[test]
    fn ayar_varsayilan() {
        let a = IndirmeAyarlari::default();
        assert_eq!(a.format, "orijinal");
        assert!(!a.normalize());
        let m = IndirmeAyarlari { format: "mp3_320".into(), loudnorm: true };
        assert!(m.normalize());
        assert_eq!(m.mp3_bit_hizi(), Some("320"));
    }
}
