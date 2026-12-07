use tauri::{
    plugin::{Builder, TauriPlugin},
    Manager, Runtime,
};

mod mobile;

pub use mobile::Indirici;

/// Tauri v2 eklentisi: Android'de yt-dlp (youtubedl-android) ile cihazin kendi internetinden indirme.
/// Eklenti adi "indirici-android". JS'e komut acmaz; Rust tarafi `app.indirici().cagri(..)` kullanir.
pub fn init<R: Runtime>() -> TauriPlugin<R> {
    Builder::new("indirici-android")
        .setup(|app, api| {
            let indirici = mobile::init(app, api)?;
            app.manage(indirici);
            Ok(())
        })
        .build()
}

/// `app.indirici()` ile eklenti tutamacina erisim.
pub trait IndiriciExt<R: Runtime> {
    fn indirici(&self) -> &Indirici<R>;
}

impl<R: Runtime, T: Manager<R>> IndiriciExt<R> for T {
    fn indirici(&self) -> &Indirici<R> {
        self.state::<Indirici<R>>().inner()
    }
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
