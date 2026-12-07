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
      if (s.yol) kayit.yol = s.yol; // telefondaki müzik: mutlak dosya yolu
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

  // Şarkı kartlarında beğeni işareti: li.begenildi (başlığın yanında küçük mor ♥).
  // Varsa eski tarz [data-satir-begen] düğmeleri de güncellenir.
  function satirBegenleriniGuncelle() {
    const ids = new Set(oku().begenilenler.map((b) => b.id));
    document.querySelectorAll("main .sarki").forEach((li) => {
      const aktif = ids.has(li.dataset.id);
      if (li.classList.contains("begenildi") !== aktif) li.classList.toggle("begenildi", aktif);
      const d = li.querySelector("[data-satir-begen]");
      if (!d || d.classList.contains("aktif") === aktif) return;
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

  // ---------- Kartın ⋯ menüsü: beğen / beğenmekten vazgeç, YouTube'da aç ----------
  // Menü body'de tek bir kutudur (position: fixed); hangi kart için açıldığı menuSatir'da tutulur.
  let menu = null;
  let menuSatir = null;
  let menuDugme = null;

  function menuKur() {
    menu = document.createElement("div");
    menu.className = "sarki-menu";
    menu.setAttribute("role", "menu");
    menu.hidden = true;
    const oge = (veri) => {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "sarki-menu-oge";
      b.setAttribute("role", "menuitem");
      b.tabIndex = -1;
      b.dataset[veri] = "";
      return b;
    };
    const begen = oge("menuBegen");
    begen.innerHTML = '<span class="sarki-menu-ikon" aria-hidden="true">♥</span><span data-metin></span>';
    const yt = oge("menuYoutube");
    yt.innerHTML = '<span class="sarki-menu-ikon" aria-hidden="true">↗</span><span>YouTube\'da aç</span>';
    const listeye = oge("menuListe");
    listeye.innerHTML = '<span class="sarki-menu-ikon" aria-hidden="true">＋</span><span>Listeye ekle</span>';
    const sonra = oge("menuSonra");
    sonra.innerHTML = '<span class="sarki-menu-ikon" aria-hidden="true">⏭</span><span>Sıradaki olarak çal</span>';
    const sirala = oge("menuSira");
    sirala.innerHTML = '<span class="sarki-menu-ikon" aria-hidden="true">≡</span><span>Sıraya ekle</span>';
    const cikar = oge("menuCikar");
    cikar.innerHTML = '<span class="sarki-menu-ikon" aria-hidden="true">✕</span><span>Bu listeden çıkar</span>';
    menu.append(listeye, sonra, sirala, begen, yt, cikar);
    document.body.append(menu);

    menu.addEventListener("click", (e) => {
      const li = menuSatir;
      if (e.target.closest("[data-menu-liste]")) {
        menuKapat(false);
        window.SenfoniListeler?.menuIslem("liste", li);
      } else if (e.target.closest("[data-menu-cikar]")) {
        menuKapat(false);
        window.SenfoniListeler?.menuIslem("cikar", li);
      } else if (e.target.closest("[data-menu-sonra]")) {
        menuKapat(true);
        if (li) sonrayaEkle([{ ...li.dataset }]);
      } else if (e.target.closest("[data-menu-sira]")) {
        menuKapat(true);
        if (li) sirayaEkle([{ ...li.dataset }]);
      } else if (e.target.closest("[data-menu-begen]")) {
        menuKapat(true);
        if (li) begeniDegistir({ ...li.dataset });
      } else if (e.target.closest("[data-menu-youtube]")) {
        menuKapat(true);
        const id = li?.dataset.id || "";
        if (id && !id.startsWith("yerel:")) hariciAc(`https://www.youtube.com/watch?v=${encodeURIComponent(id)}`);
      }
    });
    menu.addEventListener("keydown", (e) => {
      const ogeler = [...menu.querySelectorAll("[role=menuitem]")].filter((o) => !o.hidden);
      const i = ogeler.indexOf(document.activeElement);
      let hedef = null;
      if (e.key === "ArrowDown") hedef = ogeler[(i + 1) % ogeler.length];
      else if (e.key === "ArrowUp") hedef = ogeler[(i - 1 + ogeler.length) % ogeler.length];
      else if (e.key === "Home") hedef = ogeler[0];
      else if (e.key === "End") hedef = ogeler.at(-1);
      else if (e.key === "Tab") menuKapat(false);
      if (hedef) {
        e.preventDefault();
        hedef.focus();
      }
    });
  }

  const menuAcikMi = () => !!menu && !menu.hidden;

  function menuAc(dugme, klavye) {
    const li = dugme.closest(".sarki");
    if (!li) return;
    if (!menu) menuKur();
    if (menuAcikMi()) menuKapat(false);
    menuSatir = li;
    menuDugme = dugme;
    const begenili = begenildiMi({ id: li.dataset.id });
    menu.querySelector("[data-menu-begen] [data-metin]").textContent = begenili ? "Beğenilerden çıkar" : "Beğenilenlere ekle";
    menu.querySelector("[data-menu-youtube]").hidden = String(li.dataset.id || "").startsWith("yerel:");
    menu.querySelector("[data-menu-cikar]").hidden = !li.closest("[data-liste-id]"); // Yalnız kendi listemin sayfasında
    menu.hidden = false;
    // Düğmenin altına, sağ kenarına hizalı; ekrandan taşarsa üstüne aç
    const r = dugme.getBoundingClientRect();
    const g = menu.offsetWidth;
    const y = menu.offsetHeight;
    const sol = Math.max(8, Math.min(innerWidth - g - 8, r.right - g));
    let ust = r.bottom + 6;
    if (ust + y > innerHeight - 8) ust = Math.max(8, r.top - y - 6);
    menu.style.left = `${sol}px`;
    menu.style.top = `${ust}px`;
    dugme.setAttribute("aria-expanded", "true");
    menuKatman = window.SenfoniKatman?.ac(() => menuKapat(false)) || 0; // Android geri tuşu
    if (klavye) menu.querySelector("[role=menuitem]:not([hidden])")?.focus();
  }

  let menuKatman = 0;

  function menuKapat(odakDugmeye) {
    if (!menuAcikMi()) return;
    window.SenfoniKatman?.birak(menuKatman);
    menuKatman = 0;
    menu.hidden = true;
    const d = menuDugme;
    menuSatir = null;
    menuDugme = null;
    if (d) {
      d.setAttribute("aria-expanded", "false");
      if (odakDugmeye && d.isConnected) d.focus({ preventScroll: true });
    }
  }

  document.addEventListener("click", (e) => {
    const d = e.target.closest("main [data-sarki-menu]");
    if (!d) return;
    e.preventDefault();
    if (menuAcikMi() && menuDugme === d) menuKapat(false);
    else menuAc(d, e.detail === 0); // Klavyeyle açıldıysa ilk öğeye odaklan
  });
  // Dışarı basınca kapan (aynı ⋯ düğmesi hariç: onu tıklama olayı kapatır)
  document.addEventListener("pointerdown", (e) => {
    if (!menuAcikMi()) return;
    if (menu.contains(e.target) || (menuDugme && menuDugme.contains(e.target))) return;
    menuKapat(false);
  }, true);
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && menuAcikMi()) {
      e.preventDefault();
      menuKapat(true);
    }
  });
  // Sabit konumlu menü, kaydırınca / pencere değişince kartından kopmasın
  window.addEventListener("scroll", () => menuKapat(false), true);
  window.addEventListener("resize", () => menuKapat(false));
  window.addEventListener("sayfa-yuklendi", () => menuKapat(false));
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
    // Kendi çalma listelerim (en fazla 3 kart; hepsi #/listelerim sayfasında)
    const benimListelerim = window.SenfoniListeler?.hepsi() || [];
    benimListelerim.slice(0, 3).forEach((l) => kartlar.push(kart({
      href: hashAdres("/liste", { id: l.id }),
      baslik: l.ad,
      alt: `Çalma listem · ${l.sarkilar.length} şarkı`,
      kapak: (l.sarkilar.find((s) => s.kapak) || {}).kapak,
      ikon: "♪",
      oynat: l.sarkilar.length ? () => kuyruguKur(l.sarkilar.map((s) => ({ ...s })), 0) : null,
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
    bolum.innerHTML = sarkiAracHTML(liste);
    const ol = document.createElement("ol");
    ol.className = "sarki-listesi";
    liste.forEach((s, i) => {
      const li = sarkiSatiriOlustur(s, i);
      if (s.yerel) {
        li.dataset.yerel = s.yerel;
        if (String(s.id).startsWith("yerel:")) {
          // YouTube kimliği yok: indir düğmesinin yerine boş yer tutucu (sütunlar kaymasın)
          const yer = document.createElement("span");
          yer.className = "satir-ikon-bos";
          li.querySelector("[data-indir]")?.replaceWith(yer);
        }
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

  // İndirilen dosya silinince onu gösteren beğenileri kaldır (dosya artık çalınamaz)
  window.addEventListener("indirme-silindi", (e) => {
    const ad = e.detail && e.detail.ad;
    if (!ad) return;
    const veri = oku();
    const kalan = veri.begenilenler.filter((b) => b.yerel !== ad);
    if (kalan.length === veri.begenilenler.length) return;
    veri.begenilenler = kalan;
    yaz(veri);
  });

  // Açılışta bir kez: klasörde artık olmayan indirilmiş dosyalara bağlı beğeni ve liste kayıtlarını ayıkla.
  // Klasör okunamıyor / boş görünüyorsa (ör. çıkarılmış disk) hiçbir şey silinmez.
  async function yetimleriTemizle() {
    try {
      const veri = await window.__TAURI__.core.invoke("indirmeler_dosyalar");
      const adlar = new Set(((veri && veri.dosyalar) || []).map((d) => d.ad));
      if (!adlar.size) return;
      const yok = (s) => s && s.yerel && !s.yol && !adlar.has(s.yerel); // telefon müzikleri indirme klasöründe değildir
      let silinen = 0;
      const k = oku();
      const kalanB = k.begenilenler.filter((s) => !yok(s));
      if (kalanB.length !== k.begenilenler.length) {
        silinen += k.begenilenler.length - kalanB.length;
        k.begenilenler = kalanB;
        yaz(k);
      }
      const ham = JSON.parse(localStorage.getItem("senfoni_listeler") || "[]");
      if (Array.isArray(ham)) {
        let degisti = false;
        ham.forEach((l) => {
          if (!l || !Array.isArray(l.sarkilar)) return;
          const kalan = l.sarkilar.filter((s) => !yok(s));
          if (kalan.length !== l.sarkilar.length) {
            silinen += l.sarkilar.length - kalan.length;
            l.sarkilar = kalan;
            degisti = true;
          }
        });
        if (degisti) {
          localStorage.setItem("senfoni_listeler", JSON.stringify(ham));
          window.dispatchEvent(new Event("listeler-degisti"));
        }
      }
      if (silinen) calmaBildir(`Dosyası olmayan ${silinen} kayıt kütüphaneden temizlendi`);
    } catch {
      // Klasör okunamadı: dokunma
    }
  }
  setTimeout(yetimleriTemizle, 3000);

  window.addEventListener("sayfa-yuklendi", hepsiniGuncelle);
  window.addEventListener("listeler-degisti", anaSayfayiCiz);
  // Bir indirme bitince ana sayfadaki "İndirdiklerim" kartları tazelensin
  window.addEventListener("indirme-bitti", anaSayfayiCiz);
  // Başka bir pencerede değişirse burada da güncelle
  window.addEventListener("storage", (e) => { if (e.key === ANAHTAR) hepsiniGuncelle(); });
  begenDugmesiniGuncelle();
})();
