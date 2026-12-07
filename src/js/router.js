// Senfoni sayfa yönlendirici (hash tabanlı tek sayfa uygulaması)
// Flask'taki Jinja şablonlarının karşılığı burada JS ile çizilir. Aynı CSS sınıfları ve
// data-* öznitelikleri kullanılır; oynatici.js / indirici.js / kutuphane.js olayları aynen çalışır.
// Rotalar: #/  #/ara?q=..&cc=1&sayfa=..  #/playlist?url=..  #/playlistlerim  #/begenilenler
//          #/son-dinlenenler  #/indirmeler

// _sarki.html makrosunun karşılığı: şarkı listesi (başlık + sütunlar + kartlar). Tüm metinler kaçışlı.
// Kart işaretlemesi oynatici.js'teki sarkiSatiriHTML'den gelir (sarkiSatiriOlustur ile aynı).
// album: ALBÜM sütununda gösterilecek metin (playlist sayfasında playlist adı). Yoksa ve hiçbir
// şarkıda "album" alanı yoksa sütun gizlenir (.albumlu sınıfı eklenmez).
function sarkiListesiHTML(sarkilar, { album = "", baslik = "Şarkılar" } = {}) {
  const satirlar = sarkilar.map((s, i) => sarkiSatiriHTML(s, i, { album })).join("");
  const albumlu = !!album || sarkilar.some((s) => s && s.album);
  return `
  <div class="sarki-bolum${albumlu ? " albumlu" : ""}">
    ${sarkilar.length ? sarkiAracHTML(sarkilar, { baslik }) : ""}
    <ol class="sarki-listesi">${satirlar}</ol>
  </div>`;
}

(() => {
  const icerik = document.getElementById("icerik");
  const ustBar = document.querySelector(".ust-bar");
  const aramaFormu = document.querySelector(".arama-kutusu");
  const aramaGirdi = aramaFormu.querySelector("input");
  const hesap = document.querySelector(".hesap");

  let girisDurumu = { ayarli: false, girisli: false };
  let ortam = null;
  let cizimNo = 0;
  let derinlik = 0;     // Uygulama içinde kaç sayfa ilerlendi (Geri düğmesi için)
  let ilkCizim = true;
  let girisSuruyor = false;
  const mobilMi = document.documentElement.classList.contains("mobil");

  const hataHTML = (h) => `<div class="hata-kutusu">${esc(hataMetni(h))}</div>`;
  const googleDugmesi = (buyuk) =>
    `<a href="#/" class="giris-butonu${buyuk ? " buyuk" : ""}" data-google-giris title="Google ile giriş yap, playlistlerin otomatik gelsin"><img src="tasarim/google-giris.svg" alt="Google ile giriş yap"></a>`;

  // ---------- Yardımcılar ----------
  function rotaOku() {
    let h = location.hash.replace(/^#/, "");
    if (!h.startsWith("/")) h = "/" + h;
    const i = h.indexOf("?");
    const yol = (i < 0 ? h : h.slice(0, i)).replace(/\/+$/, "") || "/";
    return { yol, params: new URLSearchParams(i < 0 ? "" : h.slice(i + 1)) };
  }

  function git(adres) {
    if (location.hash === adres) ciz();
    else location.hash = adres;
  }

  async function ortamAl() {
    if (ortam) return ortam;
    try {
      ortam = await invoke("ortam_bilgisi");
    } catch {
      ortam = null;
    }
    return ortam || {};
  }

  // ---------- Üst bar: profil düğmesi + açılır menü ----------
  // profil: { ad, resim } | null. Arka uçtaki "profil" komutundan gelir; hata/eski sürümde null kalır.
  let profil = null;
  let profilAlindi = false;
  let profilNo = 0;

  const svg = (ic) =>
    `<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${ic}</svg>`;
  const IKON = {
    kisi: svg(`<circle cx="12" cy="8.5" r="3.8"/><path d="M4.5 20a7.5 7.5 0 0 1 15 0"/>`),
    gecmis: svg(`<path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5"/><path d="M12 7v5l3 2"/>`),
    indir: svg(`<path d="M12 4v11"/><path d="m7 10 5 5 5-5"/><path d="M5 20h14"/>`),
    liste: svg(`<path d="M3 6h12M3 12h12M3 18h8"/><path d="M19 17V5l3 1"/><circle cx="17" cy="17" r="2"/>`),
    cikis: svg(`<path d="M9 20H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h3"/><path d="m16 17 5-5-5-5"/><path d="M21 12H9"/>`),
    giris: svg(`<path d="M15 4h3a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-3"/><path d="m10 17 5-5-5-5"/><path d="M15 12H3"/>`),
  };

  function profilBasHarf() {
    const ad = (profil && profil.ad) || "";
    const ilk = Array.from(ad.trim())[0];
    return ilk ? ilk.toLocaleUpperCase("tr") : "";
  }

  // Avatar içeriği: resim → baş harf → kişi ikonu
  function avatarIcHTML() {
    if (girisDurumu.girisli && profil) {
      if (profil.resim) return `<img src="${esc(profil.resim)}" alt="" referrerpolicy="no-referrer" data-profil-resim>`;
      const harf = profilBasHarf();
      if (harf) return `<span class="profil-harf">${esc(harf)}</span>`;
    }
    return IKON.kisi;
  }

  function ustBariCiz() {
    try {
      const acikti = menuAcikMi();
      const odakIcerde = hesap.contains(document.activeElement);
      const girisli = !!girisDurumu.girisli;
      const ad = (profil && profil.ad) || "";
      const etiket = girisli ? (ad ? `Hesap menüsü: ${ad}` : "Hesap menüsü") : "Menü";
      const oge = (rota, ikon, yazi) =>
        `<a href="#${rota}" class="profil-oge" role="menuitem" tabindex="-1" data-rota="${rota}">${ikon}<span>${yazi}</span></a>`;
      let alt = "";
      if (girisli) {
        alt = `<div class="profil-ayrac" role="separator"></div>
          <button type="button" class="profil-oge profil-cikis" role="menuitem" tabindex="-1" data-cikis>${IKON.cikis}<span>Çıkış</span></button>`;
      } else if (girisDurumu.ayarli || mobilMi) {
        alt = `<div class="profil-ayrac" role="separator"></div>
          <button type="button" class="profil-oge" role="menuitem" tabindex="-1" data-google-giris>${IKON.giris}<span>Google ile giriş yap</span></button>`;
      }
      const ust = girisli
        ? `<div class="profil-ust" role="presentation">
            <span class="profil-avatar kucuk" aria-hidden="true">${avatarIcHTML()}</span>
            <div class="profil-ust-yazi"><strong>${esc(ad || "Google hesabı")}</strong><span>Giriş yapıldı</span></div>
          </div>`
        : "";
      hesap.innerHTML = `
<div class="profil">
  <button type="button" class="profil-dugme" id="profil-dugme" aria-haspopup="menu" aria-expanded="false"
    aria-controls="profil-menu" aria-label="${esc(etiket)}" title="${esc(etiket)}">
    <span class="profil-avatar">${avatarIcHTML()}</span>
    <span class="profil-dugme-ad">${esc(girisli ? (ad.trim().split(/\s+/)[0] || "Hesabım") : "Hesap")}</span>
    <svg class="profil-ok" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="m6 9 6 6 6-6"/></svg>
  </button>
  <div class="profil-menu" id="profil-menu" role="menu" aria-labelledby="profil-dugme">
    ${ust}
    ${oge("/son-dinlenenler", IKON.gecmis, "Son Dinlenenler")}
    ${oge("/indirmeler", IKON.indir, "İndirmeler")}
    ${oge("/listelerim", IKON.liste, "Çalma Listelerim")}
    ${oge("/playlistlerim", IKON.liste, "YouTube Playlistlerim")}
    ${alt}
  </div>
</div>`;
      // Resim yüklenemezse baş harfe / ikona düş
      hesap.querySelectorAll("img[data-profil-resim]").forEach((img) => {
        img.addEventListener("error", () => {
          const harf = profilBasHarf();
          const yerine = document.createElement("span");
          if (harf) {
            yerine.className = "profil-harf";
            yerine.textContent = harf;
          } else {
            yerine.innerHTML = IKON.kisi;
          }
          img.replaceWith(yerine);
        }, { once: true });
      });
      menuAktifIsaretle();
      if (acikti) menuAc(false);
      if (odakIcerde) profilDugmesi()?.focus({ preventScroll: true });
    } catch (h) {
      console.error("Üst bar çizilemedi", h);
    }
  }

  const profilDugmesi = () => hesap.querySelector(".profil-dugme");
  const profilMenusu = () => hesap.querySelector(".profil-menu");
  const menuOgeleri = () => Array.from(hesap.querySelectorAll(".profil-menu [role=menuitem]"));
  function menuAcikMi() {
    return !!profilMenusu()?.classList.contains("acik");
  }

  function menuAc(odakla) {
    const menu = profilMenusu();
    const dugme = profilDugmesi();
    if (!menu || !dugme) return;
    menu.classList.add("acik");
    dugme.setAttribute("aria-expanded", "true");
    if (!menuKatman) menuKatman = window.SenfoniKatman?.ac(() => menuKapat(false)) || 0; // Android geri tuşu
    if (odakla === "son") menuOgeleri().at(-1)?.focus();
    else if (odakla) menuOgeleri()[0]?.focus();
  }

  let menuKatman = 0;

  function menuKapat(odakDugmeye) {
    const menu = profilMenusu();
    const dugme = profilDugmesi();
    window.SenfoniKatman?.birak(menuKatman);
    menuKatman = 0;
    if (!menu || !dugme) return;
    menu.classList.remove("acik");
    dugme.setAttribute("aria-expanded", "false");
    if (odakDugmeye) dugme.focus({ preventScroll: true });
  }

  function menuAktifIsaretle() {
    const { yol } = rotaOku();
    hesap.querySelectorAll(".profil-oge[data-rota]").forEach((a) => {
      const aktif = a.dataset.rota === yol;
      a.classList.toggle("aktif", aktif);
      if (aktif) a.setAttribute("aria-current", "page");
      else a.removeAttribute("aria-current");
    });
  }

  // Profil bilgisi (ad + resim). Giriş yoksa temizlenir; hata üst barı asla bozmaz.
  async function profilYenile(zorla) {
    try {
      if (!girisDurumu.girisli) {
        profilNo++;
        const vardi = profil !== null;
        profil = null;
        profilAlindi = false;
        if (vardi) ustBariCiz();
        return;
      }
      if (profilAlindi && !zorla) return;
      const no = ++profilNo;
      let p = null;
      try {
        p = await invoke("profil");
      } catch {
        p = null; // Komut yok (eski sürüm) ya da hata: ikonla devam
      }
      if (no !== profilNo || !girisDurumu.girisli) return;
      profilAlindi = true;
      profil = p && typeof p === "object"
        ? { ad: typeof p.ad === "string" ? p.ad.trim() : "", resim: guvenliAdres(p.resim) }
        : null;
      ustBariCiz();
    } catch (h) {
      console.error("Profil alınamadı", h);
    }
  }

  // Menü olayları (hesap kabı kalıcı; içerik yeniden çizilse de çalışır)
  hesap.addEventListener("click", (e) => {
    const dugme = e.target.closest(".profil-dugme");
    if (dugme) {
      if (menuAcikMi()) menuKapat(false);
      else menuAc(e.detail === 0); // Klavyeyle (Enter/Boşluk) açıldıysa ilk öğeye odaklan
      return;
    }
    // Öğe seçildi: menüyü kapat. Gezinme / data-cikis / data-google-giris belge dinleyicisinde işlenir.
    if (e.target.closest(".profil-menu [role=menuitem]")) menuKapat(true);
  });

  hesap.addEventListener("keydown", (e) => {
    const dugme = e.target.closest(".profil-dugme");
    if (dugme) {
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault();
        menuAc(e.key === "ArrowUp" ? "son" : true);
      }
      return;
    }
    const oge = e.target.closest(".profil-menu [role=menuitem]");
    if (!oge) return;
    const ogeler = menuOgeleri();
    const i = ogeler.indexOf(oge);
    let hedef = null;
    if (e.key === "ArrowDown") hedef = ogeler[(i + 1) % ogeler.length];
    else if (e.key === "ArrowUp") hedef = ogeler[(i - 1 + ogeler.length) % ogeler.length];
    else if (e.key === "Home") hedef = ogeler[0];
    else if (e.key === "End") hedef = ogeler.at(-1);
    else if (e.key === " " && oge.tagName === "A") {
      e.preventDefault();
      oge.click();
      return;
    } else if (e.key === "Tab") {
      menuKapat(false);
      return;
    }
    if (hedef) {
      e.preventDefault();
      hedef.focus();
    }
  });

  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && menuAcikMi()) {
      e.preventDefault();
      menuKapat(true);
    }
  });

  // Dışarı tıklayınca kapat
  document.addEventListener("pointerdown", (e) => {
    if (menuAcikMi() && !e.target.closest(".profil")) menuKapat(false);
  }, true);

  function anaGirisHTML() {
    if (girisDurumu.girisli) return `<a class="karsilama-link" href="#/playlistlerim">Playlistlerim →</a>`;
    if (girisDurumu.ayarli || mobilMi) return googleDugmesi(false);
    return "";
  }

  function anaGirisCiz() {
    const yer = document.querySelector("[data-ana-giris]");
    if (yer) yer.innerHTML = anaGirisHTML();
  }

  async function girisDurumuYenile() {
    // Açılışta ilk çağrı başarısız olursa birkaç kez yeniden dene ("Hesap"ta takılı kalmasın)
    for (let deneme = 0; deneme < 6; deneme++) {
      try {
        girisDurumu = await invoke("giris_durumu");
        break;
      } catch (h) {
        console.warn("Giriş durumu alınamadı, yeniden denenecek", h);
        await new Promise((r) => setTimeout(r, 500));
      }
    }
    ustBariCiz();
    anaGirisCiz();
    profilYenile();
    return girisDurumu;
  }

  function beklemeGoster(baslik, alt) {
    const kutu = document.createElement("div");
    kutu.className = "giris-bekleme";
    kutu.setAttribute("role", "status");
    const ic = document.createElement("div");
    ic.className = "giris-bekleme-ic";
    const donen = document.createElement("div");
    donen.className = "donen";
    const b = document.createElement("strong");
    b.textContent = baslik;
    const p = document.createElement("p");
    p.textContent = alt;
    ic.append(donen, b, p);
    if (mobilMi) {
      // Vazgeç: bekleme penceresini kapatır; yeni giriş denemesi eski dinleyiciyi iptal eder
      const v = document.createElement("button");
      v.type = "button";
      v.className = "giris-bekleme-vazgec";
      v.textContent = "Vazgeç";
      v.addEventListener("click", () => {
        kutu.remove();
        girisSuruyor = false;
      });
      ic.append(v);
    }
    kutu.append(ic);
    document.body.append(kutu);
    return kutu;
  }

  async function googleGiris() {
    if (girisSuruyor) return;
    girisSuruyor = true;
    const kutu = beklemeGoster(
      "Tarayıcıda giriş yapın…",
      mobilMi
        ? "Açılan tarayıcıda Google hesabınla giriş yap, ardından Senfoni uygulamasına dön. Giriş bitince burası kendiliğinden güncellenir."
        : "Google hesabınla giriş yaptıktan sonra Senfoni'ye dönebilirsin. Bu pencere giriş bitince kendiliğinden güncellenir.",
    );
    try {
      girisDurumu = await invoke("google_giris");
      ustBariCiz();
      anaGirisCiz();
      profilYenile(true);
      if (girisDurumu.girisli) git("#/playlistlerim");
      else calmaBildir("Giriş tamamlanmadı.");
    } catch (h) {
      bildir(hataMetni(h) || "Giriş yapılamadı.", true);
    } finally {
      kutu.remove();
      girisSuruyor = false;
    }
  }

  async function cikisYap() {
    try {
      girisDurumu = await invoke("cikis");
    } catch (h) {
      bildir(hataMetni(h), true);
    }
    ustBariCiz();
    anaGirisCiz();
    profilYenile(); // Çıkış başarılıysa profil önbelleğini temizler
    if (rotaOku().yol === "/playlistlerim") git("#/");
    calmaBildir("Çıkış yapıldı");
  }

  // ---------- Sayfalar ----------
  // Her sayfa { baslik, html, hata? } döndürür.

  function anaSayfa() {
    return {
      baslik: "",
      html: `
<section class="karsilama kompakt">
  <img class="karsilama-logo" src="tasarim/logo-s.svg" alt="">
  <div class="karsilama-yazi">
    <h1>Playlistini getir</h1>
    <p>YouTube veya YouTube Music playlist linkini yapıştır.</p>
  </div>
  <form class="playlist-formu" data-playlist-formu>
    <input type="text" name="url" placeholder="https://www.youtube.com/playlist?list=..." required>
    <button type="submit">Aç</button>
  </form>
  <div class="karsilama-giris" data-ana-giris>${anaGirisHTML()}</div>
</section>

<section id="ana-kutuphanem" class="ana-gecmis kutuphanem">
  <div class="ana-gecmis-ust">
    <h2>Kütüphanem</h2>
    <a href="#/begenilenler" class="ana-gecmis-tumu">Beğenilenler →</a>
  </div>
  <div id="ana-kutuphanem-liste" class="kutuphane-izgara"></div>
</section>

<section id="ana-son-dinlenenler" class="ana-gecmis" hidden>
  <div class="ana-gecmis-ust">
    <h2>En son dinlediklerim</h2>
    <a href="#/son-dinlenenler" class="ana-gecmis-tumu">Tümünü gör →</a>
  </div>
  <div id="ana-son-dinlenenler-liste"></div>
</section>

<section id="ana-indirilenler" class="ana-gecmis" hidden>
  <div class="ana-gecmis-ust">
    <h2>İndirdiklerim</h2>
    <a href="#/indirmeler" class="ana-gecmis-tumu">Tümünü gör →</a>
  </div>
  <div id="ana-indirilenler-liste" class="indirilen-kartlar"></div>
</section>
`,
    };
  }

  async function araSayfa(params) {
    const sorgu = (params.get("q") || "").trim();
    const sadeceCc = params.get("cc") === "1";
    const sayfa = (params.get("sayfa") || "").trim() || null;
    if (!sorgu) {
      return { baslik: "Ara", html: `<section class="arama-ust"><h1>Ara</h1></section><p class="bos">Yukarıdaki kutuya şarkı ya da sanatçı adı yaz.</p>` };
    }
    const ust = `
<section class="arama-ust">
  <h1>"${esc(sorgu)}" için sonuçlar</h1>
  <div class="filtreler">
    <a href="${esc(hashAdres("/ara", { q: sorgu }))}" class="filtre${sadeceCc ? "" : " aktif"}">Tümü</a>
    <a href="${esc(hashAdres("/ara", { q: sorgu, cc: 1 }))}" class="filtre${sadeceCc ? " aktif" : ""}">İndirilebilir (CC)</a>
  </div>
</section>`;
    let sonuc;
    try {
      sonuc = await invoke("ara", { sorgu, sadece_cc: sadeceCc, sayfa });
    } catch (h) {
      return { baslik: sorgu, hata: h, html: ust };
    }
    const sarkilar = (sonuc && sonuc.sarkilar) || [];
    let html = ust;
    if (!sarkilar.length) html += `<p class="bos">Sonuç bulunamadı.</p>`;
    html += sarkiListesiHTML(sarkilar);
    const { onceki_sayfa: onceki, sonraki_sayfa: sonrakiS } = sonuc || {};
    if (onceki || sonrakiS) {
      const adres = (t) => esc(hashAdres("/ara", { q: sorgu, cc: sadeceCc ? 1 : "", sayfa: t }));
      html += `<nav class="sayfalama" aria-label="Arama sayfaları">
        ${onceki ? `<a class="arac-buton" href="${adres(onceki)}">← Önceki 50</a>` : "<span></span>"}
        ${sonrakiS ? `<a class="arac-buton birincil" href="${adres(sonrakiS)}">Sonraki 50 →</a>` : ""}
      </nav>`;
    }
    return { baslik: sorgu, html };
  }

  async function playlistSayfa(params) {
    const girdi = (params.get("url") || "").trim();
    if (!girdi) return { baslik: "Playlist", hata: "Geçerli bir playlist linki bulunamadı.", html: "" };
    let veri;
    try {
      veri = await invoke("playlist_getir", { girdi });
    } catch (h) {
      return { baslik: "Playlist", hata: h, html: "" };
    }
    const sarkilar = (veri && veri.sarkilar) || [];
    const bilgi = { ...((veri && veri.bilgi) || {}) };
    if (!bilgi.kapak && sarkilar.length) bilgi.kapak = sarkilar[0].kapak;
    const kapak = guvenliAdres(bilgi.kapak);
    const altBilgi = [bilgi.kanal, `${sarkilar.length} şarkı`].filter(Boolean).map(esc).join(" · ");
    return {
      baslik: bilgi.baslik || "Playlist",
      html: `
<section class="playlist-baslik">
  ${kapak ? `<img src="${esc(kapak)}" alt="">` : `<div class="begenilenler-kapak" aria-hidden="true">♪</div>`}
  <div>
    <div class="etiket">Playlist</div>
    <h1>${esc(bilgi.baslik || "Playlist")}</h1>
    <div class="alt-bilgi">${altBilgi}</div>
    <div class="playlist-butonlar">
      <button class="tumunu-cal" data-tumunu-cal${sarkilar.length ? "" : " hidden"}>Tümünü çal</button>
      <button type="button" class="kutuphane-ekle" data-kutuphane-ekle
        data-id="${esc(bilgi.id || girdi)}" data-ad="${esc(bilgi.baslik)}" data-kanal="${esc(bilgi.kanal)}"
        data-kapak="${esc(bilgi.kapak)}" data-adet="${sarkilar.length}">Kütüphaneye ekle</button>
    </div>
  </div>
</section>
${sarkilar.length
    ? sarkiListesiHTML(sarkilar, { album: bilgi.baslik || "Playlist" })
    : `<p class="bos">Bu playlistte çalınabilir şarkı yok.</p>`}`,
    };
  }

  async function playlistlerimSayfa() {
    const durum = await girisDurumuYenile();
    if (!durum.girisli) {
      return {
        baslik: "Playlistlerim",
        html: `<h1>Playlistlerim</h1>
          <p class="bos">${durum.ayarli
            ? "Kendi playlistlerini görmek için Google hesabınla giriş yap."
            : "Google ile giriş bu kurulumda ayarlı değil."}</p>
          ${durum.ayarli ? googleDugmesi(true) : ""}`,
      };
    }
    let listeler;
    try {
      listeler = (await invoke("playlistlerim")) || [];
    } catch (h) {
      return { baslik: "Playlistlerim", hata: h, html: "<h1>Playlistlerim</h1>" };
    }
    const kartlar = listeler.map((p) => {
      const kapak = p.ozel ? "" : guvenliAdres(p.kapak);
      const baslik = p.baslik || (p.ozel ? "Beğendiğin videolar" : "Playlist");
      const alt = p.adet !== null && p.adet !== undefined ? `${esc(p.adet)} şarkı` : "Otomatik liste";
      return `
  <a href="${esc(hashAdres("/playlist", { url: p.id }))}" class="playlist-karti${p.ozel ? " begenilenler" : ""}">
    ${kapak ? `<img src="${esc(kapak)}" alt="" loading="lazy">` : `<div class="kapak-yok">♥</div>`}
    <div class="kart-baslik">${esc(baslik)}</div>
    <div class="kart-alt">${alt}</div>
  </a>`;
    }).join("");
    return {
      baslik: "Playlistlerim",
      html: `<h1>Playlistlerim</h1>
<div class="playlist-izgara">${kartlar}</div>
${listeler.length <= 1 ? `<p class="bos">Bu hesapta henüz kendi oluşturduğun bir playlist yok.</p>` : ""}`,
    };
  }

  function begenilenlerSayfa() {
    return {
      baslik: "Beğenilen Şarkılar",
      html: `
<section class="playlist-baslik begenilenler-baslik">
  <div class="begenilenler-kapak" aria-hidden="true">♥</div>
  <div>
    <div class="etiket">Kütüphane</div>
    <h1>Beğenilen Şarkılar</h1>
    <div class="alt-bilgi" id="begenilenler-sayi">Bu cihazda saklanır</div>
    <div class="playlist-butonlar">
      <button class="tumunu-cal" data-tumunu-cal>Tümünü çal</button>
    </div>
  </div>
</section>
<div id="begenilenler-liste"></div>`,
    };
  }

  function sonDinlenenlerSayfa() {
    return {
      baslik: "En Son Dinlediklerim",
      html: `
<section class="gecmis-ust">
  <div>
    <h1>En son dinlediklerim</h1>
    <p class="alt-bilgi">Son dinlediğin ${GECMIS_SINIR} şarkı bu cihazda saklanır.</p>
  </div>
  <button type="button" id="gecmis-temizle" class="arac-buton" hidden>Geçmişi temizle</button>
</section>
<div id="son-dinlenenler-liste"></div>`,
    };
  }

  async function indirmelerSayfa() {
    const o = await ortamAl();
    const uyarilar = [];
    if (o.yt_dlp_var === false) uyarilar.push("yt-dlp bulunamadı; indirmeler çalışmayacak.");
    if (o.ffmpeg_var === false) uyarilar.push("ffmpeg bulunamadı; MP3'e dönüştürme ve ses dengeleme yapılamayabilir.");
    return {
      baslik: "İndirmeler",
      hata: uyarilar.length ? uyarilar.join(" ") : null,
      html: `
<section class="indirmeler-sayfa">
  <div class="indirmeler-ust">
    <h1>İndirmeler</h1>
    <div class="indirmeler-arac">
      <button type="button" data-tumunu-duraklat hidden>⏸ Tümünü duraklat</button>
      <button type="button" data-tumunu-devam hidden>▶ Devam et</button>
      <button type="button" data-tumunu-iptal hidden>✕ Tümünü iptal</button>
      <button type="button" data-klasor-ac>Klasörü aç</button>
      <button type="button" data-listeyi-temizle>Bitenleri temizle</button>
    </div>
  </div>
  <p class="ipucu">
    İndirmesi biten şarkılar <strong>otomatik olarak</strong> bu cihazda
    <code data-klasor-yolu>${esc(o.indirme_klasoru || "")}</code> klasörüne kaydedilir; ayrıca bir şey yapmana gerek yok.
    Aşağıdaki bir dosyaya tıklarsan uygulamada çalar.
  </p>

  <div class="indirme-kalite" data-indirme-kalite hidden>
    <label class="kalite-satir">
      <span>İndirme kalitesi</span>
      <select data-kalite-format>
        <option value="orijinal">Orijinal (Opus/M4A, kayıpsız, önerilen)</option>
        <option value="mp3_192">MP3 192 kbps</option>
        <option value="mp3_320">MP3 320 kbps</option>
      </select>
    </label>
    <span class="kalite-durum" data-kalite-durum role="status"></span>
    <p class="kalite-not" data-kalite-not hidden>MP3, kaynaktan daha kaliteli olamaz; yalnızca uyumluluk içindir.</p>
    <label class="kalite-onay" data-kalite-onay>
      <input type="checkbox" data-kalite-loudnorm> Ses seviyesini dengele (EBU R128, -14 LUFS)
    </label>
  </div>

  <h2>Kuyruk</h2>
  <div id="indirme-listesi" class="indirme-listesi">
    <p class="bos">Kuyruk boş.</p>
  </div>

  <h2>Klasördeki dosyalar</h2>
  <div id="dosya-listesi" class="dosya-listesi">
    <p class="bos">Yükleniyor…</p>
  </div>
</section>`,
    };
  }

  function bulunamadiSayfa() {
    return { baslik: "Bulunamadı", html: `<h1>Sayfa bulunamadı</h1><p class="bos"><a href="#/">Ana sayfaya dön</a></p>` };
  }

  const SAYFALAR = {
    "/": anaSayfa,
    "/ara": araSayfa,
    "/playlist": playlistSayfa,
    "/playlistlerim": playlistlerimSayfa,
    "/begenilenler": begenilenlerSayfa,
    "/listelerim": () => window.SenfoniListeler.sayfaListelerim(),
    "/liste": (params) => window.SenfoniListeler.sayfaListe(params),
    "/son-dinlenenler": sonDinlenenlerSayfa,
    "/indirmeler": indirmelerSayfa,
  };

  // ---------- Çizim ----------
  async function ciz() {
    const no = ++cizimNo;
    const { yol, params } = rotaOku();

    // Geçmiş derinliği: yeni girişlerde bir artar, geri gelince kayıttaki değere döner
    const durum = history.state;
    if (durum && typeof durum.derinlik === "number") {
      derinlik = durum.derinlik;
    } else {
      derinlik = ilkCizim ? 0 : derinlik + 1;
      history.replaceState({ derinlik }, "");
    }
    ilkCizim = false;

    aramaGirdi.value = yol === "/ara" ? params.get("q") || "" : "";
    menuAktifIsaretle();
    const sayfa = SAYFALAR[yol] || bulunamadiSayfa;
    document.body.classList.add("yukleniyor");
    let sonuc;
    try {
      sonuc = await sayfa(params);
    } catch (h) {
      sonuc = { baslik: "", hata: h, html: "" };
    }
    if (no !== cizimNo) return; // Bu arada başka sayfaya geçildi
    document.body.classList.remove("yukleniyor");

    const geri = yol !== "/" ? `<button type="button" class="geri-dugme" data-geri aria-label="Geri dön">Geri</button>` : "";
    icerik.innerHTML = geri + (sonuc.hata ? hataHTML(sonuc.hata) : "") + (sonuc.html || "");
    if (sira < 0) document.title = sonuc.baslik ? `${sonuc.baslik} · Senfoni` : "Senfoni";
    window.scrollTo(0, 0);
    window.dispatchEvent(new Event("sayfa-yuklendi"));
  }

  // ---------- Olaylar ----------
  document.addEventListener("click", (e) => {
    if (e.target.closest("[data-geri]")) {
      // Uygulama içinde gelinen bir sayfa varsa ona dön; yoksa ana sayfaya git
      if (derinlik > 0) history.back();
      else git("#/");
      return;
    }
    if (e.target.closest("[data-google-giris]")) {
      e.preventDefault();
      googleGiris();
      return;
    }
    if (e.target.closest("[data-cikis]")) {
      e.preventDefault();
      cikisYap();
    }
  });

  document.addEventListener("submit", (e) => {
    const form = e.target;
    if (form === aramaFormu) {
      e.preventDefault();
      const q = aramaGirdi.value.trim();
      if (q) git(hashAdres("/ara", { q }));
      return;
    }
    if (form.matches("[data-playlist-formu]")) {
      e.preventDefault();
      const url = (form.querySelector("input[name=url]")?.value || "").trim();
      if (url) git(hashAdres("/playlist", { url }));
    }
  });

  window.addEventListener("hashchange", ciz);

  // Mobil: tarayıcıdan uygulamaya dönülünce oturum durumunu yeniden sor (google_giris dönmese de güncellensin)
  async function donuseGirisKontrol() {
    if (!mobilMi || !girisSuruyor || document.visibilityState !== "visible") return;
    try {
      const d = await invoke("giris_durumu");
      if (d.girisli && !girisDurumu.girisli) {
        girisDurumu = d;
        ustBariCiz();
        anaGirisCiz();
        profilYenile(true);
      }
    } catch { /* google_giris sonucu zaten bildirilecek */ }
  }
  document.addEventListener("visibilitychange", donuseGirisKontrol);
  window.addEventListener("focus", donuseGirisKontrol);

  // Arama kutusu: temizle butonu
  document.querySelector(".arama-temizle")?.addEventListener("click", () => {
    aramaGirdi.value = "";
    aramaGirdi.focus();
  });

  // Üst bar: arama kutusu ekranın tam ortasında. İki yan sütunu (logo / menü) genişi kadar eşitler.
  function ustBariOrtala() {
    const yan = Math.ceil(Math.max(
      ustBar.querySelector(".logo")?.scrollWidth || 0,
      ustBar.querySelector(".hesap")?.scrollWidth || 0,
    ));
    const stil = getComputedStyle(ustBar);
    const ic = ustBar.clientWidth - parseFloat(stil.paddingLeft) - parseFloat(stil.paddingRight);
    const sigar = innerWidth > 700 && ic - 2 * yan - 2 * parseFloat(stil.columnGap || 0) >= 260;
    ustBar.style.setProperty("--yan", `${yan}px`);
    ustBar.classList.toggle("ortali", sigar);
  }
  new ResizeObserver(ustBariOrtala).observe(ustBar);
  ustBar.querySelectorAll(".logo, .hesap").forEach((e) => new ResizeObserver(ustBariOrtala).observe(e));

  // ---------- Başlangıç ----------
  ustBariCiz();
  ciz();
  girisDurumuYenile();
})();
