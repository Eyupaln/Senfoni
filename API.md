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
- `tepsi_durum { caliyor, baslik }` — arayüz çalma durumunu bildirir (menü yazısı + simge ipucu).
- `tepsi-komut` olayı (`oynat-duraklat` | `sonraki` | `onceki`) — tepsi menüsü ve global Sonraki/Önceki medya tuşları arayüze bunu yollar.
  Oynat/Duraklat tuşunu WebView2 Media Session ile kendisi yönetir.
- Tek kopya (single-instance): ikinci başlatma gizli pencereyi geri getirir.
