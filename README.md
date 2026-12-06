# 🎵 MüzikApp

YouTube playlistlerini tek yerde listeleyen, dinleten ve izleten; bilgisayarda ve telefonda çalışan bir Python (Flask) web uygulaması.

> **Neden yaptım?** Google hesabımdaki YouTube playlistlerini düzenli bir listede görüp hem dinleyebileceğim hem de videosunu izleyebileceğim aynı zamanda da indirebilieceğim , telefonda ve bilgisayarda aynı şekilde çalışan bir uygulama bulamadım. O yüzden kendim yaptım.

---

## Özellikler

| Özellik | Açıklama |
|---|---|
| 🔗 **Playlist linkiyle açma** | YouTube veya YouTube Music playlist linkini yapıştır, şarkılar kapak, süre ve sanatçıyla listelensin |
| 🔐 **Google ile giriş** | Giriş yapınca kendi playlistlerin (gizli olanlar dahil) ve **Beğendiğin videolar** otomatik gelir |
| 🔍 **YouTube araması** | Şarkı veya sanatçı ara; sadece Creative Commons lisanslıları gösterme filtresi |
| ▶️ **Dinle ve izle** | YouTube'un resmi oynatıcısıyla uygulama içinde çalma; büyük video modu |
| 🔀 **Karıştır / 🔁 Tekrarla** | Karıştırma, liste tekrarı ve tek şarkı tekrarı; ayarlar hatırlanır |
| ☑️ **Seçerek çalma** | Şarkıları seçip sadece onları çalma veya sıranın sonuna ekleme |
| 🎧 **Kesintisiz müzik** | Sayfa değişse de müzik durmaz; telefonun kilit ekranında şarkı adı ve ileri/geri |
| 📱 **Telefon + 💻 Masaüstü** | Aynı Wi-Fi'deki telefondan açılır; masaüstünde kendi penceresinde çalışır |
| 🚫 **Çalınamayan şarkılar** | Sahibi YouTube dışında çalınmayı kapattıysa uygulama bunu algılar, nedenini söyler ve "YouTube'da aç" seçeneği sunar |

---

## Kullanılan teknolojiler

- **Python 3** + **Flask**: web sunucusu ve sayfalar
- **YouTube Data API v3**: playlist, arama ve video bilgileri
- **Google OAuth 2.0**: Google ile giriş (sadece okuma izni: `youtube.readonly`)
- **YouTube IFrame Player API**: uygulama içinde çalma
- **HTML + CSS + JavaScript**: arayüz (sayfalar yenilenmeden yüklenir, böylece müzik durmaz)
- **requests**, **python-dotenv**

---

## Mimari

```mermaid
flowchart LR
    K["📱💻 Kullanıcı<br/>(tarayıcı)"] -->|sayfa istekleri| F["Flask sunucusu<br/>app.py"]
    F --> Y["youtube.py<br/>YouTube API istemcisi"]
    F --> G["google_giris.py<br/>OAuth 2.0 girişi"]
    Y -->|API anahtarı veya<br/>kullanıcı token'ı| YT[("YouTube<br/>Data API v3")]
    G -->|giriş / token| GO[("Google<br/>OAuth")]
    K -->|video akışı| P[("YouTube<br/>IFrame oynatıcı")]
```

**İstek akışı (playlist açma):**
1. Kullanıcı linki yapıştırır → `app.py` playlist kimliğini çıkarır.
2. `youtube.py` playlist bilgisini ve şarkıları **paralel** olarak ister. Şarkılar 50'şerli sayfalar halinde gelir; her sayfa gelir gelmez o sayfanın süreleri arka planda istenir.
3. Sonuç 10 dakika önbellekte tutulur; aynı playlist tekrar açılınca YouTube'a hiç gidilmez.
4. Sayfa tarayıcıya gönderilir; şarkıya tıklanınca YouTube oynatıcısı çalar.

### Dosya yapısı

```
MuzikApp/
├── app.py               # Flask uygulaması: sayfalar ve adresler (route'lar)
├── youtube.py           # YouTube Data API ile konuşan fonksiyonlar (hız ve önbellek burada)
├── google_giris.py      # Google ile giriş (OAuth 2.0) akışı
├── masaustu.py          # Masaüstü penceresi (Edge uygulama modu, exe girişi)
├── indirici.py          # İndirme modülü
├── derle.ps1            # Windows exe derleme betiği
├── templates/           # HTML şablonları (Jinja2)
│   ├── base.html        # Ortak iskelet: üst bar + oynatıcı
│   ├── _sarki.html      # Şarkı listesi bileşeni
│   └── ...              # index, playlist, playlistlerim, ara, indirmeler
├── static/
│   ├── oynatici.js      # Oynatıcı, çalma sırası, karıştır/tekrarla, sayfa geçişleri
│   ├── indirici.js      # İndirme modülünün arayüzü
│   ├── style.css        # Görünüm
│   ├── ikon.svg         # Uygulama ikonu
│   └── manifest.webmanifest
├── TASARIM.md           # Figma tasarım rehberi
├── requirements.txt
└── .env.example         # Gerekli anahtarların şablonu (gerçek anahtarlar .env'de)
```

---

## Kurulum

### 1. Paketler
```powershell
python -m venv .venv
.\.venv\Scripts\python -m pip install -r requirements.txt
```

### 2. Google Cloud ayarları
[console.cloud.google.com](https://console.cloud.google.com) üzerinde **tek bir projede**:
1. **YouTube Data API v3**'ü etkinleştir.
2. **Kimlik bilgileri → API anahtarı** oluştur (isteğe bağlı: sadece YouTube Data API ile kısıtla).
3. **Google Auth Platform**: kitle *Harici*, kendi hesabını **test kullanıcısı** olarak ekle.
4. **İstemciler → Web uygulaması** oluştur; yönlendirme adresleri:
   ```
   http://127.0.0.1:5000/oauth2callback
   http://127.0.0.1:5001/oauth2callback
   http://localhost:5000/oauth2callback
   ```

### 3. Anahtarlar
`.env.example` dosyasını `.env` olarak kopyala ve değerleri doldur:
```
YOUTUBE_API_KEY=...
GOOGLE_CLIENT_ID=...
GOOGLE_CLIENT_SECRET=...
```
`FLASK_SECRET_KEY` boş kalabilir; uygulama ilk açılışta kendisi üretir.
> ⚠️ `.env` dosyası `.gitignore`'da; anahtarlar hiçbir yerde paylaşılmamalı.

---

## Çalıştırma

**Web (bilgisayar + telefon):**
```powershell
.\.venv\Scripts\python app.py
```
- Bilgisayar: http://127.0.0.1:5000
- Telefon: terminalde yazan `http://192.168.x.x:5000` adresi (aynı Wi-Fi'de olmalı)

**Masaüstü penceresi:**
```powershell
.\.venv\Scripts\python masaustu.py
```

**Windows uygulaması (exe):**
```powershell
.\derle.ps1
```
Sonuç: `dist\MuzikApp\MuzikApp.exe`. Bu klasörü komple başka bir yere taşıyabilirsiniz; `MuzikApp.exe`'ye çift tıklamak yeterli.

- `.env` ve (varsa) `ffmpeg.exe` exe'nin yanına kopyalanır; ayarlar oradan okunur.
- ffmpeg'i pakete koymadan küçük bir klasör isterseniz: `.\derle.ps1 -FFmpegYok`
- Derleme için PyInstaller gerekir; betik kurulu değilse kendisi kurar.
- Uygulama önce 5001, doluysa 5000 portunu kullanır (Google girişi bu adresler için tanımlı). İkisi de doluysa rastgele bir port seçilir; uygulama çalışır ama Google girişi çalışmayabilir.

---

## Karşılaşılan sorunlar ve çözümleri

| Sorun | Neden | Çözüm |
|---|---|---|
| Playlist **9 saniyede** açılıyordu | 166 şarkı için 9 API isteği sırayla gidiyor, her istekte bağlantı baştan kuruluyordu | Bağlantıyı açık tutma (`requests.Session`), paralel istekler (`ThreadPoolExecutor`), sadece gereken alanları isteme (`fields`), 10 dk önbellek → **2,1 sn**, tekrar açılış **0,01 sn** |
| Tıklanan yerine **farklı şarkı** çalıyordu | Bazı şarkıların sahipleri YouTube dışında çalınmayı engelliyor (hata **150**); kod sessizce sıradakine atlıyordu | Hata algılanıyor, kullanıcıya nedeni ve "YouTube'da aç" linki gösteriliyor; çalınamayanlar işaretlenip otomatik geçişte atlanıyor |
| Sanatçı aramalarında **500 hatası** | YouTube video aramasına kanal sonuçları da karıştırıyor; kanalın video kimliği yok | Sadece `videoId` içeren sonuçlar alınıyor |
| Giriş sonrası **"API not enabled"** | Giriş izni (OAuth) ile API anahtarı farklı Google Cloud projelerindeydi | YouTube Data API, giriş izninin olduğu projede de açıldı |
| Masaüstü penceresinde Google girişi | Google, uygulamalara gömülü tarayıcılarda girişi engelliyor | Masaüstü sürümü Edge'in uygulama modunda açılıyor |
| Kod değişince sayfa bozuluyordu | Sunucu HTML şablonlarını açılışta bir kez okuyordu; yeni JavaScript eski sayfada eksik butonu bulamayıp çöküyordu | `TEMPLATES_AUTO_RELOAD` açıldı; JavaScript eksik elemanlarda çökmeyecek şekilde yazıldı |

---

## Güvenlik ve kurallar
- Google'dan sadece **okuma** izni istenir (`youtube.readonly`); uygulama hesabında hiçbir şeyi değiştiremez.
- Girişte `state` kodu ile sahte geri dönüş istekleri engellenir.
- Çıkış yapınca verilen izin Google tarafında da geri alınır.
- Video oynatıcı YouTube'un kuralına uygun olarak her zaman görünür ve en az 200×200 px'tir.

## Bilinen sınırlar
- Google girişi ev ağı adreslerinden (ör. `192.168.x.x`) çalışmaz; telefonda giriş için uygulamanın internete yüklenmesi gerekir.
- Ücretsiz YouTube API kotası günde yaklaşık 100 aramaya yeter.
- 300'den uzun playlistlerde ilk 300 şarkı gösterilir.
