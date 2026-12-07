// Senfoni oynatıcısı
// - YouTube'un resmi IFrame oynatıcısını kullanır
// - İndirilmiş dosyaları <audio> ile çalar (Tauri asset protokolü)
// - Oynatıcı <main>'in dışında: sayfa (hash) değişse de müzik durmaz

const el = (id) => document.getElementById(id);
const oynaticiKutu = el("oynatici");
const oynatBtn = el("oynat");

let player = null;
let hazir = false;
let bekleyenSira = null;
let kuyruk = [];         // Çalma sırası (karıştırma açıksa karışık hali)
let sira = -1;           // Şu an çalan şarkının kuyruktaki yeri
let orjinalKuyruk = [];  // Karıştırma kapatılınca geri dönülecek düz sıra
let karistirAcik = localStorage.getItem("karistir") === "1";
let tekrarModu = localStorage.getItem("tekrar") || "kapali"; // kapali | hepsi | tek

// İndirilmiş yerel dosyalar YouTube oynatıcısı yerine bu <audio> ile çalınır
const yerelSes = new Audio();
// Web Audio (EQ vb.) asset.localhost kaynağını ancak CORS modunda okuyabilir; yoksa çıkış sessiz kalır.
// src'den ÖNCE ayarlanmalı.
yerelSes.crossOrigin = "anonymous";
yerelSes.preload = "auto";
let yerelMod = false;
let yerelIstekNo = 0; // Üst üste tıklamalarda sadece son dosya çalsın

function calmaDurumuGoster(caliyor) {
  oynatBtn.classList.toggle("caliyor", caliyor); // İkon CSS'ten: oynat.svg / duraklat.svg
  document.body.classList.toggle("muzik-caliyor", caliyor); // Ekolayzır animasyonu + kartta ⏸ / ▶
  if ("mediaSession" in navigator) navigator.mediaSession.playbackState = caliyor ? "playing" : "paused";
  satirOynatEtiketle();
  tepsiDurumBildir(caliyor);
}

// ---------- Arka planda sistem kaynaklı duraklamayı geri alma (yalnız mobil) ----------
// Android uygulama arka plana gidince WebView/iframe çalmayı kendiliğinden duraklatabilir.
// Sayfa gizliyken, uygulamanın kendi duraklatması olmadan gelen duraklama sistem kaynaklı sayılır
// ve kısa bir gecikmeyle en fazla 3 kez devam ettirilir. Masaüstünde hiçbir şey yapmaz.
let uygDuraklatmaZamani = 0; // Uygulamanın (kullanıcı/bildirim/uyku zamanlayıcısı) son duraklatma isteği
let otoDevamDeneme = 0;
function sistemDuraklatmasiniGeriAl() {
  if (!document.documentElement.classList.contains("mobil")) return;
  if (document.visibilityState !== "hidden") return; // Görünürken duraklama kullanıcıdan gelmiş olabilir
  if (Date.now() - uygDuraklatmaZamani < 5000) return;
  if (otoDevamDeneme >= 3) return;
  otoDevamDeneme++;
  const istek = uygDuraklatmaZamani;
  setTimeout(() => {
    if (istek !== uygDuraklatmaZamani) return; // Bu arada kullanıcı duraklattı
    try {
      if (yerelMod) { if (yerelSes.paused && yerelSes.getAttribute("src")) yerelSes.play().catch(() => {}); }
      else if (hazir && player.getPlayerState() === YT.PlayerState.PAUSED) player.playVideo();
    } catch { /* oynatıcı hazır değil */ }
  }, 400);
}

// ---------- Sistem tepsisi köprüsü ----------
// Tepsi menüsü Rust'ta durur; komutlar "tepsi-komut" olayıyla gelir, çalma durumu
// "tepsi_durum" komutuyla gider (menüdeki Oynat/Duraklat yazısı ve simge ipucu için).
let tepsiSonDurum = "";
function tepsiDurumBildir(caliyor, s) {
  const T = window.__TAURI__;
  if (!T || !T.core) return;
  const sarki = s || (typeof kuyruk !== "undefined" && kuyruk[sira]) || null;
  const baslik = (s ? s.baslik : el("calan-baslik") && el("calan-baslik").textContent) || "";
  const kanal = (s ? s.kanal : el("calan-kanal") && el("calan-kanal").textContent) || "";
  const kapak = sarki && typeof sarki.kapak === "string" && sarki.kapak.startsWith("http") ? sarki.kapak : "";
  const anahtar = `${caliyor ? 1 : 0}|${baslik}|${kanal}|${kapak}`;
  if (anahtar === tepsiSonDurum) return;
  tepsiSonDurum = anahtar;
  T.core.invoke("tepsi_durum", { caliyor: !!caliyor, baslik, kanal, kapak }).catch(() => {});
  // Android: bildirimdeki medya kontrolleri (başka platformda komut yok, hata sessizce yutulur)
  if (document.documentElement.classList.contains("mobil")) {
    T.core.invoke("plugin:medya-android|medya_guncelle", { caliyor: !!caliyor, baslik, kanal, kapak }).catch((h) => {
      console.warn("medya_guncelle başarısız:", h);
      if (tepsiSonDurum === anahtar) tepsiSonDurum = ""; // Sonraki bildirimde yeniden denensin
      if (!medyaHataGosterildi) { // Oturum başına en fazla 1 kez
        medyaHataGosterildi = true;
        let m = typeof h === "string" ? h : (h && h.message) || JSON.stringify(h);
        calmaBildir("Bildirim kartı hatası: " + String(m).slice(0, 120));
      }
    });
    if (caliyor && !medyaTaniPlanlandi) {
      medyaTaniPlanlandi = true;
      setTimeout(medyaTaniKontrol, 3000);
    }
  }
}
let medyaHataGosterildi = false;
let medyaTaniPlanlandi = false;
// Android: ilk çalmadan ~3 sn sonra bildirim izni durumunu sorgula; kapalıysa kullanıcıyı yönlendir
function medyaTaniKontrol() {
  const T = window.__TAURI__;
  if (!T || !T.core) return;
  T.core.invoke("plugin:medya-android|medya_tani").then((t) => {
    console.info("medya_tani:", JSON.stringify(t));
    if (t && (t.bildirimAcik === false || t.bildirimIzni === false)) {
      calmaBildir("Bildirim izni kapalı: Ayarlar > Uygulamalar > Senfoni > Bildirimler'den açın");
    } else if (t && t.sonHata && !medyaHataGosterildi) {
      medyaHataGosterildi = true;
      calmaBildir("Bildirim kartı hatası: " + String(t.sonHata).slice(0, 120));
    }
  }).catch((h) => console.warn("medya_tani başarısız:", h));
}

(function tepsiKoprusuKur() {
  const T = window.__TAURI__;
  if (!T || !T.event) return;
  T.event.listen("tepsi-komut", (e) => {
    if (e.payload === "oynat-duraklat") calmaDuraklatDegistir();
    else if (e.payload === "sonraki") sonraki();
    else if (e.payload === "onceki") onceki();
  });
  // Android bildirim düğmeleri: eklenti "medya-komut" olayı gönderir ({ komut })
  if (T.core && T.core.addPluginListener && document.documentElement.classList.contains("mobil")) {
    T.core.addPluginListener("medya-android", "medya-komut", (e) => {
      const k = e && e.komut;
      if (k === "oynat-duraklat") calmaDuraklatDegistir();
      else if (k === "sonraki") sonraki();
      else if (k === "onceki") onceki();
    }).catch((h) => console.warn("medya-komut dinleyicisi kurulamadı:", h));
  }
  // Pencere tepsiye inince ilk kez geri açıldığında kısa bir açıklama göster
  T.event.listen("tepsiye-indi", () => {
    try { if (!localStorage.getItem("tepsiBilgisiGosterildi")) localStorage.setItem("tepsiBilgisi", "bekliyor"); } catch { /* yok say */ }
  });
  // Gizlenen pencerede sayfa "görünür" kalıyor (visibilitychange gelmiyor); geri açılınca odak olayı gelir
  const tepsiBilgisiGoster = () => {
    try {
      if (localStorage.getItem("tepsiBilgisi") !== "bekliyor") return;
      localStorage.removeItem("tepsiBilgisi");
      localStorage.setItem("tepsiBilgisiGosterildi", "1");
    } catch { return; }
    setTimeout(() => calmaBildir("Senfoni tepside çalışmaya devam ediyor. Tamamen kapatmak için tepsi simgesine sağ tıkla → Tamamen Çıkış Yap."), 400);
  };
  window.addEventListener("focus", tepsiBilgisiGoster);
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") tepsiBilgisiGoster(); });
})();

// Kartlardaki ▶ düğmesinin erişilebilir adı: çalan kartta "Duraklat" / "Devam et"
function satirOynatEtiketle() {
  const calan = document.body.classList.contains("muzik-caliyor");
  document.querySelectorAll("main .sarki [data-sarki-oynat]").forEach((b) => {
    const aktif = b.closest(".sarki")?.classList.contains("caliyor");
    const etiket = aktif ? (calan ? "Duraklat" : "Devam et") : "Çal";
    if (b.getAttribute("aria-label") === etiket) return;
    b.setAttribute("aria-label", etiket);
    b.title = etiket;
  });
}

yerelSes.addEventListener("play", () => {
  calmaDurumuGoster(true);
  sesBaglamiCalistir(); // Ses zinciri askıdaysa çıkış sessiz kalmasın
});
yerelSes.addEventListener("pause", () => {
  calmaDurumuGoster(false);
  if (yerelMod && !yerelSes.ended && yerelSes.getAttribute("src")) sistemDuraklatmasiniGeriAl();
});
yerelSes.addEventListener("playing", () => { otoDevamDeneme = 0; });
yerelSes.addEventListener("ended", () => sarkiBitti());
yerelSes.addEventListener("error", () => {
  if (!yerelMod || !yerelSes.getAttribute("src")) return;
  calmaBildir("Dosya çalınamadı: klasörde bulunamadı ya da bozuk.");
});

// ---------- YouTube oynatıcısını yükle ----------
const ytBetik = document.createElement("script");
ytBetik.src = "https://www.youtube.com/iframe_api";
document.head.appendChild(ytBetik);

window.onYouTubeIframeAPIReady = () => {
  player = new YT.Player("yt", {
    width: "100%",
    height: "100%",
    playerVars: { playsinline: 1, rel: 0, enablejsapi: 1, origin: location.origin },
    events: {
      onReady: () => {
        hazir = true;
        sesUygula();
        if (bekleyenSira !== null) cal(bekleyenSira);
      },
      onStateChange: (e) => {
        if (yerelMod) return; // Yerel dosya çalarken YouTube'un durum olayları arayüzü değiştirmesin
        if (e.data === YT.PlayerState.ENDED) sarkiBitti();
        const caliyor = e.data === YT.PlayerState.PLAYING;
        if (caliyor) { dogrudanTiklandi = false; otoDevamDeneme = 0; }
        else if (e.data === YT.PlayerState.PAUSED) sistemDuraklatmasiniGeriAl();
        calmaDurumuGoster(caliyor);
      },
      onError: oynatmaHatasi,
    },
  });
};

// ---------- Çalınamayan şarkılar ----------
// Bazı şarkıların sahipleri YouTube dışındaki yerlerde çalınmalarını engelliyor
// (hata 101/150/153). Bunu aşmanın yolu yok; kullanıcıya söylüyor, şarkıyı
// hatırlıyor ve otomatik geçişte atlıyoruz.
const calinamazlar = new Set((() => {
  try {
    const v = JSON.parse(localStorage.getItem("calinamaz") || "[]");
    return Array.isArray(v) ? v : [];
  } catch {
    return [];
  }
})());
let dogrudanTiklandi = false; // Kullanıcı bu şarkıya kendisi mi tıkladı?

function calinamazMi(s) {
  if (!s) return true;
  if (s.yerel) return false; // Diskteki dosya her zaman çalınabilir
  return calinamazlar.has(s.id) || s.calinamaz !== undefined; // data-calinamaz: önceden biliniyorsa
}

function calinamazIsaretle(id) {
  calinamazlar.add(id);
  try {
    localStorage.setItem("calinamaz", JSON.stringify([...calinamazlar]));
  } catch {
    // depolama dolu: sadece bu oturumda hatırla
  }
  vurgula();
}

function hataNedeni(kod) {
  if (kod === 101 || kod === 150 || kod === 153) return "sahibi bu şarkının YouTube dışında çalınmasına izin vermiyor";
  if (kod === 100) return "video kaldırılmış ya da gizli";
  return "video çalınamadı";
}

function calinamazBildir(s, kod = 150) {
  const baslik = s.baslik || "";
  const ad = baslik.length > 40 ? baslik.slice(0, 40) + "…" : baslik;
  calmaBildir(`"${ad}": ${hataNedeni(kod)}`, s.id);
}

function oynatmaHatasi(e) {
  const s = kuyruk[sira];
  if (!s || yerelMod) return;
  // Kalıcı hatalar: bu şarkı bir daha denenmesin
  if ([100, 101, 150, 153].includes(e.data)) calinamazIsaretle(s.id);
  calinamazBildir(s, e.data);
  // Şarkıya kullanıcı tıkladıysa başka şarkıya atlama; sadece nedenini göster
  if (dogrudanTiklandi) {
    dogrudanTiklandi = false;
    return;
  }
  sonraki();
}

// ---------- Çalma ----------
function sayfadakiSarkilar() {
  return [...document.querySelectorAll("main .sarki")].map((li) => ({ ...li.dataset }));
}

function cal(i) {
  if (i < 0 || i >= kuyruk.length) return;
  sira = i;
  const s = kuyruk[i];
  if (calinamazMi(s)) {
    vurgula();
    if (dogrudanTiklandi) {
      dogrudanTiklandi = false;
      calinamazBildir(s);
    } else {
      sonraki(); // Otomatik geçişte çalınamayanı atla
    }
    return;
  }
  oynaticiKutu.classList.remove("gizli");
  if (s.yerel) {
    yerelCal(s);
    return;
  }
  yerelBirak();
  if (!hazir) {
    bekleyenSira = i;
    calanBilgisiniGoster(s);
    return;
  }
  bekleyenSira = null;
  player.loadVideoById(s.id);
  calanBilgisiniGoster(s);
  gecmiseEkle(s);
}

// Alt bardaki indir düğmesi çalan şarkıyı gösterir; durumu (kuyrukta / %N / ✓) indirici.js
// diğer [data-indir] düğmeleri gibi günceller. Bilgisayardaki dosyalarda gizlenir.
function calanIndirGuncelle(s) {
  const b = el("calan-indir");
  if (!b) return;
  const id = s && s.id && !s.yerel && !String(s.id).startsWith("yerel:") ? String(s.id) : "";
  b.hidden = !id;
  if (b.dataset.id === id) return;
  b.dataset.id = id;
  b.dataset.baslik = (s && s.baslik) || "";
  b.dataset.kanal = (s && s.kanal) || "";
  delete b.dataset.durum;
  delete b.dataset.ikon;
  b.classList.remove("aktif");
  if (typeof indirIkonu === "function") indirIkonu(b, "indir");
  if (typeof indirBasligi === "function") indirBasligi(b, "Çalan şarkıyı indir");
  if (typeof yenile === "function") yenile(); // Zaten indirilmişse ✓ hemen görünsün
}

function calanBilgisiniGoster(s) {
  el("calan-baslik").textContent = s.baslik || "";
  el("calan-kanal").textContent = s.kanal || "";
  el("calan-kapak").src = guvenliAdres(s.kapak) || "ikon.svg";
  document.title = `${s.baslik || "Senfoni"} · Senfoni`;
  calanIndirGuncelle(s);
  tepsiDurumBildir(document.body.classList.contains("muzik-caliyor"), s);
  vurgula();
  kilitEkrani(s);
  window.dispatchEvent(new CustomEvent("sarki-degisti", { detail: s }));
}

// ---------- Yerel (indirilmiş) dosyalar ----------
function yerelSarki(ad) {
  const id = (ad.match(/\[([\w-]{6,})\]\.[^.]+$/) || [])[1];
  return {
    id: id || `yerel:${ad}`,
    yerel: ad,
    baslik: ad.replace(/\s*\[[\w-]{6,}\](?=\.[^.]+$)/, "").replace(/\.[^.]+$/, ""),
    kanal: "İndirilen dosya",
    kapak: id ? `https://i.ytimg.com/vi/${id}/mqdefault.jpg` : "ikon.svg",
  };
}

async function yerelCal(s) {
  const no = ++yerelIstekNo;
  yerelMod = true;
  oynaticiKutu.classList.add("yerel-mod");
  oynaticiKutu.classList.remove("buyuk");
  bekleyenSira = null;
  if (hazir) player.pauseVideo();
  calanBilgisiniGoster(s);
  eqPanelDurumGuncelle();
  let kaynak;
  try {
    // Telefondaki müzikte (s.yol) dosyanın mutlak yolu hazır; indirilenlerde ad üzerinden çözülür
    const yol = s.yol ? String(s.yol) : await invoke("dosya_yolu", { ad: s.yerel });
    kaynak = TAURI.core.convertFileSrc(yol);
  } catch (h) {
    if (no !== yerelIstekNo) return;
    calmaDurumuGoster(false);
    calmaBildir(`Dosya çalınamadı: ${hataMetni(h)}`);
    return;
  }
  if (no !== yerelIstekNo || !yerelMod) return; // Bu arada başka şarkıya geçildi
  sesZinciriKur(); // İlk yerel çalmada bir kez kurulur
  dengelemeHazirla(s.yerel);
  yerelSes.src = kaynak;
  sesUygula();
  sesBaglamiCalistir();
  yerelSes.play().catch(() => calmaDurumuGoster(false));
}

function yerelBirak() {
  yerelIstekNo++;
  if (!yerelMod) return;
  yerelMod = false;
  oynaticiKutu.classList.remove("yerel-mod");
  yerelSes.pause();
  yerelSes.removeAttribute("src");
  yerelSes.load();
  dengelemeAd = null;
  sesBaglaminiDuraklat(); // YouTube çalarken ses zinciri boşuna çalışmasın
  eqPanelDurumGuncelle();
}

// Silinecek yerel dosya oynatıcıda yüklüyse: durdur, kaynağı bırak (Windows "dosya kullanımda" demesin)
// ve dosyayı kuyruktan çıkar.
function yerelDosyaBirak(ad) {
  if (yerelMod && kuyruk[sira]?.yerel === ad) {
    yerelIstekNo++;
    yerelSes.pause();
    yerelSes.removeAttribute("src");
    yerelSes.load();
    calmaDurumuGoster(false);
  }
  const cal = kuyruk[sira];
  for (let i = kuyruk.length - 1; i >= 0; i--) {
    if (kuyruk[i].yerel === ad && kuyruk[i] !== cal) {
      kuyruk.splice(i, 1);
      if (i < sira) sira--;
    }
  }
  for (let i = orjinalKuyruk.length - 1; i >= 0; i--) {
    if (orjinalKuyruk[i].yerel === ad && orjinalKuyruk[i] !== cal) orjinalKuyruk.splice(i, 1);
  }
  kuyrukDegisti();
}

const caliyorMu = () =>
  yerelMod ? !yerelSes.paused : hazir && player.getPlayerState() === YT.PlayerState.PLAYING;
const oynaticiDevam = () => (yerelMod ? yerelSes.play().catch(() => {}) : hazir && player.playVideo());
const oynaticiDuraklat = () => (uygDuraklatmaZamani = Date.now(), yerelMod ? yerelSes.pause() : hazir && player.pauseVideo());
const gecenSure = () => (yerelMod ? yerelSes.currentTime : hazir ? player.getCurrentTime() : 0);
const basaSar = () => (yerelMod ? (yerelSes.currentTime = 0) : hazir && player.seekTo(0));

// ---------- En son dinlediklerim ----------
const GECMIS_ANAHTAR = "senfoni_gecmis";
const GECMIS_SINIR = 50;

function gecmisOku() {
  try {
    const veri = JSON.parse(localStorage.getItem(GECMIS_ANAHTAR) || "[]");
    return Array.isArray(veri) ? veri.filter((x) => x && x.id) : [];
  } catch {
    return [];
  }
}

function gecmiseEkle(s) {
  if (!s || !s.id) return;
  const kayit = {
    id: s.id,
    baslik: s.baslik || "",
    kanal: s.kanal || "",
    kapak: s.kapak || "",
    sure: s.sure || "",
  };
  // Her çalınan şarkı başa eklenir, önceki kaydı kaldırılır, en fazla 50 kayıt
  const guncel = [kayit, ...gecmisOku().filter((x) => x.id !== s.id)].slice(0, GECMIS_SINIR);
  try {
    localStorage.setItem(GECMIS_ANAHTAR, JSON.stringify(guncel));
  } catch {
    return;
  }
  gecmisGoster();
}

// ---------- Şarkı kartı (liste satırı) ----------
// Tek kaynak: sarkiSatiriHTML. router.js (HTML metni) ve sarkiSatiriOlustur (DOM) aynı işaretlemeyi üretir.
// Tüm metinler esc() ile kaçışlıdır.
const satirSvg = (ic) =>
  `<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">${ic}</svg>`;
const SATIR_IKON = {
  oynat: `<svg class="ikon-oynat" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path fill="currentColor" d="M8 5.6v12.8a.9.9 0 0 0 1.4.8l10-6.4a.9.9 0 0 0 0-1.6l-10-6.4A.9.9 0 0 0 8 5.6z"/></svg>`,
  duraklat: `<svg class="ikon-duraklat" viewBox="0 0 24 24" aria-hidden="true" focusable="false"><rect fill="currentColor" x="6.5" y="5" width="4" height="14" rx="1.4"/><rect fill="currentColor" x="13.5" y="5" width="4" height="14" rx="1.4"/></svg>`,
  indir: satirSvg(`<path d="M12 4v11"/><path d="m7 10 5 5 5-5"/><path d="M5 20h14"/>`),
  bitti: satirSvg(`<path d="m5 12.5 4.5 4.5L19 7.5"/>`),
  bekliyor: satirSvg(`<circle cx="12" cy="12" r="8"/><path d="M12 8v4l2.5 2"/>`),
  duraklatildi: satirSvg(`<path d="M9.5 7v10M14.5 7v10"/>`),
  hata: satirSvg(`<path d="M12 4.5 3 19.5h18z"/><path d="M12 10v4.5M12 17.3v.1"/>`),
  daha: `<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false" fill="currentColor"><circle cx="5.5" cy="12" r="1.7"/><circle cx="12" cy="12" r="1.7"/><circle cx="18.5" cy="12" r="1.7"/></svg>`,
  sec: satirSvg(`<path d="m6.5 12.5 3.6 3.6 7.4-8"/>`),
};

// s: { id, baslik, kanal, kapak, sure, gomulebilir?, calinamaz?, lisans_cc?, album? }
// album: listedeki tüm şarkılar için ALBÜM sütununa yazılacak metin (ör. playlist adı)
function sarkiSatiriHTML(s, index, { album = "" } = {}) {
  const id = String(s.id ?? "");
  const baslik = String(s.baslik ?? "");
  const kanal = String(s.kanal ?? "");
  const kapak = String(s.kapak ?? "");
  const sure = String(s.sure ?? "");
  const calinamaz = s.gomulebilir === false || (s.calinamaz !== undefined && s.calinamaz !== null);
  const albumMetni = String(s.album || album || "");
  const kapakAdres = guvenliAdres(kapak);
  const ortak = `data-id="${esc(id)}" data-baslik="${esc(baslik)}" data-kanal="${esc(kanal)}"`;
  // Telefondaki müzik: yerel mod + mutlak yol dataset ile kuyruğa taşınır (satiriCal dataset'i kopyalar)
  const telefon = s.yerel
    ? ` data-yerel="${esc(String(s.yerel))}"${s.yol ? ` data-yol="${esc(String(s.yol))}"` : ""}`
    : "";
  return `<li class="sarki" ${ortak} data-kapak="${esc(kapak)}" data-sure="${esc(sure)}"${calinamaz ? " data-calinamaz" : ""}${telefon}>
  <div class="sarki-sol">
    <span class="sira">${index + 1}</span>
    <span class="ekolayzir" aria-hidden="true"><i></i><i></i><i></i><i></i></span>
    <label class="sarki-sec" title="Seç">
      <input type="checkbox" data-sec value="${esc(id)}" aria-label="Seç: ${esc(baslik)}">
      <span class="sec-kutu" aria-hidden="true">${SATIR_IKON.sec}</span>
    </label>
  </div>
  <img class="kapak"${kapakAdres ? ` src="${esc(kapakAdres)}"` : ""} alt="" loading="lazy">
  <div class="sarki-bilgi">
    <div class="sarki-baslik-satir">
      <span class="sarki-baslik" title="${esc(baslik)}">${esc(baslik)}</span>
      ${s.lisans_cc ? '<span class="rozet-cc" title="Creative Commons lisanslı: indirilebilir">CC</span>' : ""}
      <span class="begeni-isaret" role="img" aria-label="Beğenildi" title="Beğenildi">♥</span>
    </div>
    <div class="sarki-kanal">${esc(kanal)}</div>
  </div>
  <span class="sarki-album" title="${esc(albumMetni)}">${esc(albumMetni)}</span>
  <span class="sure">${esc(sure)}</span>
  <div class="sarki-islemler">
    <button type="button" class="satir-ikon sarki-oynat" data-sarki-oynat title="Çal" aria-label="Çal">${SATIR_IKON.oynat}${SATIR_IKON.duraklat}</button>
    <button type="button" class="satir-ikon indir-butonu" data-indir data-ikon="indir" ${ortak} title="Bilgisayara indir" aria-label="Bilgisayara indir">${SATIR_IKON.indir}</button>
    <button type="button" class="satir-ikon sarki-daha" data-sarki-menu aria-haspopup="menu" aria-expanded="false" title="Diğer işlemler" aria-label="Diğer işlemler">${SATIR_IKON.daha}</button>
  </div>
</li>`;
}

// Aynı kartın DOM hali. <template> içinde ayrıştırılır (resimler belgeye eklenene kadar yüklenmez).
const sarkiSablonu = document.createElement("template");
function sarkiSatiriOlustur(s, index, secenek) {
  sarkiSablonu.innerHTML = sarkiSatiriHTML(s, index, secenek);
  const li = sarkiSablonu.content.firstElementChild;
  li.remove();
  return li;
}

function gecmisGoster() {
  const liste = gecmisOku();
  const tamKap = el("son-dinlenenler-liste");
  const temizleBtn = el("gecmis-temizle");
  if (tamKap) {
    // Seçim yaparken liste yenilenirse seçimler kaybolmasın
    const secimde = tamKap.querySelector(".sarki-bolum.secim-modu");
    if (!secimde) {
      tamKap.innerHTML = "";
      if (!liste.length) {
        if (temizleBtn) temizleBtn.hidden = true;
        const bos = document.createElement("p");
        bos.className = "bos";
        bos.textContent = "Henüz dinlediğin bir şarkı yok.";
        tamKap.appendChild(bos);
      } else {
        if (temizleBtn) temizleBtn.hidden = false;
        const bolum = document.createElement("div");
        bolum.className = "sarki-bolum";
        bolum.innerHTML = sarkiAracHTML(liste, { tumunuCal: true });
        const ol = document.createElement("ol");
        ol.className = "sarki-listesi";
        liste.forEach((s, i) => ol.appendChild(sarkiSatiriOlustur(s, i)));
        bolum.appendChild(ol);
        tamKap.appendChild(bolum);
        if (typeof aracDurumGuncelle === "function") aracDurumGuncelle(bolum);
        if (typeof butonlariGuncelle === "function") butonlariGuncelle();
      }
    }
  }

  const anaBolum = el("ana-son-dinlenenler");
  const anaKap = el("ana-son-dinlenenler-liste");
  if (anaBolum && anaKap) {
    anaKap.innerHTML = "";
    if (!liste.length) {
      anaBolum.hidden = true;
    } else {
      anaBolum.hidden = false;
      const bolum = document.createElement("div");
      bolum.className = "sarki-bolum";
      const ol = document.createElement("ol");
      ol.className = "sarki-listesi";
      liste.slice(0, 5).forEach((s, i) => ol.appendChild(sarkiSatiriOlustur(s, i)));
      bolum.appendChild(ol);
      anaKap.appendChild(bolum);
      if (typeof butonlariGuncelle === "function") butonlariGuncelle();
    }
  }
  vurgula();
}

// "3:42" / "1:02:33" → saniye (okunamazsa null)
function sureSaniye(metin) {
  const p = String(metin ?? "").trim().split(":");
  if (p.length < 2 || p.length > 3 || p.some((x) => !/^\d+$/.test(x))) return null;
  return p.reduce((t, x) => t * 60 + Number(x), 0);
}

// "5 şarkı · 18 dk 42 sn" (süresi bilinen şarkı yoksa süre kısmı yazılmaz)
function listeOzeti(liste) {
  let toplam = 0;
  let bilinen = 0;
  liste.forEach((s) => {
    const n = sureSaniye(s && s.sure);
    if (n !== null) {
      toplam += n;
      bilinen++;
    }
  });
  const parcalar = [`${liste.length} şarkı`];
  if (bilinen && toplam > 0) {
    const sa = Math.floor(toplam / 3600);
    const dk = Math.floor((toplam % 3600) / 60);
    const sn = toplam % 60;
    if (sa) parcalar.push(dk ? `${sa} sa ${dk} dk` : `${sa} sa`);
    else if (dk) parcalar.push(sn ? `${dk} dk ${sn} sn` : `${dk} dk`);
    else parcalar.push(`${sn} sn`);
  }
  return parcalar.join(" · ");
}

// Şarkı listesinin başlığı: başlık + özet, Seç / Tümünü indir, seçim çubuğu ve sütun başlıkları.
// liste: şarkı dizisi (eski çağrılar için sayı da kabul edilir)
function sarkiAracHTML(liste, { tumunuCal = false, baslik = "Şarkılar" } = {}) {
  const dizi = Array.isArray(liste) ? liste : Array.from({ length: Number(liste) || 0 }, () => ({}));
  const indirilebilir = dizi.filter((s) => !String((s && s.id) || "").startsWith("yerel:")).length;
  return `
    <div class="sarki-arac">
      <div class="liste-baslik-kap">
        <h2 class="liste-baslik">${esc(baslik)}</h2>
        <p class="liste-ozet">${esc(listeOzeti(dizi))}</p>
      </div>
      <div class="sarki-arac-sag">
        ${tumunuCal ? `<button type="button" class="liste-dugme" data-tumunu-cal>${SATIR_IKON.oynat}<span>Tümünü çal</span></button>` : ""}
        <button type="button" class="liste-dugme" data-secim-modu aria-pressed="false" title="Çalmak ya da indirmek için şarkı seç">Seç</button>
        <button type="button" class="tumunu-indir-hap" data-tumunu-indir title="${indirilebilir} şarkıyı indir">${SATIR_IKON.indir}<span data-etiket>Tümünü indir</span></button>
      </div>
      <div class="sarki-arac-secim">
        <label class="hepsini-sec" data-hepsini-sec-kap hidden>
          <input type="checkbox" data-hepsini-sec> Tümünü seç
        </label>
        <span class="secili-sayi" data-secili-sayi hidden></span>
        <span class="arac-bosluk"></span>
        <button type="button" class="liste-dugme" data-secilileri-cal hidden>▶ Seçilileri çal</button>
        <button type="button" class="liste-dugme" data-siraya-ekle hidden>＋ Sıraya ekle</button>
        <button type="button" class="liste-dugme" data-secilileri-listeye hidden>☰ Listeye ekle</button>
        <button type="button" class="liste-dugme birincil" data-secilenleri-indir disabled>Seçilenleri indir</button>
      </div>
    </div>
    <div class="sarki-sutunlar" aria-hidden="true">
      <span class="sutun-sira">#</span>
      <span class="sutun-sarki">ŞARKI</span>
      <span class="sutun-album">ALBÜM</span>
      <span class="sutun-sure">SÜRE</span>
      <span class="sutun-islem">İŞLEMLER</span>
    </div>`;
}

// ---------- Çalma sırası, karıştırma, tekrarlama ----------
function karisikSirala(dizi) {
  // Fisher-Yates karıştırma: her sıralamanın çıkma ihtimali eşit
  const d = dizi.slice();
  for (let i = d.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [d[i], d[j]] = [d[j], d[i]];
  }
  return d;
}

// Yeni bir liste çalmaya başla (tıklanan şarkı, tümünü çal, seçilileri çal)
function kuyruguKur(sarkilar, baslangic = 0) {
  if (!sarkilar.length) return;
  if (baslangic < 0 || baslangic >= sarkilar.length) baslangic = 0;
  orjinalKuyruk = sarkilar.slice();
  if (karistirAcik) {
    const ilk = sarkilar[baslangic];
    kuyruk = [ilk, ...karisikSirala(sarkilar.filter((_, i) => i !== baslangic))];
    cal(0);
  } else {
    kuyruk = sarkilar.slice();
    cal(baslangic);
  }
  kuyrukDegisti();
}

// "Sıradaki" paneli (siradaki.js) kuyruk her değiştiğinde kendini tazeler
function kuyrukDegisti() {
  window.dispatchEvent(new Event("kuyruk-degisti"));
}

function sirayaEkle(sarkilar) {
  if (!sarkilar.length) return;
  if (sira < 0) {
    kuyruguKur(sarkilar);
    calmaBildir(`${sarkilar.length} şarkı çalınıyor`);
    return;
  }
  kuyruk.push(...sarkilar);
  orjinalKuyruk.push(...sarkilar);
  calmaBildir(`${sarkilar.length} şarkı sıraya eklendi`);
  kuyrukDegisti();
}

// Şarkıları çalanın hemen arkasına koyar ("Sıradaki olarak çal")
function sonrayaEkle(sarkilar) {
  if (!sarkilar.length) return;
  if (sira < 0 || !kuyruk[sira]) {
    kuyruguKur(sarkilar);
    calmaBildir(`${sarkilar.length} şarkı çalınıyor`);
    return;
  }
  const calanId = kuyruk[sira].id;
  kuyruk.splice(sira + 1, 0, ...sarkilar);
  const o = orjinalKuyruk.findIndex((s) => s.id === calanId);
  orjinalKuyruk.splice(o < 0 ? orjinalKuyruk.length : o + 1, 0, ...sarkilar);
  calmaBildir(sarkilar.length === 1 ? "Sıradaki şarkı olarak eklendi" : `${sarkilar.length} şarkı sıradaki olarak eklendi`);
  kuyrukDegisti();
}

function sonraki() {
  // Sıradaki çalınabilir şarkıyı bul (en fazla bir tur döner, sonsuz döngüye girmez)
  const n = kuyruk.length;
  for (let adim = 1; adim <= n; adim++) {
    let j = sira + adim;
    if (j >= n) {
      if (tekrarModu === "kapali") return; // Liste bitti
      j -= n; // Tekrar açık: baştan al
    }
    if (!calinamazMi(kuyruk[j])) {
      cal(j);
      return;
    }
  }
}

function onceki() {
  // Şarkının 3. saniyesini geçtiyse önce şarkıyı başa sar (müzik uygulamalarındaki gibi)
  if (sira >= 0 && (yerelMod || hazir) && gecenSure() > 3) {
    basaSar();
    return;
  }
  for (let j = sira - 1; j >= 0; j--) {
    if (!calinamazMi(kuyruk[j])) {
      cal(j);
      return;
    }
  }
  if (tekrarModu === "hepsi" && kuyruk.length) {
    for (let j = kuyruk.length - 1; j > sira; j--) {
      if (!calinamazMi(kuyruk[j])) {
        cal(j);
        return;
      }
    }
  }
}

function sarkiBitti() {
  if (tekrarModu === "tek") {
    basaSar();
    oynaticiDevam();
    return;
  }
  sonraki();
}

function karistirDegistir() {
  karistirAcik = !karistirAcik;
  localStorage.setItem("karistir", karistirAcik ? "1" : "0");
  const calan = kuyruk[sira];
  if (calan) {
    if (karistirAcik) {
      // Çalan şarkı devam eder, geri kalanlar karışır
      orjinalKuyruk = kuyruk.slice();
      kuyruk = [calan, ...karisikSirala(kuyruk.filter((_, i) => i !== sira))];
      sira = 0;
    } else {
      // Düz sıraya dön, çalan şarkının yerinden devam et
      kuyruk = orjinalKuyruk.slice();
      sira = Math.max(0, kuyruk.findIndex((s) => s.id === calan.id));
    }
  }
  oynaticiAraclariniGuncelle();
  kuyrukDegisti();
  calmaBildir(karistirAcik ? "Karıştırma açık" : "Karıştırma kapalı");
}

function tekrarDegistir() {
  tekrarModu = { kapali: "hepsi", hepsi: "tek", tek: "kapali" }[tekrarModu] || "kapali";
  localStorage.setItem("tekrar", tekrarModu);
  oynaticiAraclariniGuncelle();
  calmaBildir({ kapali: "Tekrarlama kapalı", hepsi: "Liste tekrarlanacak", tek: "Bu şarkı tekrarlanacak" }[tekrarModu]);
}

function oynaticiAraclariniGuncelle() {
  const k = el("karistir");
  const t = el("tekrarla");
  if (!k || !t) return;
  k.classList.toggle("aktif", karistirAcik);
  k.setAttribute("aria-pressed", String(karistirAcik));
  k.title = `Karıştır: ${karistirAcik ? "açık" : "kapalı"}`;

  t.classList.toggle("aktif", tekrarModu !== "kapali");
  t.classList.toggle("tek", tekrarModu === "tek"); // Tek şarkı tekrarında ikonda "1" görünür
  t.title = { kapali: "Tekrarla: kapalı", hepsi: "Tekrarla: tüm liste", tek: "Tekrarla: bu şarkı" }[tekrarModu];
}

// ---------- Seçili şarkılar (☑ Seç modu) ----------
function secilenSarkilar(bolum) {
  return [...bolum.querySelectorAll("[data-sec]:checked")].map((k) => ({ ...k.closest(".sarki").dataset }));
}

function calmaButonlariniGuncelle() {
  document.querySelectorAll("main .sarki-bolum").forEach((bolum) => {
    const adet = bolum.querySelectorAll("[data-sec]:checked").length;
    const calBtn = bolum.querySelector("[data-secilileri-cal]");
    const ekleBtn = bolum.querySelector("[data-siraya-ekle]");
    if (calBtn) {
      calBtn.hidden = adet === 0;
      calBtn.textContent = `▶ Seçilileri çal (${adet})`;
    }
    if (ekleBtn) ekleBtn.hidden = adet === 0;
    const listeBtn = bolum.querySelector("[data-secilileri-listeye]");
    if (listeBtn) listeBtn.hidden = adet === 0;
  });
}

// Seçim kutucukları başka kodlar tarafından da değiştirilebildiği için,
// o kodlar işini bitirdikten sonra (setTimeout 0) butonları güncelliyoruz
const calmaButonlariniSonraGuncelle = () => setTimeout(calmaButonlariniGuncelle, 0);
document.addEventListener("change", calmaButonlariniSonraGuncelle);

// Küçük bilgi mesajı ("3 şarkı sıraya eklendi" gibi)
let calmaBildirimZamani = null;
// youtubeId verilirse mesajın yanına "YouTube'da aç" bağlantısı eklenir (sistem tarayıcısında açılır)
function calmaBildir(mesaj, youtubeId = null) {
  let kutu = el("calma-bildirim");
  if (!kutu) {
    kutu = document.createElement("div");
    kutu.id = "calma-bildirim";
    kutu.className = "calma-bildirim";
    kutu.setAttribute("role", "status");
    document.body.appendChild(kutu);
  }
  kutu.textContent = mesaj;
  kutu.classList.toggle("linkli", !!youtubeId);
  if (youtubeId) {
    const a = document.createElement("a");
    a.href = `https://www.youtube.com/watch?v=${encodeURIComponent(youtubeId)}`;
    a.rel = "noopener";
    a.textContent = "YouTube'da aç ↗";
    // api.js'deki genel yakalayıcı da var; yine de burada açıkça sistem tarayıcısına gönder
    a.addEventListener("click", (e) => {
      e.preventDefault();
      hariciAc(a.href);
    });
    kutu.append(" ", a);
  }
  kutu.classList.add("gorunur");
  clearTimeout(calmaBildirimZamani);
  calmaBildirimZamani = setTimeout(() => kutu.classList.remove("gorunur"), youtubeId ? 6000 : 2200);
}

// Dosya listeleri başka kodlarca sık sık yeniden çiziliyor; her seferinde çalan dosyayı tekrar işaretle
let vurguZamani = 0;
new MutationObserver(() => {
  if (!kuyruk[sira]?.yerel) return;
  cancelAnimationFrame(vurguZamani);
  vurguZamani = requestAnimationFrame(vurgula);
}).observe(document.getElementById("icerik") || document.body, { childList: true, subtree: true });

function yerelAdi(o) {
  return o.dataset.yerel || o.querySelector?.(".dosya-ad")?.title || "";
}

function vurgula() {
  const calanId = kuyruk[sira]?.id;
  const calanYerel = kuyruk[sira]?.yerel;
  document.querySelectorAll("main [data-yerel], main .dosya-satiri").forEach((o) => {
    o.classList.toggle("caliyor", !!calanYerel && yerelAdi(o) === calanYerel);
  });
  document.querySelectorAll("main .sarki").forEach((li) => {
    li.classList.toggle("caliyor", li.dataset.id === calanId);
    const calinamaz = calinamazMi(li.dataset);
    li.classList.toggle("calinamaz", calinamaz);
    if (calinamaz) li.title = "Bu şarkının sahibi YouTube dışında çalınmasına izin vermiyor";
  });
  satirOynatEtiketle();
}

// Sistem medya tuşları / Windows medya kutusu: şarkı adı ve ileri/geri
// Not: Windows'ta asıl medya paneli yayını Rust/souvlaki'den (tepsi_durum) yapılır;
// bu kod tarayıcıda yedek olarak kalır, zararsızdır.
function kilitEkrani(s) {
  if (!("mediaSession" in navigator) || typeof MediaMetadata === "undefined") return;
  try {
    navigator.mediaSession.metadata = new MediaMetadata({
      title: s.baslik || "",
      artist: s.kanal || "",
      artwork: s.kapak ? [{ src: s.kapak, sizes: "320x180" }] : [],
    });
    navigator.mediaSession.setActionHandler("nexttrack", sonraki);
    navigator.mediaSession.setActionHandler("previoustrack", onceki);
    navigator.mediaSession.setActionHandler("play", oynaticiDevam);
    navigator.mediaSession.setActionHandler("pause", oynaticiDuraklat);
  } catch {
    // Desteklenmeyen işlem: sessiz geç
  }
}

function calmaDuraklatDegistir() {
  if (sira < 0 || (!yerelMod && !hazir)) return;
  caliyorMu() ? oynaticiDuraklat() : oynaticiDevam();
}
oynatBtn.onclick = calmaDuraklatDegistir;

// Kartı çal: aynı listedeki şarkıları kuyruk yap ve o karttan başla
// (satırın listedeki yeri kullanılır; aynı şarkı listede iki kez olabilir)
function satiriCal(li) {
  const liste = li.closest(".sarki-listesi") || document.querySelector("main");
  const satirlar = [...liste.querySelectorAll(".sarki")];
  dogrudanTiklandi = true;
  kuyruguKur(satirlar.map((x) => ({ ...x.dataset })), satirlar.indexOf(li));
}
el("sonraki").onclick = sonraki;
el("onceki").onclick = onceki;
el("buyut").onclick = () => {
  const buyuk = oynaticiKutu.classList.toggle("buyuk");
  el("buyut").setAttribute("aria-label", buyuk ? "Videoyu küçült" : "Videoyu büyüt");
};
// Video "Küçült / Göster": YouTube kuralı gereği oynatıcı tamamen gizlenemez,
// küçültülünce izin verilen en küçük boyuta (200x200) iner; ses çalmaya devam eder.
function videoMiniAyarla(mini) {
  const d = el("video-gizle");
  oynaticiKutu.classList.toggle("video-mini", mini);
  d.textContent = mini ? "Göster" : "Küçült";
  d.title = mini ? "Videoyu normal boyutta göster" : "Videoyu küçült (ses çalmaya devam eder)";
  d.setAttribute("aria-pressed", String(mini));
  localStorage.setItem("videoMini", mini ? "1" : "0");
}
el("video-gizle").onclick = () => videoMiniAyarla(!oynaticiKutu.classList.contains("video-mini"));
videoMiniAyarla(localStorage.getItem("videoMini") === "1");
el("karistir").onclick = karistirDegistir;
el("tekrarla").onclick = tekrarDegistir;
oynaticiAraclariniGuncelle();

// ---------- Tıklamalar ----------
document.addEventListener("click", (e) => {
  if (e.target.closest("#gecmis-temizle")) {
    localStorage.removeItem(GECMIS_ANAHTAR);
    gecmisGoster();
    calmaBildir("Dinleme geçmişi temizlendi");
    return;
  }
  // İndirilmiş dosya kartı / satırı: aynı listedeki dosyaları sıraya alıp oynatıcıda çal
  const yerelOge = e.target.closest("main [data-yerel]:not(.sarki), main .dosya-satiri");
  if (yerelOge && !e.target.closest(".dosya-indir, .dosya-sil-alan")) {
    e.preventDefault();
    const ogeler = [...yerelOge.parentElement.children].filter((o) => yerelAdi(o));
    dogrudanTiklandi = true;
    kuyruguKur(ogeler.map((o) => yerelSarki(yerelAdi(o))), ogeler.indexOf(yerelOge));
    return;
  }
  const secCalBtn = e.target.closest("[data-secilileri-cal]");
  if (secCalBtn) {
    kuyruguKur(secilenSarkilar(secCalBtn.closest(".sarki-bolum")));
    return;
  }
  const ekleBtn = e.target.closest("[data-siraya-ekle]");
  if (ekleBtn) {
    sirayaEkle(secilenSarkilar(ekleBtn.closest(".sarki-bolum")));
    return;
  }
  const listeBtn = e.target.closest("[data-secilileri-listeye]");
  if (listeBtn) {
    window.SenfoniListeler?.listeyeEkleAc(secilenSarkilar(listeBtn.closest(".sarki-bolum")));
    return;
  }
  // Seç modunu açıp kapatan butonlar kutucukları değiştirebilir
  if (e.target.closest(".sarki-arac")) calmaButonlariniSonraGuncelle();

  // Karttaki ▶ / ⏸: çalan kartta duraklat / sürdür, diğerlerinde o şarkıyı çal
  const satirOynat = e.target.closest("main [data-sarki-oynat]");
  if (satirOynat) {
    const satir = satirOynat.closest(".sarki");
    if (!satir) return;
    const calanKart = satir.classList.contains("caliyor") && !satir.classList.contains("calinamaz")
      && kuyruk[sira]?.id === satir.dataset.id;
    if (calanKart) calmaDuraklatDegistir();
    else satiriCal(satir);
    return;
  }

  // Şarkıya tıklandı: aynı listedeki şarkıları kuyruk yap ve o şarkıdan başla
  const li = e.target.closest("main .sarki");
  if (li && !e.target.closest("a, button, input, label")) {
    // Seçim modundaysa şarkıyı çalmak yerine seç/kaldır
    if (li.closest(".sarki-bolum.secim-modu")) {
      const kutu = li.querySelector("[data-sec]");
      if (kutu) {
        kutu.checked = !kutu.checked;
        kutu.dispatchEvent(new Event("change", { bubbles: true }));
      }
      return;
    }
    satiriCal(li);
    return;
  }
  if (e.target.closest("[data-tumunu-cal]")) {
    const liste = sayfadakiSarkilar();
    if (!liste.length) return;
    // Karıştırma açıksa rastgele bir şarkıdan başla
    kuyruguKur(liste, karistirAcik ? Math.floor(Math.random() * liste.length) : 0);
  }
});

// ---------- Ses ----------
let sesSeviyesi = Number(localStorage.getItem("ses") ?? 100);
if (!Number.isFinite(sesSeviyesi)) sesSeviyesi = 100;
let sesKapali = localStorage.getItem("sesKapali") === "1";

function sesGoster() {
  const dugme = el("ses-dugme");
  const cubuk = el("ses-seviye");
  if (!dugme || !cubuk) return;
  const gorunen = sesKapali ? 0 : sesSeviyesi;
  cubuk.value = gorunen;
  cubuk.style.setProperty("--dolu", gorunen + "%");
  dugme.classList.toggle("sessiz", gorunen === 0);
  dugme.title = gorunen === 0 ? "Sesi aç" : "Sesi kapat";
}

function sesUygula() {
  sesGoster();
  yerelSes.volume = Math.min(1, Math.max(0, sesSeviyesi / 100));
  yerelSes.muted = sesKapali || sesSeviyesi === 0;
  if (!hazir) return;
  player.setVolume(sesSeviyesi);
  if (sesKapali || sesSeviyesi === 0) player.mute(); else player.unMute();
}

el("ses-seviye").addEventListener("input", (e) => {
  sesSeviyesi = Number(e.target.value);
  sesKapali = false;
  localStorage.setItem("ses", sesSeviyesi);
  localStorage.setItem("sesKapali", "0");
  sesUygula();
});

el("ses-dugme").addEventListener("click", () => {
  if (sesSeviyesi === 0) { sesSeviyesi = 50; sesKapali = false; } else sesKapali = !sesKapali;
  localStorage.setItem("ses", sesSeviyesi);
  localStorage.setItem("sesKapali", sesKapali ? "1" : "0");
  sesUygula();
});
sesGoster();

// ---------- Ses zinciri (Web Audio): EQ · gece modu · ses dengeleme · sınırlayıcı ----------
// Yalnızca indirilen (yerel) dosyalar bu zincirden geçer; YouTube IFrame oynatıcısı asla bağlanmaz.
// yerelSes → kaynak → ön kazanç → 5 bant EQ → [gece modu sıkıştırıcı] → dengeleme → sınırlayıcı → çıkış
// Ses seviyesi çubuğu eskisi gibi yerelSes.volume ile çalışır.
const EQ_BANTLAR = [
  { tur: "lowshelf", frekans: 60, etiket: "60 Hz" },
  { tur: "peaking", frekans: 230, etiket: "230 Hz" },
  { tur: "peaking", frekans: 910, etiket: "910 Hz" },
  { tur: "peaking", frekans: 3600, etiket: "3,6 kHz" },
  { tur: "highshelf", frekans: 14000, etiket: "14 kHz" },
];
const EQ_PROFILLER = {
  duz: { ad: "Düz / Varsayılan", bantlar: [0, 0, 0, 0, 0] },
  bas: { ad: "Bas Güçlendirici", bantlar: [6, 3, 0, 0, 0] },
  vokal: { ad: "Vokal Netliği", bantlar: [-2, -1, 2, 3, 1] },
  canli: { ad: "Canlı / Parlak", bantlar: [2, 0, 0, 2, 4] },
  gece: { ad: "Gece Modu", bantlar: [1, 0, 1, 0, -2], gece: true },
};
const SES_AYAR_ANAHTAR = "senfoniSes";
const EQ_SINIR = 12;

function eqDegerSinirla(x) {
  const n = Math.round(Number(x));
  return Number.isFinite(n) ? Math.min(EQ_SINIR, Math.max(-EQ_SINIR, n)) : 0;
}

function sesAyarVarsayilan() {
  return { profil: "duz", bantlar: EQ_PROFILLER.duz.bantlar.slice(), dengeleme: true, gece: false };
}

function sesAyarOku() {
  try {
    const v = JSON.parse(localStorage.getItem(SES_AYAR_ANAHTAR) || "null");
    if (!v || typeof v !== "object") return sesAyarVarsayilan();
    const bantlar = EQ_BANTLAR.map((_, i) => eqDegerSinirla(Array.isArray(v.bantlar) ? v.bantlar[i] : 0));
    let profil = v.profil === "ozel" || EQ_PROFILLER[v.profil] ? v.profil : null;
    if (!profil) profil = bantlar.every((g) => g === 0) ? "duz" : "ozel";
    return { profil, bantlar, dengeleme: v.dengeleme !== false, gece: v.gece === true };
  } catch {
    return sesAyarVarsayilan();
  }
}

let sesAyar = sesAyarOku();

function sesAyarKaydet() {
  try {
    localStorage.setItem(SES_AYAR_ANAHTAR, JSON.stringify(sesAyar));
  } catch {
    // depolama dolu: ayar bu oturumda geçerli kalır
  }
}

let sesZinciri = null;     // { ctx, kaynak, onKazanc, filtreler[5], gece, dengeleme, sinirlayici, geceBagli }
let sesZinciriBozuk = false; // Kurulamadıysa bir daha denenmez; dosya doğrudan çalar

function sesZinciriKur() {
  if (sesZinciri || sesZinciriBozuk) return sesZinciri;
  const AC = window.AudioContext || window.webkitAudioContext;
  if (!AC) {
    sesZinciriBozuk = true;
    return null;
  }
  let ctx = null;
  try {
    ctx = new AC();
    const onKazanc = ctx.createGain();
    const filtreler = EQ_BANTLAR.map((b) => {
      const f = ctx.createBiquadFilter();
      f.type = b.tur;
      f.frequency.value = b.frekans;
      f.Q.value = 1; // Rafta (shelf) Q kullanılmaz; tepe (peaking) bantlarında ~1 oktav
      f.gain.value = 0;
      return f;
    });
    const gece = ctx.createDynamicsCompressor();
    gece.threshold.value = -24;
    gece.knee.value = 12;
    gece.ratio.value = 3;
    gece.attack.value = 0.01;
    gece.release.value = 0.25;
    const dengeleme = ctx.createGain();
    dengeleme.gain.value = 1;
    const sinirlayici = ctx.createDynamicsCompressor();
    sinirlayici.threshold.value = -1;
    sinirlayici.knee.value = 0;
    sinirlayici.ratio.value = 20;
    sinirlayici.attack.value = 0.003;
    sinirlayici.release.value = 0.1;

    // Diğer düğümler hazır olduktan sonra <audio>'yu bağla: bu adım başarısızsa dosya yine normal çalar
    const kaynak = ctx.createMediaElementSource(yerelSes);
    kaynak.connect(onKazanc);
    let onceki = onKazanc;
    filtreler.forEach((f) => {
      onceki.connect(f);
      onceki = f;
    });
    gece.connect(dengeleme); // Gece modu açıkken son filtre buraya bağlanır
    dengeleme.connect(sinirlayici);
    sinirlayici.connect(ctx.destination);

    sesZinciri = { ctx, kaynak, onKazanc, filtreler, gece, dengeleme, sinirlayici, geceBagli: null };
    eqUygula(true);
    dengelemeUygula(true);
  } catch (h) {
    console.error("Ses zinciri kurulamadı:", h);
    sesZinciriBozuk = true;
    sesZinciri = null;
    try { if (ctx) ctx.close(); } catch { /* yok say */ }
  }
  return sesZinciri;
}

function sesBaglamiCalistir() {
  const z = sesZinciri;
  if (z && z.ctx.state !== "running" && z.ctx.state !== "closed") z.ctx.resume().catch(() => {});
}

function sesBaglaminiDuraklat() {
  const z = sesZinciri;
  if (z && z.ctx.state === "running") z.ctx.suspend().catch(() => {});
}

// ani: değeri hemen koy (şarkı değişimi / kurulum); değilse tık sesi olmasın diye yumuşak geçiş
function paramAyarla(param, deger, ani, sabit = 0.03) {
  const t = sesZinciri.ctx.currentTime;
  if (ani) {
    param.cancelScheduledValues(t);
    param.setValueAtTime(deger, t);
  } else {
    param.setTargetAtTime(deger, t, sabit);
  }
}

// Gece modu sıkıştırıcısı kapalıyken zincirden tamamen çıkarılır (ratio=1 yerine yeniden bağlama)
function geceBagla() {
  const z = sesZinciri;
  if (!z) return;
  const acik = !!sesAyar.gece;
  if (z.geceBagli === acik) return;
  const son = z.filtreler[z.filtreler.length - 1];
  try { son.disconnect(); } catch { /* zaten bağlı değil */ }
  son.connect(acik ? z.gece : z.dengeleme);
  z.geceBagli = acik;
}

function eqUygula(ani = false) {
  const z = sesZinciri;
  if (!z) return;
  sesAyar.bantlar.forEach((g, i) => paramAyarla(z.filtreler[i].gain, g, ani));
  // Otomatik ön kazanç: en yüksek pozitif bant kadar kıs, EQ taşma (clipping) yapmasın
  const enYuksek = Math.max(0, ...sesAyar.bantlar);
  paramAyarla(z.onKazanc.gain, Math.pow(10, -enYuksek / 20), ani);
  geceBagla();
}

// ---------- Ses seviyesi dengeleme (-14 LUFS) ----------
// Her dosyanın kazancı Rust'taki ses_bilgisi komutundan gelir (ilk seferde birkaç saniye sürebilir)
const sesBilgisiOnbellek = new Map(); // dosya adı → kazanc_db
const sesBilgisiBekleyen = new Map(); // dosya adı → Promise (aynı dosya için çift istek olmasın)
let dengelemeAd = null;               // Şu an çalan yerel dosya

function dengelemeUygula(ani = false) {
  const z = sesZinciri;
  if (!z) return;
  let db = 0; // Bilinmiyorsa 1.0 (0 dB)
  if (sesAyar.dengeleme && dengelemeAd && sesBilgisiOnbellek.has(dengelemeAd)) db = sesBilgisiOnbellek.get(dengelemeAd);
  paramAyarla(z.dengeleme.gain, Math.pow(10, db / 20), ani, 0.25);
}

function sesBilgisiGetir(ad) {
  if (sesBilgisiOnbellek.has(ad)) return Promise.resolve();
  if (sesBilgisiBekleyen.has(ad)) return sesBilgisiBekleyen.get(ad);
  const is_ = invoke("ses_bilgisi", { ad })
    .then((b) => {
      const db = Number(b && b.kazanc_db);
      // Aşırı değerlere karşı sınırla; tepe taşmasını ayrıca sınırlayıcı yakalar
      sesBilgisiOnbellek.set(ad, Number.isFinite(db) ? Math.min(12, Math.max(-24, db)) : 0);
    })
    .catch((h) => {
      // Ölçülemedi ya da eski sürümde komut yok: 0 dB kabul et (önbelleğe alma, sonra tekrar denenebilir)
      console.warn("Ses bilgisi alınamadı:", hataMetni(h));
    })
    .finally(() => {
      sesBilgisiBekleyen.delete(ad);
      if (ad === dengelemeAd) dengelemeUygula(false);
    });
  sesBilgisiBekleyen.set(ad, is_);
  return is_;
}

function dengelemeHazirla(ad) {
  dengelemeAd = ad || null;
  dengelemeUygula(true); // Önbellekte varsa hemen doğru kazançla başla; yoksa 1.0
  if (dengelemeAd && sesAyar.dengeleme && sesZinciri) sesBilgisiGetir(dengelemeAd);
}

// ---------- Ekolayzır penceresi ----------
const eqDugme = el("eq-dugme");
let eqPanel = null;

function dbYaz(g) {
  if (g > 0) return `+${g} dB`;
  if (g < 0) return `−${Math.abs(g)} dB`;
  return "0 dB";
}

function eqPanelKur() {
  const p = document.createElement("div");
  p.id = "eq-panel";
  p.className = "eq-panel";
  p.hidden = true;
  p.setAttribute("role", "dialog");
  p.setAttribute("aria-label", "Ekolayzır");
  // Şablonda yalnızca sabit metinler var (kullanıcı verisi yok)
  const profiller = Object.entries(EQ_PROFILLER)
    .map(([k, v]) => `<option value="${k}">${esc(v.ad)}</option>`).join("");
  const bantlar = EQ_BANTLAR.map((b, i) => `
      <div class="eq-bant">
        <span class="eq-frekans">${esc(b.etiket)}</span>
        <input type="range" min="${-EQ_SINIR}" max="${EQ_SINIR}" step="1" value="0" data-eq-bant="${i}" aria-label="${esc(b.etiket)}">
        <output class="eq-deger" data-eq-deger="${i}">0 dB</output>
      </div>`).join("");
  p.innerHTML = `
    <div class="eq-ust">
      <h3>Ekolayzır</h3>
      <button type="button" class="eq-kapat" data-eq-kapat title="Kapat" aria-label="Kapat">✕</button>
    </div>
    <p class="eq-not" data-eq-not hidden>EQ yalnızca indirilen şarkılarda çalışır</p>
    <label class="eq-profil">
      <span>Profil</span>
      <select data-eq-profil>${profiller}<option value="ozel" disabled>Özel</option></select>
    </label>
    <div class="eq-bantlar">${bantlar}</div>
    <label class="eq-anahtar"><input type="checkbox" data-eq-dengeleme> Ses seviyesi dengeleme (-14 LUFS)</label>
    <label class="eq-anahtar"><input type="checkbox" data-eq-gece> Gece modu (sıkıştırma)</label>
    <div class="eq-alt">
      <button type="button" class="eq-sifirla" data-eq-sifirla>Sıfırla</button>
    </div>`;
  document.body.appendChild(p);

  p.addEventListener("input", (e) => {
    const t = e.target;
    if (!t.matches("[data-eq-bant]")) return;
    const i = Number(t.dataset.eqBant);
    sesAyar.bantlar[i] = eqDegerSinirla(t.value);
    sesAyar.profil = "ozel"; // Elle ayar: profil "Özel" olur
    sesAyarDegisti();
  });
  p.addEventListener("change", (e) => {
    const t = e.target;
    if (t.matches("[data-eq-profil]")) {
      const pr = EQ_PROFILLER[t.value];
      if (!pr) return;
      sesAyar.profil = t.value;
      sesAyar.bantlar = pr.bantlar.slice();
      if (pr.gece) sesAyar.gece = true;
      sesAyarDegisti();
    } else if (t.matches("[data-eq-dengeleme]")) {
      sesAyar.dengeleme = t.checked;
      sesAyarDegisti();
      if (sesAyar.dengeleme && dengelemeAd && sesZinciri) sesBilgisiGetir(dengelemeAd);
    } else if (t.matches("[data-eq-gece]")) {
      sesAyar.gece = t.checked;
      sesAyarDegisti();
    }
  });
  p.addEventListener("click", (e) => {
    if (e.target.closest("[data-eq-kapat]")) {
      eqPanelKapat(true);
    } else if (e.target.closest("[data-eq-sifirla]")) {
      sesAyar = sesAyarVarsayilan();
      sesAyarDegisti();
      if (dengelemeAd && sesZinciri) sesBilgisiGetir(dengelemeAd);
    }
  });
  eqPanel = p;
}

function sesAyarDegisti() {
  sesAyarKaydet();
  eqUygula();
  dengelemeUygula();
  eqPanelCiz();
}

function eqPanelCiz() {
  eqDugme?.classList.toggle("aktif", sesAyar.bantlar.some((g) => g !== 0) || sesAyar.gece);
  if (!eqPanel) return;
  const secim = eqPanel.querySelector("[data-eq-profil]");
  secim.value = sesAyar.profil;
  sesAyar.bantlar.forEach((g, i) => {
    const kaydirac = eqPanel.querySelector(`[data-eq-bant="${i}"]`);
    if (Number(kaydirac.value) !== g) kaydirac.value = g;
    // Sıfırdan değere doğru dolu görünüm (CSS --sol / --sag)
    const sifir = 50;
    const konum = ((g + EQ_SINIR) / (2 * EQ_SINIR)) * 100;
    kaydirac.style.setProperty("--sol", `${Math.min(sifir, konum)}%`);
    kaydirac.style.setProperty("--sag", `${Math.max(sifir, konum)}%`);
    eqPanel.querySelector(`[data-eq-deger="${i}"]`).textContent = dbYaz(g);
  });
  eqPanel.querySelector("[data-eq-dengeleme]").checked = sesAyar.dengeleme;
  eqPanel.querySelector("[data-eq-gece]").checked = sesAyar.gece;
}

// YouTube çalarken (ya da yerel dosya yokken) kontroller kapalı; ayarlar saklı kalır
function eqPanelDurumGuncelle() {
  if (!eqPanel) return;
  const etkin = yerelMod && !sesZinciriBozuk;
  eqPanel.classList.toggle("devre-disi", !etkin);
  const not = eqPanel.querySelector("[data-eq-not]");
  not.hidden = etkin;
  not.textContent = yerelMod && sesZinciriBozuk
    ? "Ses işleme bu sistemde başlatılamadı."
    : "EQ yalnızca indirilen şarkılarda çalışır";
  eqPanel.querySelectorAll("input, select, [data-eq-sifirla]").forEach((k) => { k.disabled = !etkin; });
}

function eqPanelKonumla() {
  if (!eqPanel || eqPanel.hidden || !eqDugme) return;
  const d = eqDugme.getBoundingClientRect();
  const bar = oynaticiKutu.getBoundingClientRect();
  const genislik = eqPanel.offsetWidth;
  // Düğmenin sağ kenarına hizala, ekrandan taşmasın; barın hemen üstünde dursun
  const sol = Math.max(8, Math.min(innerWidth - genislik - 8, d.right - genislik));
  eqPanel.style.left = `${sol}px`;
  eqPanel.style.bottom = `${Math.max(8, innerHeight - bar.top + 8)}px`;
}

function eqPanelAc() {
  if (!eqPanel) eqPanelKur();
  eqPanelCiz();
  eqPanelDurumGuncelle();
  eqPanel.hidden = false;
  eqPanelKonumla();
  eqDugme.setAttribute("aria-expanded", "true");
  if (!eqKatman) eqKatman = window.SenfoniKatman?.ac(() => eqPanelKapat()) || 0; // Android geri tuşu
}

let eqKatman = 0;

function eqPanelKapat(odakla = false) {
  if (!eqPanel || eqPanel.hidden) return;
  window.SenfoniKatman?.birak(eqKatman);
  eqKatman = 0;
  eqPanel.hidden = true;
  eqDugme.setAttribute("aria-expanded", "false");
  if (odakla) eqDugme.focus();
}

if (eqDugme) {
  eqDugme.addEventListener("click", () => {
    if (eqPanel && !eqPanel.hidden) eqPanelKapat();
    else eqPanelAc();
  });
  // Dışarı tıklanınca kapan
  document.addEventListener("pointerdown", (e) => {
    if (!eqPanel || eqPanel.hidden) return;
    if (eqPanel.contains(e.target) || eqDugme.contains(e.target)) return;
    eqPanelKapat();
  }, true);
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && eqPanel && !eqPanel.hidden) eqPanelKapat(true);
  });
  window.addEventListener("resize", eqPanelKonumla);
  eqPanelCiz(); // Düğmenin "aktif" görünümü
}

// ---------- İlerleme çubuğu ----------
function sureYaz(sn) {
  sn = Number.isFinite(sn) && sn > 0 ? Math.floor(sn) : 0;
  const s = String(sn % 60).padStart(2, "0");
  const d = Math.floor(sn / 60) % 60;
  const sa = Math.floor(sn / 3600);
  return sa ? `${sa}:${String(d).padStart(2, "0")}:${s}` : `${d}:${s}`;
}

const ilerlemeCubugu = el("ilerleme");
let ilerlemeSuruluyor = false;

function suruyorMu() {
  return !yerelMod && hazir && !!player.getVideoData?.()?.isLive;
}

function toplamSureAl() {
  if (yerelMod) return yerelSes.duration;
  return hazir ? player.getDuration() : 0;
}

function ilerlemeCiz(gecen, toplam) {
  const oran = toplam > 0 ? Math.min(1, gecen / toplam) : 0;
  ilerlemeCubugu.value = Math.round(oran * 1000);
  ilerlemeCubugu.style.setProperty("--dolu", `${oran * 100}%`);
  el("gecen-sure").textContent = sureYaz(gecen);
}

function ilerlemeGuncelle() {
  if (ilerlemeSuruluyor || sira < 0 || (!yerelMod && !hazir)) return;
  const canli = suruyorMu();
  const toplam = canli ? 0 : toplamSureAl();
  ilerlemeCubugu.disabled = canli || !(toplam > 0);
  el("toplam-sure").textContent = canli ? "CANLI" : sureYaz(toplam);
  ilerlemeCiz(gecenSure(), toplam);
}

setInterval(ilerlemeGuncelle, 250);
// Sürüklerken sadece göster; bırakınca o saniyeye sar
ilerlemeCubugu.addEventListener("input", () => {
  ilerlemeSuruluyor = true;
  const toplam = toplamSureAl();
  ilerlemeCiz((ilerlemeCubugu.value / 1000) * toplam, toplam);
});
ilerlemeCubugu.addEventListener("change", () => {
  const hedef = (ilerlemeCubugu.value / 1000) * toplamSureAl();
  if (Number.isFinite(hedef)) {
    if (yerelMod) yerelSes.currentTime = hedef;
    else if (hazir) player.seekTo(hedef, true);
  }
  ilerlemeSuruluyor = false;
});

// Sayfa (hash) değişince listeleri ve vurguları tazele
window.addEventListener("sayfa-yuklendi", () => {
  gecmisGoster();
  vurgula();
  calmaButonlariniSonraGuncelle();
});
