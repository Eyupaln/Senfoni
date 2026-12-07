use tauri::{
    plugin::{Builder, TauriPlugin},
    Manager, Runtime,
};

mod commands;
mod mobile;

pub use mobile::Medya;

/// Tauri v2 eklentisi: Android'de medya bildirimi + foreground service.
/// Eklenti adi "medya-android"; JS: invoke("plugin:medya-android|medya_guncelle", {...}).
pub fn init<R: Runtime>() -> TauriPlugin<R> {
    Builder::new("medya-android")
        .invoke_handler(tauri::generate_handler![
            commands::medya_guncelle,
            commands::medya_durdur,
            commands::medya_tani
        ])
        .setup(|app, api| {
            let medya = mobile::init(app, api)?;
            app.manage(medya);
            Ok(())
        })
        .build()
}

#[derive(Debug)]
pub enum Error {
    Eklenti(tauri::plugin::mobile::PluginInvokeError),
}

impl std::fmt::Display for Error {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Error::Eklenti(e) => write!(f, "{e}"),
        }
    }
}

impl std::error::Error for Error {}

impl From<tauri::plugin::mobile::PluginInvokeError> for Error {
    fn from(e: tauri::plugin::mobile::PluginInvokeError) -> Self {
        Error::Eklenti(e)
    }
}

pub type Result<T> = std::result::Result<T, Error>;
