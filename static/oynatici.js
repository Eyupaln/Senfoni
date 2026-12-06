// Senfoni oynatıcısı
// - YouTube'un resmi IFrame oynatıcısını kullanır
// - Sayfa değişince müzik durmasın diye sayfaları fetch ile yükler (sadece <main> değişir)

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

// ---------- YouTube oynatıcısını yükle ----------
const yt = document.createElement("script");
yt.src = "https://www.youtube.com/iframe_api";
document.head.appendChild(yt);

window.onYouTubeIframeAPIReady = () => {
  player = new YT.Player("yt", {
    width: "100%",
    height: "100%",
    playerVars: { playsinline: 1, rel: 0 },
    events: {
      onReady: () => {
        hazir = true;
        sesUygula();
        if (bekleyenSira !== null) cal(bekleyenSira);
      },
      onStateChange: (e) => {
        if (e.data === YT.PlayerState.ENDED) sarkiBitti();
        const caliyor = e.data === YT.PlayerState.PLAYING;
        if (caliyor) dogrudanTiklandi = false;
        oynatBtn.classList.toggle("caliyor", caliyor); // İkon CSS'ten: oynat.svg / duraklat.svg
        document.body.classList.toggle("muzik-caliyor", caliyor); // Ekolayzır animasyonu
        if ("mediaSession" in navigator) navigator.mediaSession.playbackState = caliyor ? "playing" : "paused";
      },
      onError: oynatmaHatasi,
    },
  });
};

// ---------- Çalınamayan şarkılar ----------
// Bazı şarkıların sahipleri (genelde plak şirketleri) YouTube dışındaki sitelerde
// çalınmalarını engelliyor (hata kodu 150). Bunu aşmanın yolu yok; biz de
// kullanıcıya açıkça söylüyor, şarkıyı hatırlıyor ve otomatik geçişte atlıyoruz.
const calinamazlar = new Set(JSON.parse(localStorage.getItem("calinamaz") || "[]"));
let dogrudanTiklandi = false; // Kullanıcı bu şarkıya kendisi mi tıkladı?

function calinamazMi(s) {
  return calinamazlar.has(s.id) || s.calinamaz !== undefined; // data-calinamaz: sunucu önceden biliyorsa
}

function calinamazIsaretle(id) {
  calinamazlar.add(id);
  localStorage.setItem("calinamaz", JSON.stringify([...calinamazlar]));
  vurgula();
}

function hataNedeni(kod) {
  if (kod === 101 || kod === 150) return "sahibi bu şarkının YouTube dışında çalınmasına izin vermiyor";
  if (kod === 100) return "video kaldırılmış ya da gizli";
  return "video çalınamadı";
}

function calinamazBildir(s, kod = 150) {
  const ad = s.baslik.length > 40 ? s.baslik.slice(0, 40) + "…" : s.baslik;
  calmaBildir(`"${ad}": ${hataNedeni(kod)}`, s.id);
}

function oynatmaHatasi(e) {
  const s = kuyruk[sira];
  if (!s) return;
  calinamazIsaretle(s.id);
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
  if (!hazir) {
    bekleyenSira = i;
    return;
  }
  bekleyenSira = null;
  player.loadVideoById(s.id);
  el("calan-baslik").textContent = s.baslik;
  el("calan-kanal").textContent = s.kanal;
  el("calan-kapak").src = s.kapak;
  document.title = `${s.baslik} · Senfoni`;
  vurgula();
  kilitEkrani(s);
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
  orjinalKuyruk = sarkilar.slice();
  if (karistirAcik) {
    const ilk = sarkilar[baslangic];
    kuyruk = [ilk, ...karisikSirala(sarkilar.filter((_, i) => i !== baslangic))];
    cal(0);
  } else {
    kuyruk = sarkilar.slice();
    cal(baslangic);
  }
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
  if (hazir && sira >= 0 && player.getCurrentTime() > 3) {
    player.seekTo(0);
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
    player.seekTo(0);
    player.playVideo();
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
  });
}

// Seçim kutucukları başka kodlar tarafından da değiştirilebildiği için,
// o kodlar işini bitirdikten sonra (setTimeout 0) butonları güncelliyoruz
const calmaButonlariniSonraGuncelle = () => setTimeout(calmaButonlariniGuncelle, 0);
document.addEventListener("change", calmaButonlariniSonraGuncelle);
window.addEventListener("sayfa-yuklendi", calmaButonlariniSonraGuncelle);

// ---------- Yedek seçim modu ----------
// "☑ Seç" modu normalde indirici.js'te yönetiliyor. O dosya yüklenmediğinde
// (ör. internetteki sürümde) seçim modu burada çalışır; yüklüyse hiçbir şey yapmaz.
const indiriciYuklu = () => typeof secimModuDegistir === "function";

function satirSecimleriniBoya(bolum) {
  bolum?.querySelectorAll("[data-sec]").forEach((k) => k.closest(".sarki")?.classList.toggle("secili", k.checked));
}

document.addEventListener("click", (e) => {
  if (indiriciYuklu()) return;
  const modBtn = e.target.closest("[data-secim-modu]");
  if (!modBtn) return;
  const bolum = modBtn.closest(".sarki-bolum");
  const aktif = bolum.classList.toggle("secim-modu");
  modBtn.classList.toggle("aktif", aktif);
  modBtn.textContent = aktif ? "✕ Vazgeç" : "☑ Seç";
  const kap = bolum.querySelector("[data-hepsini-sec-kap]");
  if (kap) kap.hidden = !aktif;
  if (!aktif) bolum.querySelectorAll("[data-sec], [data-hepsini-sec]").forEach((k) => { k.checked = false; });
  satirSecimleriniBoya(bolum);
  calmaButonlariniSonraGuncelle();
});

document.addEventListener("change", (e) => {
  if (indiriciYuklu()) return;
  const bolum = e.target.closest(".sarki-bolum");
  if (e.target.matches("[data-hepsini-sec]")) {
    bolum.querySelectorAll("[data-sec]").forEach((k) => { k.checked = e.target.checked; });
  }
  if (e.target.matches("[data-sec], [data-hepsini-sec]")) satirSecimleriniBoya(bolum);
});

// Küçük bilgi mesajı ("3 şarkı sıraya eklendi" gibi)
let calmaBildirimZamani = null;
// youtubeId verilirse mesajın yanına "YouTube'da aç" linki eklenir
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
    a.target = "_blank"; // Uygulama dışında, yeni sekmede açılsın
    a.rel = "noopener";
    a.textContent = "YouTube'da aç ↗";
    kutu.append(" ", a);
  }
  kutu.classList.add("gorunur");
  clearTimeout(calmaBildirimZamani);
  calmaBildirimZamani = setTimeout(() => kutu.classList.remove("gorunur"), youtubeId ? 6000 : 2200);
}

function vurgula() {
  const calanId = kuyruk[sira]?.id;
  document.querySelectorAll("main .sarki").forEach((li) => {
    li.classList.toggle("caliyor", li.dataset.id === calanId);
    const calinamaz = calinamazMi(li.dataset);
    li.classList.toggle("calinamaz", calinamaz);
    if (calinamaz) li.title = "Bu şarkının sahibi YouTube dışında çalınmasına izin vermiyor";
  });
}

// Telefonun kilit ekranında şarkı adı ve ileri/geri tuşları
function kilitEkrani(s) {
  if (!("mediaSession" in navigator)) return;
  navigator.mediaSession.metadata = new MediaMetadata({
    title: s.baslik,
    artist: s.kanal,
    artwork: [{ src: s.kapak, sizes: "320x180" }],
  });
  navigator.mediaSession.setActionHandler("nexttrack", sonraki);
  navigator.mediaSession.setActionHandler("previoustrack", onceki);
  navigator.mediaSession.setActionHandler("play", () => player.playVideo());
  navigator.mediaSession.setActionHandler("pause", () => player.pauseVideo());
}

oynatBtn.onclick = () => {
  if (!hazir || sira < 0) return;
  player.getPlayerState() === YT.PlayerState.PLAYING ? player.pauseVideo() : player.playVideo();
};
el("sonraki").onclick = sonraki;
el("onceki").onclick = onceki;
el("buyut").onclick = () => oynaticiKutu.classList.toggle("buyuk");
// Butonlar sayfada yoksa (ör. eski şablon) hata verip tüm oynatıcıyı durdurmasın
if (el("karistir")) el("karistir").onclick = karistirDegistir;
if (el("tekrarla")) el("tekrarla").onclick = tekrarDegistir;
oynaticiAraclariniGuncelle();
vurgula(); // Daha önce çalınamadığı bilinen şarkıları ilk açılışta da soluk göster

// ---------- Tıklamalar ----------
document.addEventListener("click", (e) => {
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
  // Seç modunu açıp kapatan butonlar kutucukları değiştirebilir
  if (e.target.closest(".sarki-arac")) calmaButonlariniSonraGuncelle();

  // Şarkıya tıklandı: sayfadaki listeyi kuyruk yap ve o şarkıdan başla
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
    // Satırın listedeki yerini kullan (aynı şarkı listede iki kez olabilir)
    const satirlar = [...document.querySelectorAll("main .sarki")];
    dogrudanTiklandi = true;
    kuyruguKur(sayfadakiSarkilar(), satirlar.indexOf(li));
    return;
  }
  if (e.target.closest("[data-tumunu-cal]")) {
    const liste = sayfadakiSarkilar();
    // Karıştırma açıksa rastgele bir şarkıdan başla
    kuyruguKur(liste, karistirAcik ? Math.floor(Math.random() * liste.length) : 0);
    return;
  }
  // Uygulama içi link: sayfayı yenilemeden yükle
  const a = e.target.closest("a");
  // data-tam: giriş/çıkış gibi Google'a giden linkler normal şekilde açılsın
  if (a && a.origin === location.origin && !a.target && !a.hasAttribute("download") && !a.hasAttribute("data-tam")) {
    e.preventDefault();
    sayfaYukle(a.href);
  }
});

document.addEventListener("submit", (e) => {
  const form = e.target;
  if (form.method.toLowerCase() !== "get") return;
  e.preventDefault();
  sayfaYukle(form.action + "?" + new URLSearchParams(new FormData(form)));
});

window.addEventListener("popstate", () => sayfaYukle(location.href, false));

// ---------- Ses ----------
let sesSeviyesi = Number(localStorage.getItem("ses") ?? 100);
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
  if (!hazir) return;
  player.setVolume(sesSeviyesi);
  if (sesKapali || sesSeviyesi === 0) player.mute(); else player.unMute();
}

el("ses-seviye")?.addEventListener("input", (e) => {
  sesSeviyesi = Number(e.target.value);
  sesKapali = false;
  localStorage.setItem("ses", sesSeviyesi);
  localStorage.setItem("sesKapali", "0");
  sesUygula();
});

el("ses-dugme")?.addEventListener("click", () => {
  if (sesSeviyesi === 0) { sesSeviyesi = 50; sesKapali = false; } else sesKapali = !sesKapali;
  localStorage.setItem("ses", sesSeviyesi);
  localStorage.setItem("sesKapali", sesKapali ? "1" : "0");
  sesUygula();
});
sesGoster();

// ---------- Arama kutusu: temizle butonu ----------
document.querySelector(".arama-temizle")?.addEventListener("click", () => {
  const kutu = document.querySelector(".arama-kutusu input");
  kutu.value = "";
  kutu.focus();
});

// ---------- Sayfa yükleme (müzik durmadan) ----------
async function sayfaYukle(url, gecmiseEkle = true) {
  document.body.classList.add("yukleniyor");
  try {
    const cevap = await fetch(url);
    const html = await cevap.text();
    const yeni = new DOMParser().parseFromString(html, "text/html");
    document.querySelector("main").replaceWith(yeni.querySelector("main"));
    window.dispatchEvent(new Event("sayfa-yuklendi"));
    const yeniArama = yeni.querySelector(".arama-kutusu input");
    if (yeniArama) document.querySelector(".arama-kutusu input").value = yeniArama.value;
    if (sira < 0) document.title = yeni.title;
    if (gecmiseEkle) history.pushState({}, "", url);
    window.scrollTo(0, 0);
    vurgula();
  } catch {
    location.href = url; // Bir sorun olursa normal yolla aç
  } finally {
    document.body.classList.remove("yukleniyor");
  }
}
