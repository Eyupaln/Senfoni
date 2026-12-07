# Senfoni Tauri — arayüz ↔ Rust komut sözleşmesi

Arayüz `window.__TAURI__.core.invoke(ad, argümanlar)` ile çağırır (`withGlobalTauri: true`).
Tüm komutlar `rename_all = "snake_case"`: argüman adları JS'de de **snake_case** yazılır
(ör. `{ sadece_cc: true }`). Hata durumunda Promise, Türkçe bir hata metniyle (string) reddedilir.

## Genel
| Komut | Argümanlar | Dönüş |
|---|---|---|
| `ortam_bilgisi` | — | `{youtube_anahtari_var, google_ayarli, indirme_klasoru, env_yolu, yt_dlp_var, ffmpeg_var}` |

## YouTube (`src-tauri/src/youtube.rs`)
`Sarki = {id, baslik, kanal, kapak, sure, lisans_cc, gomulebilir}`

| Komut | Argümanlar | Dönüş |
|---|---|---|
| `ara` | `{sorgu, sadece_cc?: bool, sayfa?: string}` | `{sarkilar: Sarki[], sonraki_sayfa?, onceki_sayfa?}` (50'şerli) |
| `playlist_getir` | `{girdi}` (link, kimlik ya da `"LL"`) | `{bilgi: {id, baslik, kanal, kapak, adet?}, sarkilar: Sarki[]}` |
| `playlistlerim` | — | `[{id, baslik, kapak, adet?, ozel}]` (ilk öğe `LL` "Beğendiğin videolar") |

## Google OAuth (`src-tauri/src/oauth.rs`)
`GirisDurumu = {ayarli, girisli}`

| Komut | Argümanlar | Dönüş |
|---|---|---|
| `giris_durumu` | — | `GirisDurumu` |
| `google_giris` | — | `GirisDurumu` (sistem tarayıcısını açar, giriş bitince döner; en fazla 5 dk) |
| `cikis` | — | `GirisDurumu` |

## İndirme kuyruğu (`src-tauri/src/indirici.rs`)
`Is = {id, baslik, kanal, durum, yuzde, hiz?, kalan?, dosya?, hata?, boyut?, eklendi, bitti?, zaten_vardi}`
`durum ∈ "bekliyor" | "indiriliyor" | "duraklatildi" | "bitti" | "hata"`

| Komut | Argümanlar | Dönüş |
|---|---|---|
| `indir` | `{id, baslik?, kanal?}` | `Is` (`zaten_vardi: true` ise "Zaten mevcut") |
| `indir_toplu` | `{sarkilar: [{id, baslik?, kanal?}]}` | `{isler: Is[], hatalar: string[]}` |
| `indirme_durum` | — | `{isler: Is[], indirilen: string[], kuyruk_durdu}` |
| `indir_duraklat` / `indir_devam` / `indir_iptal` | `{id?}` (yoksa hepsi) | etkilenen iş sayısı |
| `kuyruk_duraklat` / `kuyruk_devam` | — | `kuyruk_durdu` (bool) |
| `indirmeler_dosyalar` | — | `{dosyalar: [{ad, boyut, tarih}], klasor}` |
| `indirmeler_ac` | — | `null` (klasörü Explorer'da açar) |
| `indirmeler_temizle` | — | `null` (biten/hatalı işleri listeden kaldırır) |
| `dosya_yolu` | `{ad}` | tam dosya yolu; `window.__TAURI__.core.convertFileSrc(yol)` ile `<audio>`'ya verilir |

## Ses kalitesi (`src-tauri/src/ses.rs`)
Ayarlar `%APPDATA%\Senfoni\ayarlar.json`, ölçümler `%APPDATA%\Senfoni\ses_seviyeleri.json` içinde (dosya adına göre).

| Komut | Argümanlar | Dönüş |
|---|---|---|
| `indirme_ayarlari` | — | `{format, loudnorm}`; `format ∈ "orijinal" \| "mp3_192" \| "mp3_320"` (varsayılan `orijinal`, `loudnorm: false`) |
| `indirme_ayarlari_kaydet` | `{format, loudnorm}` | kaydedilen ayarlar (sonraki indirmelerde geçerli) |
| `ses_bilgisi` | `{ad}` | `{lufs, tepe, kazanc_db}`; ölçülmemişse ffmpeg ebur128 ile ölçer ve önbelleğe alır |

- **orijinal**: YouTube'un en iyi ses akışı yeniden kodlanmadan `.opus`/`.m4a` olarak; etiketler ve kapak gömülü.
- **mp3_192 / mp3_320**: uyumluluk için; kaynaktan daha kaliteli olamaz.
- **loudnorm** (yalnızca MP3): kaynak `… [id].kaynak.<ext>` olarak iner, ffmpeg iki geçişli EBU R128
  (`I=-14:TP=-1.5:LRA=11`, `linear=true`) ile MP3'e kodlar. Bu sırada işin `hiz` alanı "normalleştiriliyor",
  ardından her indirmede "ses seviyesi ölçülüyor" olur (yüzde 99).
- `kazanc_db` = -14 − LUFS; yükseltme tepeyi -1 dBTP'nin üstüne çıkarmayacak şekilde sınırlı.

## Oynatıcı ses zinciri (arayüz, yalnızca indirilen dosyalar)
`<audio crossOrigin="anonymous">` → ön kazanç (pozitif EQ bantlarının en büyüğü kadar kısma) → 5 bant EQ
(60 lowshelf, 230, 910, 3600 peaking, 14000 highshelf) → Gece modu sıkıştırıcı (isteğe bağlı, -24/12/3/0.01/0.25)
→ dengeleme kazancı (`ses_bilgisi.kazanc_db`) → limiter (-1 dB, 20:1) → çıkış. YouTube çalarken EQ devre dışıdır.

## Yerel depolama (arayüz, localStorage)
- `senfoniSes` — EQ: `{profil, bantlar[5], dengeleme, gece}`.
- `senfoni_kutuphane` — Kütüphanem (beğenilenler + kayıtlı playlistler), Flask sürümüyle aynı biçim.
- `senfoni_listeler` — Çalma listelerim: `[{id, ad, olusturuldu, sarkilar:[{id,baslik,kanal,kapak,sure,yerel?}]}]` (rotalar `#/listelerim`, `#/liste?id=`).
- Son dinlenenler — son 50 şarkı (oynatici.js'deki `GECMIS_ANAHTAR`).

## Sistem tepsisi ve medya tuşları (`src-tauri/src/lib.rs`)
- Pencerenin X'i uygulamayı kapatmaz, tepsiye indirir (müzik/indirmeler sürer); `tepsiye-indi` olayı yayılır.
- Tepsi menüsü: Uygulamayı Göster · Oynat/Duraklat · Sonraki Şarkı · Tamamen Çıkış Yap (indirmeyi durdurup `app.exit`).
- `tepsi_durum { caliyor, baslik, kanal, kapak }` — arayüz çalma durumunu bildirir: menü yazısı + simge ipucu; ayrıca Windows medya paneline (SMTC) başlık/sanatçı(kanal)/kapak (yalnızca `http` ile başlıyorsa) ve çalıyor/duruyor/durdu (başlık boşsa) durumu yazılır. Metadata yalnızca başlık/kanal/kapak değişince yenilenir.
- Medya paneli ve klavye medya tuşları ana süreçten `souvlaki` ile yayınlanır (AppUserModelID `com.senfoni.app`; panelde "Bilinmeyen uygulama" yerine "Senfoni" görünür). WebView2'nin kendi Media Session / donanım medya tuşu işlemesi `additionalBrowserArgs` (`tauri.conf.json`, iki pencerede aynı) ile `HardwareMediaKeyHandling,MediaSessionService` kapatılarak devre dışıdır; global-shortcut eklentisi kullanılmaz.
- `tepsi-komut` olayı (`oynat-duraklat` | `sonraki` | `onceki`) — tepsi menüsü ve SMTC (medya paneli/klavye tuşları) arayüze bunu yollar. SMTC Play/Pause olayları çalma durumuna göre yalnızca gerekirse tetiklenir.
- Tek kopya (single-instance): ikinci başlatma gizli pencereyi geri getirir.

## Mini oynatıcı (`src-tauri/src/mini.rs`, `src/mini.html`, `src/js/mini.js`)
- Tepsi menüsü "Mini Oynatıcıyı Göster / Gizle" `mini` etiketli 340x48 çerçevesiz, her zaman üstte, görev çubuğunda görünmeyen pencereyi açar/kapatır; birincil monitörün çalışma alanında sol alt köşeye (12 px boşluk) yerleşir.
- `mini_komut { komut }` (`onceki` | `oynat-duraklat` | `sonraki`) → `tepsi-komut` olayını yayar. `mini_durum_al` → son `{caliyor, baslik, kanal}`.
- `tepsi_durum` her çağrıldığında `mini-durum` olayı `{caliyor, baslik, kanal}` ile mini pencereye gönderilir. Başlık uzunsa yatay kayar. Pencere sürüklenebilir; ✕ kapatır.

## Mobil (Android) davranışı (`src-tauri/src/mobil.rs`)
Arayüz aynı komutları çağırdığı için mobilde de kayıtlıdır; masaüstüne özel olanlar stub'dır:

| Komut(lar) | Mobilde |
|---|---|
| `indir`, `indir_toplu`, `indirmeler_ac`, `dosya_yolu`, `delete_downloaded_file`, `ses_bilgisi` | `Err("...mobilde yok")` (açık Türkçe hata) |
| `indirme_durum`, `indirmeler_dosyalar` | boş liste/durum |
| `indir_duraklat`, `indir_devam`, `indir_iptal` | `Ok(0)` |
| `kuyruk_duraklat`, `kuyruk_devam`, `indirmeler_temizle` | no-op, başarılı |
| `indirme_ayarlari`, `indirme_ayarlari_kaydet` | bellekte varsayılan ayarlar |
| `mini_degistir`, `mini_komut` | no-op |
| `mini_acik_mi` | `false` |
| `mini_durum_al` | boş durum |
| `guncelleme_denetle` | `Ok(None)` (güncelleme yok) |
| `guncelleme_kur` | `Err("Güncellemeler mobilde mağaza üzerinden yapılır.")` |
| `tepsi_durum` | no-op |
| YouTube komutları, ayarlar | masaüstüyle aynı |

Android eklentisi (`plugin:medya-android|...`): `medya_guncelle(caliyor, baslik, kanal, kapak)` medya bildirimini/foreground servisi günceller, `medya_durdur()` servisi kapatır. Bildirim düğmeleri arayüze `medya-komut` olayı (`{ komut: "oynat-duraklat" | "sonraki" | "onceki" }`) gönderir.
