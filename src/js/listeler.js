// Çalma listelerim: kullanıcının kendi oluşturduğu listeler (bu cihazda, localStorage'da).
// Rotalar: #/listelerim (hepsi) ve #/liste?id=... (tek liste). router.js sayfaları buradan alır.
// Şarkı satırları oynatici.js'in sarkiSatiriOlustur'u ile çizilir; sıralama siralama.js ile yapılır.
(() => {
  const ANAHTAR = "senfoni_listeler";
  const LISTE_SINIR = 100;
  const SARKI_SINIR = 1000;

  // ---------- Veri ----------
  function oku() {
    try {
      const v = JSON.parse(localStorage.getItem(ANAHTAR) || "[]");
      return Array.isArray(v) ? v.filter((l) => l && l.id && Array.isArray(l.sarkilar)) : [];
    } catch {
      return [];
    }
  }

  function yaz(veri, sessiz = false) {
    try {
      localStorage.setItem(ANAHTAR, JSON.stringify(veri));
    } catch {
      calmaBildir("Liste kaydedilemedi (depolama alanı dolu).");
      return false;
    }
    if (!sessiz) window.dispatchEvent(new Event("listeler-degisti"));
    return true;
  }

  const yeniId = () => `l${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  const temizAd = (ad) => String(ad || "").trim().replace(/\s+/g, " ").slice(0, 60);

  function kayit(s) {
    const k = {
      id: String(s.id || ""),
      baslik: String(s.baslik || ""),
      kanal: String(s.kanal || ""),
      kapak: String(s.kapak || ""),
      sure: String(s.sure || ""),
    };
    if (s.yerel) k.yerel = String(s.yerel);
    if (s.yol) k.yol = String(s.yol); // telefondaki müzik: mutlak dosya yolu
    return k;
  }

  function olustur(ad) {
    const veri = oku();
    if (veri.length >= LISTE_SINIR) {
      calmaBildir(`En fazla ${LISTE_SINIR} liste oluşturulabilir.`);
      return null;
    }
    const liste = { id: yeniId(), ad: temizAd(ad) || "Yeni liste", olusturuldu: Date.now(), sarkilar: [] };
    veri.unshift(liste);
    return yaz(veri) ? liste : null;
  }

  // Eklenen şarkı sayısını döndürür (listede zaten olanlar atlanır)
  function ekle(listeId, sarkilar) {
    const veri = oku();
    const l = veri.find((x) => x.id === listeId);
    if (!l) return 0;
    const var_ = new Set(l.sarkilar.map((s) => s.id));
    let n = 0;
    for (const s of sarkilar) {
      if (!s || !s.id || var_.has(String(s.id))) continue;
      if (l.sarkilar.length >= SARKI_SINIR) break;
      l.sarkilar.push(kayit(s));
      var_.add(String(s.id));
      n++;
    }
    if (n) yaz(veri);
    return n;
  }

  function degistir(listeId, islem, sessiz = false) {
    const veri = oku();
    const l = veri.find((x) => x.id === listeId);
    if (!l) return false;
    islem(l, veri);
    return yaz(veri, sessiz);
  }

  const cikar = (id, index) => degistir(id, (l) => l.sarkilar.splice(index, 1));
  const tasi = (id, eski, yeni) =>
    degistir(id, (l) => {
      const [s] = l.sarkilar.splice(eski, 1);
      if (s) l.sarkilar.splice(yeni, 0, s);
    }, true);
  const adlandir = (id, ad) => degistir(id, (l) => { l.ad = temizAd(ad) || l.ad; });
  const sil = (id) => degistir(id, (l, veri) => veri.splice(veri.indexOf(l), 1));

  // ---------- Diyalog (alert/prompt yerine; WebView'da güvenilir değil) ----------
  let diyalogKapat = null;

  // govdeKur(govde, kapat) kutuyu doldurur; kapat(değer) diyalogu kapatıp sözü çözer
  function diyalog(baslik, govdeKur) {
    diyalogKapat?.(null);
    return new Promise((coz) => {
      const onceki = document.activeElement;
      const kaplama = document.createElement("div");
      kaplama.className = "diyalog-kaplama";
      const kutu = document.createElement("div");
      kutu.className = "diyalog";
      kutu.setAttribute("role", "dialog");
      kutu.setAttribute("aria-modal", "true");
      kutu.setAttribute("aria-label", baslik);
      const h = document.createElement("h2");
      h.textContent = baslik;
      kutu.append(h);
      let bitti = false;
      let katman = 0; // Android geri tuşu katmanı (platform.js)
      const kapat = (deger) => {
        if (bitti) return;
        bitti = true;
        window.SenfoniKatman?.birak(katman);
        diyalogKapat = null;
        document.removeEventListener("keydown", tus, true);
        kaplama.remove();
        if (onceki && onceki.isConnected) onceki.focus({ preventScroll: true });
        coz(deger);
      };
      const tus = (e) => {
        if (e.key === "Escape") {
          e.preventDefault();
          e.stopPropagation();
          kapat(null);
        } else if (e.key === "Tab") {
          const odaklar = [...kutu.querySelectorAll("button, input, [tabindex]:not([tabindex='-1'])")].filter((o) => !o.disabled && !o.hidden);
          if (!odaklar.length) return;
          const i = odaklar.indexOf(document.activeElement);
          const hedef = e.shiftKey ? odaklar[(i <= 0 ? odaklar.length : i) - 1] : odaklar[(i + 1) % odaklar.length];
          e.preventDefault();
          hedef.focus();
        }
      };
      kaplama.addEventListener("pointerdown", (e) => { if (e.target === kaplama) kapat(null); });
      document.addEventListener("keydown", tus, true);
      govdeKur(kutu, kapat);
      kaplama.append(kutu);
      document.body.append(kaplama);
      diyalogKapat = kapat;
      katman = window.SenfoniKatman?.ac(() => kapat(null)) || 0;
      (kutu.querySelector("[data-ilk-odak]") || kutu.querySelector("input, button"))?.focus();
    });
  }

  function dugme(yazi, sinif, tik) {
    const b = document.createElement("button");
    b.type = "button";
    b.className = `liste-dugme ${sinif || ""}`.trim();
    b.textContent = yazi;
    b.addEventListener("click", tik);
    return b;
  }

  function adSor(baslik, deger, onayYazi) {
    return diyalog(baslik, (kutu, kapat) => {
      const girdi = document.createElement("input");
      girdi.type = "text";
      girdi.maxLength = 60;
      girdi.value = deger || "";
      girdi.placeholder = "Liste adı";
      girdi.className = "diyalog-girdi";
      girdi.setAttribute("aria-label", "Liste adı");
      girdi.dataset.ilkOdak = "";
      const gonder = () => {
        const ad = temizAd(girdi.value);
        if (ad) kapat(ad);
        else girdi.focus();
      };
      girdi.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); gonder(); } });
      const alt = document.createElement("div");
      alt.className = "diyalog-alt";
      alt.append(dugme("Vazgeç", "", () => kapat(null)), dugme(onayYazi, "birincil", gonder));
      kutu.append(girdi, alt);
      setTimeout(() => girdi.select(), 0);
    });
  }

  function onayAl(baslik, metin, onayYazi) {
    return diyalog(baslik, (kutu, kapat) => {
      const p = document.createElement("p");
      p.className = "diyalog-metin";
      p.textContent = metin;
      const alt = document.createElement("div");
      alt.className = "diyalog-alt";
      const tamam = dugme(onayYazi, "tehlike", () => kapat(true));
      alt.append(dugme("Vazgeç", "", () => kapat(null)), tamam);
      kutu.append(p, alt);
      setTimeout(() => alt.firstElementChild.focus(), 0);
    });
  }

  // "Listeye ekle": var olan listelerden biri ya da yeni liste
  async function listeyeEkleAc(sarkilar) {
    const dizi = (sarkilar || []).filter((s) => s && s.id);
    if (!dizi.length) return;
    const baslik = dizi.length === 1 ? "Listeye ekle" : `${dizi.length} şarkıyı listeye ekle`;
    const secim = await diyalog(baslik, (kutu, kapat) => {
      const veri = oku();
      if (veri.length) {
        const kap = document.createElement("div");
        kap.className = "diyalog-liste";
        veri.forEach((l, i) => {
          const b = document.createElement("button");
          b.type = "button";
          b.className = "diyalog-liste-oge";
          if (i === 0) b.dataset.ilkOdak = "";
          const ad = document.createElement("span");
          ad.className = "diyalog-liste-ad";
          ad.textContent = l.ad;
          const adet = document.createElement("span");
          adet.className = "diyalog-liste-adet";
          adet.textContent = `${l.sarkilar.length} şarkı`;
          b.append(ad, adet);
          b.addEventListener("click", () => kapat({ id: l.id }));
          kap.append(b);
        });
        kutu.append(kap);
      }
      const yeni = document.createElement("form");
      yeni.className = "diyalog-yeni";
      const girdi = document.createElement("input");
      girdi.type = "text";
      girdi.maxLength = 60;
      girdi.placeholder = "Yeni liste adı";
      girdi.className = "diyalog-girdi";
      girdi.setAttribute("aria-label", "Yeni liste adı");
      if (!veri.length) girdi.dataset.ilkOdak = "";
      const olusturBtn = document.createElement("button");
      olusturBtn.type = "submit";
      olusturBtn.className = "liste-dugme birincil";
      olusturBtn.textContent = "Oluştur";
      yeni.append(girdi, olusturBtn);
      yeni.addEventListener("submit", (e) => {
        e.preventDefault();
        const ad = temizAd(girdi.value);
        if (ad) kapat({ yeniAd: ad });
        else girdi.focus();
      });
      kutu.append(yeni);
    });
    if (!secim) return;
    let hedef = secim.id;
    let ad;
    if (secim.yeniAd) {
      const l = olustur(secim.yeniAd);
      if (!l) return;
      hedef = l.id;
      ad = l.ad;
    } else {
      ad = oku().find((l) => l.id === hedef)?.ad || "liste";
    }
    const n = ekle(hedef, dizi);
    calmaBildir(n ? `${n} şarkı “${ad}” listesine eklendi` : `Şarkı zaten “${ad}” listesinde`);
  }

  // ---------- Sayfalar (router.js çağırır) ----------
  function sayfaListelerim() {
    return {
      baslik: "Çalma Listelerim",
      html: `
<section class="gecmis-ust">
  <div>
    <h1>Çalma listelerim</h1>
    <p class="alt-bilgi">Kendi listelerini oluştur; bir şarkının ⋯ menüsünden “Listeye ekle”yi seç. Listeler bu cihazda saklanır.</p>
  </div>
  <button type="button" class="liste-dugme birincil" data-yeni-liste>＋ Yeni liste</button>
</section>
<div id="listelerim-izgara"></div>`,
    };
  }

  function sayfaListe(params) {
    const id = params.get("id") || "";
    const l = oku().find((x) => x.id === id);
    if (!l) {
      return {
        baslik: "Liste bulunamadı",
        html: `<h1>Liste bulunamadı</h1><p class="bos"><a href="#/listelerim">Çalma listelerime dön</a></p>`,
      };
    }
    return {
      baslik: l.ad,
      html: `
<section class="playlist-baslik begenilenler-baslik">
  <div class="begenilenler-kapak liste-kapak-buyuk" aria-hidden="true">♪</div>
  <div>
    <div class="etiket">Çalma listem</div>
    <h1 id="liste-ad"></h1>
    <div class="alt-bilgi" id="liste-ozet"></div>
    <div class="playlist-butonlar">
      <button class="tumunu-cal" data-tumunu-cal>Tümünü çal</button>
      <button type="button" class="liste-dugme" data-liste-adlandir>Yeniden adlandır</button>
      <button type="button" class="liste-dugme" data-liste-sil>Listeyi sil</button>
    </div>
  </div>
</section>
<div id="liste-sarkilar" data-liste-id="${esc(id)}"></div>`,
    };
  }

  function kartCiz() {
    const kap = document.getElementById("listelerim-izgara");
    if (!kap) return;
    const veri = oku();
    if (!veri.length) {
      const p = document.createElement("p");
      p.className = "bos";
      p.textContent = "Henüz bir listen yok. “Yeni liste” ile başla.";
      kap.replaceChildren(p);
      return;
    }
    const izgara = document.createElement("div");
    izgara.className = "playlist-izgara";
    veri.forEach((l) => {
      const a = document.createElement("a");
      a.className = "playlist-karti";
      a.href = hashAdres("/liste", { id: l.id });
      const kapak = guvenliAdres((l.sarkilar.find((s) => s.kapak) || {}).kapak);
      if (kapak) {
        const img = document.createElement("img");
        img.src = kapak;
        img.alt = "";
        img.loading = "lazy";
        a.append(img);
      } else {
        const bos = document.createElement("div");
        bos.className = "kapak-yok liste-kapak";
        bos.textContent = "♪";
        a.append(bos);
      }
      const b = document.createElement("div");
      b.className = "kart-baslik";
      b.textContent = l.ad;
      const alt = document.createElement("div");
      alt.className = "kart-alt";
      alt.textContent = `${l.sarkilar.length} şarkı`;
      a.append(b, alt);
      izgara.append(a);
    });
    kap.replaceChildren(izgara);
  }

  function listeSayfasiniCiz() {
    const kap = document.getElementById("liste-sarkilar");
    if (!kap) return;
    const l = oku().find((x) => x.id === kap.dataset.listeId);
    if (!l) {
      kap.innerHTML = `<p class="bos">Bu liste artık yok. <a href="#/listelerim">Çalma listelerime dön</a></p>`;
      return;
    }
    const ad = document.getElementById("liste-ad");
    if (ad) ad.textContent = l.ad;
    const ozet = document.getElementById("liste-ozet");
    if (ozet) ozet.textContent = `${listeOzeti(l.sarkilar)} · bu cihazda saklanır`;
    document.querySelector("main [data-tumunu-cal]")?.toggleAttribute("hidden", !l.sarkilar.length);
    document.title = `${l.ad} · Senfoni`;

    if (!l.sarkilar.length) {
      const p = document.createElement("p");
      p.className = "bos";
      p.textContent = "Bu liste boş. Bir şarkının ⋯ menüsünden “Listeye ekle”yi seç.";
      kap.replaceChildren(p);
      return;
    }
    // Seçim yaparken liste yenilenirse seçimler kaybolmasın
    if (kap.querySelector(".sarki-bolum.secim-modu")) return;
    const bolum = document.createElement("div");
    bolum.className = "sarki-bolum sirali";
    bolum.innerHTML = sarkiAracHTML(l.sarkilar);
    const ol = document.createElement("ol");
    ol.className = "sarki-listesi";
    l.sarkilar.forEach((s, i) => {
      const li = sarkiSatiriOlustur(s, i);
      if (s.yerel) {
        li.dataset.yerel = s.yerel;
        if (String(s.id).startsWith("yerel:")) {
          const yer = document.createElement("span");
          yer.className = "satir-ikon-bos";
          li.querySelector("[data-indir]")?.replaceWith(yer);
        }
      }
      const tutamac = document.createElement("button");
      tutamac.type = "button";
      tutamac.className = "satir-ikon surukle-tutamac";
      tutamac.dataset.surukle = "";
      tutamac.title = "Sürükleyerek sırala (klavye: Alt + ↑ / ↓)";
      tutamac.setAttribute("aria-label", `Sırayı değiştir: ${s.baslik}`);
      tutamac.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true" fill="currentColor"><circle cx="9" cy="6" r="1.6"/><circle cx="15" cy="6" r="1.6"/><circle cx="9" cy="12" r="1.6"/><circle cx="15" cy="12" r="1.6"/><circle cx="9" cy="18" r="1.6"/><circle cx="15" cy="18" r="1.6"/></svg>';
      li.querySelector(".sarki-islemler")?.prepend(tutamac);
      ol.append(li);
    });
    bolum.append(ol);
    kap.replaceChildren(bolum);
    suruklenebilir(ol, {
      oge: ".sarki",
      tutamac: "[data-surukle]",
      bitti: (eski, yeni) => {
        tasi(kap.dataset.listeId, eski, yeni);
        ol.querySelectorAll(".sira").forEach((s, i) => { s.textContent = i + 1; });
        const bilgi = oku().find((x) => x.id === kap.dataset.listeId);
        if (bilgi) calmaBildir("Sıra kaydedildi");
      },
    });
    if (typeof aracDurumGuncelle === "function") aracDurumGuncelle(bolum);
    if (typeof butonlariGuncelle === "function") butonlariGuncelle();
    vurgula();
  }

  function hepsiniCiz() {
    kartCiz();
    listeSayfasiniCiz();
  }

  // ---------- Olaylar ----------
  document.addEventListener("click", async (e) => {
    if (e.target.closest("[data-yeni-liste]")) {
      const ad = await adSor("Yeni liste", "", "Oluştur");
      if (!ad) return;
      const l = olustur(ad);
      if (l) location.hash = hashAdres("/liste", { id: l.id });
      return;
    }
    const listeKap = document.getElementById("liste-sarkilar");
    if (e.target.closest("[data-liste-adlandir]") && listeKap) {
      const id = listeKap.dataset.listeId;
      const l = oku().find((x) => x.id === id);
      if (!l) return;
      const ad = await adSor("Listeyi yeniden adlandır", l.ad, "Kaydet");
      if (ad) adlandir(id, ad);
      return;
    }
    if (e.target.closest("[data-liste-sil]") && listeKap) {
      const id = listeKap.dataset.listeId;
      const l = oku().find((x) => x.id === id);
      if (!l) return;
      const tamam = await onayAl("Listeyi sil", `“${l.ad}” listesi silinsin mi? Şarkılar bilgisayarından silinmez.`, "Sil");
      if (tamam) {
        sil(id);
        calmaBildir("Liste silindi");
        location.hash = "#/listelerim";
      }
    }
  });

  window.addEventListener("sayfa-yuklendi", hepsiniCiz);
  window.addEventListener("listeler-degisti", hepsiniCiz);
  // İndirilen dosya silinince çalma listelerinden de çıkar
  window.addEventListener("indirme-silindi", (e) => {
    const ad = e.detail && e.detail.ad;
    if (!ad) return;
    const veri = oku();
    let degisti = false;
    veri.forEach((l) => {
      const kalan = l.sarkilar.filter((s) => s.yerel !== ad);
      if (kalan.length !== l.sarkilar.length) {
        l.sarkilar = kalan;
        degisti = true;
      }
    });
    if (degisti) yaz(veri);
  });
  window.addEventListener("storage", (e) => { if (e.key === ANAHTAR) hepsiniCiz(); });

  // ⋯ menüsünden gelen işlemler (kutuphane.js çağırır)
  function menuIslem(tur, li) {
    if (!li) return;
    if (tur === "liste") {
      listeyeEkleAc([{ ...li.dataset }]);
    } else if (tur === "cikar") {
      const kap = li.closest("[data-liste-id]");
      const ol = li.closest(".sarki-listesi");
      if (!kap || !ol) return;
      const index = [...ol.children].indexOf(li);
      if (index >= 0 && cikar(kap.dataset.listeId, index)) calmaBildir("Listeden çıkarıldı");
    }
  }

  window.SenfoniListeler = {
    hepsi: oku,
    olustur,
    ekle,
    cikar,
    tasi,
    adlandir,
    sil,
    listeyeEkleAc,
    menuIslem,
    sayfaListelerim,
    sayfaListe,
  };
})();
