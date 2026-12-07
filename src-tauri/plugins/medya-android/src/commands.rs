use tauri::{command, AppHandle, Manager, Runtime};

use crate::mobile::{GuncelleIstegi, Medya};

#[command(rename_all = "snake_case")]
pub fn medya_guncelle<R: Runtime>(
    app: AppHandle<R>,
    caliyor: bool,
    baslik: String,
    kanal: String,
    kapak: String,
) -> Result<(), String> {
    app.state::<Medya<R>>()
        .guncelle(GuncelleIstegi { caliyor, baslik, kanal, kapak })
        .map_err(|e| e.to_string())
}

#[command]
pub fn medya_durdur<R: Runtime>(app: AppHandle<R>) -> Result<(), String> {
    app.state::<Medya<R>>().durdur().map_err(|e| e.to_string())
}

#[command]
pub fn medya_tani<R: Runtime>(app: AppHandle<R>) -> Result<serde_json::Value, String> {
    app.state::<Medya<R>>().tani().map_err(|e| e.to_string())
}
