# Senfoni (Tauri v2)

Senfoni müzik uygulamasının Rust + Tauri v2 masaüstü sürümü. Flask sürümü (`..\MuzikApp`) değiştirilmedi.

## Çalıştırma
- Kurulum paketi: `src-tauri\target\release\bundle\nsis\Senfoni_0.1.0_x64-setup.exe`
- Doğrudan: `src-tauri\target\release\senfoni.exe` (yanında `yt-dlp.exe` ve `ffmpeg.exe` olmalı)
- Geliştirme: `npm run dev` · Derleme: `npm run build` (6 GB RAM'de `$env:CARGO_BUILD_JOBS="2"` önerilir)

## Anahtarlar
Kaynak koda yazılmaz. Çalışma anında sırayla `senfoni.exe` yanındaki `.env`, sonra `%APPDATA%\Senfoni\.env`
okunur (`YOUTUBE_API_KEY`, `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, isteğe bağlı `INDIRME_KLASORU`).
Google token'ı `%APPDATA%\Senfoni\token.json` içinde tutulur.

## Google ile giriş
Sistem tarayıcısı açılır, dönüş `http://127.0.0.1:5001/oauth2callback` (meşgulse `:5000`) ile yakalanır.
OAuth istemcisi "Web application" türündeyse bu iki adres Google Cloud Console'da yetkili yönlendirme
URI'si olarak eklenmelidir; "Desktop app" türünde gerekmez.

## Yapı
- `src\` — arayüz (düz HTML/CSS/JS, hash yönlendirme). Komut sözleşmesi: `API.md`
- `src-tauri\src\ayarlar.rs` — .env, klasörler, HTTP istemcisi, sidecar yolları
- `src-tauri\src\youtube.rs` — YouTube Data API v3 (arama, playlist, LL, paralel ayrıntı, önbellek)
- `src-tauri\src\oauth.rs` — Google OAuth 2.0 (PKCE, loopback, otomatik yenileme)
- `src-tauri\src\indirici.rs` — yt-dlp + ffmpeg indirme kuyruğu (duraklat/devam/iptal)
- `src-tauri\src\ses.rs` — indirme kalitesi (Orijinal Opus/M4A, MP3 192/320, isteğe bağlı -14 LUFS
  seviyeleme) ve ses yüksekliği ölçümü; oynatıcıdaki EQ / Gece modu / dengeleme zinciri bunu kullanır
- `src-tauri\binaries\` — `yt-dlp-x86_64-pc-windows-msvc.exe`, `ffmpeg-x86_64-pc-windows-msvc.exe` (git'e girmez;
  derlemeden önce `winget install yt-dlp.yt-dlp` ve `winget install Gyan.FFmpeg` ile kurup bu adlarla buraya kopyalayın)

## Özellikler (arayüz)
- Sistem tepsisi: pencere kapanınca müzik arkada çalar; tepsi menüsü ve klavye medya tuşları çalışır.
- Çalma listelerim (`#/listelerim`): ⋯ menüsünden "Listeye ekle", sürükle-bırak sıralama (`js/listeler.js`, `js/siralama.js`).
- Sıradaki paneli (alt çubuktaki simge): sağdan açılır, sürükleyerek sırala, ✕ ile çıkar (`js/siradaki.js`).

## Sürümler
- v1.0.0 — Python/Flask sürümü (depoda `main` dalı)
- v2.0.0 — Rust + Tauri v2 masaüstü sürümü (depoda `tauri` dalı)

## Otomatik güncelleme ve sürüm yayınlama

Uygulama açılışta (ve tepsi menüsündeki "Güncellemeleri Denetle" ile) `https://github.com/Eyupaln/Senfoni/releases/latest/download/latest.json` adresini denetler; yeni sürüm varsa "Güncelle" şeridi çıkar.

Yeni sürüm yayınlamak için:
1. `src-tauri/tauri.conf.json` ve `src-tauri/Cargo.toml` içindeki sürümü yükselt (ör. 0.2.0).
2. İmza anahtarıyla derle (özel anahtar `%USERPROFILE%\.tauri\senfoni.key`, **repoya konmaz, yedeğini sakla**):
   ```powershell
   $env:TAURI_SIGNING_PRIVATE_KEY = Get-Content "$env:USERPROFILE\.tauri\senfoni.key" -Raw
   $env:TAURI_SIGNING_PRIVATE_KEY_PASSWORD = ""
   cd src-tauri; npx @tauri-apps/cli@2 build --bundles nsis
   ```
3. `.\scripts\latest-json.ps1 -Surum 0.2.0 -Notlar "..."` ile `latest.json` üret.
4. GitHub'da `v0.2.0` sürümü aç; `Senfoni_0.2.0_x64-setup.exe` ve `latest.json` dosyalarını yükle.

## Android (mobil) sürümü

Aynı arayüz ve Rust çekirdeği Android'de de çalışır (Tauri v2 mobil). Medya bildirimi ve arka planda çalma için `src-tauri/plugins/medya-android` eklentisi kullanılır (Kotlin foreground service + MediaSession).

### Gerekli kurulum
- JDK 21 (`JAVA_HOME` buna işaret etsin).
- Android SDK ve NDK **27.2.12479018**; ortam değişkenleri:
  ```powershell
  $env:JAVA_HOME    = "C:\Program Files\Eclipse Adoptium\jdk-21..."   # kendi yolun
  $env:ANDROID_HOME = "$env:LOCALAPPDATA\Android\Sdk"
  $env:NDK_HOME     = "$env:ANDROID_HOME\ndk\27.2.12479018"
  ```
- Rust hedefleri:
  ```powershell
  rustup target add aarch64-linux-android armv7-linux-androideabi i686-linux-android x86_64-linux-android
  ```

### Komutlar (`src-tauri` klasöründe)
```powershell
npx @tauri-apps/cli@2 android init                                   # bir kez; src-tauri\gen\android üretilir (repoda yok)
$env:CARGO_BUILD_JOBS = "2"                                          # derleyici çökmelerini önler
npx @tauri-apps/cli@2 android build --apk --debug --target aarch64   # çoğu güncel telefon
```
`android init` eklentiyi `gen\android\tauri.settings.gradle` içine otomatik ekler (elle düzenleme gerekmez; dosya her init/build'de yeniden üretilir). Çıktı APK: `gen\android\app\build\outputs\apk\universal\debug\`.

### Telefona kurulum
USB hata ayıklama açıkken: `adb install -r <apk yolu>`. İlk çalmada Android 13+ bildirim iznini ister; vermezseniz çalma sürer ama bildirimde kontrol çıkmaz.

### Android sürüm yayınlama
Uygulama içi güncelleme, GitHub sürümlerinden `android-vX.Y.Z` etiketli en yüksek sürümü arar.
1. `src-tauri/tauri.conf.json` ve `src-tauri/Cargo.toml` içindeki `version` değerini artırın (Android `versionCode` bundan türer; artmazsa kurulum "güncelleme" olmaz).
2. Aynı imza anahtarıyla APK'yı derleyin.
3. GitHub'da `android-vX.Y.Z` etiketiyle (taslak/önsürüm olmayan) bir sürüm oluşturup APK'yı asset olarak yükleyin (ör. `Senfoni-Android-ozel.apk`).
4. Kullanıcılar açılışta (günde en çok bir kez) ya da profil menüsünde "Güncellemeleri denetle" ile yeni sürümü görür; ilk seferde "bilinmeyen kaynaklardan yükleme" izni istenir.

### Mobilde olmayanlar
İndirme/çevrimdışı kütüphane (yt-dlp/ffmpeg yok), Google ile giriş, mini oynatıcı, sistem tepsisi ve görev çubuğu, otomatik güncelleme (güncellemeyi dağıtım kanalınız yapar). Bu komutlar `src-tauri/src/mobil.rs` içinde zararsız karşılıklarla kayıtlıdır (bkz. API.md).

### API anahtarı
Mobilde `.env` düzenlenemez; YouTube API anahtarı uygulama içinden, ayarlar ekranından girilir ve uygulamanın özel veri klasöründe saklanır.

### Arka planda çalma notları
- Çalma, YouTube iframe'i ile yapılır; Android ekran kapanınca WebView'ı dondurabilir. Eklenti bunu hafifletmek için servisi ön planda tutar, WakeLock alır ve `WebView.onResume()` çağırır, ancak bu üretici/Android sürümüne göre **garanti değildir**; ekran kapanınca duruyorsa pil optimizasyonundan Senfoni'yi hariç tutun.
- Bildirimdeki oynat/duraklat/önceki/sonraki düğmeleri arayüze `medya-komut` olayı olarak gelir.
- Android 14+ için `FOREGROUND_SERVICE_MEDIA_PLAYBACK` izni ve `mediaPlayback` servis türü bildirilmiştir.
- Eklenti henüz gerçek cihazda sınanmadı.
