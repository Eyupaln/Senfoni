//! YouTube Data API v3: arama, playlist ve kullanıcının kendi listeleri.
//!
//! Sadece veri çeker; arayüz bu komutları `invoke` ile çağırır (bkz. API.md).

use once_cell::sync::Lazy;
use regex::Regex;
use serde::Serialize;
use serde_json::Value;
use std::collections::HashMap;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Mutex;
use std::time::{Duration, Instant};

const API_ADRESI: &str = "https://www.googleapis.com/youtube/v3";
const EN_FAZLA_SARKI: usize = 300; // Çok uzun playlistlerde kotayı korumak için sınır
const BEGENILENLER: &str = "LL"; // "Beğendiğin videolar" listesinin özel kimliği
const ONBELLEK_SURESI: Duration = Duration::from_secs(10 * 60);
const ARAMA_ONBELLEK_SINIRI: usize = 200;
const PLAYLIST_ONBELLEK_SINIRI: usize = 50;

// Sadece kullandığımız alanları istiyoruz; cevaplar küçülür, daha hızlı gelir.
const SARKI_ALANLARI: &str = "nextPageToken,items(snippet(title,channelTitle,videoOwnerChannelTitle,\
thumbnails(default/url,medium/url,high/url),resourceId/videoId))";
const AYRINTI_ALANLARI: &str = "items(id,contentDetails/duration,status/license,status/embeddable)";

#[derive(Serialize, Clone, Debug)]
pub struct Sarki {
    pub id: String,
    pub baslik: String,
    pub kanal: String,
    pub kapak: String,
    pub sure: String,
    pub lisans_cc: bool,
    pub gomulebilir: bool,
}

#[derive(Serialize, Clone, Debug)]
pub struct AramaSonucu {
    pub sarkilar: Vec<Sarki>,
    pub sonraki_sayfa: Option<String>,
    pub onceki_sayfa: Option<String>,
}

#[derive(Serialize, Clone, Debug)]
pub struct PlaylistBilgi {
    pub id: String,
    pub baslik: String,
    pub kanal: String,
    pub kapak: String,
    pub adet: Option<u64>,
}

#[derive(Serialize, Clone, Debug)]
pub struct PlaylistSonucu {
    pub bilgi: PlaylistBilgi,
    pub sarkilar: Vec<Sarki>,
}

#[derive(Serialize, Clone, Debug)]
pub struct PlaylistKarti {
    pub id: String,
    pub baslik: String,
    pub kapak: String,
    pub adet: Option<u64>,
    pub ozel: bool,
}

/// Giriş yapan kullanıcının adı ve resmi (YouTube kanalından).
#[derive(Serialize, Clone, Debug, PartialEq)]
pub struct Profil {
    pub ad: String,
    pub resim: Option<String>,
}

/// Videonun süre/lisans/gömme bilgisi.
#[derive(Clone, Debug)]
struct Ayrinti {
    sure: String,
    lisans_cc: bool,
    gomulebilir: bool,
}

type Parametreler = Vec<(&'static str, String)>;

// ---------- Önbellekler ----------

type AramaAnahtari = (String, bool, Option<String>);
static ARAMA_ONBELLEGI: Lazy<Mutex<HashMap<AramaAnahtari, (Instant, AramaSonucu)>>> =
    Lazy::new(|| Mutex::new(HashMap::new()));

type PlaylistAnahtari = (String, bool);
static PLAYLIST_ONBELLEGI: Lazy<Mutex<HashMap<PlaylistAnahtari, (Instant, PlaylistSonucu)>>> =
    Lazy::new(|| Mutex::new(HashMap::new()));

/// Profil önbelleği: `None` = henüz sorulmadı, `Some(None)` = kanalı yok.
static PROFIL_ONBELLEGI: Mutex<Option<Option<Profil>>> = Mutex::new(None);
/// Her temizlemede artar; temizlemeden önce başlamış isteğin sonucu yazılmaz.
static PROFIL_KUSAGI: AtomicU64 = AtomicU64::new(0);

/// Süresi dolmamış kaydı döndürür.
fn onbellekten<K, V>(depo: &Mutex<HashMap<K, (Instant, V)>>, anahtar: &K) -> Option<V>
where
    K: std::hash::Hash + Eq,
    V: Clone,
{
    let harita = depo.lock().ok()?;
    harita
        .get(anahtar)
        .filter(|(zaman, _)| zaman.elapsed() < ONBELLEK_SURESI)
        .map(|(_, v)| v.clone())
}

/// Kaydı ekler; sınır aşılırsa önce eskileri, gerekirse en eskiyi atar.
fn onbellege<K, V>(depo: &Mutex<HashMap<K, (Instant, V)>>, anahtar: K, deger: V, sinir: usize)
where
    K: std::hash::Hash + Eq + Clone,
{
    let Ok(mut harita) = depo.lock() else { return };
    if harita.len() >= sinir {
        harita.retain(|_, (zaman, _)| zaman.elapsed() < ONBELLEK_SURESI);
    }
    while harita.len() >= sinir {
        let en_eski = harita
            .iter()
            .min_by_key(|(_, (zaman, _))| *zaman)
            .map(|(k, _)| k.clone());
        match en_eski {
            Some(k) => {
                harita.remove(&k);
            }
            None => break,
        }
    }
    harita.insert(anahtar, (Instant::now(), deger));
}

// ---------- İstek yardımcısı ----------

/// Token varsa kullanıcı adına (gizli listeler dahil), yoksa API anahtarıyla istek atar.
async fn istek(yol: &str, token: Option<&str>, mut parametreler: Parametreler) -> Result<Value, String> {
    let mut iste = crate::ayarlar::http().get(format!("{API_ADRESI}/{yol}"));
    match token {
        Some(t) => iste = iste.bearer_auth(t),
        None => {
            let anahtar = crate::ayarlar::ayar("YOUTUBE_API_KEY").ok_or_else(|| {
                "YouTube API anahtarı bulunamadı. .env dosyasına YOUTUBE_API_KEY=... satırını ekleyin."
                    .to_string()
            })?;
            parametreler.push(("key", anahtar));
        }
    }
    // Hata metinlerine URL konmaz (anahtar içerir).
    let cevap = iste
        .query(&parametreler)
        .send()
        .await
        .map_err(|_| "YouTube'a bağlanılamadı. İnternet bağlantınızı kontrol edin.".to_string())?;
    let durum = cevap.status();
    let veri: Value = cevap
        .json()
        .await
        .map_err(|_| format!("YouTube'dan anlaşılamayan cevap geldi (HTTP {}).", durum.as_u16()))?;
    if !durum.is_success() {
        return Err(hata_mesaji(durum.as_u16(), &veri));
    }
    Ok(veri)
}

/// API hata cevabını kullanıcıya anlaşılır Türkçe mesaja çevirir.
fn hata_mesaji(kod: u16, veri: &Value) -> String {
    let hata = &veri["error"];
    let mesaj = hata["message"].as_str().unwrap_or("Bilinmeyen hata").to_string();
    let neden = hata["errors"][0]["reason"].as_str().unwrap_or("");
    let kucuk = mesaj.to_lowercase();
    if kod == 403 && (kucuk.contains("quota") || neden.contains("quota") || neden.contains("RateLimit")) {
        return "Günlük YouTube kotası doldu. Yarın tekrar deneyin.".into();
    }
    if neden == "playlistNotFound" {
        return "Playlist bulunamadı. Gizli (private) bir playlistse önce Google ile giriş yap; \
ya da playlisti 'Herkese açık' veya 'Liste dışı' yap."
            .into();
    }
    if neden == "playlistItemsNotAccessible" || neden == "playlistForbidden" {
        return "Bu playliste erişim izni yok.".into();
    }
    if kod == 401 {
        return "Google oturumunun süresi dolmuş. Tekrar giriş yapın.".into();
    }
    if neden == "keyInvalid" || kucuk.contains("api key not valid") {
        return "YouTube API anahtarı geçersiz. .env dosyasındaki YOUTUBE_API_KEY değerini kontrol edin."
            .into();
    }
    mesaj
}

// ---------- Yardımcılar ----------

/// Linkten (youtube.com, music.youtube.com, youtu.be) playlist kimliğini çıkarır.
fn playlist_id_bul(metin: &str) -> Option<String> {
    static LIST_PARAM: Lazy<Regex> = Lazy::new(|| Regex::new(r"[?&]list=([\w-]+)").unwrap());
    static DOGRUDAN: Lazy<Regex> = Lazy::new(|| Regex::new(r"^[\w-]{12,}$").unwrap());
    let metin = metin.trim();
    if let Some(e) = LIST_PARAM.captures(metin) {
        return Some(e[1].to_string());
    }
    if metin == BEGENILENLER || DOGRUDAN.is_match(metin) {
        return Some(metin.to_string());
    }
    None
}

/// "PT3M45S" gibi ISO 8601 süreyi "3:45" / "1:02:03" yapar.
fn sure_cevir(iso: &str) -> String {
    static DESEN: Lazy<Regex> = Lazy::new(|| {
        Regex::new(r"^P(?:(\d+)D)?T?(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?$").unwrap()
    });
    let Some(e) = DESEN.captures(iso) else { return String::new() };
    let sayi = |i: usize| -> u64 { e.get(i).and_then(|m| m.as_str().parse().ok()).unwrap_or(0) };
    let (gun, saat, dakika, saniye) = (sayi(1), sayi(2), sayi(3), sayi(4));
    let saat = saat + gun * 24;
    if saat > 0 {
        format!("{saat}:{dakika:02}:{saniye:02}")
    } else {
        format!("{dakika}:{saniye:02}")
    }
}

fn metin(v: &Value) -> String {
    v.as_str().unwrap_or("").to_string()
}

/// Kapak resmi: medium > high > default.
fn kapak(snippet: &Value) -> String {
    let resimler = &snippet["thumbnails"];
    ["medium", "high", "default"]
        .iter()
        .find_map(|b| resimler[*b]["url"].as_str())
        .unwrap_or("")
        .to_string()
}

fn sarki_olustur(video_id: &str, snippet: &Value, ayrinti: &HashMap<String, Ayrinti>) -> Sarki {
    let ek = ayrinti.get(video_id);
    let kanal = snippet["videoOwnerChannelTitle"]
        .as_str()
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| snippet["channelTitle"].as_str().unwrap_or(""));
    Sarki {
        id: video_id.to_string(),
        baslik: metin(&snippet["title"]),
        kanal: kanal.to_string(),
        kapak: kapak(snippet),
        sure: ek.map(|a| a.sure.clone()).unwrap_or_default(),
        lisans_cc: ek.map(|a| a.lisans_cc).unwrap_or(false),
        gomulebilir: ek.map(|a| a.gomulebilir).unwrap_or(true),
    }
}

/// HTML karakter kodlarını çözer ("90&#39;s" -> "90's"). YouTube'un search uç noktası
/// başlık ve kanal adlarını bu şekilde kodlanmış gönderir; playlist uçları göndermez.
fn html_coz(metin: &str) -> String {
    if !metin.contains('&') {
        return metin.to_string();
    }
    let mut sonuc = String::with_capacity(metin.len());
    let mut kalan = metin;
    while let Some(i) = kalan.find('&') {
        sonuc.push_str(&kalan[..i]);
        kalan = &kalan[i..];
        // En uzun kod "&#x10FFFF;" gibi; noktalı virgülü yakın çevrede ara
        let cozulen = kalan[1..].find(';').filter(|&j| j <= 10).and_then(|j| {
            let ad = &kalan[1..=j];
            let karakter = match ad {
                "amp" => Some('&'),
                "lt" => Some('<'),
                "gt" => Some('>'),
                "quot" => Some('"'),
                "apos" => Some('\''),
                "nbsp" => Some('\u{a0}'),
                _ => ad
                    .strip_prefix("#x")
                    .or_else(|| ad.strip_prefix("#X"))
                    .and_then(|h| u32::from_str_radix(h, 16).ok())
                    .or_else(|| ad.strip_prefix('#').and_then(|d| d.parse().ok()))
                    .and_then(char::from_u32),
            }?;
            Some((karakter, j + 2))
        });
        match cozulen {
            Some((k, uzunluk)) => {
                sonuc.push(k);
                kalan = &kalan[uzunluk..];
            }
            None => {
                // Tanınmayan kod: olduğu gibi bırak
                sonuc.push('&');
                kalan = &kalan[1..];
            }
        }
    }
    sonuc.push_str(kalan);
    sonuc
}

/// Tek bir (en fazla 50'lik) grubun ayrıntıları.
async fn ayrinti_grubu(grup: Vec<String>, token: Option<String>) -> Result<Vec<(String, Ayrinti)>, String> {
    let veri = istek(
        "videos",
        token.as_deref(),
        vec![
            ("part", "contentDetails,status".into()),
            ("id", grup.join(",")),
            ("maxResults", "50".into()),
            ("fields", AYRINTI_ALANLARI.into()),
        ],
    )
    .await?;
    let ogeler = veri["items"].as_array().cloned().unwrap_or_default();
    Ok(ogeler
        .iter()
        .filter_map(|v| {
            let id = v["id"].as_str()?.to_string();
            let durum = &v["status"];
            Some((
                id,
                Ayrinti {
                    sure: sure_cevir(v["contentDetails"]["duration"].as_str().unwrap_or("")),
                    lisans_cc: durum["license"].as_str() == Some("creativeCommon"),
                    // Sahibi başka sitelerde oynatmayı kapatmışsa false gelir
                    gomulebilir: durum["embeddable"].as_bool().unwrap_or(true),
                },
            ))
        })
        .collect())
}

/// Süre ve lisans bilgisini 50'şerli gruplar halinde, gruplar paralel olacak şekilde çeker.
async fn video_ayrintilari(
    video_idleri: &[String],
    token: Option<String>,
) -> Result<HashMap<String, Ayrinti>, String> {
    let isler = video_idleri
        .chunks(50)
        .map(|g| ayrinti_grubu(g.to_vec(), token.clone()));
    let sonuclar = futures::future::try_join_all(isler).await?;
    Ok(sonuclar.into_iter().flatten().collect())
}

// ---------- Arama ----------

/// YouTube'da video arar (50'şerli sayfalar). Her arama 100 kota birimi harcar.
#[tauri::command(rename_all = "snake_case")]
pub async fn ara(
    sorgu: String,
    sadece_cc: Option<bool>,
    sayfa: Option<String>,
) -> Result<AramaSonucu, String> {
    let sadece_cc = sadece_cc.unwrap_or(false);
    let sayfa = sayfa.filter(|s| !s.is_empty());
    let anahtar = (sorgu.clone(), sadece_cc, sayfa.clone());
    if let Some(s) = onbellekten(&ARAMA_ONBELLEGI, &anahtar) {
        return Ok(s);
    }

    let mut p: Parametreler = vec![
        ("part", "snippet".into()),
        ("q", sorgu),
        ("type", "video".into()),
        ("maxResults", "50".into()),
        ("videoEmbeddable", "true".into()),
    ];
    if sadece_cc {
        p.push(("videoLicense", "creativeCommon".into()));
    }
    if let Some(s) = &sayfa {
        p.push(("pageToken", s.clone()));
    }
    // Arama her zaman API anahtarıyla yapılır.
    let veri = istek("search", None, p).await?;

    // Sanatçı aramalarında kanal/playlist de gelebilir; sadece videoları al
    let ham: Vec<(String, Value)> = veri["items"]
        .as_array()
        .map(|a| {
            a.iter()
                .filter_map(|o| Some((o["id"]["videoId"].as_str()?.to_string(), o["snippet"].clone())))
                .collect()
        })
        .unwrap_or_default();
    let idler: Vec<String> = ham.iter().map(|(v, _)| v.clone()).collect();
    let ayrinti = video_ayrintilari(&idler, None).await?;

    let sonuc = AramaSonucu {
        sarkilar: ham
            .iter()
            .map(|(v, s)| {
                let mut sarki = sarki_olustur(v, s, &ayrinti);
                // Arama cevabındaki "&#39;" gibi kodları gerçek karakterlere çevir
                sarki.baslik = html_coz(&sarki.baslik);
                sarki.kanal = html_coz(&sarki.kanal);
                sarki
            })
            .collect(),
        sonraki_sayfa: veri["nextPageToken"].as_str().map(String::from),
        onceki_sayfa: veri["prevPageToken"].as_str().map(String::from),
    };
    onbellege(&ARAMA_ONBELLEGI, anahtar, sonuc.clone(), ARAMA_ONBELLEK_SINIRI);
    Ok(sonuc)
}

// ---------- Playlist ----------

async fn playlist_bilgisi(playlist_id: &str, token: Option<&str>) -> Result<PlaylistBilgi, String> {
    if playlist_id == BEGENILENLER {
        return Ok(PlaylistBilgi {
            id: playlist_id.into(),
            baslik: "Beğendiğin videolar".into(),
            kanal: "Sen".into(),
            kapak: String::new(),
            adet: None,
        });
    }
    let veri = istek(
        "playlists",
        token,
        vec![("part", "snippet,contentDetails".into()), ("id", playlist_id.into())],
    )
    .await?;
    let Some(oge) = veri["items"].as_array().and_then(|a| a.first()) else {
        return Err(if token.is_some() {
            "Playlist bulunamadı ya da bu hesapla erişim izni yok.".into()
        } else {
            "Playlist bulunamadı. Gizli (private) bir playlistse önce Google ile giriş yap; \
ya da playlisti 'Herkese açık' veya 'Liste dışı' yap."
                .into()
        });
    };
    let sn = &oge["snippet"];
    Ok(PlaylistBilgi {
        id: playlist_id.into(),
        baslik: metin(&sn["title"]),
        kanal: metin(&sn["channelTitle"]),
        kapak: kapak(sn),
        adet: oge["contentDetails"]["itemCount"].as_u64(),
    })
}

/// Sayfalar sırayla gelir; her sayfa gelir gelmez süre isteği arka planda başlatılır.
async fn playlist_sarkilari(playlist_id: &str, token: Option<&str>) -> Result<Vec<Sarki>, String> {
    let mut ham: Vec<(String, Value)> = Vec::new();
    let mut bekleyenler = Vec::new();
    let mut sayfa: Option<String> = None;

    while ham.len() < EN_FAZLA_SARKI {
        let mut p: Parametreler = vec![
            ("part", "snippet".into()),
            ("playlistId", playlist_id.into()),
            ("maxResults", "50".into()),
            ("fields", SARKI_ALANLARI.into()),
        ];
        if let Some(s) = &sayfa {
            p.push(("pageToken", s.clone()));
        }
        let veri = istek("playlistItems", token, p).await?;

        let mut bu_sayfa = Vec::new();
        for oge in veri["items"].as_array().into_iter().flatten() {
            let sn = &oge["snippet"];
            // Silinmiş/gizli videoların kapağı olmaz; atla
            let kapak_var = sn["thumbnails"].as_object().is_some_and(|o| !o.is_empty());
            let Some(vid) = sn["resourceId"]["videoId"].as_str() else { continue };
            if !kapak_var {
                continue;
            }
            bu_sayfa.push((vid.to_string(), sn.clone()));
        }
        if !bu_sayfa.is_empty() {
            let idler: Vec<String> = bu_sayfa.iter().map(|(v, _)| v.clone()).collect();
            let t = token.map(String::from);
            bekleyenler.push(tokio::spawn(async move { video_ayrintilari(&idler, t).await }));
        }
        ham.extend(bu_sayfa);

        sayfa = veri["nextPageToken"].as_str().map(String::from);
        if sayfa.is_none() {
            break;
        }
    }
    ham.truncate(EN_FAZLA_SARKI);

    let mut ayrinti = HashMap::new();
    for is_ in bekleyenler {
        let sonuc = is_.await.map_err(|_| "Video ayrıntıları alınamadı.".to_string())??;
        ayrinti.extend(sonuc);
    }
    Ok(ham.iter().map(|(v, s)| sarki_olustur(v, s, &ayrinti)).collect())
}

/// Playlist bilgisi ve şarkılarını paralel getirir; sonuç 10 dakika önbellekte tutulur.
#[tauri::command(rename_all = "snake_case")]
pub async fn playlist_getir(girdi: String) -> Result<PlaylistSonucu, String> {
    let playlist_id = playlist_id_bul(&girdi)
        .ok_or_else(|| "Geçerli bir YouTube playlist linki ya da kimliği girin.".to_string())?;
    let token = crate::oauth::gecerli_token().await;

    if playlist_id == BEGENILENLER && token.is_none() {
        return Err("Beğendiğin videoları görmek için Google ile giriş yapmalısın.".into());
    }

    let anahtar = (playlist_id.clone(), token.is_some());
    if let Some(s) = onbellekten(&PLAYLIST_ONBELLEGI, &anahtar) {
        return Ok(s);
    }

    let t = token.as_deref();
    let (bilgi, sarkilar) = tokio::join!(
        playlist_bilgisi(&playlist_id, t),
        playlist_sarkilari(&playlist_id, t)
    );
    let mut bilgi = bilgi?; // Önce bilgi hatası (ör. bulunamadı) gösterilir
    let sarkilar = sarkilar?;
    if bilgi.kapak.is_empty() {
        if let Some(ilk) = sarkilar.first() {
            bilgi.kapak = ilk.kapak.clone();
        }
    }

    let sonuc = PlaylistSonucu { bilgi, sarkilar };
    onbellege(&PLAYLIST_ONBELLEGI, anahtar, sonuc.clone(), PLAYLIST_ONBELLEK_SINIRI);
    Ok(sonuc)
}

/// Giriş yapan kullanıcının playlistleri; en başta "Beğendiğin videolar".
#[tauri::command(rename_all = "snake_case")]
pub async fn playlistlerim() -> Result<Vec<PlaylistKarti>, String> {
    let token = crate::oauth::gecerli_token()
        .await
        .ok_or_else(|| "Önce Google ile giriş yapmalısın.".to_string())?;

    let mut listeler = vec![PlaylistKarti {
        id: BEGENILENLER.into(),
        baslik: "Beğendiğin videolar".into(),
        kapak: String::new(),
        adet: None,
        ozel: true,
    }];
    let mut sayfa: Option<String> = None;
    loop {
        let mut p: Parametreler = vec![
            ("part", "snippet,contentDetails".into()),
            ("mine", "true".into()),
            ("maxResults", "50".into()),
        ];
        if let Some(s) = &sayfa {
            p.push(("pageToken", s.clone()));
        }
        let veri = match istek("playlists", Some(&token), p).await {
            Ok(v) => v,
            Err(h) => {
                // Kanalı olmayan hesaplarda "channel not found" döner; beğenilenler yine gösterilir
                let k = h.to_lowercase();
                if k.contains("channel") && k.contains("not found") {
                    break;
                }
                return Err(h);
            }
        };
        for oge in veri["items"].as_array().into_iter().flatten() {
            listeler.push(PlaylistKarti {
                id: metin(&oge["id"]),
                baslik: metin(&oge["snippet"]["title"]),
                kapak: kapak(&oge["snippet"]),
                adet: oge["contentDetails"]["itemCount"].as_u64(),
                ozel: false,
            });
        }
        sayfa = veri["nextPageToken"].as_str().map(String::from);
        if sayfa.is_none() {
            break;
        }
    }
    Ok(listeler)
}

// ---------- Profil ----------

const PROFIL_ALANLARI: &str = "items(snippet(title,thumbnails(default/url,medium/url,high/url)))";

/// channels.list cevabından profili çıkarır; kanal yoksa None.
fn profil_ayristir(veri: &Value) -> Option<Profil> {
    let sn = &veri["items"].as_array()?.first()?["snippet"];
    let resimler = &sn["thumbnails"];
    let resim = ["medium", "default", "high"]
        .iter()
        .find_map(|b| resimler[*b]["url"].as_str().filter(|u| !u.is_empty()))
        .map(String::from);
    Some(Profil {
        ad: metin(&sn["title"]),
        resim,
    })
}

/// Profil önbelleğini temizler (çıkışta ve yeni girişte oauth.rs çağırır).
pub fn profil_unut() {
    PROFIL_KUSAGI.fetch_add(1, Ordering::SeqCst);
    if let Ok(mut p) = PROFIL_ONBELLEGI.lock() {
        *p = None;
    }
}

/// Giriş yapan kullanıcının adı ve resmi. Giriş yoksa ya da hesabın kanalı yoksa None.
#[tauri::command(rename_all = "snake_case")]
pub async fn profil() -> Result<Option<Profil>, String> {
    let kusak = PROFIL_KUSAGI.load(Ordering::SeqCst);
    if let Some(p) = PROFIL_ONBELLEGI.lock().ok().and_then(|p| p.clone()) {
        return Ok(p);
    }
    let Some(token) = crate::oauth::gecerli_token().await else {
        return Ok(None);
    };
    let veri = istek(
        "channels",
        Some(&token),
        vec![
            ("part", "snippet".into()),
            ("mine", "true".into()),
            ("fields", PROFIL_ALANLARI.into()),
        ],
    )
    .await
    .map_err(|h| format!("Profil bilgisi alınamadı: {h}"))?;
    let sonuc = profil_ayristir(&veri);
    if let Ok(mut p) = PROFIL_ONBELLEGI.lock() {
        if PROFIL_KUSAGI.load(Ordering::SeqCst) == kusak {
            *p = Some(sonuc.clone());
        }
    }
    Ok(sonuc)
}

#[cfg(test)]
mod testler {
    use super::*;

    #[test]
    fn sure_ve_kimlik() {
        assert_eq!(sure_cevir("PT3M45S"), "3:45");
        assert_eq!(sure_cevir("PT1H2M3S"), "1:02:03");
        assert_eq!(sure_cevir("P1DT1M"), "24:01:00");
        assert_eq!(sure_cevir("x"), "");
        assert_eq!(
            playlist_id_bul("https://music.youtube.com/playlist?list=PLabc-_123XYZ&si=1").as_deref(),
            Some("PLabc-_123XYZ")
        );
        assert_eq!(playlist_id_bul("LL").as_deref(), Some("LL"));
        assert_eq!(playlist_id_bul("kisa"), None);
    }

    #[test]
    fn html_kodlari() {
        assert_eq!(html_coz("90&#39;s Chill Lofi"), "90's Chill Lofi");
        assert_eq!(html_coz("Rock &amp; Roll &quot;Live&quot;"), "Rock & Roll \"Live\"");
        assert_eq!(html_coz("a &lt;b&gt; &#x27;c&#x27; &#8211; d"), "a <b> 'c' – d");
        assert_eq!(html_coz("Türkçe başlık"), "Türkçe başlık");
        // Tanınmayan / yarım kodlar olduğu gibi kalır
        assert_eq!(html_coz("R&B &unknown; & tek"), "R&B &unknown; & tek");
        assert_eq!(html_coz("son &amp"), "son &amp");
        assert_eq!(html_coz("&#1114112;"), "&#1114112;");
    }

    #[test]
    fn profil_json() {
        let v = serde_json::json!({"items": [{"snippet": {
            "title": "Ali Veli",
            "thumbnails": {
                "default": {"url": "https://x/d.jpg"},
                "medium": {"url": "https://x/m.jpg"},
                "high": {"url": "https://x/h.jpg"}
            }
        }}]});
        assert_eq!(
            profil_ayristir(&v),
            Some(Profil { ad: "Ali Veli".into(), resim: Some("https://x/m.jpg".into()) })
        );
        // medium yoksa default, o da yoksa high
        let v = serde_json::json!({"items": [{"snippet": {"title": "A",
            "thumbnails": {"default": {"url": "d"}, "high": {"url": "h"}}}}]});
        assert_eq!(profil_ayristir(&v).unwrap().resim.as_deref(), Some("d"));
        let v = serde_json::json!({"items": [{"snippet": {"title": "A",
            "thumbnails": {"high": {"url": "h"}}}}]});
        assert_eq!(profil_ayristir(&v).unwrap().resim.as_deref(), Some("h"));
        // Resim yok
        let v = serde_json::json!({"items": [{"snippet": {"title": "A"}}]});
        assert_eq!(profil_ayristir(&v), Some(Profil { ad: "A".into(), resim: None }));
        // Kanal yok
        assert_eq!(profil_ayristir(&serde_json::json!({"items": []})), None);
        assert_eq!(profil_ayristir(&serde_json::json!({})), None);
    }

    /// Gerçek API ile dener (kota harcar): cargo test --lib youtube -- --ignored --nocapture
    #[tokio::test]
    #[ignore]
    async fn gercek_api() {
        crate::ayarlar::yukle();

        let s1 = ara("lofi".into(), Some(false), None).await.expect("arama");
        let sureli = s1.sarkilar.iter().filter(|s| !s.sure.is_empty()).count();
        println!("arama 1: {} sonuç, {} süreli, sonraki={}", s1.sarkilar.len(), sureli, s1.sonraki_sayfa.is_some());
        assert!(s1.sarkilar.len() >= 40);
        assert!(s1.sonraki_sayfa.is_some());

        let s2 = ara("lofi".into(), Some(false), s1.sonraki_sayfa.clone()).await.expect("sayfa 2");
        println!("arama 2: {} sonuç, onceki={}", s2.sarkilar.len(), s2.onceki_sayfa.is_some());
        assert!(!s2.sarkilar.is_empty());

        // Önbellek: aynı çağrı istek atmadan dönmeli
        let t = Instant::now();
        let _ = ara("lofi".into(), Some(false), None).await.expect("önbellek");
        println!("önbellekten: {:?}", t.elapsed());

        let cc = ara("lofi".into(), Some(true), None).await.expect("cc");
        let cc_say = cc.sarkilar.iter().filter(|s| s.lisans_cc).count();
        println!("cc: {} sonuç, {} lisans_cc", cc.sarkilar.len(), cc_say);
        assert!(!cc.sarkilar.is_empty());

        let t = Instant::now();
        let pl = playlist_getir("https://www.youtube.com/playlist?list=PLFgquLnL59alCl_2TQvOiD5Vgm1hCaGSI".into())
            .await
            .expect("playlist");
        let pl_sureli = pl.sarkilar.iter().filter(|s| !s.sure.is_empty()).count();
        println!(
            "playlist '{}' ({}): {} şarkı, {} süreli, adet={:?}, kapak={}, {:?}",
            pl.bilgi.baslik,
            pl.bilgi.kanal,
            pl.sarkilar.len(),
            pl_sureli,
            pl.bilgi.adet,
            !pl.bilgi.kapak.is_empty(),
            t.elapsed()
        );
        assert!(!pl.sarkilar.is_empty());
        assert!(pl_sureli > 0);

        // Token yokken LL ve playlistlerim hata vermeli (istek atmadan)
        if crate::oauth::gecerli_token().await.is_none() {
            assert!(playlist_getir("LL".into()).await.is_err());
            assert!(playlistlerim().await.is_err());
        }
    }
}
