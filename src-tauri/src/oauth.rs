//! Google OAuth 2.0 ile giriş (sistem tarayıcısı + yerel loopback sunucusu + PKCE).
//!
//! Akış:
//! 1. 127.0.0.1:5001'de (meşgulse 5000) küçük bir HTTP sunucusu açılır.
//! 2. Sistem tarayıcısında Google'ın izin sayfası açılır.
//! 3. Google, kullanıcıyı http://127.0.0.1:<port>/oauth2callback?code=..&state=.. adresine yollar.
//! 4. Kod, token adresinde erişim/yenileme anahtarlarıyla değiştirilir ve
//!    %APPDATA%\Senfoni\token.json dosyasına yazılır.
//!
//! ÖNEMLİ (Google Cloud Console ayarı):
//! - OAuth istemcisi "Web application" türündeyse şu iki adres "Yetkili yönlendirme
//!   URI'leri" listesine eklenmiş olmalıdır:
//!     http://127.0.0.1:5001/oauth2callback
//!     http://127.0.0.1:5000/oauth2callback
//! - "Desktop app" türündeki istemcilerde loopback (127.0.0.1) portları otomatik kabul edilir.
//!
//! Gizli değerler (client id/secret, token'lar) asla loglanmaz ve hata metnine konmaz.

use base64::engine::general_purpose::URL_SAFE_NO_PAD;
use base64::Engine;
use once_cell::sync::Lazy;
use rand::Rng;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::{TcpListener, TcpStream};
use tokio::sync::{mpsc, oneshot, Mutex};

const YETKI_ADRESI: &str = "https://accounts.google.com/o/oauth2/v2/auth";
const TOKEN_ADRESI: &str = "https://oauth2.googleapis.com/token";
const IPTAL_ADRESI: &str = "https://oauth2.googleapis.com/revoke";
const KAPSAM: &str = "https://www.googleapis.com/auth/youtube.readonly";
const DONUS_YOLU: &str = "/oauth2callback";
/// Denenecek yerel portlar (sırayla).
const PORTLAR: [u16; 2] = [5001, 5000];
/// Kullanıcının tarayıcıda izin vermesi için en uzun bekleme.
const AZAMI_BEKLEME: Duration = Duration::from_secs(5 * 60);

const AYARSIZ_HATA: &str =
    "Google ile giriş ayarlanmadı: .env dosyasına GOOGLE_CLIENT_ID ve GOOGLE_CLIENT_SECRET ekleyin.";

#[derive(Serialize, Clone, Debug)]
pub struct GirisDurumu {
    /// .env'de GOOGLE_CLIENT_ID ve GOOGLE_CLIENT_SECRET var mı
    pub ayarli: bool,
    /// Kayıtlı (yenilenebilir) token var mı
    pub girisli: bool,
}

/// token.json içeriği.
#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
struct Token {
    access_token: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    refresh_token: Option<String>,
    /// Erişim anahtarının geçersiz sayılacağı an (unix saniye).
    bitis: i64,
}

/// Google token adresinin cevabı.
#[derive(Deserialize)]
struct TokenCevabi {
    access_token: String,
    #[serde(default)]
    refresh_token: Option<String>,
    #[serde(default)]
    expires_in: Option<i64>,
}

/// Bellekteki token. `yuklendi` false ise ilk erişimde dosyadan okunur.
struct Bellek {
    yuklendi: bool,
    token: Option<Token>,
}

/// Tek kilit: aynı anda gelen çağrılarda yalnızca bir yenileme yapılır.
static BELLEK: Lazy<Mutex<Bellek>> = Lazy::new(|| {
    Mutex::new(Bellek {
        yuklendi: false,
        token: None,
    })
});

/// Süren girişin iptal kanalı (yeni giriş eskisini iptal eder).
static SUREN_GIRIS: Lazy<std::sync::Mutex<Option<(u64, oneshot::Sender<()>)>>> =
    Lazy::new(|| std::sync::Mutex::new(None));
static GIRIS_SAYACI: AtomicU64 = AtomicU64::new(1);

// ---------------------------------------------------------------- yardımcılar

fn simdi() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs() as i64)
        .unwrap_or(0)
}

fn istemci_bilgisi() -> Option<(String, String)> {
    Some((
        crate::ayarlar::ayar("GOOGLE_CLIENT_ID")?,
        crate::ayarlar::ayar("GOOGLE_CLIENT_SECRET")?,
    ))
}

fn ayarli_mi() -> bool {
    istemci_bilgisi().is_some()
}

fn token_yolu() -> PathBuf {
    crate::ayarlar::veri_klasoru().join("token.json")
}

fn dosyadan_oku(yol: &Path) -> Option<Token> {
    let metin = std::fs::read_to_string(yol).ok()?;
    serde_json::from_str(&metin).ok()
}

fn dosyaya_yaz(yol: &Path, token: &Token) -> std::io::Result<()> {
    if let Some(k) = yol.parent() {
        std::fs::create_dir_all(k)?;
    }
    let metin = serde_json::to_string_pretty(token).map_err(std::io::Error::other)?;
    std::fs::write(yol, metin)
}

fn dosyayi_sil(yol: &Path) {
    let _ = std::fs::remove_file(yol);
}

/// Bellek henüz dosyadan yüklenmediyse yükler.
fn bellegi_hazirla(b: &mut Bellek) {
    if !b.yuklendi {
        b.token = dosyadan_oku(&token_yolu());
        b.yuklendi = true;
    }
}

/// Google cevabından Token üretir; yeni refresh_token gelmezse eskisini korur.
fn cevaptan_token(cevap: TokenCevabi, eski_refresh: Option<String>) -> Token {
    Token {
        access_token: cevap.access_token,
        refresh_token: cevap.refresh_token.filter(|r| !r.is_empty()).or(eski_refresh),
        bitis: simdi() + cevap.expires_in.unwrap_or(3600) - 60,
    }
}

/// Token'ı hem belleğe hem dosyaya kaydeder (kilit tutulurken çağrılır).
fn kaydet(b: &mut Bellek, token: Token) {
    let _ = dosyaya_yaz(&token_yolu(), &token);
    b.token = Some(token);
    b.yuklendi = true;
}

// ---------------------------------------------------------------- PKCE / URL

/// Rastgele PKCE code_verifier (RFC 7636: 43-128 karakter, ayrılmamış karakterler).
fn kod_dogrulayici() -> String {
    const HARFLER: &[u8] =
        b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-._~";
    let mut r = rand::thread_rng();
    (0..64)
        .map(|_| HARFLER[r.gen_range(0..HARFLER.len())] as char)
        .collect()
}

/// code_challenge = base64url(SHA256(verifier)), dolgusuz.
fn kod_meydan_okumasi(dogrulayici: &str) -> String {
    URL_SAFE_NO_PAD.encode(Sha256::digest(dogrulayici.as_bytes()))
}

/// CSRF'e karşı rastgele state değeri.
fn rastgele_durum() -> String {
    let bayt: [u8; 24] = rand::thread_rng().gen();
    URL_SAFE_NO_PAD.encode(bayt)
}

fn yetki_url(client_id: &str, redirect_uri: &str, durum: &str, meydan: &str) -> String {
    let p = [
        ("client_id", client_id),
        ("redirect_uri", redirect_uri),
        ("response_type", "code"),
        ("scope", KAPSAM),
        ("access_type", "offline"), // refresh_token almak için
        ("prompt", "consent"),
        ("state", durum),
        ("code_challenge", meydan),
        ("code_challenge_method", "S256"),
    ];
    let sorgu: Vec<String> = p
        .iter()
        .map(|(k, v)| format!("{k}={}", urlencoding::encode(v)))
        .collect();
    format!("{YETKI_ADRESI}?{}", sorgu.join("&"))
}

// ---------------------------------------------------------------- yerel sunucu

/// 5001'i, meşgulse 5000'i dinler. İkisi de meşgulse kısa süre yeniden dener
/// (iptal edilen önceki girişin portu bırakması için).
async fn yerel_dinleyici_ac() -> Result<(TcpListener, u16), String> {
    for deneme in 0..10 {
        for port in PORTLAR {
            if let Ok(l) = TcpListener::bind(("127.0.0.1", port)).await {
                return Ok((l, port));
            }
        }
        if deneme < 9 {
            tokio::time::sleep(Duration::from_millis(150)).await;
        }
    }
    Err("Giriş için yerel port açılamadı (5001 ve 5000 meşgul).".into())
}

/// "GET /yol?a=b HTTP/1.1" satırından yol ve sorgu parametrelerini çıkarır.
fn istek_ayristir(satir: &str) -> Option<(String, HashMap<String, String>)> {
    let mut parca = satir.split_whitespace();
    let _yontem = parca.next()?;
    let hedef = parca.next()?;
    let (yol, sorgu) = match hedef.split_once('?') {
        Some((y, s)) => (y, s),
        None => (hedef, ""),
    };
    let mut harita = HashMap::new();
    for cift in sorgu.split('&').filter(|c| !c.is_empty()) {
        let (k, v) = cift.split_once('=').unwrap_or((cift, ""));
        let coz = |s: &str| {
            let s = s.replace('+', " ");
            urlencoding::decode(&s)
                .map(|c| c.into_owned())
                .unwrap_or(s)
        };
        harita.insert(coz(k), coz(v));
    }
    Some((yol.to_string(), harita))
}

/// İstek başlığını (boş satıra kadar, en fazla 8 KB) okur, ilk satırı döndürür.
async fn ilk_satiri_oku(akis: &mut TcpStream) -> Option<String> {
    let mut tampon = Vec::with_capacity(1024);
    let mut parca = [0u8; 1024];
    loop {
        let n = akis.read(&mut parca).await.ok()?;
        if n == 0 {
            break;
        }
        tampon.extend_from_slice(&parca[..n]);
        if tampon.windows(4).any(|w| w == b"\r\n\r\n") || tampon.len() > 8192 {
            break;
        }
    }
    let metin = String::from_utf8_lossy(&tampon);
    metin.lines().next().map(|s| s.to_string())
}

async fn cevap_yaz(akis: &mut TcpStream, durum: &str, govde: &str) {
    let cevap = format!(
        "HTTP/1.1 {durum}\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: {}\r\nCache-Control: no-store\r\nConnection: close\r\n\r\n{govde}",
        govde.len()
    );
    let _ = akis.write_all(cevap.as_bytes()).await;
    let _ = akis.flush().await;
    let _ = akis.shutdown().await;
}

/// Tarayıcıda gösterilen küçük sonuç sayfası (koyu mor tema).
fn sonuc_sayfasi(basarili: bool, mesaj: &str) -> String {
    let baslik = if basarili { "Giriş tamamlandı" } else { "Giriş başarısız" };
    let isaret = if basarili { "&#10003;" } else { "!" };
    format!(
        r#"<!DOCTYPE html><html lang="tr"><head><meta charset="utf-8"><title>Senfoni - {baslik}</title>
<style>body{{margin:0;height:100vh;display:flex;align-items:center;justify-content:center;background:#121018;color:#eee;font-family:"Segoe UI",system-ui,sans-serif}}
.kart{{text-align:center;padding:40px 48px;border-radius:16px;background:#1b1824;box-shadow:0 8px 32px rgba(0,0,0,.4)}}
.isaret{{width:56px;height:56px;margin:0 auto 16px;border-radius:50%;background:#6546E8;color:#fff;font-size:30px;line-height:56px}}
h1{{margin:0 0 8px;font-size:22px;color:#fff}}p{{margin:0;color:#b9b3cc}}</style></head>
<body><div class="kart"><div class="isaret">{isaret}</div><h1>{baslik}</h1><p>{mesaj}</p></div></body></html>"#
    )
}

/// Callback isteği: sorgu parametreleri ve cevabı yazmak için açık bağlantı.
type Donus = (HashMap<String, String>, TcpStream);

/// Bağlantıları kabul eder; /oauth2callback dışındaki isteklere 404 döner.
async fn kabul_dongusu(dinleyici: TcpListener, tx: mpsc::Sender<Donus>) {
    loop {
        let Ok((mut akis, _)) = dinleyici.accept().await else {
            continue;
        };
        let tx = tx.clone();
        // Tarayıcı boş ön bağlantılar açabilir; her bağlantı ayrı ve süre sınırlı okunur.
        tokio::spawn(async move {
            let satir =
                tokio::time::timeout(Duration::from_secs(30), ilk_satiri_oku(&mut akis)).await;
            let Ok(Some(satir)) = satir else { return };
            match istek_ayristir(&satir) {
                Some((yol, sorgu)) if yol == DONUS_YOLU => {
                    let _ = tx.send((sorgu, akis)).await;
                }
                _ => cevap_yaz(&mut akis, "404 Not Found", "Bulunamadı").await,
            }
        });
    }
}

/// Yetki kodunu token'a çevirir.
async fn kodu_degistir(
    client_id: &str,
    client_secret: &str,
    kod: &str,
    dogrulayici: &str,
    redirect_uri: &str,
) -> Result<TokenCevabi, String> {
    const HATA: &str = "Google girişi tamamlanamadı, lütfen tekrar deneyin.";
    let cevap = crate::ayarlar::http()
        .post(TOKEN_ADRESI)
        .form(&[
            ("code", kod),
            ("client_id", client_id),
            ("client_secret", client_secret),
            ("code_verifier", dogrulayici),
            ("redirect_uri", redirect_uri),
            ("grant_type", "authorization_code"),
        ])
        .send()
        .await
        .map_err(|_| HATA.to_string())?;
    if !cevap.status().is_success() {
        return Err(HATA.into());
    }
    cevap.json::<TokenCevabi>().await.map_err(|_| HATA.to_string())
}

/// Giriş akışının asıl gövdesi; dinleyici ve kabul görevi bitince kapanır.
async fn giris_akisi(app: &tauri::AppHandle, iptal: oneshot::Receiver<()>) -> Result<(), String> {
    use tauri_plugin_opener::OpenerExt;

    let (client_id, client_secret) = istemci_bilgisi().ok_or(AYARSIZ_HATA)?;
    let (dinleyici, port) = yerel_dinleyici_ac().await?;
    let redirect_uri = format!("http://127.0.0.1:{port}{DONUS_YOLU}");

    let dogrulayici = kod_dogrulayici();
    let durum = rastgele_durum();
    let url = yetki_url(&client_id, &redirect_uri, &durum, &kod_meydan_okumasi(&dogrulayici));

    let (tx, mut rx) = mpsc::channel::<Donus>(4);
    let kabul = tokio::spawn(kabul_dongusu(dinleyici, tx));
    // Görev hangi yoldan çıkılırsa çıkılsın durdurulur: dinleyici düşer, port serbest kalır.
    struct Durdur(tokio::task::JoinHandle<()>);
    impl Drop for Durdur {
        fn drop(&mut self) {
            self.0.abort();
        }
    }
    let _durdur = Durdur(kabul);

    app.opener()
        .open_url(url, None::<&str>)
        .map_err(|_| "Tarayıcı açılamadı.".to_string())?;

    let gelen = tokio::select! {
        g = rx.recv() => g,
        _ = tokio::time::sleep(AZAMI_BEKLEME) => return Err("Giriş zaman aşımına uğradı.".into()),
        _ = iptal => return Err("Giriş iptal edildi: yeni bir giriş başlatıldı.".into()),
    };
    let Some((sorgu, mut akis)) = gelen else {
        return Err("Giriş için yerel sunucu durdu.".into());
    };

    if sorgu.contains_key("error") {
        let m = "Google ile giriş iptal edildi.";
        cevap_yaz(&mut akis, "200 OK", &sonuc_sayfasi(false, m)).await;
        return Err(m.into());
    }
    if sorgu.get("state").map(String::as_str) != Some(durum.as_str()) {
        let m = "Giriş doğrulanamadı, lütfen tekrar deneyin.";
        cevap_yaz(&mut akis, "400 Bad Request", &sonuc_sayfasi(false, m)).await;
        return Err(m.into());
    }
    let kod = sorgu.get("code").cloned().unwrap_or_default();

    match kodu_degistir(&client_id, &client_secret, &kod, &dogrulayici, &redirect_uri).await {
        Ok(cevap) => {
            {
                let mut b = BELLEK.lock().await;
                bellegi_hazirla(&mut b);
                let eski = b.token.as_ref().and_then(|t| t.refresh_token.clone());
                kaydet(&mut b, cevaptan_token(cevap, eski));
            }
            crate::youtube::profil_unut(); // Hesap değişmiş olabilir
            let sayfa = sonuc_sayfasi(true, "Senfoni'ye dönebilirsin, bu sekmeyi kapatabilirsin.");
            cevap_yaz(&mut akis, "200 OK", &sayfa).await;
            Ok(())
        }
        Err(m) => {
            cevap_yaz(&mut akis, "200 OK", &sonuc_sayfasi(false, &m)).await;
            Err(m)
        }
    }
}

async fn durum_hesapla() -> GirisDurumu {
    let mut b = BELLEK.lock().await;
    bellegi_hazirla(&mut b);
    let girisli = b.token.as_ref().is_some_and(|t| {
        t.refresh_token.as_deref().is_some_and(|r| !r.is_empty()) || simdi() < t.bitis
    });
    GirisDurumu {
        ayarli: ayarli_mi(),
        girisli,
    }
}

// ---------------------------------------------------------------- dış arayüz

/// Geçerli erişim anahtarı; süresi dolmuşsa refresh_token ile yeniler. Giriş yoksa None.
/// youtube.rs bunu çağırır.
pub async fn gecerli_token() -> Option<String> {
    // Kilit yenileme boyunca tutulur: eşzamanlı çağrılarda tek yenileme olur.
    let mut b = BELLEK.lock().await;
    bellegi_hazirla(&mut b);
    let token = b.token.clone()?;
    if simdi() < token.bitis {
        return Some(token.access_token);
    }
    let Some(refresh) = token.refresh_token.clone().filter(|r| !r.is_empty()) else {
        // Yenilenemez, süresi dolmuş anahtar: girişi temizle.
        b.token = None;
        dosyayi_sil(&token_yolu());
        return None;
    };
    let (client_id, client_secret) = istemci_bilgisi()?;
    let cevap = crate::ayarlar::http()
        .post(TOKEN_ADRESI)
        .form(&[
            ("client_id", client_id.as_str()),
            ("client_secret", client_secret.as_str()),
            ("refresh_token", refresh.as_str()),
            ("grant_type", "refresh_token"),
        ])
        .send()
        .await
        .ok()?; // ağ hatası: token korunur, sonra tekrar denenir
    let kod = cevap.status().as_u16();
    if kod == 400 || kod == 401 {
        // İzin geri alınmış ya da refresh_token geçersiz.
        b.token = None;
        dosyayi_sil(&token_yolu());
        return None;
    }
    if !cevap.status().is_success() {
        return None;
    }
    let veri = cevap.json::<TokenCevabi>().await.ok()?;
    let yeni = cevaptan_token(veri, Some(refresh));
    let erisim = yeni.access_token.clone();
    kaydet(&mut b, yeni);
    Some(erisim)
}

#[tauri::command(rename_all = "snake_case")]
pub async fn google_giris(app: tauri::AppHandle) -> Result<GirisDurumu, String> {
    // Masaüstü akışı yerel adres (loopback) yönlendirmesine dayanır; Android'de güvenilir çalışmaz.
    if cfg!(mobile) {
        let _ = &app;
        return Err("Google girişi mobilde henüz yok.".into());
    }
    if !ayarli_mi() {
        return Err(AYARSIZ_HATA.into());
    }
    // Süren bir giriş varsa iptal et; bu girişi kaydet.
    let kimlik = GIRIS_SAYACI.fetch_add(1, Ordering::Relaxed);
    let (iptal_tx, iptal_rx) = oneshot::channel();
    if let Some((_, eski)) = SUREN_GIRIS
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .replace((kimlik, iptal_tx))
    {
        let _ = eski.send(());
    }

    let sonuc = giris_akisi(&app, iptal_rx).await;

    // Kayıt hâlâ bizimse temizle (yeni giriş onu değiştirmiş olabilir).
    {
        let mut s = SUREN_GIRIS.lock().unwrap_or_else(|e| e.into_inner());
        if s.as_ref().is_some_and(|(k, _)| *k == kimlik) {
            *s = None;
        }
    }
    sonuc?;
    Ok(durum_hesapla().await)
}

#[tauri::command(rename_all = "snake_case")]
pub async fn giris_durumu() -> Result<GirisDurumu, String> {
    Ok(durum_hesapla().await)
}

#[tauri::command(rename_all = "snake_case")]
pub async fn cikis() -> Result<GirisDurumu, String> {
    let token = {
        let mut b = BELLEK.lock().await;
        bellegi_hazirla(&mut b);
        dosyayi_sil(&token_yolu());
        b.yuklendi = true;
        b.token.take()
    };
    crate::youtube::profil_unut();
    if let Some(t) = token {
        // İzni Google tarafında da geri al; hata yutulur.
        let anahtar = t
            .refresh_token
            .filter(|r| !r.is_empty())
            .unwrap_or(t.access_token);
        let _ = crate::ayarlar::http()
            .post(IPTAL_ADRESI)
            .form(&[("token", anahtar.as_str())])
            .send()
            .await;
    }
    Ok(durum_hesapla().await)
}

// ---------------------------------------------------------------- testler

#[cfg(test)]
mod testler {
    use super::*;

    #[test]
    fn pkce_meydan_okumasi_rfc7636() {
        // Beklenen değer bağımsız olarak hesaplandı (Python: hashlib.sha256 + urlsafe_b64encode, '=' atılmış)
        assert_eq!(
            kod_meydan_okumasi("dBjftJeZ4CVP-mB92K27uhbUJU2p1r-wW1gFWFOEjXk"),
            "ds6m7b3BphPhC5KVSTwj-8sjyMhumHpOHDawE-oZNgQ"
        );
        let v = kod_dogrulayici();
        assert_eq!(v.len(), 64);
        assert!(v
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || "-._~".contains(c)));
        let m = kod_meydan_okumasi(&v);
        assert_eq!(m.len(), 43);
        assert!(!m.contains('=') && !m.contains('+') && !m.contains('/'));
    }

    #[test]
    fn callback_satiri_ayristirma() {
        let (yol, s) = istek_ayristir(
            "GET /oauth2callback?state=abc%2D1&code=4%2F0Ab_x+y&scope=https%3A%2F%2Fwww.googleapis.com%2Fauth%2Fyoutube.readonly HTTP/1.1",
        )
        .unwrap();
        assert_eq!(yol, "/oauth2callback");
        assert_eq!(s["state"], "abc-1");
        assert_eq!(s["code"], "4/0Ab_x y");
        assert_eq!(s["scope"], KAPSAM);

        let (yol, s) = istek_ayristir("GET /favicon.ico HTTP/1.1").unwrap();
        assert_eq!(yol, "/favicon.ico");
        assert!(s.is_empty());

        let (_, s) = istek_ayristir("GET /oauth2callback?error=access_denied HTTP/1.1").unwrap();
        assert_eq!(s["error"], "access_denied");
        assert!(istek_ayristir("").is_none());
    }

    #[test]
    fn yetki_url_parametreleri() {
        let url = yetki_url("ISTEMCI", "http://127.0.0.1:5001/oauth2callback", "DURUM", "MEYDAN");
        let (taban, sorgu) = url.split_once('?').unwrap();
        assert_eq!(taban, YETKI_ADRESI);
        let (_, p) = istek_ayristir(&format!("GET /?{sorgu} HTTP/1.1")).unwrap();
        assert_eq!(p["redirect_uri"], "http://127.0.0.1:5001/oauth2callback");
        assert_eq!(p["response_type"], "code");
        assert_eq!(p["scope"], KAPSAM);
        assert_eq!(p["access_type"], "offline");
        assert_eq!(p["prompt"], "consent");
        assert_eq!(p["state"], "DURUM");
        assert_eq!(p["code_challenge"], "MEYDAN");
        assert_eq!(p["code_challenge_method"], "S256");
        assert!(p.contains_key("client_id"));
        assert_ne!(rastgele_durum(), rastgele_durum());
    }

    #[tokio::test]
    async fn port_5001_mesgulse_5000() {
        // 5001'i kendimiz tutarız (başka biri tutuyorsa da olur).
        let _tut = std::net::TcpListener::bind(("127.0.0.1", 5001)).ok();
        if std::net::TcpListener::bind(("127.0.0.1", 5000)).is_err() {
            eprintln!("5000 portu bu makinede meşgul; test atlandı");
            return;
        }
        let (l, port) = yerel_dinleyici_ac().await.unwrap();
        assert_eq!(port, 5000);
        drop(l);
        // Bırakılan port yeniden açılabilmeli.
        assert!(std::net::TcpListener::bind(("127.0.0.1", 5000)).is_ok());
    }

    #[tokio::test]
    async fn yerel_sunucu_404_ve_callback() {
        let l = TcpListener::bind(("127.0.0.1", 0)).await.unwrap();
        let adres = l.local_addr().unwrap();
        let (tx, mut rx) = mpsc::channel(4);
        let gorev = tokio::spawn(kabul_dongusu(l, tx));

        let mut a = TcpStream::connect(adres).await.unwrap();
        a.write_all(b"GET /favicon.ico HTTP/1.1\r\nHost: x\r\n\r\n").await.unwrap();
        let mut cevap = String::new();
        a.read_to_string(&mut cevap).await.unwrap();
        assert!(cevap.starts_with("HTTP/1.1 404"));

        let mut b = TcpStream::connect(adres).await.unwrap();
        b.write_all(b"GET /oauth2callback?code=K&state=S HTTP/1.1\r\nHost: x\r\n\r\n")
            .await
            .unwrap();
        let (sorgu, mut akis) = rx.recv().await.unwrap();
        assert_eq!(sorgu["code"], "K");
        assert_eq!(sorgu["state"], "S");
        cevap_yaz(&mut akis, "200 OK", &sonuc_sayfasi(true, "tamam")).await;
        let mut govde = String::new();
        b.read_to_string(&mut govde).await.unwrap();
        assert!(govde.starts_with("HTTP/1.1 200") && govde.contains("#6546E8"));
        gorev.abort();
    }

    #[test]
    fn token_dosyasi_yaz_oku() {
        let klasor = std::env::temp_dir().join(format!("senfoni_oauth_test_{}", rastgele_durum()));
        let yol = klasor.join("token.json");
        assert!(dosyadan_oku(&yol).is_none());

        let t = cevaptan_token(
            TokenCevabi {
                access_token: "erisim".into(),
                refresh_token: Some("yenileme".into()),
                expires_in: Some(3600),
            },
            None,
        );
        assert!((t.bitis - (simdi() + 3540)).abs() <= 2);
        dosyaya_yaz(&yol, &t).unwrap();
        assert_eq!(dosyadan_oku(&yol), Some(t.clone()));

        // Yenilemede refresh_token gelmezse eskisi korunur.
        let t2 = cevaptan_token(
            TokenCevabi {
                access_token: "erisim2".into(),
                refresh_token: None,
                expires_in: None,
            },
            t.refresh_token.clone(),
        );
        assert_eq!(t2.refresh_token.as_deref(), Some("yenileme"));
        dosyaya_yaz(&yol, &t2).unwrap();
        assert_eq!(dosyadan_oku(&yol).unwrap().access_token, "erisim2");

        dosyayi_sil(&yol);
        assert!(dosyadan_oku(&yol).is_none());
        let _ = std::fs::remove_dir_all(&klasor);
    }
}
