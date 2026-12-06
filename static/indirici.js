// MüzikApp indirme kuyruğu arayüzü
// - Şarkı satırlarındaki "İndir" butonu videoyu /indir'e yollar (kuyruğa ekler)
// - /indirme-durum'dan ilerleme okunur; butonlar ve İndirmeler sayfası canlı güncellenir

let isDurumlari = new Map();
let indirilenIdler = new Set();
let kuyrukDurdu = false;
let sayac = null;
let bildirimZaman = null;

// ---------- Yardımcılar ----------
function eleman(etiket, sinif, metin) {
  const e = document.createElement(etiket);
  if (sinif) e.className = sinif;
  if (metin !== undefined) e.textContent = metin;
  return e;
}

function boyutMetni(byte) {
  if (!byte) return "—";
  const birimler = ["B", "KB", "MB", "GB"];
  let n = byte;
  let i = 0;
  while (n >= 1024 && i < birimler.length - 1) {
    n /= 1024;
    i += 1;
  }
  return `${i === 0 ? n : n.toFixed(1)} ${birimler[i]}`;
}

function durumMetni(is_) {
  if (is_.durum === "bekliyor") {
    if (!kuyrukDurdu) return "Kuyrukta";
    const yuzde = Math.max(0, is_.yuzde || 0);
    return yuzde ? `Kuyruk duraklatıldı · %${yuzde}` : "Kuyruk duraklatıldı";
  }
  if (is_.durum === "duraklatildi") {
    const yuzde = Math.max(0, is_.yuzde || 0);
    return yuzde ? `Duraklatıldı · %${yuzde}` : "Duraklatıldı";
  }
  if (is_.durum === "indiriliyor") {
    const parcalar = [`%${Math.max(0, is_.yuzde || 0)}`];
    if (is_.hiz) parcalar.push(is_.hiz);
    if (is_.kalan) parcalar.push(`${is_.kalan} sn kaldı`);
    return parcalar.join(" · ");
  }
  if (is_.durum === "bitti") return `Klasöre kaydedildi · ${boyutMetni(is_.boyut)}`;
  if (is_.durum === "iptal") return "İptal ediliyor…";
  return is_.hata || "İndirme başarısız";
}

function bildir(mesaj, hata = false) {
  let kutu = document.getElementById("indirme-bildirim");
  if (!kutu) {
    kutu = eleman("div");
    kutu.id = "indirme-bildirim";
    document.body.appendChild(kutu);
  }
  kutu.textContent = mesaj;
  kutu.classList.toggle("hata", hata);
  kutu.classList.add("gorunur");
  clearTimeout(bildirimZaman);
  bildirimZaman = setTimeout(() => kutu.classList.remove("gorunur"), 3800);
}

// ---------- Şarkı satırındaki buton ----------
function butonuUygula(btn, is_) {
  btn.dataset.durum = is_.durum;
  btn.classList.toggle("aktif", is_.durum === "bekliyor" || is_.durum === "indiriliyor");
  if (is_.durum === "bekliyor") {
    btn.textContent = "⏳";
    btn.title = "Kuyrukta bekliyor";
  } else if (is_.durum === "duraklatildi") {
    btn.textContent = "⏸";
    btn.title = "Duraklatıldı — devam etmek için tıkla";
  } else if (is_.durum === "indiriliyor") {
    btn.textContent = `%${Math.max(0, is_.yuzde || 0)}`;
    btn.title = durumMetni(is_);
  } else if (is_.durum === "bitti") {
    btn.textContent = "✓";
    btn.title = is_.dosya ? `${is_.dosya} indirildi` : "Zaten indirilmiş";
  } else {
    btn.textContent = "⚠";
    btn.title = is_.hata || "İndirme başarısız";
  }
}

function butonlariGuncelle() {
  document.querySelectorAll("[data-indir]").forEach((btn) => {
    const is_ = isDurumlari.get(btn.dataset.id);
    if (is_) {
      butonuUygula(btn, is_);
    } else if (indirilenIdler.has(btn.dataset.id)) {
      butonuUygula(btn, { durum: "bitti", dosya: null });
    } else if (btn.dataset.durum) {
      delete btn.dataset.durum;
      btn.classList.remove("aktif");
      btn.textContent = "⬇";
      btn.title = "Cihaza indir";
    }
  });
}

async function indirTikla(btn) {
  const mevcut = isDurumlari.get(btn.dataset.id);
  if (mevcut && (mevcut.durum === "bekliyor" || mevcut.durum === "indiriliyor")) return;

  btn.disabled = true;
  try {
    const cevap = await fetch("/indir", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        id: btn.dataset.id,
        baslik: btn.dataset.baslik,
        kanal: btn.dataset.kanal,
      }),
    });
    const veri = await cevap.json().catch(() => ({}));
    if (!cevap.ok) throw new Error(veri.hata || "İndirme başlatılamadı.");
    isDurumlari.set(veri.is.id, veri.is);
    butonuUygula(btn, veri.is);
    if (veri.is.zaten_vardi || veri.is.durum === "bitti") {
      bildir(`Zaten mevcut: ${veri.is.dosya || veri.is.baslik}`);
    } else {
      bildir(`${veri.is.baslik} indirme kuyruğuna eklendi.`);
    }
  } catch (hata) {
    btn.dataset.durum = "hata";
    btn.textContent = "⚠";
    btn.title = hata.message;
    bildir(hata.message, true);
  } finally {
    btn.disabled = false;
    yenile();
  }
}

// ---------- Toplu indirme / seçim ----------
function bolumBul(el) {
  return el ? el.closest(".sarki-bolum") : null;
}

function aracDurumGuncelle(bolum) {
  if (!bolum) return;
  const kutular = [...bolum.querySelectorAll("[data-sec]")];
  const secili = kutular.filter((k) => k.checked);

  const sayi = bolum.querySelector("[data-secili-sayi]");
  if (sayi) {
    sayi.textContent = secili.length ? `${secili.length} seçili` : "";
    sayi.hidden = secili.length === 0;
  }

  const secBtn = bolum.querySelector("[data-secilenleri-indir]");
  if (secBtn) {
    secBtn.disabled = secili.length === 0;
    secBtn.textContent = secili.length
      ? `⬇ Seçilenleri indir (${secili.length})`
      : "⬇ Seçilenleri indir";
  }

  document.querySelectorAll("[data-tumunu-indir]").forEach((btn) => {
    btn.textContent = `⬇ Tümünü indir (${kutular.length})`;
    btn.disabled = kutular.length === 0;
  });

  const hepsi = bolum.querySelector("[data-hepsini-sec]");
  if (hepsi) {
    hepsi.checked = kutular.length > 0 && secili.length === kutular.length;
    hepsi.indeterminate = secili.length > 0 && secili.length < kutular.length;
  }

  kutular.forEach((k) => k.closest(".sarki")?.classList.toggle("secili", k.checked));
}

function secimModuDegistir(btn) {
  const bolum = bolumBul(btn);
  if (!bolum) return;
  const aktif = bolum.classList.toggle("secim-modu");
  btn.textContent = aktif ? "✖ Vazgeç" : "☑ Seç";
  btn.classList.toggle("aktif", aktif);
  const kap = bolum.querySelector("[data-hepsini-sec-kap]");
  if (kap) kap.hidden = !aktif;
  if (!aktif) bolum.querySelectorAll("[data-sec]").forEach((k) => { k.checked = false; });
  aracDurumGuncelle(bolum);
}

function secimleriTemizle(bolum) {
  bolum.classList.remove("secim-modu");
  bolum.querySelectorAll("[data-sec]").forEach((k) => { k.checked = false; });
  const modBtn = bolum.querySelector("[data-secim-modu]");
  if (modBtn) {
    modBtn.textContent = "☑ Seç";
    modBtn.classList.remove("aktif");
  }
  const kap = bolum.querySelector("[data-hepsini-sec-kap]");
  if (kap) kap.hidden = true;
  aracDurumGuncelle(bolum);
}

function hepsiniSecDegistir(kutu) {
  const bolum = bolumBul(kutu);
  if (!bolum) return;
  bolum.querySelectorAll("[data-sec]").forEach((k) => { k.checked = kutu.checked; });
  aracDurumGuncelle(bolum);
}

async function topluIndir(sarkilar, btn) {
  if (!sarkilar.length) return false;
  const eskiMetin = btn.textContent;
  btn.disabled = true;
  btn.textContent = "Kuyruğa ekleniyor...";
  try {
    const cevap = await fetch("/indir/toplu", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ sarkilar }),
    });
    const veri = await cevap.json().catch(() => ({}));
    if (!cevap.ok) throw new Error(veri.hata || "Kuyruğa eklenemedi.");

    const isler = veri.isler || [];
    const kuyrukta = isler.filter((i) => i.durum === "bekliyor" || i.durum === "indiriliyor").length;
    const zaten = isler.filter((i) => i.durum === "bitti").length;
    if (kuyrukta && zaten) bildir(`${kuyrukta} şarkı kuyruğa eklendi, ${zaten} tanesi zaten indirilmiş.`);
    else if (kuyrukta) bildir(`${kuyrukta} şarkı kuyruğa eklendi.`);
    else if (zaten) bildir(`${zaten} şarkı zaten indirilmiş.`);
    else bildir("Şarkılar kuyruğa eklendi.");
    return true;
  } catch (hata) {
    bildir(hata.message, true);
    return false;
  } finally {
    btn.disabled = false;
    btn.textContent = eskiMetin;
    yenile();
  }
}

async function tumunuIndir(btn) {
  const bolum = bolumBul(btn) || document.querySelector(".sarki-bolum");
  if (!bolum) return;
  const sarkilar = [...bolum.querySelectorAll(".sarki")].map((li) => ({
    id: li.dataset.id,
    baslik: li.dataset.baslik,
    kanal: li.dataset.kanal,
  }));
  if (sarkilar.length > 20 && !window.confirm(`${sarkilar.length} şarkı indirilecek. Devam edilsin mi?`)) {
    return;
  }
  await topluIndir(sarkilar, btn);
  aracDurumGuncelle(bolum);
}

async function secilenleriIndir(btn) {
  const bolum = bolumBul(btn);
  if (!bolum) return;
  const secili = [...bolum.querySelectorAll("[data-sec]:checked")];
  const sarkilar = secili.map((k) => {
    const li = k.closest(".sarki");
    return { id: li.dataset.id, baslik: li.dataset.baslik, kanal: li.dataset.kanal };
  });
  const tamam = await topluIndir(sarkilar, btn);
  if (tamam) secimleriTemizle(bolum);
  else aracDurumGuncelle(bolum);
}

// ---------- İndirmeler sayfası ----------
function kuyrukSatiri(is_) {
  const satir = eleman("div", `indirme-satiri ${is_.durum}`);

  const bilgi = eleman("div", "indirme-bilgi");
  const ad = eleman("div", "indirme-ad", is_.baslik);
  ad.title = is_.baslik;
  bilgi.append(ad, eleman("div", "indirme-kanal", is_.kanal || ""));

  const sag = eleman("div", "indirme-sag");
  const durum = eleman("div", "indirme-durum-metin", durumMetni(is_));
  if (is_.durum === "bitti" && is_.dosya) durum.title = is_.dosya;
  sag.append(durum);

  const islemler = eleman("div", "indirme-islemler");
  if (is_.durum === "bekliyor" || is_.durum === "indiriliyor") {
    const duraklatBtn = eleman("button", "indirme-dugme", "⏸");
    duraklatBtn.type = "button";
    duraklatBtn.title = "Duraklat";
    duraklatBtn.setAttribute("aria-label", "Duraklat");
    duraklatBtn.dataset.indirDuraklat = is_.id;
    islemler.append(duraklatBtn);
  } else if (is_.durum === "duraklatildi") {
    const devamBtn = eleman("button", "indirme-dugme", "▶");
    devamBtn.type = "button";
    devamBtn.title = "Devam et";
    devamBtn.setAttribute("aria-label", "Devam et");
    devamBtn.dataset.indirDevam = is_.id;
    islemler.append(devamBtn);
  }
  if (is_.durum !== "iptal") {
    const iptalBtn = eleman("button", "indirme-dugme iptal", "✕");
    iptalBtn.type = "button";
    iptalBtn.title = is_.durum === "bitti" || is_.durum === "hata" ? "Listeden kaldır" : "İndirmeyi iptal et";
    iptalBtn.setAttribute("aria-label", iptalBtn.title);
    iptalBtn.dataset.indirIptal = is_.id;
    islemler.append(iptalBtn);
  }
  sag.append(islemler);

  const cubuk = eleman("div", "ilerleme");
  const dolgu = eleman("span");
  dolgu.style.width = `${is_.durum === "bitti" ? 100 : is_.yuzde || 0}%`;
  cubuk.append(dolgu);

  satir.append(bilgi, sag, cubuk);
  return satir;
}

function kuyruguCiz(liste) {
  const duraklatTumu = document.querySelector("[data-tumunu-duraklat]");
  const devamTumu = document.querySelector("[data-tumunu-devam]");
  const iptalTumu = document.querySelector("[data-tumunu-iptal]");
  const aktifVar = liste.some((i) => i.durum === "bekliyor" || i.durum === "indiriliyor");
  if (duraklatTumu) duraklatTumu.hidden = kuyrukDurdu || !aktifVar;
  if (devamTumu) devamTumu.hidden = !kuyrukDurdu && !liste.some((i) => i.durum === "duraklatildi");
  document.body.classList.toggle("kuyruk-durdu", kuyrukDurdu);
  if (iptalTumu) iptalTumu.hidden = !liste.some((i) => i.durum === "bekliyor" || i.durum === "indiriliyor" || i.durum === "duraklatildi");

  const kap = document.getElementById("indirme-listesi");
  if (!kap) return;
  kap.textContent = "";
  if (!liste.length) {
    kap.append(eleman("p", "bos", "Kuyruk boş."));
    return;
  }
  [...liste].reverse().forEach((is_) => kap.append(kuyrukSatiri(is_)));
}

async function indirmeIslem(yol, id = null) {
  try {
    await fetch(yol, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(id ? { id } : {}),
    });
  } finally {
    yenile();
  }
}

function dosyaSatiri(dosya) {
  const satir = eleman("div", "dosya-satiri");
  const ad = eleman("div", "dosya-ad", dosya.ad);
  ad.title = dosya.ad;
  const bag = eleman("a", "dosya-indir", "Telefona indir");
  bag.href = "/indirmeler/dosya/" + encodeURIComponent(dosya.ad);
  bag.setAttribute("download", "");
  bag.title = "Dosya zaten bu bilgisayarda; bu bağlantı telefonuna/başka cihaza kopyalar.";
  satir.append(ad, eleman("span", "dosya-boyut", boyutMetni(dosya.boyut)), bag);
  return satir;
}

async function dosyalariCiz() {
  const kap = document.getElementById("dosya-listesi");
  if (!kap) return;
  try {
    const cevap = await fetch("/indirmeler/dosyalar", { cache: "no-store" });
    if (!cevap.ok) return;
    const veri = await cevap.json();
    kap.textContent = "";
    if (!veri.dosyalar.length) {
      kap.append(eleman("p", "bos", "Henüz dosya yok."));
      return;
    }
    veri.dosyalar.forEach((d) => kap.append(dosyaSatiri(d)));
  } catch {
    // Sessiz geç: liste bir sonraki denemede yenilenir
  }
}

async function klasorAc() {
  try {
    const cevap = await fetch("/indirmeler/ac", { method: "POST" });
    const veri = await cevap.json().catch(() => ({}));
    if (!cevap.ok) throw new Error(veri.hata || "Klasör açılamadı.");
  } catch (hata) {
    bildir(hata.message, true);
  }
}

async function listeyiTemizle() {
  try {
    await fetch("/indirmeler/temizle", { method: "POST" });
  } finally {
    yenile();
  }
}

// ---------- Durum yenileme ----------
function zamanla(ms) {
  clearTimeout(sayac);
  sayac = setTimeout(yenile, ms);
}

async function yenile() {
  try {
    const cevap = await fetch("/indirme-durum", { cache: "no-store" });
    if (!cevap.ok) throw new Error("durum alınamadı");
    const veri = await cevap.json();
    const eskiler = isDurumlari;
    isDurumlari = new Map(veri.isler.map((is_) => [is_.id, is_]));
    indirilenIdler = new Set(veri.indirilen || []);
    kuyrukDurdu = Boolean(veri.kuyruk_durdu);
    butonlariGuncelle();
    const bitenler = [...isDurumlari.values()].filter((is_) => {
      const eski = eskiler.get(is_.id);
      return is_.durum === "bitti" && eski && (eski.durum === "bekliyor" || eski.durum === "indiriliyor");
    });
    if (bitenler.length === 1) bildir(`${bitenler[0].baslik} klasöre kaydedildi.`);
    else if (bitenler.length > 1) bildir(`${bitenler.length} şarkı klasöre kaydedildi.`);
    kuyruguCiz(veri.isler);
    if (document.getElementById("dosya-listesi")) dosyalariCiz();
    const calisiyor = !kuyrukDurdu && veri.isler.some(
      (is_) => is_.durum === "bekliyor" || is_.durum === "indiriliyor"
    );
    zamanla(calisiyor ? 1000 : 5000);
  } catch {
    zamanla(6000);
  }
}

// ---------- Olaylar ----------
document.addEventListener("click", (e) => {
  const indirBtn = e.target.closest("[data-indir]");
  if (indirBtn) {
    e.preventDefault();
    e.stopPropagation();
    indirTikla(indirBtn);
    return;
  }
  const tumIndir = e.target.closest("[data-tumunu-indir]");
  if (tumIndir) {
    e.preventDefault();
    e.stopPropagation();
    tumunuIndir(tumIndir);
    return;
  }
  const secIndir = e.target.closest("[data-secilenleri-indir]");
  if (secIndir) {
    e.preventDefault();
    e.stopPropagation();
    secilenleriIndir(secIndir);
    return;
  }
  const secMod = e.target.closest("[data-secim-modu]");
  if (secMod) {
    e.preventDefault();
    e.stopPropagation();
    secimModuDegistir(secMod);
    return;
  }
  if (e.target.closest("[data-klasor-ac]")) {
    e.preventDefault();
    klasorAc();
    return;
  }
  if (e.target.closest("[data-listeyi-temizle]")) {
    e.preventDefault();
    listeyiTemizle();
    return;
  }
  const duraklatBtn = e.target.closest("[data-indir-duraklat]");
  if (duraklatBtn) {
    e.preventDefault();
    indirmeIslem("/indir/duraklat", duraklatBtn.dataset.indirDuraklat);
    return;
  }
  const devamBtn = e.target.closest("[data-indir-devam]");
  if (devamBtn) {
    e.preventDefault();
    indirmeIslem("/indir/devam", devamBtn.dataset.indirDevam);
    return;
  }
  const iptalBtn = e.target.closest("[data-indir-iptal]");
  if (iptalBtn) {
    e.preventDefault();
    indirmeIslem("/indir/iptal", iptalBtn.dataset.indirIptal);
    return;
  }
  if (e.target.closest("[data-tumunu-duraklat]")) {
    e.preventDefault();
    kuyrukDurdu = true;
    kuyruguCiz([...isDurumlari.values()]);
    indirmeIslem("/indir/kuyruk/duraklat");
    return;
  }
  if (e.target.closest("[data-tumunu-devam]")) {
    e.preventDefault();
    kuyrukDurdu = false;
    kuyruguCiz([...isDurumlari.values()]);
    indirmeIslem("/indir/kuyruk/devam");
    return;
  }
  if (e.target.closest("[data-tumunu-iptal]")) {
    e.preventDefault();
    indirmeIslem("/indir/iptal");
  }
});

document.addEventListener("change", (e) => {
  if (e.target.matches("[data-sec]")) {
    aracDurumGuncelle(bolumBul(e.target));
  } else if (e.target.matches("[data-hepsini-sec]")) {
    hepsiniSecDegistir(e.target);
  }
});

// oynatici.js sayfayı fetch ile değiştirdiğinde butonları tazele
function sayfaHazir() {
  document.querySelectorAll(".sarki-bolum").forEach(aracDurumGuncelle);
  yenile();
}

window.addEventListener("sayfa-yuklendi", sayfaHazir);

sayfaHazir();
