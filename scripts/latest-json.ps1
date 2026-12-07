# Kullanım: .\scripts\latest-json.ps1 -Surum 0.2.0 [-Notlar "Neler değişti"]
# src-tauri\target\release\bundle\nsis altındaki imzalı kurulum paketinden latest.json üretir.
# Sonra GitHub'da v<Surum> sürümü açıp şu iki dosyayı yükle: Senfoni_<Surum>_x64-setup.exe ve latest.json
param([Parameter(Mandatory)][string]$Surum, [string]$Notlar = "")
$klasor = Join-Path $PSScriptRoot "..\src-tauri\target\release\bundle\nsis"
$exe = "Senfoni_${Surum}_x64-setup.exe"
$sig = (Get-Content (Join-Path $klasor "$exe.sig") -Raw).Trim()
$json = [ordered]@{
  version  = $Surum
  notes    = $Notlar
  pub_date = (Get-Date).ToUniversalTime().ToString("yyyy-MM-ddTHH:mm:ssZ")
  platforms = @{ "windows-x86_64" = @{ signature = $sig; url = "https://github.com/Eyupaln/Senfoni/releases/download/v$Surum/$exe" } }
}
$yol = Join-Path $klasor "latest.json"
$json | ConvertTo-Json -Depth 5 | Set-Content $yol -Encoding utf8
Write-Host "Yazıldı: $yol"
