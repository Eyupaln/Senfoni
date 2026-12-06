// Kütüphanem: kaydedilen playlistler ve beğenilen şarkılar (bu cihazda, localStorage'da).
// Ana sayfadaki "İndirdiklerim" kartları da burada çizilir.
// oynatici.js'teki kuyruguKur, sarkiSatiriOlustur, yerelSarki, vurgula, calmaBildir kullanılır.
(() => {
  const ANAHTAR = "senfoni_kutuphane";
  const BEGENI_SINIR = 500;
  const INDIRILEN_EN_FAZLA = 8;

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
      calmaBildir("Kütüphane kaydedilemedi (depolama alanı dolu).");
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

  // Şarkı satırındaki hızlı ♥ (üzerine gelince görünür)
  function satirBegenleriniGuncelle() {
    const ids = new Set(oku().begenilenler.map((b) => b.id));
    document.querySelectorAll("main .sarki").forEach((li) => {
      const d = li.querySelector("[data-satir-begen]");
      if (!d) return;
      const aktif = ids.has(li.dataset.id);
      if (d.classList.contains("aktif") === aktif) return;
      d.classList.toggle("aktif", aktif);
      d.setAttribute("aria-pressed", String(aktif));
      d.title = aktif ? "Beğenilenlerden çıkar" : "Beğenilenlere ekle";
    });
  }
  document.addEventListener("click", (e) => {
    const d = e.target.closest("main [data-satir-begen]");
    if (!d) return;
    const li = d.closest(".sarki");
    if (li) begeniDegistir({ ...li.dataset });
  });
  // Listeler sonradan çizildiğinde (arama, geçmiş) kalpleri işaretle
  let begeniKare = 0;
  new MutationObserver(() => {
    cancelAnimationFrame(begeniKare);
    begeniKare = requestAnimationFrame(satirBegenleriniGuncelle);
  }).observe(document.getElementById("icerik") || document.body, { childList: true, subtree: true });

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
      const veri = await invoke("playlist_getir", { girdi: id });
      const sarkilar = ((veri && veri.sarkilar) || []).map(sarkiNesnesi);
      if (!sarkilar.length) throw "Playlist boş.";
      kuyruguKur(sarkilar, karistirAcik ? Math.floor(Math.random() * sarkilar.length) : 0);
    } catch (h) {
      calmaBildir(`Playlist açılamadı: ${hataMetni(h)}`);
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
      const veri = await invoke("indirmeler_dosyalar");
      return (veri && veri.dosyalar) || [];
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
    const kapakAdresi = guvenliAdres(kapak);
    if (kapakAdresi) {
      const img = document.createElement("img");
      img.src = kapakAdresi;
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

  // "İndirdiklerim" bölümündeki dosya kartı (ana-indirilenler.js'in karşılığı)
  function boyutYaz(bayt) {
    if (bayt >= 1024 * 1024) return (bayt / 1024 / 1024).toFixed(1) + " MB";
    return Math.max(1, Math.round((bayt || 0) / 1024)) + " KB";
  }

  function tarihYaz(saniye) {
    if (!saniye) return "";
    return new Date(saniye * 1000).toLocaleDateString("tr-TR", { day: "numeric", month: "short" });
  }

  function indirilenKart(dosya) {
    const eslesme = dosya.ad.match(/\[([\w-]{6,})\]\.[^.]+$/);
    const baslik = dosya.ad.replace(/\s*\[[\w-]{6,}\](?=\.[^.]+$)/, "").replace(/\.[^.]+$/, "");
    const uzanti = (dosya.ad.match(/\.([^.]+)$/) || [, ""])[1].toUpperCase();

    const a = document.createElement("a");
    a.className = "indirilen-kart";
    a.href = "#/indirmeler";
    a.dataset.yerel = dosya.ad; // oynatici.js tıklamayı yakalayıp alt bardaki oynatıcıda çalar
    a.title = `${baslik} · çal`;

    const kapak = document.createElement("div");
    kapak.className = "indirilen-kapak";
    if (eslesme) {
      const img = document.createElement("img");
      img.src = `https://i.ytimg.com/vi/${eslesme[1]}/mqdefault.jpg`;
      img.alt = "";
      img.loading = "lazy";
      kapak.append(img);
    }
    if (uzanti) {
      const rozet = document.createElement("span");
      rozet.className = "indirilen-rozet";
      rozet.textContent = uzanti;
      kapak.append(rozet);
    }

    const ad = document.createElement("div");
    ad.className = "indirilen-ad";
    ad.textContent = baslik;

    const bilgi = document.createElement("div");
    bilgi.className = "indirilen-bilgi";
    bilgi.textContent = [boyutYaz(dosya.boyut), tarihYaz(dosya.tarih)].filter(Boolean).join(" · ");

    a.append(kapak, ad, bilgi);
    return a;
  }

  function anaIndirilenleriCiz(dosyalar) {
    const bolum = document.getElementById("ana-indirilenler");
    const kap = document.getElementById("ana-indirilenler-liste");
    if (!bolum || !kap) return;
    kap.replaceChildren(...dosyalar.slice(0, INDIRILEN_EN_FAZLA).map(indirilenKart));
    bolum.hidden = dosyalar.length === 0;
  }

  let anaSayac = 0;
  async function anaSayfayiCiz() {
    const kap = document.getElementById("ana-kutuphanem-liste");
    if (!kap) return;
    const bu = ++anaSayac;
    const { listeler, begenilenler } = oku();
    const dosyalar = await indirilenDosyalar();
    if (bu !== anaSayac || !document.getElementById("ana-kutuphanem-liste")) return; // Bu arada yeniden çizim istendiyse eskisini bırak

    const kartlar = [
      kart({
        href: "#/begenilenler",
        baslik: "Beğenilen Şarkılar",
        alt: begenilenler.length ? `${begenilenler.length} şarkı` : "Çalan şarkıda ♥'ye bas",
        ikon: "♥",
        ikonSinif: "begeni-gorsel",
        oynat: begenilenleriCal,
      }),
    ];
    if (dosyalar.length) {
      kartlar.push(kart({
        href: "#/indirmeler",
        baslik: "İndirdiklerim",
        alt: `${dosyalar.length} dosya · bu bilgisayarda`,
        ikon: "⬇",
        ikonSinif: "indirilen-gorsel",
        oynat: indirilenleriCal,
      }));
    }
    listeler.forEach((l) => kartlar.push(kart({
      href: hashAdres("/playlist", { url: l.id }),
      baslik: l.ad || "Playlist",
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
    document.getElementById("ana-kutuphanem-liste")?.replaceChildren(...kartlar.slice(0, 9));
    anaIndirilenleriCiz(dosyalar);
    vurgula();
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
    // Seçim yaparken liste yenilenirse seçimler kaybolmasın
    if (kap.querySelector(".sarki-bolum.secim-modu")) return;
    const bolum = document.createElement("div");
    bolum.className = "sarki-bolum";
    const ytSayisi = liste.filter((s) => !String(s.id).startsWith("yerel:")).length;
    bolum.innerHTML = sarkiAracHTML(ytSayisi);
    const ol = document.createElement("ol");
    ol.className = "sarki-listesi";
    liste.forEach((s, i) => {
      const li = sarkiSatiriOlustur(s, i);
      if (s.yerel) {
        li.dataset.yerel = s.yerel;
        if (String(s.id).startsWith("yerel:")) li.querySelector("[data-indir]")?.remove(); // YouTube kimliği yok
      }
      ol.append(li);
    });
    bolum.append(ol);
    kap.replaceChildren(bolum);
    if (typeof aracDurumGuncelle === "function") aracDurumGuncelle(bolum);
    if (typeof butonlariGuncelle === "function") butonlariGuncelle();
    vurgula();
  }

  function hepsiniGuncelle() {
    begenDugmesiniGuncelle();
    satirBegenleriniGuncelle();
    ekleDugmeleriniGuncelle();
    anaSayfayiCiz();
    begenilenlerSayfasiniCiz();
  }

  window.addEventListener("sayfa-yuklendi", hepsiniGuncelle);
  // Bir indirme bitince ana sayfadaki "İndirdiklerim" kartları tazelensin
  window.addEventListener("indirme-bitti", anaSayfayiCiz);
  // Başka bir pencerede değişirse burada da güncelle
  window.addEventListener("storage", (e) => { if (e.key === ANAHTAR) hepsiniGuncelle(); });
  begenDugmesiniGuncelle();
})();
