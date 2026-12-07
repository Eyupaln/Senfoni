// Uyku zamanlayıcısı: seçilen süre dolunca (ya da şarkı bitince) müziği duraklatır.
// oynatici.js'teki caliyorMu, oynaticiDuraklat, calmaBildir küresel işlevleri kullanılır.
(() => {
  const dugme = document.getElementById("uyku-dugme");
  if (!dugme) return;

  const SECENEKLER = [
    { ad: "15 dakika", ms: 15 * 60000 },
    { ad: "30 dakika", ms: 30 * 60000 },
    { ad: "45 dakika", ms: 45 * 60000 },
    { ad: "1 saat", ms: 60 * 60000 },
    { ad: "Bu şarkı bitince", sarki: true },
  ];

  let bitis = 0;        // Süreli zamanlayıcının bitiş anı (ms)
  let sarkiBitince = false;
  let sayac = 0;
  let ilkSarki = null;

  const menu = document.createElement("div");
  menu.className = "sarki-menu uyku-menu";
  menu.setAttribute("role", "menu");
  menu.hidden = true;
  document.body.append(menu);

  const kalanMetni = () => {
    const sn = Math.max(0, Math.round((bitis - Date.now()) / 1000));
    const d = Math.floor(sn / 60);
    return d >= 1 ? `${d} dk` : `${sn} sn`;
  };

  function gorunum() {
    const aktif = bitis > 0 || sarkiBitince;
    dugme.classList.toggle("aktif", aktif);
    dugme.setAttribute("aria-pressed", String(aktif));
    dugme.title = aktif
      ? sarkiBitince
        ? "Uyku zamanlayıcısı: şarkı bitince durur (iptal için tıkla)"
        : `Uyku zamanlayıcısı: ${kalanMetni()} kaldı`
      : "Uyku zamanlayıcısı";
  }

  function iptal(bildir = true) {
    clearInterval(sayac);
    sayac = 0;
    bitis = 0;
    sarkiBitince = false;
    gorunum();
    if (bildir) calmaBildir("Uyku zamanlayıcısı kapatıldı");
  }

  function durdur() {
    iptal(false);
    try {
      if (caliyorMu()) oynaticiDuraklat();
    } catch {
      // Oynatıcı hazır değilse sessiz geç
    }
    calmaBildir("Uyku zamanlayıcısı: müzik durduruldu");
  }

  function kur(sec) {
    iptal(false);
    if (sec.sarki) {
      sarkiBitince = true;
      ilkSarki = typeof kuyruk !== "undefined" && sira >= 0 ? kuyruk[sira] : null;
      calmaBildir("Bu şarkı bitince müzik duracak");
    } else {
      bitis = Date.now() + sec.ms;
      sayac = setInterval(() => (Date.now() >= bitis ? durdur() : gorunum()), 1000);
      calmaBildir(`Müzik ${sec.ad} sonra duracak`);
    }
    gorunum();
  }

  // "Şarkı bitince": çalan şarkı değişir değişmez dur (bir sonraki şarkı başlamadan duraklatılır)
  window.addEventListener("sarki-degisti", (e) => {
    if (!sarkiBitince) return;
    if (e.detail === ilkSarki) return;
    durdur();
  });

  function menuyuCiz() {
    menu.replaceChildren();
    SECENEKLER.forEach((sec) => {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "sarki-menu-oge";
      b.setAttribute("role", "menuitem");
      b.textContent = sec.ad;
      b.addEventListener("click", () => {
        kapat();
        kur(sec);
      });
      menu.append(b);
    });
    if (bitis > 0 || sarkiBitince) {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "sarki-menu-oge";
      b.setAttribute("role", "menuitem");
      b.textContent = "Zamanlayıcıyı kapat";
      b.addEventListener("click", () => {
        kapat();
        iptal();
      });
      menu.append(b);
    }
  }

  function ac() {
    menuyuCiz();
    menu.hidden = false;
    const r = dugme.getBoundingClientRect();
    menu.style.position = "fixed";
    menu.style.left = `${Math.max(8, Math.min(r.left + r.width / 2 - menu.offsetWidth / 2, innerWidth - menu.offsetWidth - 8))}px`;
    menu.style.top = `${Math.max(8, r.top - menu.offsetHeight - 8)}px`;
    dugme.setAttribute("aria-expanded", "true");
    if (!katman) katman = window.SenfoniKatman?.ac(kapat) || 0; // Android geri tuşu
  }

  let katman = 0;

  function kapat() {
    window.SenfoniKatman?.birak(katman);
    katman = 0;
    menu.hidden = true;
    dugme.setAttribute("aria-expanded", "false");
  }

  dugme.addEventListener("click", (e) => {
    e.stopPropagation();
    menu.hidden ? ac() : kapat();
  });
  document.addEventListener("click", (e) => {
    if (!menu.hidden && !menu.contains(e.target)) kapat();
  });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && !menu.hidden) {
      kapat();
      dugme.focus({ preventScroll: true });
    }
  });
})();
