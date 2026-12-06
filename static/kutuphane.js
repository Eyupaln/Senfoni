// Kütüphanem: kaydedilen playlistler ve beğenilen şarkılar (bu cihazda, localStorage'da).
// oynatici.js'teki kuyruguKur, sarkiSatiriOlustur, yerelSarki, vurgula, calmaBildir kullanılır.
(() => {
  const ANAHTAR = "senfoni_kutuphane";
  const BEGENI_SINIR = 500;

  function oku() {
    try {
      const v = JSON.parse(localStorage.getItem(ANAHTAR) || "{}");
      return {
        listeler: Array.isArray(v.listeler) ? v.listeler : [],
        begenilenler: Array.isArray(v.begenilenler) ? v.begenilenler : [],
      };
    } catch {
      return { listeler: [], begenilenler: [] };
    }
  }

  function yaz(veri) {
    try {
      localStorage.setItem(ANAHTAR, JSON.stringify(veri));
    } catch {
      calmaBildir("Kütüphane kaydedilemedi (tarayıcı depolama alanı dolu).");
    }
    hepsiniGuncelle();
  }

  // ---------- Beğenilen şarkılar ----------
  let calan = null;

  const begenildiMi = (s) => !!s && oku().begenilenler.some((b) => b.id === s.id);

  function begeniDegistir(s) {
    if (!s) return;
    const veri = oku();
    if (begenildiMi(s)) {
      veri.begenilenler = veri.begenilenler.filter((b) => b.id !== s.id);
      calmaBildir("Beğenilenlerden çıkarıldı");
    } else {
      const kayit = { id: s.id, baslik: s.baslik || "", kanal: s.kanal || "", kapak: s.kapak || "", sure: s.sure || "" };
      if (s.yerel) kayit.yerel = s.yerel;
      veri.begenilenler = [kayit, ...veri.begenilenler].slice(0, BEGENI_SINIR);
      calmaBildir("Beğenilen Şarkılar'a eklendi");
    }
    yaz(veri);
  }

  function begenDugmesiniGuncelle() {
    const d = document.getElementById("begen");
    if (!d) return;
    const aktif = begenildiMi(calan);
    d.classList.toggle("aktif", aktif);
    d.setAttribute("aria-pressed", String(aktif));
    d.title = aktif ? "Beğenilenlerden çıkar" : "Beğenilenlere ekle";
  }

  window.addEventListener("sarki-degisti", (e) => {
    calan = e.detail;
    begenDugmesiniGuncelle();
  });
  document.getElementById("begen")?.addEventListener("click", () => begeniDegistir(calan));

  // ---------- Kayıtlı playlistler ----------
  const listedeMi = (id) => oku().listeler.some((l) => l.id === id);

  function listeDegistir(d) {
    const veri = oku();
    if (listedeMi(d.id)) {
      veri.listeler = veri.listeler.filter((l) => l.id !== d.id);
      calmaBildir("Kütüphaneden çıkarıldı");
    } else {
      veri.listeler.unshift({
        id: d.id,
        ad: d.ad || "Playlist",
        kanal: d.kanal || "",
        kapak: d.kapak || "",
        adet: Number(d.adet) || 0,
        eklendi: Date.now(),
      });
      calmaBildir("Kütüphaneye eklendi");
    }
    yaz(veri);
  }

  function ekleDugmeleriniGuncelle() {
    document.querySelectorAll("[data-kutuphane-ekle]").forEach((b) => {
      const var_ = listedeMi(b.dataset.id);
      b.classList.toggle("aktif", var_);
      b.textContent = var_ ? "Kütüphanede ✓" : "Kütüphaneye ekle";
      b.title = var_ ? "Kütüphaneden çıkar" : "Bu playlisti Kütüphanem'e kaydet";
    });
  }

  document.addEventListener("click", (e) => {
    const b = e.target.closest("[data-kutuphane-ekle]");
    if (!b) return;
    e.preventDefault();
    listeDegistir(b.dataset);
  });

  // ---------- Çalma yardımcıları ----------
  async function playlistiCal(id) {
    calmaBildir("Playlist yükleniyor…");
    try {
      const cevap = await fetch(`/playlist?url=${encodeURIComponent(id)}`);
      const sayfa = new DOMParser().parseFromString(await cevap.text(), "text/html");
      const sarkilar = [...sayfa.querySelectorAll("main .sarki")].map((li) => ({ ...li.dataset }));
      if (!sarkilar.length) throw new Error();
      kuyruguKur(sarkilar, karistirAcik ? Math.floor(Math.random() * sarkilar.length) : 0);
    } catch {
      calmaBildir("Playlist açılamadı.");
    }
  }

  function begenilenleriCal() {
    const liste = oku().begenilenler;
    if (!liste.length) {
      calmaBildir("Henüz beğendiğin şarkı yok. Çalan şarkıda ♥'ye bas.");
      return;
    }
    kuyruguKur(liste, karistirAcik ? Math.floor(Math.random() * liste.length) : 0);
  }

  async function indirilenleriCal() {
    const dosyalar = await indirilenDosyalar();
    if (!dosyalar.length) return;
    kuyruguKur(dosyalar.map((d) => yerelSarki(d.ad)), 0);
  }

  async function indirilenDosyalar() {
    try {
      const cevap = await fetch("/indirmeler/dosyalar", { cache: "no-store" });
      return cevap.ok ? (await cevap.json()).dosyalar || [] : [];
    } catch {
      return [];
    }
  }

  // ---------- Ana sayfadaki kartlar ----------
  function kart({ href, baslik, alt, kapak, ikon, ikonSinif, oynat }) {
    const a = document.createElement(href ? "a" : "button");
    a.className = "kutuphane-karti";
    if (href) a.href = href;
    else a.type = "button";

    const gorsel = document.createElement("div");
    gorsel.className = `kutuphane-gorsel ${ikonSinif || ""}`;
    if (kapak) {
      const img = document.createElement("img");
      img.src = kapak;
      img.alt = "";
      img.loading = "lazy";
      gorsel.append(img);
    } else {
      gorsel.textContent = ikon || "♪";
    }

    const yazi = document.createElement("div");
    yazi.className = "kutuphane-yazi";
    const b = document.createElement("div");
    b.className = "kutuphane-ad";
    b.textContent = baslik;
    const k = document.createElement("div");
    k.className = "kutuphane-alt";
    k.textContent = alt;
    yazi.append(b, k);
    a.append(gorsel, yazi);

    if (oynat) {
      const o = document.createElement("span");
      o.className = "kutuphane-oynat";
      o.setAttribute("role", "button");
      o.setAttribute("aria-label", `${baslik} çal`);
      o.title = "Çal";
      // Doğrudan bu elemana bağlanıyor ki kartın link tıklaması (sayfa geçişi) çalışmasın
      o.addEventListener("click", (e) => {
        e.preventDefault();
        e.stopPropagation();
        oynat();
      });
      a.append(o);
    }
    return a;
  }

  let anaSayac = 0;
  async function anaSayfayiCiz() {
    const kap = document.getElementById("ana-kutuphanem-liste");
    if (!kap) return;
    const bu = ++anaSayac;
    const { listeler, begenilenler } = oku();
    const dosyalar = await indirilenDosyalar();
    if (bu !== anaSayac) return; // Bu arada yeniden çizim istendiyse eskisini bırak

    const kartlar = [
      kart({
        href: "/begenilenler",
        baslik: "Beğenilen Şarkılar",
        alt: begenilenler.length ? `${begenilenler.length} şarkı` : "Çalan şarkıda ♥'ye bas",
        ikon: "♥",
        ikonSinif: "begeni-gorsel",
        oynat: begenilenleriCal,
      }),
    ];
    if (dosyalar.length) {
      kartlar.push(kart({
        href: "/indirmeler",
        baslik: "İndirdiklerim",
        alt: `${dosyalar.length} dosya · bu bilgisayarda`,
        ikon: "⬇",
        ikonSinif: "indirilen-gorsel",
        oynat: indirilenleriCal,
      }));
    }
    listeler.forEach((l) => kartlar.push(kart({
      href: `/playlist?url=${encodeURIComponent(l.id)}`,
      baslik: l.ad,
      alt: ["Playlist", l.kanal].filter(Boolean).join(" · "),
      kapak: l.kapak,
      oynat: () => playlistiCal(l.id),
    })));
    if (!listeler.length) {
      const ipucu = kart({
        baslik: "Favori Listem",
        alt: "Bir playlist aç, Kütüphaneye ekle'ye bas",
        ikon: "+",
        ikonSinif: "ekle-gorsel",
      });
      ipucu.classList.add("bos-kart");
      ipucu.addEventListener("click", () => {
        const girdi = document.querySelector(".playlist-formu input");
        girdi?.scrollIntoView({ behavior: "smooth", block: "center" });
        girdi?.focus();
      });
      kartlar.push(ipucu);
    }
    kap.replaceChildren(...kartlar.slice(0, 9));
  }

  // ---------- Beğenilen Şarkılar sayfası ----------
  function begenilenlerSayfasiniCiz() {
    const kap = document.getElementById("begenilenler-liste");
    if (!kap) return;
    const liste = oku().begenilenler;
    const sayi = document.getElementById("begenilenler-sayi");
    if (sayi) sayi.textContent = liste.length ? `${liste.length} şarkı · bu cihazda saklanır` : "Bu cihazda saklanır";
    document.querySelector("main [data-tumunu-cal]")?.toggleAttribute("hidden", !liste.length);

    if (!liste.length) {
      const p = document.createElement("p");
      p.className = "bos";
      p.textContent = "Henüz beğendiğin şarkı yok. Bir şarkı çalarken alt bardaki ♥ butonuna bas.";
      kap.replaceChildren(p);
      return;
    }
    const bolum = document.createElement("div");
    bolum.className = "sarki-bolum";
    const ol = document.createElement("ol");
    ol.className = "sarki-listesi";
    liste.forEach((s, i) => {
      const li = sarkiSatiriOlustur(s, i);
      if (s.yerel) {
        li.dataset.yerel = s.yerel;
        if (s.id.startsWith("yerel:")) li.querySelector("[data-indir]")?.remove(); // YouTube kimliği yok
      }
      ol.append(li);
    });
    bolum.append(ol);
    kap.replaceChildren(bolum);
    vurgula();
  }

  function hepsiniGuncelle() {
    begenDugmesiniGuncelle();
    ekleDugmeleriniGuncelle();
    anaSayfayiCiz();
    begenilenlerSayfasiniCiz();
  }

  window.addEventListener("sayfa-yuklendi", hepsiniGuncelle);
  // Başka bir sekmede değişirse burada da güncelle
  window.addEventListener("storage", (e) => { if (e.key === ANAHTAR) hepsiniGuncelle(); });
  hepsiniGuncelle();
})();
