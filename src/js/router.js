// Senfoni sayfa yönlendirici (hash tabanlı tek sayfa uygulaması)
// Flask'taki Jinja şablonlarının karşılığı burada JS ile çizilir. Aynı CSS sınıfları ve
// data-* öznitelikleri kullanılır; oynatici.js / indirici.js / kutuphane.js olayları aynen çalışır.
// Rotalar: #/  #/ara?q=..&cc=1&sayfa=..  #/playlist?url=..  #/playlistlerim  #/begenilenler
//          #/son-dinlenenler  #/indirmeler

// _sarki.html makrosunun karşılığı: şarkı listesi (seçim çubuğu + satırlar). Tüm metinler kaçışlı.
function sarkiListesiHTML(sarkilar) {
  const satirlar = sarkilar.map((s, i) => {
    const ortak = `data-id="${esc(s.id)}" data-baslik="${esc(s.baslik)}" data-kanal="${esc(s.kanal)}"`;
    return `
    <li class="sarki" ${ortak} data-kapak="${esc(s.kapak)}" data-sure="${esc(s.sure)}"${s.gomulebilir === false ? " data-calinamaz" : ""}>
      <label class="sarki-sec" title="Seç">
        <input type="checkbox" data-sec value="${esc(s.id)}">
      </label>
      <span class="sira">${i + 1}</span>
      <img class="kapak" src="${esc(guvenliAdres(s.kapak))}" alt="" loading="lazy">
      <div class="sarki-bilgi">
        <div class="sarki-baslik">${esc(s.baslik)}</div>
        <div class="sarki-kanal">${esc(s.kanal)}</div>
      </div>
      ${s.lisans_cc ? '<span class="rozet-cc" title="Creative Commons lisanslı: indirilebilir">CC</span>' : ""}
      <button type="button" class="satir-begen" data-satir-begen title="Beğenilenlere ekle" aria-label="Beğen">♥</button>
      <button type="button" class="indir-butonu" data-indir ${ortak} title="Bilgisayara indir">⬇</button>
      <span class="sure">${esc(s.sure)}</span>
    </li>`;
  }).join("");
  return `
  <div class="sarki-bolum">
    ${sarkilar.length ? sarkiAracHTML(sarkilar.length) : ""}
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

  const ONERILER = ["Lofi", "Türkçe pop", "Rock", "Klasik müzik", "Jazz", "Çalışma müziği", "Rap", "Akustik"];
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

  // ---------- Üst bar ----------
  function ustBariCiz() {
    let h = `<a href="#/son-dinlenenler" class="gecmis-link">Son Dinlenenler</a>
      <a href="#/indirmeler" class="indirmeler-link">İndirmeler</a>`;
    if (girisDurumu.girisli) {
      h += `<a href="#/playlistlerim" class="playlistlerim-link">Playlistlerim</a>
        <a href="#/" class="cikis-link" data-cikis>Çıkış</a>`;
    } else if (girisDurumu.ayarli) {
      h += googleDugmesi(false);
    }
    hesap.innerHTML = h;
  }

  function anaGirisHTML() {
    if (girisDurumu.girisli) return `<a class="karsilama-link" href="#/playlistlerim">Playlistlerim →</a>`;
    if (girisDurumu.ayarli) return googleDugmesi(false);
    return "";
  }

  function anaGirisCiz() {
    const yer = document.querySelector("[data-ana-giris]");
    if (yer) yer.innerHTML = anaGirisHTML();
  }

  async function girisDurumuYenile() {
    try {
      girisDurumu = await invoke("giris_durumu");
    } catch {
      // Durum alınamazsa giriş düğmesi gösterilmez
    }
    ustBariCiz();
    anaGirisCiz();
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
    kutu.append(ic);
    document.body.append(kutu);
    return kutu;
  }

  async function googleGiris() {
    if (girisSuruyor) return;
    girisSuruyor = true;
    const kutu = beklemeGoster(
      "Tarayıcıda giriş yapın…",
      "Google hesabınla giriş yaptıktan sonra Senfoni'ye dönebilirsin. Bu pencere giriş bitince kendiliğinden güncellenir.",
    );
    try {
      girisDurumu = await invoke("google_giris");
      ustBariCiz();
      anaGirisCiz();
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
    if (rotaOku().yol === "/playlistlerim") git("#/");
    calmaBildir("Çıkış yapıldı");
  }

  // ---------- Sayfalar ----------
  // Her sayfa { baslik, html, hata? } döndürür.

  function anaSayfa() {
    const cipler = ONERILER.map((s) => `<a class="filtre" href="${esc(hashAdres("/ara", { q: s }))}">${esc(s)}</a>`).join("");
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

<section class="oneri">
  <h2>Ne dinlemek istersin?</h2>
  <div class="oneri-cipler">${cipler}</div>
</section>

<section class="ozellikler">
  <div class="ozellik"><div class="ozellik-ikon">🔗</div><h3>Playlist yapıştır</h3><p>YouTube playlist linkini yapıştır, şarkılar kapak ve süreyle sıralansın.</p></div>
  <div class="ozellik"><div class="ozellik-ikon">🔍</div><h3>Ara ve dinle</h3><p>Şarkı veya sanatçı ara, uygulamadan çıkmadan çal.</p></div>
  <div class="ozellik"><div class="ozellik-ikon">🔀</div><h3>Kesintisiz müzik</h3><p>Karıştır, tekrarla. Sayfa değişse de müzik durmaz.</p></div>
</section>`,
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
      <button class="tumunu-indir" data-tumunu-indir${sarkilar.length ? "" : " hidden"}>⬇ Tümünü indir</button>
    </div>
  </div>
</section>
${sarkilar.length ? sarkiListesiHTML(sarkilar) : `<p class="bos">Bu playlistte çalınabilir şarkı yok.</p>`}`,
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
    İndirmesi biten şarkılar <strong>otomatik olarak</strong> bu bilgisayarda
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
