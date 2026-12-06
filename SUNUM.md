# MüzikApp: Sunum Notları (≈ 5–6 dakika)

## Hazırlık (sunumdan önce)
- [ ] Sunucuyu başlat: `.\.venv\Scripts\python app.py`
- [ ] Tarayıcıda **127.0.0.1:5000** açık, Google ile **giriş yapılmış** olsun
- [ ] Telefon aynı Wi-Fi'de, terminaldeki telefon adresi açık olsun
- [ ] Çalınabildiğini bildiğin 2–3 şarkı seç (soluk görünmeyenler)
- [ ] Ses açık, bildirimler kapalı
- [ ] İnternet giderse diye ekran görüntüleri yedekte dursun

---

## 1. Giriş: Problem (30 sn)
> "YouTube'daki playlistlerimi düzenli bir listede görüp hem dinleyebileceğim hem videosunu izleyebileceğim, telefonda ve bilgisayarda aynı çalışan bir uygulama bulamadım. Bu yüzden Python ile kendim yaptım."

## 2. Canlı demo (3 dk)
1. **Playlist linkiyle açma:** Bir playlist linki yapıştır → şarkılar kapak ve süreleriyle gelsin.
   - *"166 şarkılık bir playlist ilk başta 9 saniyede açılıyordu, optimize ederek 2 saniyeye indirdim. Tekrar açınca önbellekten anında geliyor."* → aynı playlisti tekrar aç, anında gelsin.
2. **Google ile giriş → Playlistlerim:** Kendi playlistlerin ve "Beğendiğin videolar".
3. **Çalma:** Bir şarkıya tıkla → çalsın. Sonra **arama yap**: *"Sayfa değişti ama müzik durmadı."*
4. **Karıştır / Tekrarla / Seçilileri çal:** 2–3 şarkı seç → "Seçilileri çal".
5. **Büyük video modu** (⛶).
6. **Telefon:** Telefonda aynı uygulamayı göster; kilit ekranındaki şarkı adı ve ileri/geri tuşları.
7. **Çalınamayan şarkı:** Soluk bir şarkıya tıkla → mesaj ve "YouTube'da aç" linki.
   - *"Bazı plak şirketleri şarkılarının YouTube dışında çalınmasını engelliyor. Uygulama bunu algılıyor ve kullanıcıya açıklıyor."*

<!-- Kendi eklediğin bölümleri buraya ekle -->

## 3. Nasıl çalışıyor? (1 dk)
README'deki mimari şemayı göster:
- **Flask** sunucusu sayfaları üretiyor.
- **YouTube Data API** ile playlist ve arama verisi çekiliyor.
- **Google OAuth 2.0** ile giriş yapılıyor: sadece **okuma** izni isteniyor.
- Oynatma YouTube'un **resmi oynatıcısıyla** yapılıyor.
- Sayfalar JavaScript ile yenilenmeden yükleniyor, böylece müzik kesilmiyor.

## 4. Karşılaştığım sorunlar (1 dk)
En ilginç 2–3 tanesini anlat (README'deki tablodan):
- **Yavaşlık:** 9 sn → 2 sn (paralel istekler, bağlantıyı açık tutma, önbellek)
- **Yanlış şarkı çalması:** hata kodu 150'yi bulup çözmek
- **Google girişi:** iki farklı Cloud projesi yüzünden çıkan hata

## 5. Kapanış (15 sn)
> "Sonraki adım olarak uygulamayı internete yükleyip herkesin telefonundan kullanabileceği hale getirmek istiyorum."

---

## Gelebilecek sorular
| Soru | Cevap |
|---|---|
| Neden Flask? | Hafif ve öğrenmesi kolay; hem bilgisayarda hem telefonda tarayıcıdan çalışıyor. |
| Şifreni uygulama görüyor mu? | Hayır. Giriş Google'ın kendi sayfasında yapılıyor; uygulama sadece Google'ın verdiği okuma iznini (token) alıyor. |
| Anahtarlar nerede? | `.env` dosyasında; koda ve GitHub'a girmiyor. |
| Neden bazı şarkılar çalmıyor? | Sahibi YouTube dışında çalınmayı kapatmış (hata 150); bunu aşmak kurallara aykırı. |
| Kaç kişi kullanabilir? | Şu an test modunda 100 kişiye kadar; daha fazlası için Google'ın uygulama doğrulaması gerekiyor. |
