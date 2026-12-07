//! Otomatik güncelleme: GitHub Releases'teki latest.json'u denetler, imzalı paketi indirip kurar.
use serde::Serialize;
use tauri::{AppHandle, Emitter};
use tauri_plugin_updater::UpdaterExt;

#[derive(Serialize)]
pub struct GuncellemeBilgisi {
    pub surum: String,
    pub mevcut: String,
    pub notlar: Option<String>,
}

/// Yeni sürüm varsa bilgisini döndürür, yoksa None.
#[tauri::command(rename_all = "snake_case")]
pub async fn guncelleme_denetle(app: AppHandle) -> Result<Option<GuncellemeBilgisi>, String> {
    let guncelleyici = app.updater().map_err(|e| e.to_string())?;
    let sonuc = guncelleyici.check().await.map_err(|e| e.to_string())?;
    Ok(sonuc.map(|g| GuncellemeBilgisi {
        surum: g.version.clone(),
        mevcut: g.current_version.clone(),
        notlar: g.body.clone(),
    }))
}

/// Yeni sürümü indirir ve kurar (Windows'ta kurulum sırasında uygulama kapanıp yeniden açılır).
/// İlerleme "guncelleme-ilerleme" olayıyla { indirilen, toplam } olarak gönderilir.
#[tauri::command(rename_all = "snake_case")]
pub async fn guncelleme_kur(app: AppHandle) -> Result<(), String> {
    let guncelleyici = app.updater().map_err(|e| e.to_string())?;
    let Some(g) = guncelleyici.check().await.map_err(|e| e.to_string())? else {
        return Err("Güncelleme bulunamadı.".into());
    };
    let mut indirilen: u64 = 0;
    let a = app.clone();
    g.download_and_install(
        move |parca, toplam| {
            indirilen += parca as u64;
            let _ = a.emit("guncelleme-ilerleme", serde_json::json!({ "indirilen": indirilen, "toplam": toplam }));
        },
        || {},
    )
    .await
    .map_err(|e| format!("Güncelleme kurulamadı: {e}"))?;
    app.restart();
}
