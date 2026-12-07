//! Görev çubuğu önizleme düğmeleri (ITaskbarList3 thumbnail toolbar).
//! Önceki / Oynat-Duraklat / Sonraki düğmeleri; tıklanınca "tepsi-komut" olayı yayılır.
#![cfg(windows)]

use std::cell::RefCell;
use std::sync::atomic::{AtomicBool, AtomicU32, Ordering};
use std::sync::OnceLock;

use tauri::{AppHandle, Emitter, Manager};
use windows::core::w;
use windows::Win32::Foundation::{HWND, LPARAM, LRESULT, WPARAM};
use windows::Win32::Graphics::Gdi::{CreateBitmap, DeleteObject, HGDIOBJ};
use windows::Win32::System::Com::{CoCreateInstance, CLSCTX_INPROC_SERVER};
use windows::Win32::UI::Shell::{
    DefSubclassProc, ITaskbarList3, SetWindowSubclass, TaskbarList, THBF_ENABLED, THB_FLAGS,
    THB_ICON, THB_TOOLTIP, THUMBBUTTON, THUMBBUTTONMASK,
};
use windows::Win32::UI::WindowsAndMessaging::{
    CreateIconIndirect, PostMessageW, RegisterWindowMessageW, HICON, ICONINFO, WM_COMMAND,
};

const THBN_CLICKED: u32 = 0x1800;
const ID_ONCEKI: u32 = 100;
const ID_OYNAT: u32 = 101;
const ID_SONRAKI: u32 = 102;
const BOYUT: i32 = 32;

static APP: OnceLock<AppHandle> = OnceLock::new();
static CALIYOR: AtomicBool = AtomicBool::new(false);
static MESAJ_ID: AtomicU32 = AtomicU32::new(0);

struct Durum {
    liste: ITaskbarList3,
    hwnd: HWND,
    onceki: HICON,
    oynat: HICON,
    duraklat: HICON,
    sonraki: HICON,
}

thread_local! {
    // Yalnız UI thread'inden erişilir.
    static DURUM: RefCell<Option<Durum>> = const { RefCell::new(None) };
}

/// Beyaz, şeffaf zeminli 32x32 simge çizer. `sekil` (x, y) -> dolu mu.
fn simge_olustur(sekil: impl Fn(f32, f32) -> bool) -> Option<HICON> {
    let mut px = vec![0u32; (BOYUT * BOYUT) as usize];
    for y in 0..BOYUT {
        for x in 0..BOYUT {
            if sekil(x as f32 + 0.5, y as f32 + 0.5) {
                px[(y * BOYUT + x) as usize] = 0xFFFF_FFFF;
            }
        }
    }
    unsafe {
        let renk = CreateBitmap(BOYUT, BOYUT, 1, 32, Some(px.as_ptr() as *const _));
        let maske = CreateBitmap(BOYUT, BOYUT, 1, 1, None);
        if renk.is_invalid() || maske.is_invalid() {
            if !renk.is_invalid() {
                let _ = DeleteObject(HGDIOBJ(renk.0));
            }
            if !maske.is_invalid() {
                let _ = DeleteObject(HGDIOBJ(maske.0));
            }
            return None;
        }
        let bilgi = ICONINFO {
            fIcon: true.into(),
            xHotspot: 0,
            yHotspot: 0,
            hbmMask: maske,
            hbmColor: renk,
        };
        let ikon = CreateIconIndirect(&bilgi).ok();
        let _ = DeleteObject(HGDIOBJ(renk.0));
        let _ = DeleteObject(HGDIOBJ(maske.0));
        ikon
    }
}

fn ucgen_sol(x: f32, y: f32) -> bool {
    // Tepe (11,16), taban x=24.
    (11.0..=24.0).contains(&x) && (y - 16.0).abs() <= (x - 11.0) / 13.0 * 8.5
}

fn ikonlari_yap() -> Option<(HICON, HICON, HICON, HICON)> {
    let onceki = simge_olustur(|x, y| {
        ((7.0..10.5).contains(&x) && (7.5..=24.5).contains(&y)) || ucgen_sol(x + 0.0, y)
    })?;
    let sonraki = simge_olustur(|x, y| {
        ((21.5..25.0).contains(&x) && (7.5..=24.5).contains(&y)) || ucgen_sol(32.0 - x, y)
    })?;
    let oynat = simge_olustur(|x, y| {
        (10.0..=24.0).contains(&x) && (y - 16.0).abs() <= (24.0 - x) / 14.0 * 9.0
    })?;
    let duraklat = simge_olustur(|x, y| {
        ((9.0..13.5).contains(&x) || (18.5..23.0).contains(&x)) && (8.0..=24.0).contains(&y)
    })?;
    Some((onceki, oynat, duraklat, sonraki))
}

fn ipucu(metin: &str) -> [u16; 260] {
    let mut d = [0u16; 260];
    for (i, c) in metin.encode_utf16().take(259).enumerate() {
        d[i] = c;
    }
    d
}

fn dugme(id: u32, ikon: HICON, tip: &str) -> THUMBBUTTON {
    THUMBBUTTON {
        dwMask: THUMBBUTTONMASK(THB_ICON.0 | THB_TOOLTIP.0 | THB_FLAGS.0),
        iId: id,
        iBitmap: 0,
        hIcon: ikon,
        szTip: ipucu(tip),
        dwFlags: THBF_ENABLED,
    }
}

fn orta_dugme(d: &Durum, caliyor: bool) -> THUMBBUTTON {
    if caliyor {
        dugme(ID_OYNAT, d.duraklat, "Duraklat")
    } else {
        dugme(ID_OYNAT, d.oynat, "Oynat")
    }
}

/// UI thread'inde, TaskbarButtonCreated gelince çağrılır.
fn dugmeleri_ekle(hwnd: HWND) {
    DURUM.with(|k| {
        if k.borrow().is_some() {
            return;
        }
        let Some((onceki, oynat, duraklat, sonraki)) = ikonlari_yap() else {
            return;
        };
        let liste: ITaskbarList3 =
            match unsafe { CoCreateInstance(&TaskbarList, None, CLSCTX_INPROC_SERVER) } {
                Ok(l) => l,
                Err(_) => return,
            };
        unsafe {
            if liste.HrInit().is_err() {
                return;
            }
        }
        let d = Durum { liste, hwnd, onceki, oynat, duraklat, sonraki };
        let dugmeler = [
            dugme(ID_ONCEKI, d.onceki, "Önceki şarkı"),
            orta_dugme(&d, CALIYOR.load(Ordering::SeqCst)),
            dugme(ID_SONRAKI, d.sonraki, "Sonraki şarkı"),
        ];
        if unsafe { d.liste.ThumbBarAddButtons(d.hwnd, &dugmeler) }.is_ok() {
            *k.borrow_mut() = Some(d);
        }
    });
}

fn dugmeleri_guncelle() {
    DURUM.with(|k| {
        if let Some(d) = k.borrow().as_ref() {
            let b = [orta_dugme(d, CALIYOR.load(Ordering::SeqCst))];
            let _ = unsafe { d.liste.ThumbBarUpdateButtons(d.hwnd, &b) };
        }
    });
}

unsafe extern "system" fn alt_sinif(
    hwnd: HWND,
    mesaj: u32,
    wparam: WPARAM,
    lparam: LPARAM,
    _id: usize,
    _veri: usize,
) -> LRESULT {
    let kimlik = MESAJ_ID.load(Ordering::Relaxed);
    if kimlik != 0 && mesaj == kimlik {
        dugmeleri_ekle(hwnd);
    } else if mesaj == WM_COMMAND && ((wparam.0 >> 16) & 0xFFFF) as u32 == THBN_CLICKED {
        let komut = match (wparam.0 & 0xFFFF) as u32 {
            ID_ONCEKI => Some("onceki"),
            ID_OYNAT => Some("oynat-duraklat"),
            ID_SONRAKI => Some("sonraki"),
            _ => None,
        };
        if let (Some(komut), Some(app)) = (komut, APP.get()) {
            let _ = app.emit("tepsi-komut", komut);
            return LRESULT(0);
        }
    }
    DefSubclassProc(hwnd, mesaj, wparam, lparam)
}

/// Ana pencereye Önceki / Oynat-Duraklat / Sonraki düğmelerini ekler (setup'ta çağrılır).
pub fn kur(app: &AppHandle) {
    let _ = APP.set(app.clone());
    let Some(pencere) = app.get_webview_window("main") else {
        return;
    };
    let Ok(hwnd) = pencere.hwnd() else {
        return;
    };
    let kimlik = unsafe { RegisterWindowMessageW(w!("TaskbarButtonCreated")) };
    if kimlik == 0 {
        return;
    }
    MESAJ_ID.store(kimlik, Ordering::Relaxed);
    unsafe {
        if !SetWindowSubclass(hwnd, Some(alt_sinif), 0x5EF0, 0).as_bool() {
            return;
        }
        // Görev çubuğu düğmesi zaten oluşmuşsa mesaj kaçmış olabilir; kendimiz tetikleriz.
        // Düğme henüz yoksa ekleme başarısız olur ve gerçek mesaj gelince yeniden denenir.
        let _ = PostMessageW(Some(hwnd), kimlik, WPARAM(0), LPARAM(0));
    }
}

/// Çalma durumu değişince Oynat/Duraklat düğmesinin simgesini günceller.
pub fn guncelle(caliyor: bool) {
    CALIYOR.store(caliyor, Ordering::SeqCst);
    if let Some(app) = APP.get() {
        let _ = app.run_on_main_thread(dugmeleri_guncelle);
    }
}
