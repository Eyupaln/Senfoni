use serde::{Deserialize, Serialize};
use tauri::{
    plugin::{PluginApi, PluginHandle},
    AppHandle, Runtime,
};

const PLUGIN_ID: &str = "com.senfoni.medya";

pub fn init<R: Runtime, C: serde::de::DeserializeOwned>(
    _app: &AppHandle<R>,
    api: PluginApi<R, C>,
) -> crate::Result<Medya<R>> {
    let handle = api.register_android_plugin(PLUGIN_ID, "MedyaPlugin")?;
    Ok(Medya(handle))
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GuncelleIstegi {
    pub caliyor: bool,
    pub baslik: String,
    pub kanal: String,
    pub kapak: String,
}

#[derive(Deserialize)]
struct Bos {}

pub struct Medya<R: Runtime>(PluginHandle<R>);

impl<R: Runtime> Medya<R> {
    pub fn guncelle(&self, istek: GuncelleIstegi) -> crate::Result<()> {
        self.0
            .run_mobile_plugin::<Bos>("medyaGuncelle", istek)
            .map(|_| ())
            .map_err(Into::into)
    }

    pub fn tani(&self) -> crate::Result<serde_json::Value> {
        self.0
            .run_mobile_plugin::<serde_json::Value>("medyaTani", ())
            .map_err(Into::into)
    }

    pub fn durdur(&self) -> crate::Result<()> {
        self.0
            .run_mobile_plugin::<Bos>("medyaDurdur", ())
            .map(|_| ())
            .map_err(Into::into)
    }
}
