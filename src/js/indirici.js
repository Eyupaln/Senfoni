// Senfoni indirme kuyruğu arayüzü
// - Şarkı satırlarındaki "⬇" butonu videoyu kuyruğa ekler (invoke "indir")
// - "indirme_durum" yoklanır; butonlar (⬇ → % → ✓) ve İndirmeler sayfası canlı güncellenir

let isDurumlari = new Map();
let indirilenIdler = new Set();
let kuyrukDurdu = false;
let sayac = null;
let bildirimZaman = null;
let sonDosyaImzasi = "";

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

// Kalan süre: sayı (saniye) ya da Rust'tan gelen hazır metin olabilir
function kalanMetni(kalan) {
  if (kalan === null || kalan === undefined || kalan === "") return "";
  const n = typeof kalan === "number" ? kalan : /^\d+(\.\d+)?$/.test(String(kalan)) ? Number(kalan) : NaN;
  if (!Number.isFinite(n)) return `${kalan} kaldı`;
  const sn = Math.max(0, Math.round(n));
  if (sn < 60) return `${sn} sn kaldı`;
  return `${Math.floor(sn / 60)}:${String(sn % 60).padStart(2, "0")} kaldı`;
}

function durumMetni(is_) {
  const yuzde = Math.max(0, Math.round(is_.yuzde || 0));
  if (is_.durum === "bekliyor") {
    if (!kuyrukDurdu) return "Kuyrukta";
    return yuzde ? `Kuyruk duraklatıldı · %${yuzde}` : "Kuyruk duraklatıldı";
  }
  if (is_.durum === "duraklatildi") {
    return yuzde ? `Duraklatıldı · %${yuzde}` : "Duraklatıldı";
  }
  if (is_.durum === "indiriliyor") {
    const parcalar = [`%${yuzde}`];
    if (is_.hiz) parcalar.push(String(is_.hiz));
    const kalan = kalanMetni(is_.kalan);
    if (kalan) parcalar.push(kalan);
    return parcalar.join(" · ");
  }
  if (is_.durum === "bitti") {
    return is_.zaten_vardi ? `Zaten mevcut · ${boyutMetni(is_.boyut)}` : `Klasöre kaydedildi · ${boyutMetni(is_.boyut)}`;
  }
  if (is_.durum === "iptal") return "İptal ediliyor…";
  return is_.hata || "İndirme başarısız";
}

function bildir(mesaj, hata = false) {
  let kutu = document.getElementById("indirme-bildirim");
  if (!kutu) {
    kutu = eleman("div");
    kutu.id = "indirme-bildirim";
    kutu.setAttribute("role", "status");
    document.body.appendChild(kutu);
  }
  kutu.textContent = mesaj;
  kutu.classList.toggle("hata", hata);
  kutu.classList.add("gorunur");
  clearTimeout(bildirimZaman);
  bildirimZaman = setTimeout(() => kutu.classList.remove("gorunur"), 3800);
}

// ---------- Şarkı kartındaki buton ----------
// İkonlar oynatici.js'teki SATIR_IKON'dan gelir; inerken yüzde metin olarak yazılır.
// İçerik yalnızca değiştiğinde yeniden yazılır (yoklama her saniye çalışıyor).
function indirIkonu(btn, tur, metin = "") {
  const anahtar = tur === "yuzde" ? `yuzde:${metin}` : tur;
  if (btn.dataset.ikon === anahtar) return;
  btn.dataset.ikon = anahtar;
  // Alt bardaki düğmenin varsayılan görünümü tasarımdaki daire içinde ok
  if (btn.id === "calan-indir" && tur === "indir") {
    btn.innerHTML = '<img src="tasarim/indir-daire.svg" alt="">';
    return;
  }
  if (tur === "yuzde" || typeof SATIR_IKON === "undefined" || !SATIR_IKON[tur]) btn.textContent = metin || "⬇";
  else btn.innerHTML = SATIR_IKON[tur];
}

function indirBasligi(btn, metin) {
  btn.title = metin;
  btn.setAttribute("aria-label", metin);
}

function butonuUygula(btn, is_) {
  btn.dataset.durum = is_.durum;
  btn.classList.toggle("aktif", is_.durum === "bekliyor" || is_.durum === "indiriliyor");
  if (is_.durum === "bekliyor") {
    indirIkonu(btn, "bekliyor");
    indirBasligi(btn, "Kuyrukta bekliyor");
  } else if (is_.durum === "duraklatildi") {
    indirIkonu(btn, "duraklatildi");
    indirBasligi(btn, "Duraklatıldı — devam etmek için tıkla");
  } else if (is_.durum === "indiriliyor") {
    indirIkonu(btn, "yuzde", `%${Math.max(0, Math.round(is_.yuzde || 0))}`);
    indirBasligi(btn, durumMetni(is_));
  } else if (is_.durum === "bitti") {
    indirIkonu(btn, "bitti");
    indirBasligi(btn, is_.dosya ? `${is_.dosya} indirildi` : "İndirildi");
  } else {
    indirIkonu(btn, "hata");
    indirBasligi(btn, is_.hata || "İndirme başarısız");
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
      indirIkonu(btn, "indir");
      indirBasligi(btn, "Bilgisayara indir");
    }
  });
}

// Düğme metni: içinde [data-etiket] varsa (ikonlu düğme) yalnız onu değiştir
function dugmeMetni(btn, metin) {
  const hedef = btn.querySelector("[data-etiket]") || btn;
  if (metin === undefined) return hedef.textContent;
  hedef.textContent = metin;
  return metin;
}

async function indirTikla(btn) {
  const id = btn.dataset.id;
  const mevcut = isDurumlari.get(id);
  if (mevcut && (mevcut.durum === "bekliyor" || mevcut.durum === "indiriliyor")) return;
  // Duraklatılmış işe tıklanınca devam ettir
  if (mevcut && mevcut.durum === "duraklatildi") {
    indirmeIslem("indir_devam", id);
    return;
  }

  btn.disabled = true;
  try {
    const is_ = await invoke("indir", {
      id,
      baslik: btn.dataset.baslik || null,
      kanal: btn.dataset.kanal || null,
    });
    isDurumlari.set(is_.id, is_);
    butonuUygula(btn, is_);
    if (is_.zaten_vardi) {
      bildir(`Zaten mevcut: ${is_.dosya || is_.baslik}`);
    } else if (is_.durum === "bitti") {
      bildir(`Zaten indirilmiş: ${is_.dosya || is_.baslik}`);
    } else {
      bildir(`${is_.baslik || "Şarkı"} indirme kuyruğuna eklendi.`);
    }
  } catch (hata) {
    const mesaj = hataMetni(hata) || "İndirme başlatılamadı.";
    btn.dataset.durum = "hata";
    indirIkonu(btn, "hata");
    indirBasligi(btn, mesaj);
    bildir(mesaj, true);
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
    dugmeMetni(secBtn, secili.length ? `Seçilenleri indir (${secili.length})` : "Seçilenleri indir");
  }

  document.querySelectorAll("main [data-tumunu-indir]").forEach((btn) => {
    if (btn.dataset.onay) return; // Onay beklerken metni değiştirme
    const hedef = bolumBul(btn) || document.querySelector("main .sarki-bolum");
    if (hedef !== bolum) return;
    const adet = [...bolum.querySelectorAll(".sarki")]
      .filter((li) => li.dataset.id && !li.dataset.id.startsWith("yerel:")).length;
    dugmeMetni(btn, "Tümünü indir");
    btn.title = `${adet} şarkıyı indir`;
    btn.disabled = adet === 0;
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
  btn.textContent = aktif ? "Vazgeç" : "Seç";
  btn.classList.toggle("aktif", aktif);
  btn.setAttribute("aria-pressed", String(aktif));
  const kap = bolum.querySelector("[data-hepsini-sec-kap]");
  if (kap) kap.hidden = !aktif;
  if (!aktif) bolum.querySelectorAll("[data-sec], [data-hepsini-sec]").forEach((k) => { k.checked = false; });
  aracDurumGuncelle(bolum);
}

function secimleriTemizle(bolum) {
  bolum.classList.remove("secim-modu");
  bolum.querySelectorAll("[data-sec], [data-hepsini-sec]").forEach((k) => { k.checked = false; });
  const modBtn = bolum.querySelector("[data-secim-modu]");
  if (modBtn) {
    modBtn.textContent = "Seç";
    modBtn.classList.remove("aktif");
    modBtn.setAttribute("aria-pressed", "false");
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
  const eskiMetin = dugmeMetni(btn);
  btn.disabled = true;
  dugmeMetni(btn, "Kuyruğa ekleniyor...");
  try {
    const veri = await invoke("indir_toplu", { sarkilar });
    const isler = veri.isler || [];
    const hatalar = veri.hatalar || [];
    if (!isler.length && hatalar.length) throw hatalar[0];
    isler.forEach((i) => isDurumlari.set(i.id, i));

    const zaten = isler.filter((i) => i.zaten_vardi || i.durum === "bitti").length;
    const kuyrukta = isler.length - zaten;
    let mesaj;
    if (kuyrukta && zaten) mesaj = `${kuyrukta} şarkı kuyruğa eklendi, ${zaten} tanesi zaten mevcut.`;
    else if (kuyrukta) mesaj = `${kuyrukta} şarkı kuyruğa eklendi.`;
    else if (zaten) mesaj = `${zaten} şarkı zaten mevcut.`;
    else mesaj = "Şarkılar kuyruğa eklendi.";
    if (hatalar.length) mesaj += ` ${hatalar.length} şarkı eklenemedi.`;
    bildir(mesaj, hatalar.length > 0 && !isler.length);
    return true;
  } catch (hata) {
    bildir(hataMetni(hata) || "Kuyruğa eklenemedi.", true);
    return false;
  } finally {
    btn.disabled = false;
    dugmeMetni(btn, eskiMetin);
    butonlariGuncelle();
    yenile();
  }
}

// Çok sayıda şarkı için ikinci tıklamayla onay (window.confirm yerine)
function onayIste(btn, metin) {
  if (btn.dataset.onay) {
    clearTimeout(Number(btn.dataset.onay));
    delete btn.dataset.onay;
    return true;
  }
  const eski = dugmeMetni(btn);
  dugmeMetni(btn, metin);
  btn.dataset.onay = String(setTimeout(() => {
    delete btn.dataset.onay;
    dugmeMetni(btn, eski);
  }, 4000));
  return false;
}

async function tumunuIndir(btn) {
  const bolum = bolumBul(btn) || document.querySelector("main .sarki-bolum");
  if (!bolum) return;
  const sarkilar = [...bolum.querySelectorAll(".sarki")]
    .filter((li) => li.dataset.id && !li.dataset.id.startsWith("yerel:"))
    .map((li) => ({ id: li.dataset.id, baslik: li.dataset.baslik || null, kanal: li.dataset.kanal || null }));
  if (!sarkilar.length) return;
  if (sarkilar.length > 20 && !onayIste(btn, `${sarkilar.length} şarkı indirilsin mi? Onay için tekrar tıkla`)) return;
  await topluIndir(sarkilar, btn);
  aracDurumGuncelle(bolum);
}

async function secilenleriIndir(btn) {
  const bolum = bolumBul(btn);
  if (!bolum) return;
  const sarkilar = [...bolum.querySelectorAll("[data-sec]:checked")]
    .map((k) => k.closest(".sarki"))
    .filter((li) => li && li.dataset.id && !li.dataset.id.startsWith("yerel:"))
    .map((li) => ({ id: li.dataset.id, baslik: li.dataset.baslik || null, kanal: li.dataset.kanal || null }));
  const tamam = await topluIndir(sarkilar, btn);
  if (tamam) secimleriTemizle(bolum);
  else aracDurumGuncelle(bolum);
}

// ---------- İndirmeler sayfası ----------
function islemDugmesi(metin, baslik, veriAdi, id, ekSinif = "") {
  const b = eleman("button", `indirme-dugme metinli ${ekSinif}`.trim(), metin);
  b.type = "button";
  b.title = baslik;
  b.setAttribute("aria-label", baslik);
  b.dataset[veriAdi] = id;
  return b;
}

function kuyrukSatiri(is_) {
  const satir = eleman("div", `indirme-satiri ${is_.durum}`);

  const bilgi = eleman("div", "indirme-bilgi");
  const ad = eleman("div", "indirme-ad", is_.baslik || is_.id);
  ad.title = is_.baslik || is_.id;
  bilgi.append(ad, eleman("div", "indirme-kanal", is_.kanal || ""));

  const sag = eleman("div", "indirme-sag");
  const durum = eleman("div", "indirme-durum-metin", durumMetni(is_));
  if (is_.durum === "bitti" && is_.dosya) durum.title = is_.dosya;
  sag.append(durum);

  const islemler = eleman("div", "indirme-islemler");
  if (is_.durum === "bekliyor" || is_.durum === "indiriliyor") {
    islemler.append(islemDugmesi("⏸ Duraklat", "Duraklat", "indirDuraklat", is_.id));
  } else if (is_.durum === "duraklatildi") {
    islemler.append(islemDugmesi("▶ Devam", "Devam et", "indirDevam", is_.id));
  }
  if (is_.durum !== "iptal") {
    const kaldir = is_.durum === "bitti" || is_.durum === "hata";
    islemler.append(islemDugmesi(
      kaldir ? "✕ Kaldır" : "✕ İptal",
      kaldir ? "Listeden kaldır" : "İndirmeyi iptal et",
      "indirIptal",
      is_.id,
      "iptal",
    ));
  }
  sag.append(islemler);

  const cubuk = eleman("div", "ilerleme");
  const dolgu = eleman("span");
  dolgu.style.width = `${is_.durum === "bitti" ? 100 : Math.min(100, Math.max(0, is_.yuzde || 0))}%`;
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

async function indirmeIslem(komut, id = null) {
  try {
    await invoke(komut, id ? { id } : {});
  } catch (hata) {
    bildir(hataMetni(hata), true);
  } finally {
    yenile();
  }
}

function dosyaSatiri(dosya) {
  const satir = eleman("div", "dosya-satiri");
  satir.title = "Çal";
  // .dosya-ad'ın title'ı tam dosya adıdır; oynatici.js çalınacak dosyayı buradan okur
  const ad = eleman("div", "dosya-ad", dosya.ad);
  ad.title = dosya.ad;
  satir.append(ad);
  const uzanti = (String(dosya.ad).match(/\.([a-z0-9]{1,5})$/i) || [])[1];
  if (uzanti) satir.append(eleman("span", "dosya-rozet", uzanti.toUpperCase()));
  satir.append(eleman("span", "dosya-boyut", boyutMetni(dosya.boyut)));
  satir.append(silAlani(dosya.ad));
  return satir;
}

// Çöp kutusu düğmesi; tıklayınca aynı yerde "Sil / İptal" onayına döner
function silAlani(ad) {
  const alan = eleman("span", "dosya-sil-alan");
  const dugme = eleman("button", "satir-ikon dosya-sil");
  dugme.type = "button";
  dugme.dataset.dosyaSil = "";
  dugme.title = "Sil";
  dugme.setAttribute("aria-label", `Sil: ${ad}`);
  dugme.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 7h16M10 11v6M14 11v6M6 7l1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12M9 7V4h6v3"/></svg>';
  alan.append(dugme);
  return alan;
}

function silOnayiGoster(alan, goster) {
  alan.textContent = "";
  if (!goster) {
    const satir = alan.closest(".dosya-satiri");
    alan.replaceWith(silAlani(satir.querySelector(".dosya-ad").title));
    return;
  }
  const evet = eleman("button", "liste-dugme tehlike", "Sil");
  evet.type = "button";
  evet.dataset.dosyaSilOnay = "";
  const hayir = eleman("button", "liste-dugme", "İptal");
  hayir.type = "button";
  hayir.dataset.dosyaSilIptal = "";
  alan.append(evet, hayir);
  evet.focus({ preventScroll: true });
}

async function dosyaSil(alan) {
  const ad = alan.closest(".dosya-satiri").querySelector(".dosya-ad").title;
  alan.querySelectorAll("button").forEach((b) => (b.disabled = true));
  try {
    const yol = await invoke("dosya_yolu", { ad });
    if (typeof yerelDosyaBirak === "function") yerelDosyaBirak(ad);
    await invoke("delete_downloaded_file", { file_path: yol });
    bildir(`Silindi: ${ad}`);
    sonDosyaImzasi = null;
    await dosyalariCiz(true);
    yenile();
    window.dispatchEvent(new CustomEvent("indirme-silindi", { detail: { ad } }));
  } catch (hata) {
    bildir(hataMetni(hata) || "Dosya silinemedi.", true);
    if (alan.isConnected) silOnayiGoster(alan, false);
  }
}

// ---------- İndirme kalitesi ayarı (İndirmeler sayfası) ----------
const KALITE_FORMATLARI = ["orijinal", "mp3_192", "mp3_320"];
let kaliteAyar = null;         // Son kaydedilmiş { format, loudnorm }
let kaliteDurumZamani = null;

function kaliteDurumYaz(kap, metin, hata = false) {
  const d = kap.querySelector("[data-kalite-durum]");
  if (!d) return;
  d.textContent = metin;
  d.classList.toggle("hata", hata);
  clearTimeout(kaliteDurumZamani);
  if (metin && !hata) kaliteDurumZamani = setTimeout(() => { d.textContent = ""; }, 1800);
}

function kaliteCiz(kap, ayar) {
  const secim = kap.querySelector("[data-kalite-format]");
  const onay = kap.querySelector("[data-kalite-loudnorm]");
  const format = KALITE_FORMATLARI.includes(ayar && ayar.format) ? ayar.format : "orijinal";
  const mp3 = format !== "orijinal";
  secim.value = format;
  onay.checked = Boolean(ayar && ayar.loudnorm);
  onay.disabled = !mp3; // Dengeleme yalnızca MP3'e dönüştürürken uygulanır
  kap.querySelector("[data-kalite-onay]")?.classList.toggle("devre-disi", !mp3);
  const not = kap.querySelector("[data-kalite-not]");
  if (not) not.hidden = !mp3;
}

async function kaliteKontrolHazirla() {
  const kap = document.querySelector("[data-indirme-kalite]");
  if (!kap || kap.dataset.hazir) return;
  kap.dataset.hazir = "1";
  try {
    const ayar = await invoke("indirme_ayarlari");
    if (!kap.isConnected) return;
    kaliteAyar = {
      format: KALITE_FORMATLARI.includes(ayar && ayar.format) ? ayar.format : "orijinal",
      loudnorm: Boolean(ayar && ayar.loudnorm),
    };
    kaliteCiz(kap, kaliteAyar);
    kap.hidden = false;
  } catch (hata) {
    // Eski sürümde komut yok ya da okunamadı: ayar gizli kalır, sayfa bozulmaz
    console.warn("İndirme ayarları okunamadı:", hataMetni(hata));
  }
}

async function kaliteKaydet(kap) {
  const secim = kap.querySelector("[data-kalite-format]");
  const onay = kap.querySelector("[data-kalite-loudnorm]");
  const yeni = {
    format: KALITE_FORMATLARI.includes(secim.value) ? secim.value : "orijinal",
    loudnorm: onay.checked,
  };
  kaliteCiz(kap, yeni);
  secim.disabled = true;
  onay.disabled = true;
  try {
    const sonuc = await invoke("indirme_ayarlari_kaydet", yeni);
    kaliteAyar = {
      format: KALITE_FORMATLARI.includes(sonuc && sonuc.format) ? sonuc.format : yeni.format,
      loudnorm: sonuc && typeof sonuc.loudnorm === "boolean" ? sonuc.loudnorm : yeni.loudnorm,
    };
    if (!kap.isConnected) return;
    secim.disabled = false;
    kaliteCiz(kap, kaliteAyar);
    kaliteDurumYaz(kap, "Kaydedildi");
  } catch (hata) {
    if (!kap.isConnected) return;
    secim.disabled = false;
    if (kaliteAyar) kaliteCiz(kap, kaliteAyar); // Kaydedilemedi: eski ayara dön
    else onay.disabled = secim.value === "orijinal";
    kaliteDurumYaz(kap, `Kaydedilemedi: ${hataMetni(hata)}`, true);
  }
}

async function dosyalariCiz(zorla = false) {
  const kap = document.getElementById("dosya-listesi");
  if (!kap) return;
  try {
    const veri = await invoke("indirmeler_dosyalar");
    const dosyalar = (veri && veri.dosyalar) || [];
    const klasorYeri = document.querySelector("[data-klasor-yolu]");
    if (klasorYeri && !klasorYeri.textContent && veri && veri.klasor) klasorYeri.textContent = veri.klasor;
    // Liste değişmediyse yeniden çizme (her saniye DOM'u baştan kurmayalım)
    const imza = JSON.stringify(dosyalar.map((d) => [d.ad, d.boyut]));
    if (!zorla && imza === sonDosyaImzasi && kap.dataset.cizildi) return;
    sonDosyaImzasi = imza;
    kap.dataset.cizildi = "1";
    kap.textContent = "";
    if (!dosyalar.length) {
      kap.append(eleman("p", "bos", "Henüz dosya yok."));
      return;
    }
    dosyalar.forEach((d) => kap.append(dosyaSatiri(d)));
  } catch (hata) {
    if (!kap.dataset.cizildi) {
      kap.textContent = "";
      kap.append(eleman("div", "hata-kutusu", hataMetni(hata)));
    }
  }
}

async function klasorAc() {
  try {
    await invoke("indirmeler_ac");
  } catch (hata) {
    bildir(hataMetni(hata) || "Klasör açılamadı.", true);
  }
}

async function listeyiTemizle() {
  try {
    await invoke("indirmeler_temizle");
  } catch (hata) {
    bildir(hataMetni(hata), true);
  } finally {
    yenile();
  }
}

// ---------- Durum yenileme (yoklama) ----------
function zamanla(ms) {
  clearTimeout(sayac);
  sayac = setTimeout(yenile, ms);
}

async function yenile() {
  try {
    const veri = await invoke("indirme_durum");
    const isler = (veri && veri.isler) || [];
    const eskiler = isDurumlari;
    isDurumlari = new Map(isler.map((is_) => [is_.id, is_]));
    indirilenIdler = new Set((veri && veri.indirilen) || []);
    kuyrukDurdu = Boolean(veri && veri.kuyruk_durdu);
    butonlariGuncelle();
    const bitenler = isler.filter((is_) => {
      const eski = eskiler.get(is_.id);
      return is_.durum === "bitti" && eski && (eski.durum === "bekliyor" || eski.durum === "indiriliyor");
    });
    if (bitenler.length === 1) bildir(`${bitenler[0].baslik} klasöre kaydedildi.`);
    else if (bitenler.length > 1) bildir(`${bitenler.length} şarkı klasöre kaydedildi.`);
    if (bitenler.length) window.dispatchEvent(new Event("indirme-bitti"));
    kuyruguCiz(isler);
    if (document.getElementById("dosya-listesi")) dosyalariCiz();
    const calisiyor = !kuyrukDurdu && isler.some(
      (is_) => is_.durum === "bekliyor" || is_.durum === "indiriliyor"
    );
    zamanla(calisiyor ? 1000 : 4000);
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
    secimModuDegistir(secMod);
    return;
  }
  const silBtn = e.target.closest("[data-dosya-sil]");
  if (silBtn) {
    e.preventDefault();
    silOnayiGoster(silBtn.closest(".dosya-sil-alan"), true);
    return;
  }
  const silOnay = e.target.closest("[data-dosya-sil-onay]");
  if (silOnay) {
    e.preventDefault();
    dosyaSil(silOnay.closest(".dosya-sil-alan"));
    return;
  }
  const silIptal = e.target.closest("[data-dosya-sil-iptal]");
  if (silIptal) {
    e.preventDefault();
    silOnayiGoster(silIptal.closest(".dosya-sil-alan"), false);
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
    indirmeIslem("indir_duraklat", duraklatBtn.dataset.indirDuraklat);
    return;
  }
  const devamBtn = e.target.closest("[data-indir-devam]");
  if (devamBtn) {
    e.preventDefault();
    indirmeIslem("indir_devam", devamBtn.dataset.indirDevam);
    return;
  }
  const iptalBtn = e.target.closest("[data-indir-iptal]");
  if (iptalBtn) {
    e.preventDefault();
    indirmeIslem("indir_iptal", iptalBtn.dataset.indirIptal);
    return;
  }
  if (e.target.closest("[data-tumunu-duraklat]")) {
    e.preventDefault();
    kuyrukDurdu = true;
    kuyruguCiz([...isDurumlari.values()]);
    indirmeIslem("kuyruk_duraklat");
    return;
  }
  if (e.target.closest("[data-tumunu-devam]")) {
    e.preventDefault();
    kuyrukDurdu = false;
    kuyruguCiz([...isDurumlari.values()]);
    // Kuyruğu sürdür ve tek tek duraklatılmış işleri de devam ettir
    (async () => {
      try {
        await invoke("kuyruk_devam");
        if ([...isDurumlari.values()].some((i) => i.durum === "duraklatildi")) await invoke("indir_devam", {});
      } catch (hata) {
        bildir(hataMetni(hata), true);
      } finally {
        yenile();
      }
    })();
    return;
  }
  if (e.target.closest("[data-tumunu-iptal]")) {
    e.preventDefault();
    indirmeIslem("indir_iptal");
  }
});

document.addEventListener("change", (e) => {
  if (e.target.matches("[data-sec]")) {
    aracDurumGuncelle(bolumBul(e.target));
  } else if (e.target.matches("[data-hepsini-sec]")) {
    hepsiniSecDegistir(e.target);
  } else if (e.target.matches("[data-kalite-format], [data-kalite-loudnorm]")) {
    const kap = e.target.closest("[data-indirme-kalite]");
    if (kap) kaliteKaydet(kap);
  }
});

// Router yeni sayfayı çizince butonları tazele
function sayfaHazir() {
  sonDosyaImzasi = "";
  document.querySelectorAll("main .sarki-bolum").forEach(aracDurumGuncelle);
  butonlariGuncelle();
  yenile();
  kaliteKontrolHazirla();
}

window.addEventListener("sayfa-yuklendi", sayfaHazir);
