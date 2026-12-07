// Android uygulama içi güncelleme (masaüstü güncelleyicisi guncelleme.js'ten ayrıdır).
// Rust: android_guncelleme.rs (denetle / güncelle / durum); indirme + kurulum Kotlin eklentisinde.
(() => {
  const T = window.__TAURI__;
  const mobil = () => document.documentElement.classList.contains("mobil");
  if (!T || !T.core || !mobil()) return;

  const ANAHTAR = "senfoni-android-guncelleme-denetim";
  const GUN = 24 * 60 * 60 * 1000;
  let kutu = null;
  let mesgul = false;

  const hataMetni = (h) => (typeof h === "string" ? h : h?.message || "bilinmeyen hata");
  const bildir = (m) => (typeof calmaBildir === "function" ? calmaBildir(m) : alert(m));

  function kapat() {
    kutu?.remove();
    kutu = null;
  }

  function pencere(baslik, metin, dugmeler) {
    kapat();
    kutu = document.createElement("div");
    kutu.setAttribute("role", "dialog");
    kutu.setAttribute("aria-modal", "true");
    kutu.style.cssText =
      "position:fixed;inset:0;z-index:100000;display:flex;align-items:center;justify-content:center;padding:24px;background:rgba(0,0,0,.6)";
    const kart = document.createElement("div");
    kart.style.cssText =
      "max-width:360px;width:100%;background:#1e1730;color:#fff;border-radius:16px;padding:20px;box-shadow:0 10px 40px rgba(0,0,0,.5);font-family:inherit";
    const b = document.createElement("h2");
    b.textContent = baslik;
    b.style.cssText = "margin:0 0 10px;font-size:18px";
    const m = document.createElement("p");
    m.className = "ag-metin";
    m.textContent = metin;
    m.style.cssText = "margin:0 0 16px;line-height:1.45;font-size:14px;white-space:pre-line";
    const alt = document.createElement("div");
    alt.style.cssText = "display:flex;gap:8px;justify-content:flex-end";
    for (const d of dugmeler) {
      const k = document.createElement("button");
      k.type = "button";
      k.textContent = d.yazi;
      k.style.cssText = `border:0;border-radius:10px;padding:10px 16px;font-size:14px;color:#fff;background:${d.birincil ? "#8b5cf6" : "rgba(255,255,255,.12)"}`;
      k.addEventListener("click", d.tikla);
      alt.append(k);
    }
    kart.append(b, m, alt);
    kutu.append(kart);
    document.body.append(kutu);
  }

  async function indir(bilgi) {
    if (mesgul) return;
    mesgul = true;
    pencere("Güncelleniyor", "İndiriliyor…", []);
    try {
      let d = await T.core.invoke("android_guncelle", { url: bilgi.url });
      if (d.durum === "izin") return izinGoster(bilgi);
      while (d.durum === "indiriyor" || d.durum === "bos") {
        const y = kutu?.querySelector(".ag-metin");
        if (y) y.textContent = `İndiriliyor… %${d.yuzde || 0}`;
        await new Promise((r) => setTimeout(r, 500));
        d = await T.core.invoke("android_guncelleme_durum");
      }
      if (d.durum === "bitti") {
        pencere("Kurulum hazır", "Sistem yükleyicisi açıldı. Açılan ekranda \"Güncelle\"ye dokunarak kurulumu tamamlayın; veriler silinmez.", [
          { yazi: "Kapat", tikla: kapat },
        ]);
      } else if (d.durum === "izin") {
        izinGoster(bilgi);
      } else {
        throw d.hata || "İndirme başarısız.";
      }
    } catch (h) {
      pencere("Güncellenemedi", hataMetni(h), [
        { yazi: "Kapat", tikla: kapat },
        { yazi: "Tekrar dene", birincil: true, tikla: () => { mesgul = false; indir(bilgi); } },
      ]);
    } finally {
      mesgul = false;
    }
  }

  function izinGoster(bilgi) {
    pencere(
      "Kurulum izni gerekli",
      "Android, güncellemeyi kurabilmek için Senfoni'ye \"Bu kaynaktan yüklemeye izin ver\" izni vermenizi ister. Açılan ayar ekranında izni açıp geri dönün, ardından \"Güncelle\"ye tekrar dokunun.",
      [
        { yazi: "Vazgeç", tikla: kapat },
        { yazi: "Güncelle", birincil: true, tikla: () => { mesgul = false; indir(bilgi); } },
      ]
    );
  }

  // elle: true ise sonucu (güncel / hata) bildir; otomatik denetimde sessiz kal
  async function denetle(elle) {
    if (mesgul) return;
    try {
      const bilgi = await T.core.invoke("android_guncelleme_denetle");
      try { localStorage.setItem(ANAHTAR, String(Date.now())); } catch (_) {}
      if (bilgi) {
        pencere("Yeni sürüm var", `Yeni sürüm ${bilgi.surum} var (şu an ${bilgi.mevcut}).`, [
          { yazi: "Sonra", tikla: kapat },
          { yazi: "Güncelle", birincil: true, tikla: () => indir(bilgi) },
        ]);
      } else if (elle) {
        bildir("Senfoni güncel.");
      }
    } catch (h) {
      if (elle) bildir(`Güncelleme denetlenemedi: ${hataMetni(h)}`);
    }
  }

  document.addEventListener("click", (e) => {
    if (e.target.closest("[data-android-guncelle]")) denetle(true);
  });

  // Açılışta en çok günde bir kez, sessiz
  let son = 0;
  try { son = Number(localStorage.getItem(ANAHTAR)) || 0; } catch (_) {}
  if (Date.now() - son > GUN) setTimeout(() => denetle(false), 8000);
})();
