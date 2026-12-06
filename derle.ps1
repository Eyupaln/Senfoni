# Senfoni'yi Windows uygulamasına derler.
#
# Kullanım:
#   .\derle.ps1                 -> klasörlü sürüm (ffmpeg dahil): dist\Senfoni\Senfoni.exe
#   .\derle.ps1 -TekDosya       -> tek dosya sürüm: dist\Senfoni-Tek.exe
#   .\derle.ps1 -FFmpegYok      -> klasörlü sürüm, ffmpeg kopyalanmadan (küçük)
#
# Tek dosya sürümü ffmpeg'i içermez; MP3'e çevirme için sistemde ffmpeg gerekir.

param(
    [switch]$FFmpegYok,
    [switch]$TekDosya
)

$ErrorActionPreference = "Stop"
$Proje = Split-Path -Parent $MyInvocation.MyCommand.Path
Set-Location $Proje

$Python = Join-Path $Proje ".venv\Scripts\python.exe"
if (-not (Test-Path $Python)) {
    throw "Sanal ortam bulunamadı: $Python`nÖnce: python -m venv .venv; .\.venv\Scripts\python -m pip install -r requirements.txt"
}

Write-Host "PyInstaller kontrol ediliyor..." -ForegroundColor Cyan
& $Python -c "import PyInstaller" 2>$null
if ($LASTEXITCODE -ne 0) {
    Write-Host "PyInstaller kuruluyor..." -ForegroundColor Yellow
    & $Python -m pip install --upgrade pyinstaller
}

# Ortak PyInstaller parametreleri
$Parametreler = @(
    "-m", "PyInstaller",
    "--noconfirm",
    "--clean",
    "--windowed",
    "--icon", "$Proje\static\ikon.ico",
    "--add-data", "$Proje\templates;templates",
    "--add-data", "$Proje\static;static",
    "--collect-all", "yt_dlp",
    "--exclude-module", "tkinter",
    "--exclude-module", "unittest",
    "--exclude-module", "pydoc"
)

if ($TekDosya) {
    if (Test-Path "$Proje\dist\Senfoni-Tek.exe") {
        Remove-Item "$Proje\dist\Senfoni-Tek.exe" -Force -ErrorAction SilentlyContinue
    }
    $Parametreler += @("--onefile", "--name", "Senfoni-Tek", "--distpath", "$Proje\dist")
    if (Test-Path "$Proje\.env") {
        # Anahtarlar exe'nin içine gömülür; ilk çalıştırmada %APPDATA%\MuzikApp\.env'e kopyalanır
        $Parametreler += @("--add-data", "$Proje\.env;.")
    }

    Write-Host "Tek dosya derleniyor (birkaç dakika sürebilir)..." -ForegroundColor Cyan
    & $Python @Parametreler "$Proje\masaustu.py"
    if ($LASTEXITCODE -ne 0) { throw "PyInstaller derlemesi başarısız oldu." }

    $HedefExe = Join-Path $Proje "dist\Senfoni-Tek.exe"
    $Kullanim = @"
Senfoni (tek dosya)
===================

Çalıştırmak için: Senfoni-Tek.exe (çift tıkla)
Bu dosyayı istediğin yere kopyalayabilirsin; yanında başka dosya gerekmez.

Ayarlar:
  İlk çalıştırmada %APPDATA%\MuzikApp\.env oluşturulur.
  YouTube API anahtarı ve Google giriş bilgileri oradadır.

İndirilen şarkılar:
  Varsayılan: C:\Users\<ad>\Music\MuzikApp
  Değiştirmek için .env dosyasına:  INDIRME_KLASORU=D:\Muzik

Notlar:
  - MP3'e çevirme için sistemde ffmpeg kurulu olmalı.
  - Uygulama Edge'in uygulama modunda açılır (adres çubuğu yok).
  - Pencereyi kapatınca sunucu da kapanır.
  - Log: %APPDATA%\MuzikApp\muzikapp.log
"@
    Set-Content -Path "$Proje\dist\KULLANIM-TEK.txt" -Value $Kullanim -Encoding UTF8

    $boyut = [math]::Round((Get-Item $HedefExe).Length / 1MB, 0)
    Write-Host ""
    Write-Host "Hazır: $HedefExe  ($boyut MB)" -ForegroundColor Green
    exit 0
}

# ---- Klasörlü sürüm ----
if (Test-Path "$Proje\build") { Remove-Item "$Proje\build" -Recurse -Force -ErrorAction SilentlyContinue }
if (Test-Path "$Proje\dist\Senfoni") { Remove-Item "$Proje\dist\Senfoni" -Recurse -Force -ErrorAction SilentlyContinue }

$Parametreler += @("--onedir", "--name", "Senfoni")

Write-Host "Derleniyor (birkaç dakika sürebilir)..." -ForegroundColor Cyan
& $Python @Parametreler "$Proje\masaustu.py"
if ($LASTEXITCODE -ne 0) { throw "PyInstaller derlemesi başarısız oldu." }

$Hedef = Join-Path $Proje "dist\Senfoni"

# Ayarlar: .env exe'nin yanında okunur
if (Test-Path "$Proje\.env") {
    Copy-Item "$Proje\.env" (Join-Path $Hedef ".env") -Force
    Write-Host ".env kopyalandı." -ForegroundColor Green
} else {
    Write-Warning ".env bulunamadı! Uygulama açılır ama YouTube araması çalışmaz."
}

# ffmpeg: MP3'e çevirme için. Exe'nin yanına konur.
if (-not $FFmpegYok) {
    $ffmpeg = (Get-Command ffmpeg -ErrorAction SilentlyContinue).Source
    if ($ffmpeg) {
        # WinGet kısayolu olabilir; gerçek exe'yi bul
        $gercek = (Get-Item $ffmpeg).Target
        if ($gercek) { $ffmpeg = $gercek }
        Copy-Item $ffmpeg (Join-Path $Hedef "ffmpeg.exe") -Force
        $mb = [math]::Round((Get-Item $ffmpeg).Length / 1MB, 0)
        Write-Host "ffmpeg kopyalandı ($mb MB)." -ForegroundColor Green
    } else {
        Write-Warning "ffmpeg bulunamadı; indirilenler MP3'e çevrilmeden kaydedilir."
    }
}

$Kullanim = @"
Senfoni
=======

Çalıştırmak için: Senfoni.exe (çift tıkla)
Önemli: _internal klasörü exe ile aynı yerde kalmalı; klasörü bölmeyin.

Ayarlar (.env):
  .env dosyası bu klasörde durur. YouTube API anahtarı ve Google giriş
  bilgileri oradadır. Yeni anahtar girmek için bu dosyayı düzenleyin.

İndirilen şarkılar:
  Varsayılan: C:\Users\<ad>\Music\MuzikApp
  Değiştirmek için .env dosyasına:  INDIRME_KLASORU=D:\Muzik

Notlar:
  - Uygulama Edge'in uygulama modunda açılır (adres çubuğu yok).
  - Pencereyi kapatınca sunucu da kapanır.
  - Sorun olursa aynı klasördeki muzikapp.log dosyasına bakın.
"@
Set-Content -Path (Join-Path $Hedef "KULLANIM.txt") -Value $Kullanim -Encoding UTF8

$boyut = [math]::Round(((Get-ChildItem $Hedef -Recurse | Measure-Object Length -Sum).Sum) / 1MB, 0)
Write-Host ""
Write-Host "Hazır: $Hedef\Senfoni.exe  ($boyut MB)" -ForegroundColor Green
exit 0
