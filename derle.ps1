# MüzikApp'i tek klasörlük Windows uygulamasına derler.
# Kullanım:  .\derle.ps1
#            .\derle.ps1 -FFmpegYok      (ffmpeg'i pakete koymadan, küçük boyut)
#
# Sonuç: dist\MuzikApp\MuzikApp.exe  (klasörü komple taşıyabilirsiniz)

param(
    [switch]$FFmpegYok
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

# Eski derlemeyi temizle
if (Test-Path "$Proje\build") { Remove-Item "$Proje\build" -Recurse -Force -ErrorAction SilentlyContinue }
if (Test-Path "$Proje\dist\MuzikApp") { Remove-Item "$Proje\dist\MuzikApp" -Recurse -Force -ErrorAction SilentlyContinue }

Write-Host "Derleniyor (birkaç dakika sürebilir)..." -ForegroundColor Cyan
& $Python -m PyInstaller `
    --noconfirm `
    --clean `
    --onedir `
    --windowed `
    --name "MuzikApp" `
    --icon "$Proje\static\ikon.ico" `
    --add-data "$Proje\templates;templates" `
    --add-data "$Proje\static;static" `
    --collect-all yt_dlp `
    --exclude-module tkinter `
    --exclude-module unittest `
    --exclude-module pydoc `
    "$Proje\masaustu.py"

if ($LASTEXITCODE -ne 0) { throw "PyInstaller derlemesi başarısız oldu." }

$Hedef = Join-Path $Proje "dist\MuzikApp"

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
MüzikApp
========

Çalıştırmak için: MuzikApp.exe (çift tıkla)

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
Write-Host "Hazır: $Hedef\MuzikApp.exe  ($boyut MB)" -ForegroundColor Green
exit 0
