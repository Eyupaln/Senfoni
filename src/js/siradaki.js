// "Sıradaki" paneli: sağdan açılır; çalan şarkıyı ve kuyrukta bekleyenleri gösterir.
// Sürükleyerek yeniden sıralanır, ✕ ile kuyruktan çıkarılır, tıklayınca o şarkıdan çalınır.
// oynatici.js'teki kuyruk, sira, orjinalKuyruk, cal, karistirAcik küresel değişkenleri kullanılır.
(() => {
  const dugme = document.getElementById("siradaki-dugme");
  if (!dugme) return;

  const panel = document.createElement("aside");
  panel.id = "siradaki-panel";
  panel.className = "siradaki-panel";
  panel.setAttribute("aria-label", "Sıradaki şarkılar");
  panel.hidden = true;
  panel.innerHTML = `
  <header class="siradaki-ust">
    <h2>Sıradaki</h2>
    <button type="button" class="liste-dugme" data-siradaki-temizle>Temizle</button>
    <button type="button" class="siradaki-kapat" data-siradaki-kapat aria-label="Paneli kapat" title="Kapat">✕</button>
  </header>
  <div class="siradaki-govde">
    <h3 class="siradaki-etiket">Şimdi çalıyor</h3>
    <div class="siradaki-calan" data-siradaki-calan></div>
    <h3 class="siradaki-etiket" data-siradaki-baslik></h3>
    <ol class="siradaki-liste" data-siradaki-liste></ol>
  </div>`;
  document.body.append(panel);

  const calanKap = panel.querySelector("[data-siradaki-calan]");
  const liste = panel.querySelector("[data-siradaki-liste]");
  const baslik = panel.querySelector("[data-siradaki-baslik]");
  const GOSTER_SINIR = 300;

  const acikMi = () => !panel.hidden;

  function satir(s, gercekIndex, siradakiMi) {
    const li = document.createElement("li");
    li.className = "siradaki-oge";
    li.dataset.index = String(gercekIndex);
    const img = document.createElement("img");
    img.className = "siradaki-kapak";
    img.alt = "";
    img.loading = "lazy";
    img.src = guvenliAdres(s.kapak) || "ikon.svg";
    const yazi = document.createElement("div");
    yazi.className = "siradaki-yazi";
    const ad = document.createElement("div");
    ad.className = "siradaki-ad";
    ad.textContent = s.baslik || "";
    ad.title = s.baslik || "";
    const kanal = document.createElement("div");
    kanal.className = "siradaki-kanal";
    kanal.textContent = s.kanal || "";
    yazi.append(ad, kanal);
    li.append(img, yazi);
    if (siradakiMi) {
      const sure = document.createElement("span");
      sure.className = "siradaki-sure";
      sure.textContent = s.sure || "";
      const cikar = document.createElement("button");
      cikar.type = "button";
      cikar.className = "satir-ikon siradaki-cikar";
      cikar.dataset.cikar = "";
      cikar.title = "Sıradan çıkar";
      cikar.setAttribute("aria-label", `Sıradan çıkar: ${s.baslik || ""}`);
      cikar.textContent = "✕";
      const tutamac = document.createElement("button");
      tutamac.type = "button";
      tutamac.className = "satir-ikon surukle-tutamac";
      tutamac.dataset.surukle = "";
      tutamac.title = "Sürükleyerek sırala (klavye: Alt + ↑ / ↓)";
      tutamac.setAttribute("aria-label", `Sırayı değiştir: ${s.baslik || ""}`);
      tutamac.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true" fill="currentColor"><circle cx="9" cy="6" r="1.6"/><circle cx="15" cy="6" r="1.6"/><circle cx="9" cy="12" r="1.6"/><circle cx="15" cy="12" r="1.6"/><circle cx="9" cy="18" r="1.6"/><circle cx="15" cy="18" r="1.6"/></svg>';
      li.append(sure, cikar, tutamac);
    }
    return li;
  }

  function ciz() {
    if (!acikMi()) return;
    const calan = sira >= 0 ? kuyruk[sira] : null;
    calanKap.replaceChildren();
    if (calan) {
      const li = satir(calan, sira, false);
      li.classList.add("calan");
      calanKap.append(li);
    } else {
      const p = document.createElement("p");
      p.className = "siradaki-bos";
      p.textContent = "Henüz bir şey çalmıyor.";
      calanKap.append(p);
    }
    const sonrakiler = sira >= 0 ? kuyruk.slice(sira + 1) : [];
    baslik.textContent = sonrakiler.length ? `Sıradaki · ${sonrakiler.length} şarkı` : "Sıradaki";
    panel.querySelector("[data-siradaki-temizle]").hidden = !sonrakiler.length;
    liste.replaceChildren();
    if (!sonrakiler.length) {
      const li = document.createElement("li");
      li.className = "siradaki-bos";
      li.textContent = calan
        ? "Sırada başka şarkı yok. Bir şarkının ⋯ menüsünden “Sıradaki olarak çal”ı seç."
        : "Bir şarkı çaldığında sıradakiler burada görünür.";
      liste.append(li);
      return;
    }
    sonrakiler.slice(0, GOSTER_SINIR).forEach((s, i) => liste.append(satir(s, sira + 1 + i, true)));
    if (sonrakiler.length > GOSTER_SINIR) {
      const li = document.createElement("li");
      li.className = "siradaki-bos";
      li.textContent = `… ve ${sonrakiler.length - GOSTER_SINIR} şarkı daha`;
      liste.append(li);
    }
  }

  let katman = 0; // Android geri tuşu katmanı (platform.js)

  function ac(oda = true) {
    if (!katman) katman = window.SenfoniKatman?.ac(() => kapat(false)) || 0;
    panel.hidden = false;
    document.body.classList.add("siradaki-acik");
    dugme.setAttribute("aria-expanded", "true");
    dugme.classList.add("aktif");
    ciz();
    // Kayma animasyonu için bir kare sonra görünür yap
    requestAnimationFrame(() => panel.classList.add("acik"));
    if (oda) panel.querySelector("[data-siradaki-kapat]")?.focus({ preventScroll: true });
  }

  function kapat(odakDugmeye = true) {
    if (!acikMi()) return;
    window.SenfoniKatman?.birak(katman);
    katman = 0;
    panel.classList.remove("acik");
    document.body.classList.remove("siradaki-acik");
    dugme.setAttribute("aria-expanded", "false");
    dugme.classList.remove("aktif");
    setTimeout(() => { if (!panel.classList.contains("acik")) panel.hidden = true; }, 220);
    if (odakDugmeye) dugme.focus({ preventScroll: true });
  }

  dugme.addEventListener("click", () => (acikMi() && panel.classList.contains("acik") ? kapat(false) : ac(false)));
  panel.addEventListener("click", (e) => {
    if (e.target.closest("[data-siradaki-kapat]")) {
      kapat(true);
      return;
    }
    if (e.target.closest("[data-siradaki-temizle]")) {
      if (sira < 0) return;
      const kalan = new Set(kuyruk.slice(sira + 1).map((s) => s));
      kuyruk.length = sira + 1;
      for (let i = orjinalKuyruk.length - 1; i >= 0; i--) {
        if (kalan.has(orjinalKuyruk[i])) orjinalKuyruk.splice(i, 1);
      }
      calmaBildir("Sıra temizlendi");
      kuyrukDegisti();
      return;
    }
    const cikar = e.target.closest("[data-cikar]");
    const oge = e.target.closest(".siradaki-oge");
    if (!oge || oge.classList.contains("calan")) return;
    const index = Number(oge.dataset.index);
    if (cikar) {
      const [s] = kuyruk.splice(index, 1);
      const o = orjinalKuyruk.indexOf(s);
      if (o >= 0) orjinalKuyruk.splice(o, 1);
      kuyrukDegisti();
      return;
    }
    if (e.target.closest("[data-surukle]")) return;
    dogrudanTiklandi = true;
    cal(index);
  });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && acikMi() && panel.contains(document.activeElement)) {
      e.preventDefault();
      kapat(true);
    }
  });

  suruklenebilir(liste, {
    oge: ".siradaki-oge",
    tutamac: "[data-surukle]",
    bitti: (eski, yeni) => {
      const a = sira + 1 + eski;
      const b = sira + 1 + yeni;
      const [s] = kuyruk.splice(a, 1);
      kuyruk.splice(b, 0, s);
      // Karıştırma kapalıyken orijinal sıra, kuyruğun kendisidir
      if (!karistirAcik) orjinalKuyruk = kuyruk.slice();
      kuyrukDegisti();
    },
  });

  window.addEventListener("kuyruk-degisti", ciz);
  window.addEventListener("sarki-degisti", ciz);

  // ---------- Mini oynatıcı düğmesi (alt çubuk) ----------
  const miniDugme = document.getElementById("mini-dugme");
  const T = window.__TAURI__;
  if (miniDugme && T && T.core) {
    const miniGoster = (acik) => {
      miniDugme.classList.toggle("aktif", !!acik);
      miniDugme.setAttribute("aria-pressed", String(!!acik));
      miniDugme.title = acik ? "Mini oynatıcıyı kapat" : "Mini oynatıcı";
    };
    miniDugme.addEventListener("click", () => T.core.invoke("mini_degistir").catch(() => {}));
    T.event.listen("mini-acik", (e) => miniGoster(e.payload));
    T.core.invoke("mini_acik_mi").then(miniGoster).catch(() => {});
  }

  window.SenfoniSiradaki = { ac, kapat, ciz };
})();
