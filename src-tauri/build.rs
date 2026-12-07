use std::io::Write;

/// Android derlemesinde (yalnızca SENFONI_GOMULU_ENV verilirse) YOUTUBE_API_KEY, GOOGLE_CLIENT_ID ve
/// GOOGLE_CLIENT_SECRET, kaynak koda yazılmadan derleme anında XOR ile karıştırılıp OUT_DIR'e yazılır
/// (tek bayt dizisi: her satır ANAHTAR=deger). Bu bir gizleme katmanıdır, gerçek koruma değildir:
/// yalnızca özel (herkese açık olmayan) dağıtımlar için kullanın.
fn gomulu_anahtar_uret() {
    println!("cargo:rerun-if-env-changed=SENFONI_GOMULU_ENV");
    let cikti = std::path::Path::new(&std::env::var("OUT_DIR").unwrap()).join("gomulu.rs");
    let mut veri: Vec<u8> = Vec::new();
    if std::env::var("CARGO_CFG_TARGET_OS").as_deref() == Ok("android") {
        if let Ok(yol) = std::env::var("SENFONI_GOMULU_ENV") {
            println!("cargo:rerun-if-changed={yol}");
            if let Ok(metin) = std::fs::read_to_string(&yol) {
                const ANAHTARLAR: [&str; 3] =
                    ["YOUTUBE_API_KEY", "GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET"];
                for satir in metin.lines() {
                    let satir = satir.trim();
                    for ad in ANAHTARLAR {
                        if let Some(deger) = satir.strip_prefix(ad).and_then(|r| r.strip_prefix('=')) {
                            let deger = deger.trim().trim_matches('"');
                            if !deger.is_empty() && !deger.contains(['\n', '\r']) {
                                veri.extend_from_slice(format!("{ad}={deger}\n").as_bytes());
                            }
                        }
                    }
                }
            }
        }
    }
    // Derleme başına değişen sahte-rastgele ped (xorshift64*)
    let mut x: u64 = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_nanos() as u64)
        .unwrap_or(0x9E37_79B9_7F4A_7C15)
        | 1;
    let mut ped = Vec::with_capacity(veri.len());
    for _ in 0..veri.len() {
        x ^= x >> 12;
        x ^= x << 25;
        x ^= x >> 27;
        ped.push((x.wrapping_mul(0x2545_F491_4F6C_DD1D) >> 56) as u8);
    }
    let karisik: Vec<u8> = veri.iter().zip(&ped).map(|(a, b)| a ^ b).rev().collect();
    let mut f = std::fs::File::create(cikti).unwrap();
    writeln!(f, "pub const PED: [u8; {}] = {:?};", ped.len(), ped).unwrap();
    writeln!(f, "pub const VERI: [u8; {}] = {:?};", karisik.len(), karisik).unwrap();
}

fn main() {
    gomulu_anahtar_uret();
    tauri_build::build()
}
