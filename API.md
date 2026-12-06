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

## Yerel depolama (arayüz, localStorage)
- `senfoni_kutuphane` — Kütüphanem (beğenilenler + kayıtlı playlistler), Flask sürümüyle aynı biçim.
- Son dinlenenler — son 50 şarkı (oynatici.js'deki `GECMIS_ANAHTAR`).
