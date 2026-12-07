// Otomatik güncelleme: açılışta ve tepsideki "Güncellemeleri Denetle" ile sürümü denetler,
// yeni sürüm varsa altta bir şerit gösterir. Rust tarafı: guncelleme.rs
(() => {
  const T = window.__TAURI__;
  if (!T || !T.core) return;
  let serit = null;
  let kuruluyor = false;

  function seritKapat() {
    serit?.remove();
    serit = null;
  }

  function seritGoster(bilgi) {
    seritKapat();
    serit = document.createElement("div");
    serit.className = "guncelleme-seridi";
    serit.setAttribute("role", "status");
    const yazi = document.createElement("span");
    yazi.textContent = `Yeni sürüm hazır: ${bilgi.surum} (şu an ${bilgi.mevcut})`;
    const guncelle = document.createElement("button");
    guncelle.type = "button";
    guncelle.className = "liste-dugme";
    guncelle.textContent = "Güncelle";
    const sonra = document.createElement("button");
    sonra.type = "button";
    sonra.className = "liste-dugme";
    sonra.textContent = "Sonra";
    sonra.addEventListener("click", seritKapat);
    guncelle.addEventListener("click", async () => {
      if (kuruluyor) return;
      kuruluyor = true;
      guncelle.disabled = sonra.disabled = true;
      yazi.textContent = "İndiriliyor…";
      try {
        await T.core.invoke("guncelleme_kur");
      } catch (h) {
        kuruluyor = false;
        guncelle.disabled = sonra.disabled = false;
        yazi.textContent = `Güncellenemedi: ${typeof h === "string" ? h : h?.message || "bilinmeyen hata"}`;
      }
    });
    serit.append(yazi, guncelle, sonra);
    document.body.append(serit);
  }

  T.event.listen("guncelleme-ilerleme", (e) => {
    const { indirilen, toplam } = e.payload || {};
    const y = serit?.querySelector("span");
    if (!y) return;
    y.textContent = toplam ? `İndiriliyor… %${Math.min(100, Math.round((indirilen / toplam) * 100))}` : "İndiriliyor…";
  });

  // elle: true ise sonucu (güncel / hata) bildir; otomatik denetimde sessiz kal
  async function denetle(elle) {
    try {
      const bilgi = await T.core.invoke("guncelleme_denetle");
      if (bilgi) seritGoster(bilgi);
      else if (elle) calmaBildir("Senfoni güncel.");
    } catch (h) {
      if (elle) calmaBildir(`Güncelleme denetlenemedi: ${typeof h === "string" ? h : h?.message || "bilinmeyen hata"}`);
    }
  }

  T.event.listen("guncelleme-denetle", () => denetle(true));
  setTimeout(() => denetle(false), 10000);
})();
