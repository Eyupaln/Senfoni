//! Android uygulama içi güncelleme: GitHub sürümlerinden `android-v<semver>` etiketli en yüksek
//! sürümü bulur; APK indirme + sistem paket yükleyicisini açma Kotlin eklentisindedir.
//! Masaüstünde komutlar zararsız karşılık verir (masaüstünün kendi güncelleyicisi `guncelleme.rs`).

#![cfg_attr(desktop, allow(dead_code))]

use serde::{Deserialize, Serialize};
use serde_json::Value;
use tauri::AppHandle;

const SURUMLER_URL: &str = "https://api.github.com/repos/Eyupaln/Senfoni/releases?per_page=20";

#[derive(Serialize)]
pub struct AndroidGuncelleme {
    pub surum: String,
    pub mevcut: String,
    pub url: String,
    pub notlar: Option<String>,
}

#[derive(Deserialize)]
struct Varlik {
    name: String,
    browser_download_url: String,
}

#[derive(Deserialize)]
struct Surum {
    tag_name: String,
    draft: bool,
    prerelease: bool,
    body: Option<String>,
    #[serde(default)]
    assets: Vec<Varlik>,
}

/// "1.2.3" (önünde v olabilir, -önsürüm/+derleme son eki yok sayılır) -> (1,2,3)
fn surum_ayristir(s: &str) -> Option<(u64, u64, u64)> {
    let s = s.trim().trim_start_matches('v');
    let s = s.split(|c| c == '-' || c == '+').next()?;
    let mut p = s.split('.');
    let a = p.next()?.parse().ok()?;
    let b = p.next().unwrap_or("0").parse().ok()?;
    let c = p.next().unwrap_or("0").parse().ok()?;
    if p.next().is_some() {
        return None;
    }
    Some((a, b, c))
}

/// En yüksek `android-v*` sürümünü ve APK adresini döndürür.
fn en_yuksek(surumler: Vec<Surum>) -> Option<((u64, u64, u64), String, String, Option<String>)> {
    surumler
        .into_iter()
        .filter(|s| !s.draft && !s.prerelease)
        .filter_map(|s| {
            let v = surum_ayristir(s.tag_name.strip_prefix("android-v")?)?;
            let apk = s.assets.into_iter().find(|a| a.name.to_lowercase().ends_with(".apk"))?;
            Some((v, apk.browser_download_url, s.body))
        })
        .max_by_key(|(v, _, _)| *v)
        .map(|(v, url, notlar)| (v, format!("{}.{}.{}", v.0, v.1, v.2), url, notlar))
}

#[tauri::command(rename_all = "snake_case")]
pub async fn android_guncelleme_denetle(app: AppHandle) -> Result<Option<AndroidGuncelleme>, String> {
    #[cfg(desktop)]
    {
        let _ = app;
        return Ok(None);
    }
    #[cfg(mobile)]
    {
        let mevcut = app.package_info().version.to_string();
        let mevcut_v = surum_ayristir(&mevcut).ok_or_else(|| "Uygulama sürümü okunamadı.".to_string())?;
        let yanit = crate::ayarlar::http()
            .get(SURUMLER_URL)
            .header("Accept", "application/vnd.github+json")
            .send()
            .await
            .map_err(|_| "Güncelleme sunucusuna ulaşılamadı.".to_string())?;
        if !yanit.status().is_success() {
            return Err(format!("Güncelleme sunucusu hata verdi ({}).", yanit.status().as_u16()));
        }
        let surumler: Vec<Surum> = yanit
            .json()
            .await
            .map_err(|_| "Güncelleme bilgisi okunamadı.".to_string())?;
        Ok(en_yuksek(surumler).and_then(|(v, ad, url, notlar)| {
            (v > mevcut_v).then(|| AndroidGuncelleme { surum: ad, mevcut, url, notlar })
        }))
    }
}

/// APK indirmesini başlatır (ilerleme için `android_guncelleme_durum` sorgulanır).
#[tauri::command(rename_all = "snake_case")]
pub async fn android_guncelle(app: AppHandle, url: String) -> Result<Value, String> {
    #[cfg(desktop)]
    {
        let _ = (app, url);
        return Err("Bu özellik yalnızca Android'de var.".into());
    }
    #[cfg(mobile)]
    {
        cagri(&app, "guncelleIndir", serde_json::json!({ "url": url })).await
    }
}

/// {"durum": "bos|indiriyor|bitti|izin|hata", "yuzde": 0-100, "hata": "..."}
#[tauri::command(rename_all = "snake_case")]
pub async fn android_guncelleme_durum(app: AppHandle) -> Result<Value, String> {
    #[cfg(desktop)]
    {
        let _ = app;
        return Ok(serde_json::json!({ "durum": "bos", "yuzde": 0 }));
    }
    #[cfg(mobile)]
    {
        cagri(&app, "guncelleDurum", serde_json::json!({})).await
    }
}

#[cfg(mobile)]
async fn cagri(app: &AppHandle, komut: &'static str, girdi: Value) -> Result<Value, String> {
    use tauri_plugin_indirici_android::IndiriciExt;
    let app = app.clone();
    tauri::async_runtime::spawn_blocking(move || {
        app.indirici().cagri::<Value>(komut, girdi).map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| e.to_string())?
}
