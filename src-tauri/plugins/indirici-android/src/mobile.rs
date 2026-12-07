use serde::de::DeserializeOwned;
use tauri::{
    plugin::{PluginApi, PluginHandle},
    AppHandle, Runtime,
};

const PLUGIN_ID: &str = "com.senfoni.indirici";

pub fn init<R: Runtime, C: serde::de::DeserializeOwned>(
    _app: &AppHandle<R>,
    api: PluginApi<R, C>,
) -> crate::Result<Indirici<R>> {
    let handle = api.register_android_plugin(PLUGIN_ID, "IndiriciPlugin")?;
    Ok(Indirici(handle))
}

/// Kotlin `IndiriciPlugin` komutlarina genel erisim.
/// Komutlar: ekle, durum, dosyalar, dosyaYolu, sil, iptal, duraklat, devam, temizle,
/// kuyrukDuraklat, kuyrukDevam (camelCase). Donus JSON'u oldugu gibi `T`ye cozulur.
pub struct Indirici<R: Runtime>(PluginHandle<R>);

impl<R: Runtime> Indirici<R> {
    /// Engelleyen cagri (async baglamda `cagri_async` tercih edilir).
    pub fn cagri<T: DeserializeOwned>(&self, komut: &str, args: serde_json::Value) -> crate::Result<T> {
        self.0.run_mobile_plugin::<T>(komut, args).map_err(Into::into)
    }

    pub async fn cagri_async<T: DeserializeOwned>(
        &self,
        komut: &str,
        args: serde_json::Value,
    ) -> crate::Result<T> {
        self.0.run_mobile_plugin_async::<T>(komut, args).await.map_err(Into::into)
    }
}
