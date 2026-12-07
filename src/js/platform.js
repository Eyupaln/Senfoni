// Platform tespiti: Android'de <html class="mobil"> eklenir; CSS masaüstüne özel öğeleri
// (indirme, mini oynatıcı, güncelleme şeridi...) bu sınıfa bakarak gizler.
// Ayrıca telefon düzeninde alt çubuğa dokununca tam ekran "Şimdi çalıyor" görünümü açılır.
(() => {
  const kok = document.documentElement;
  let mobil = /Android/i.test(navigator.userAgent || "");
  try {
    const os = window.__TAURI__ && window.__TAURI__.os;
    if (os && typeof os.platform === "function") {
      const p = os.platform();
      if (p === "android" || p === "ios") mobil = true;
    }
  } catch (_) { /* Tauri os eklentisi yok: UA'ya güveniyoruz */ }
  if (mobil) kok.classList.add("mobil");

  // ---------- Katmanlar: Android geri tuşu ----------
  // Tam ekran görünüm, paneller, menüler ve diyaloglar açılınca geçmişe bir "katman" girdisi
  // eklenir (aynı adres, state.katman = sıra no); geri tuşu (popstate) en üstteki katmanı kapatır.
  // Router'ın derinlik bilgisi (history.state.derinlik) state kopyalanarak korunur.
  // Yalnız <html class="mobil"> iken çalışır; masaüstünde ac() boş döner, birak() etkisizdir.
  // Kullanım: const id = SenfoniKatman.ac(() => gorunumuKapat()); kapanırken SenfoniKatman.birak(id).
  const katmanlar = []; // { id, kapat, aktif }
  let katmanNo = 0;
  let geriBekliyor = false; // history.go() sonucu (popstate) bekleniyor
  let bekleyenAc = [];      // geri beklerken gelen ac() istekleri

  function katmanEsitle() {
    // Üstte kalan boşalmış girdileri geçmişten geri alarak at
    let n = 0;
    while (n < katmanlar.length && !katmanlar[katmanlar.length - 1 - n].aktif) n++;
    if (n > 0) {
      if (katmanlar[katmanlar.length - 1].adres !== location.href) {
        // Bu arada sayfa değişti (ör. menü öğesi bir bağlantıydı): geri gitme, girdiler eskimiş kalır
        katmanlar.splice(0);
        return;
      }
      geriBekliyor = true;
      history.go(-n);
    }
  }
  function katmanItele(k) {
    k.adres = location.href;
    katmanlar.push(k);
    history.pushState({ ...(history.state || {}), katman: katmanlar.length }, "");
  }
  const SenfoniKatman = {
    ac(kapat) {
      if (!kok.classList.contains("mobil")) return 0;
      const k = { id: ++katmanNo, kapat, aktif: true };
      if (geriBekliyor) bekleyenAc.push(k);
      else katmanItele(k);
      return k.id;
    },
    birak(id) {
      if (!id) return;
      const b = bekleyenAc.findIndex((k) => k.id === id);
      if (b >= 0) { bekleyenAc.splice(b, 1); return; }
      const k = katmanlar.find((x) => x.id === id);
      if (!k || !k.aktif) return;
      k.aktif = false;
      // Hemen geri gitme: tıklamanın varsayılan eylemi (bağlantıyla sayfa değişimi) önce işlensin
      setTimeout(() => { if (!geriBekliyor) katmanEsitle(); }, 0);
    },
    // Hepsini görsel olarak kapat (sayfa değişimi): geçmiş girdileri kalır, popstate'te atlanır
    hepsiniKapat() {
      bekleyenAc = [];
      katmanlar.splice(0).reverse().forEach((k) => { if (k.aktif) { k.aktif = false; k.kapat(); } });
    },
  };
  window.SenfoniKatman = SenfoniKatman;

  window.addEventListener("popstate", () => {
    geriBekliyor = false;
    const k = (history.state && history.state.katman) || 0;
    if (k > katmanlar.length) { // Eskimiş katman girdisi (sayfa değişmiş): üstünden geç
      geriBekliyor = true;
      history.back();
      return;
    }
    while (katmanlar.length > k) {
      const e = katmanlar.pop();
      if (e.aktif) { e.aktif = false; e.kapat(); }
    }
    katmanEsitle();
    if (!geriBekliyor) bekleyenAc.splice(0).forEach((b) => b.aktif && katmanItele(b));
  });
  window.addEventListener("hashchange", () => SenfoniKatman.hepsiniKapat());

  const dar = window.matchMedia("(max-width: 700px)");

  let tamKatman = 0;
  function tamKapat() {
    document.getElementById("oynatici")?.classList.remove("tam");
    document.body.classList.remove("tam-acik");
    SenfoniKatman.birak(tamKatman);
    tamKatman = 0;
  }
  function tamAc() {
    const o = document.getElementById("oynatici");
    if (!o || o.classList.contains("gizli")) return;
    o.classList.add("tam");
    document.body.classList.add("tam-acik");
    if (!tamKatman) tamKatman = SenfoniKatman.ac(tamKapat);
  }

  document.addEventListener("click", (e) => {
    if (!dar.matches) return;
    if (e.target.closest("#tam-kapat")) { tamKapat(); return; }
    const bilgi = e.target.closest("#oynatici .calan-bilgi");
    if (bilgi && !e.target.closest("#begen") && !document.getElementById("oynatici").classList.contains("tam")) tamAc();
  });
  // Geniş ekrana geçilirse (döndürme vb.) tam ekran görünümünden çık
  dar.addEventListener?.("change", (e) => { if (!e.matches) tamKapat(); });
  // Sıradaki paneli açılırken tam ekran görünümü arkada kalır; sayfa değişince kapat
  window.addEventListener("hashchange", tamKapat);
})();
