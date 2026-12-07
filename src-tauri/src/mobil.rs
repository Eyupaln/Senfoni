//! Mobil (Android/iOS) için masaüstüne özel komutların zararsız karşılıkları.
//!
//! Arayüz bu komutları çağırdığı için mobilde de kayıtlı olmaları gerekir; hata fırlatıp sayfayı
//! bozmasınlar diye çoğu boş/başarılı yanıt döner. Gerçek bir iş gereken (indirme, ses ölçümü) komutlar
//! açık bir Türkçe hata verir. Adlar ve imzalar masaüstü modülleriyle birebir aynıdır.

// Komut argüman adları arayüzün gönderdiğiyle aynı kalmalı (başında "_" olmaz), bu yüzden kullanılmayanlar uyarı vermez.
#![allow(unused_variables, dead_code)]

const YOK: &str = "Bu özellik mobilde henüz yok.";

/// Masaüstündeki `indirici` modülünün mobil karşılığı: indirme yok, liste boş.
pub mod indirici {
    use super::YOK;
    use serde::{Deserialize, Serialize};

    #[derive(Serialize, Clone, Debug)]
    pub struct Is {
        pub id: String,
        pub baslik: String,
        pub kanal: String,
        pub durum: String,
        pub yuzde: u32,
        pub hiz: Option<String>,
        pub kalan: Option<u64>,
        pub dosya: Option<String>,
        pub hata: Option<String>,
        pub boyut: Option<u64>,
        pub eklendi: f64,
        pub bitti: Option<f64>,
        pub zaten_vardi: bool,
    }

    #[derive(Deserialize, Clone, Debug)]
    pub struct SarkiGirdi {
        pub id: String,
        pub baslik: Option<String>,
        pub kanal: Option<String>,
    }

    #[derive(Serialize, Clone, Debug)]
    pub struct TopluSonuc {
        pub isler: Vec<Is>,
        pub hatalar: Vec<String>,
    }

    #[derive(Serialize, Clone, Debug)]
    pub struct IndirmeDurumu {
        pub isler: Vec<Is>,
        pub indirilen: Vec<String>,
        pub kuyruk_durdu: bool,
    }

    #[derive(Serialize, Clone, Debug)]
    pub struct Dosya {
        pub ad: String,
        pub boyut: u64,
        pub tarih: f64,
    }

    #[derive(Serialize, Clone, Debug)]
    pub struct DosyaListesi {
        pub dosyalar: Vec<Dosya>,
        pub klasor: String,
    }

    #[tauri::command(rename_all = "snake_case")]
    pub async fn indir(id: String, baslik: Option<String>, kanal: Option<String>) -> Result<Is, String> {
        Err(YOK.into())
    }

    #[tauri::command(rename_all = "snake_case")]
    pub async fn indir_toplu(sarkilar: Vec<SarkiGirdi>) -> Result<TopluSonuc, String> {
        Err(YOK.into())
    }

    #[tauri::command(rename_all = "snake_case")]
    pub async fn indirme_durum() -> Result<IndirmeDurumu, String> {
        Ok(IndirmeDurumu { isler: Vec::new(), indirilen: Vec::new(), kuyruk_durdu: false })
    }

    #[tauri::command(rename_all = "snake_case")]
    pub async fn indir_duraklat(id: Option<String>) -> Result<u32, String> {
        Ok(0)
    }

    #[tauri::command(rename_all = "snake_case")]
    pub async fn indir_devam(id: Option<String>) -> Result<u32, String> {
        Ok(0)
    }

    #[tauri::command(rename_all = "snake_case")]
    pub async fn indir_iptal(id: Option<String>) -> Result<u32, String> {
        Ok(0)
    }

    #[tauri::command(rename_all = "snake_case")]
    pub async fn kuyruk_duraklat() -> Result<bool, String> {
        Ok(false)
    }

    #[tauri::command(rename_all = "snake_case")]
    pub async fn kuyruk_devam() -> Result<bool, String> {
        Ok(false)
    }

    #[tauri::command(rename_all = "snake_case")]
    pub async fn indirmeler_dosyalar() -> Result<DosyaListesi, String> {
        Ok(DosyaListesi { dosyalar: Vec::new(), klasor: String::new() })
    }

    #[tauri::command(rename_all = "snake_case")]
    pub async fn indirmeler_ac() -> Result<(), String> {
        Err(YOK.into())
    }

    #[tauri::command(rename_all = "snake_case")]
    pub async fn indirmeler_temizle() -> Result<(), String> {
        Ok(())
    }

    #[tauri::command(rename_all = "snake_case")]
    pub async fn dosya_yolu(ad: String) -> Result<String, String> {
        Err(YOK.into())
    }

    #[tauri::command(rename_all = "snake_case")]
    pub async fn delete_downloaded_file(file_path: String) -> Result<(), String> {
        Err(YOK.into())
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
