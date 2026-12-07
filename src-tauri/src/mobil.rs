//! Mobil (Android/iOS) için masaüstüne özel komutların zararsız karşılıkları.
//!
//! Arayüz bu komutları çağırdığı için mobilde de kayıtlı olmaları gerekir; hata fırlatıp sayfayı
//! bozmasınlar diye çoğu boş/başarılı yanıt döner. Gerçek bir iş gereken (indirme, ses ölçümü) komutlar
//! açık bir Türkçe hata verir. Adlar ve imzalar masaüstü modülleriyle birebir aynıdır.

// Komut argüman adları arayüzün gönderdiğiyle aynı kalmalı (başında "_" olmaz), bu yüzden kullanılmayanlar uyarı vermez.
#![allow(unused_variables, dead_code)]

const YOK: &str = "Bu özellik mobilde henüz yok.";

/// Masaüstündeki `indirici` modülünün mobil karşılığı: indirme, Android eklentisi (`indirici-android`,
/// youtubedl-android) üzerinden cihazın kendi IP'sinden yapılır. Eklenti, masaüstü Rust yapılarıyla
/// aynı biçimde JSON döndürür; burada çoğu yanıt `serde_json::Value` olarak aynen geçirilir.
pub mod indirici {
    use serde::de::DeserializeOwned;
    use serde::Deserialize;
    use serde_json::{json, Value};
    use tauri::{AppHandle, Manager};
    use tauri_plugin_indirici_android::IndiriciExt;

    #[derive(Deserialize, Clone, Debug)]
    pub struct SarkiGirdi {
        pub id: String,
        pub baslik: Option<String>,
        pub kanal: Option<String>,
    }

    /// Eklenti komutunu (engelleyici JNI çağrısı) ayrı iş parçacığında çalıştırır.
    async fn cagri<T: DeserializeOwned + Send + 'static>(
        app: &AppHandle,
        komut: &'static str,
        girdi: Value,
    ) -> Result<T, String> {
        let app = app.clone();
        tauri::async_runtime::spawn_blocking(move || {
            app.indirici().cagri::<T>(komut, girdi).map_err(|e| e.to_string())
        })
        .await
        .map_err(|e| e.to_string())?
    }

    /// Eklentinin indirme klasörünü asset protokolü kapsamına ekler (çevrimdışı çalma için).
    pub fn kapsam_ekle(app: &AppHandle, klasor: &str) {
        if !klasor.is_empty() {
            let _ = app.asset_protocol_scope().allow_directory(klasor, true);
        }
    }

    /// Açılışta klasörü öğrenip kapsama ekler (ilk `indirmeler_dosyalar` çağrısını beklemeden).
    pub fn kapsami_hazirla(app: &AppHandle) {
        let app = app.clone();
        tauri::async_runtime::spawn(async move {
            if let Ok(v) = cagri::<Value>(&app, "dosyalar", json!({})).await {
                if let Some(k) = v.get("klasor").and_then(Value::as_str) {
                    kapsam_ekle(&app, k);
                }
            }
        });
    }

    /// Açılışta, izin zaten verilmişse telefon müziklerinin klasörlerini kapsama ekler; böylece
    /// beğenilen/listelere eklenen telefon şarkıları yeniden açılışta tarama beklemeden çalınır.
    pub fn yerel_kapsami_hazirla(app: &AppHandle) {
        let app = app.clone();
        tauri::async_runtime::spawn(async move {
            let _ = muzikleri_tara(&app, true).await;
        });
    }

    fn sayi(v: &Value) -> u32 {
        v.as_u64().or_else(|| v.get("sayi").and_then(Value::as_u64)).unwrap_or(0) as u32
    }

    #[tauri::command(rename_all = "snake_case")]
    pub async fn indir(app: AppHandle, id: String, baslik: Option<String>, kanal: Option<String>) -> Result<Value, String> {
        cagri(&app, "ekle", json!({ "id": id, "baslik": baslik.unwrap_or_default(), "kanal": kanal.unwrap_or_default() })).await
    }

    #[tauri::command(rename_all = "snake_case")]
    pub async fn indir_toplu(app: AppHandle, sarkilar: Vec<SarkiGirdi>) -> Result<Value, String> {
        let mut isler = Vec::new();
        let mut hatalar = Vec::new();
        for s in sarkilar.into_iter().take(500) {
            let girdi = json!({ "id": s.id, "baslik": s.baslik.unwrap_or_default(), "kanal": s.kanal.unwrap_or_default() });
            match cagri::<Value>(&app, "ekle", girdi).await {
                Ok(is_) => isler.push(is_),
                Err(e) => hatalar.push(format!("{}: {e}", s.id)),
            }
        }
        if isler.is_empty() {
            if let Some(ilk) = hatalar.first() {
                return Err(ilk.clone());
            }
        }
        Ok(json!({ "isler": isler, "hatalar": hatalar }))
    }

    #[tauri::command(rename_all = "snake_case")]
    pub async fn indirme_durum(app: AppHandle) -> Result<Value, String> {
        cagri(&app, "durum", json!({})).await
    }

    #[tauri::command(rename_all = "snake_case")]
    pub async fn indir_duraklat(app: AppHandle, id: Option<String>) -> Result<u32, String> {
        Ok(sayi(&cagri::<Value>(&app, "duraklat", json!({ "id": id })).await?))
    }

    #[tauri::command(rename_all = "snake_case")]
    pub async fn indir_devam(app: AppHandle, id: Option<String>) -> Result<u32, String> {
        Ok(sayi(&cagri::<Value>(&app, "devam", json!({ "id": id })).await?))
    }

    #[tauri::command(rename_all = "snake_case")]
    pub async fn indir_iptal(app: AppHandle, id: Option<String>) -> Result<u32, String> {
        Ok(sayi(&cagri::<Value>(&app, "iptal", json!({ "id": id })).await?))
    }

    #[tauri::command(rename_all = "snake_case")]
    pub async fn kuyruk_duraklat(app: AppHandle) -> Result<bool, String> {
        cagri::<Value>(&app, "kuyrukDuraklat", json!({})).await?;
        Ok(true)
    }

    #[tauri::command(rename_all = "snake_case")]
    pub async fn kuyruk_devam(app: AppHandle) -> Result<bool, String> {
        cagri::<Value>(&app, "kuyrukDevam", json!({})).await?;
        Ok(false)
    }

    #[tauri::command(rename_all = "snake_case")]
    pub async fn indirmeler_dosyalar(app: AppHandle) -> Result<Value, String> {
        let v: Value = cagri(&app, "dosyalar", json!({})).await?;
        if let Some(k) = v.get("klasor").and_then(Value::as_str) {
            kapsam_ekle(&app, k);
        }
        Ok(v)
    }

    /// Telefonun kendi hafızasındaki müzikleri tarar (MediaStore); izin gerekirse sistem penceresi açılır.
    /// Bulunan dosyaların klasörleri asset protokolü kapsamına eklenir ki `convertFileSrc` ile çalınabilsin.
    #[tauri::command(rename_all = "snake_case")]
    pub async fn yerel_muzikleri_tara(app: AppHandle) -> Result<Value, String> {
        muzikleri_tara(&app, false).await
    }

    /// `sessiz`: izin yoksa pencere açmadan boş liste döner (açılışta kapsamı hazırlamak için).
    async fn muzikleri_tara(app: &AppHandle, sessiz: bool) -> Result<Value, String> {
        // Kullanıcı izin penceresini yanıtlayana dek bekleyebilir; çağrı ayrı iş parçacığında bloklanır
        let v: Value = cagri(app, "yerelMuzikleriTara", json!({ "sessiz": sessiz })).await?;
        let mut klasorler = std::collections::BTreeSet::new();
        if let Some(liste) = v.get("sarkilar").and_then(Value::as_array) {
            for s in liste {
                if let Some(y) = s.get("yol").and_then(Value::as_str) {
                    if let Some(k) = std::path::Path::new(y).parent().and_then(|p| p.to_str()) {
                        klasorler.insert(k.to_string());
                    }
                }
            }
        }
        for k in klasorler {
            // Alt klasörler listede ayrı klasör olarak zaten yer alır; yalnız o klasörün kendisi açılır
            let _ = app.asset_protocol_scope().allow_directory(&k, false);
        }
        Ok(v)
    }

    /// Mobilde klasör açılmaz (arayüz düğmeyi gizler); çağrılırsa zararsız.
    #[tauri::command(rename_all = "snake_case")]
    pub async fn indirmeler_ac() -> Result<(), String> {
        Ok(())
    }

    #[tauri::command(rename_all = "snake_case")]
    pub async fn indirmeler_temizle(app: AppHandle) -> Result<(), String> {
        cagri::<Value>(&app, "temizle", json!({})).await.map(|_| ())
    }

    #[tauri::command(rename_all = "snake_case")]
    pub async fn dosya_yolu(app: AppHandle, ad: String) -> Result<String, String> {
        let v: Value = cagri(&app, "dosyaYolu", json!({ "ad": ad })).await?;
        // Eklenti {"yol": "..."} döndürür (düz string de kabul edilir)
        let yol = v
            .get("yol")
            .and_then(Value::as_str)
            .or_else(|| v.as_str())
            .ok_or_else(|| "Dosya yolu alınamadı.".to_string())?
            .to_string();
        if let Some(k) = std::path::Path::new(&yol).parent().and_then(|p| p.to_str()) {
            kapsam_ekle(&app, k);
        }
        Ok(yol)
    }

    /// Yoldan yalnızca dosya adı alınır; klasör ve ses dosyası doğrulaması eklentinin `sil` komutundadır.
    #[tauri::command(rename_all = "snake_case")]
    pub async fn delete_downloaded_file(app: AppHandle, file_path: String) -> Result<(), String> {
        let ad = file_path
            .rsplit(|c: char| c == '/' || c == '\\')
            .next()
            .unwrap_or_default()
            .to_string();
        if ad.is_empty() || ad == ".." {
            return Err("Geçersiz dosya yolu.".into());
        }
        cagri::<Value>(&app, "sil", json!({ "ad": ad })).await.map(|_| ())
    }
}

/// Masaüstündeki `ses` modülünün mobil karşılığı (ffmpeg yok): ayarlar bellekte varsayılan, ölçüm yok.
pub mod ses {
    use super::YOK;
    use serde::{Deserialize, Serialize};

    #[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
    pub struct IndirmeAyarlari {
        pub format: String,
        pub loudnorm: bool,
    }

    #[derive(Serialize, Deserialize, Clone, Copy, Debug, PartialEq)]
    pub struct SesBilgisi {
        pub lufs: f64,
        pub tepe: f64,
        pub kazanc_db: f64,
    }

    fn varsayilan() -> IndirmeAyarlari {
        IndirmeAyarlari { format: "orijinal".into(), loudnorm: false }
    }

    #[tauri::command(rename_all = "snake_case")]
    pub async fn indirme_ayarlari() -> Result<IndirmeAyarlari, String> {
        Ok(varsayilan())
    }

    #[tauri::command(rename_all = "snake_case")]
    pub async fn indirme_ayarlari_kaydet(format: String, loudnorm: bool) -> Result<IndirmeAyarlari, String> {
        Ok(varsayilan())
    }

    #[tauri::command(rename_all = "snake_case")]
    pub async fn ses_bilgisi(ad: String) -> Result<SesBilgisi, String> {
        Err(YOK.into())
    }
}

/// Masaüstündeki `mini` modülünün mobil karşılığı: mini oynatıcı penceresi yok.
pub mod mini {
    use serde::Serialize;

    #[derive(Clone, Serialize, Default)]
    pub struct MiniDurum {
        pub caliyor: bool,
        pub baslik: String,
        pub kanal: String,
    }

    #[tauri::command(rename_all = "snake_case")]
    pub fn mini_degistir() {}

    #[tauri::command(rename_all = "snake_case")]
    pub fn mini_acik_mi() -> bool {
        false
    }

    #[tauri::command(rename_all = "snake_case")]
    pub fn mini_durum_al() -> MiniDurum {
        MiniDurum::default()
    }

    #[tauri::command(rename_all = "snake_case")]
    pub fn mini_komut(komut: String) {}
}

/// Masaüstündeki `guncelleme` modülünün mobil karşılığı: güncellemeyi mağaza yapar.
pub mod guncelleme {
    use serde::Serialize;

    #[derive(Serialize)]
    pub struct GuncellemeBilgisi {
        pub surum: String,
        pub mevcut: String,
        pub notlar: Option<String>,
    }

    /// Her zaman "güncelleme yok".
    #[tauri::command(rename_all = "snake_case")]
    pub async fn guncelleme_denetle() -> Result<Option<GuncellemeBilgisi>, String> {
        Ok(None)
    }

    #[tauri::command(rename_all = "snake_case")]
    pub async fn guncelleme_kur() -> Result<(), String> {
        Err("Güncellemeler mobilde mağaza üzerinden yapılır.".into())
    }
}

/// Tepsi / görev çubuğu / medya paneli bildirimi: mobilde yapılacak bir şey yok.
pub mod tepsi {
    #[tauri::command(rename_all = "snake_case")]
    pub fn tepsi_durum(caliyor: bool, baslik: String, kanal: String, kapak: String) {}
}
