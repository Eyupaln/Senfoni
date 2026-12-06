# MüzikApp: Figma Tasarım Rehberi

Bu dosya Figma'da çizmen gereken her şeyi listeler. Tasarım bitince Figma linkini bana ver, kodu tasarıma göre güncellerim.

---

## 1. Frame (ekran) boyutları

Her ekranı **iki boyutta** çiz:

| Cihaz | Frame boyutu |
|---|---|
| 📱 Telefon | **390 × 844** (iPhone 14) |
| 💻 Masaüstü | **1280 × 800** |

---

## 2. Çizilecek ekranlar

### Ekran 1: Ana sayfa
- Üst bar (aşağıda bileşen olarak var)
- Başlık: "Playlistini getir"
- Kısa açıklama: "YouTube veya YouTube Music'teki playlistinin linkini yapıştır."
- Link yapıştırma kutusu ve **Aç** butonu
- "ya da" ayracı ve **Google ile giriş** butonu
- *(İsteğe bağlı)* "Son açılan playlistler" alanı. Çizersen kodlarım.

### Ekran 2: Playlist sayfası
- Üst bar
- **Playlist başlığı alanı:** kapak resmi (16:9), "Playlist" etiketi, playlist adı, "Kanal adı · 42 şarkı", **▶ Tümünü çal** butonu
- **Şarkı listesi** (Şarkı satırı bileşeni alt alta, en az 8 satır çiz)
- Bir satırı **"şu an çalıyor"** durumunda göster
- Altta **Oynatıcı**

### Ekran 3: Arama sonuçları
- Üst bar (arama kutusu dolu: "tarkan")
- Başlık: `"tarkan" için sonuçlar`
- **Filtre çipleri:** `Tümü` ve `İndirilebilir (CC)`. Biri seçili, biri seçili değil.
- Şarkı listesi (birkaç satırda **CC rozeti** olsun)
- Altta Oynatıcı

### Ekran 4: Büyük video modu
- Video ekranın büyük kısmını kaplar
- Altta oynatıcı kontrolleri durur

### Ekran 5: Playlistlerim (Google ile giriş yapınca)
- Üst bar (sağda "Playlistlerim" ve "Çıkış")
- Başlık: "Playlistlerim"
- **Playlist kartları ızgarası:** masaüstünde 4-5 sütun, telefonda 2 sütun
- İlk kart her zaman **"Beğendiğin videolar"**. Kapak resmi yok, kendine özel bir görsel tasarla (ör. kalp ikonu + renk geçişi).

### Ekran 6: Durum ekranları (küçük de olabilir)
- **Hata kutusu:** "Playlist bulunamadı..." gibi
- **Boş sonuç:** "Sonuç bulunamadı."
- **Yükleniyor:** spinner ya da iskelet satırlar

---

## 3. Bileşenler (Figma'da Component yap)

Adlar koddaki sınıf adlarıyla aynı. Figma'da da bu adları kullanırsan eşleştirmek kolay olur.

### `ust-bar`: Üst bar
- Logo / uygulama adı (solda)
- `arama-kutusu`: placeholder "Şarkı, sanatçı ara..."
- `hesap` (sağda), iki durumu var:
  - **Giriş yapılmamış:** `giris-butonu` "Google ile giriş"
  - **Giriş yapılmış:** "Playlistlerim" linki + "Çıkış" linki
- Yükseklik önerisi: ~56px
- Telefonda arama kutusu alt satıra iner (logo + hesap üstte, arama altta)

### `playlist-karti`: Playlist kartı
| Parça | İçerik |
|---|---|
| Kapak | 16:9 |
| `kart-baslik` | "Spor yaparken basmalık💪🏻" (emoji olabilir!) |
| `kart-alt` | "166 şarkı" |

**Variant:** `Normal` · `Beğendiğin videolar` (özel kapak)

### Ana sayfadaki büyük giriş butonu
"Google ile giriş yap, playlistlerin otomatik gelsin". Google'ın kuralına göre butonda Google logosu kullanacaksan [Google'ın resmi buton tasarımına](https://developers.google.com/identity/branding-guidelines) uymalısın. Logo kullanmazsan serbestsin.

### `sarki`: Şarkı satırı ⭐ en önemli bileşen
| Parça | İçerik | Not |
|---|---|---|
| `sira` | 1, 2, 3... | |
| `kapak` | Video kapağı | **16:9 oranında** (YouTube kapakları kare değil) |
| `sarki-baslik` | "Şımarık" | Uzun olabilir, tek satırda "..." ile kesilir |
| `sarki-kanal` | "Tarkan" | |
| `rozet-cc` | "CC" | Sadece bazı şarkılarda var |
| `sure` | "3:45" | |

**Durumlar (variant):** `Normal` · `Hover` · `Çalıyor`

> Uzun başlıkları da dene: YouTube başlıkları genelde "Tarkan - Şımarık (Official Video) [4K]" gibi uzundur.

### `oynatici`: Alt oynatıcı ⭐
| Parça | İçerik |
|---|---|
| `video-kutusu` | YouTube videosu (siyah kutu olarak çiz) |
| `calan-bilgi` | Küçük kapak + şarkı adı + kanal adı |
| `butonlar` | ⏮ Önceki · ▶/⏸ Oynat-Duraklat · ⏭ Sonraki · ⛶ Büyüt |

**Durumlar:** `Çalıyor` · `Duraklatıldı` · `Büyük mod`

> ⚠️ **ZORUNLU KURAL:** YouTube kurallarına göre video kutusu **en az 200 × 200 px** olmalı ve **gizlenemez**. Sadece ses çalan küçük bir bar tasarlayamayız. Video kutusu her zaman görünür kalmalı.
> - Masaüstü öneri: video kutusu **356 × 200** (16:9)
> - Telefon öneri: **tam genişlik × 200**

### `filtre`: Filtre çipi
Durumlar: `Seçili` · `Seçili değil`

### Butonlar
- Ana buton (Aç, Tümünü çal)
- Yuvarlak ikon butonu (oynatıcıdakiler): dokunma alanı en az **44 × 44 px**

### `hata-kutusu`: Hata mesajı

---

## 4. Stil (Figma'da Style / Variable olarak tanımla)

Bunları tanımlarsan koda birebir aktarırım:

**Renkler**
- Arka plan
- Yüzey (kartlar, oynatıcı, arama kutusu)
- Ana yazı rengi
- Soluk yazı rengi (kanal adı, süre)
- Vurgu rengi (çalan şarkı, ana butonlar)
- Hata rengi

**Yazı tipleri**
- Font adı (Google Fonts'ta olan bir font seç, örn. Inter, Poppins, Manrope)
- Boyutlar: Büyük başlık · Başlık · Normal yazı · Küçük yazı

**Diğer**
- Köşe yuvarlaklığı (radius) değerleri
- Boşluklar (8'in katları önerilir: 8, 16, 24, 32)

---

## 5. Diğer gerekenler
- [ ] **Uygulama adı** ("MüzikApp" geçici isim, istediğin adı koy)
- [ ] **Logo**: SVG olarak dışa aktar
- [ ] **Uygulama ikonu**: 512 × 512 PNG (telefon ana ekranı ve masaüstü penceresi için)
- [ ] İkonlar (oynat, duraklat, ileri, geri, büyüt, ara): SVG olarak dışa aktar

---

## 6. Bitince
1. Figma dosyasını **"Anyone with the link can view"** yap.
2. Linki bana gönder.
3. Ben ekranları okuyup `static/style.css` ve şablonları tasarımına göre güncellerim.
