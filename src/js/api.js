// Senfoni — Tauri köprüsü ve ortak yardımcılar.
// Diğer betiklerden önce yüklenir; buradaki adlar tüm betiklerde kullanılabilir.

const TAURI = window.__TAURI__ || null;

// Rust komutunu çağırır. Hata durumunda Promise bir metinle reddedilir.
function invoke(ad, argumanlar = {}) {
  if (!TAURI || !TAURI.core || typeof TAURI.core.invoke !== "function") {
    return Promise.reject("Uygulama çekirdeğine bağlanılamadı.");
  }
  return TAURI.core.invoke(ad, argumanlar);
}

// Reddedilen invoke sonucunu kullanıcıya gösterilecek metne çevirir
function hataMetni(hata) {
  if (typeof hata === "string") return hata;
  if (hata && typeof hata.message === "string") return hata.message;
  try {
    return JSON.stringify(hata);
  } catch {
    return String(hata);
  }
}

// HTML'e (metin ya da öznitelik değeri olarak) konacak her şey bundan geçer
const KACIS = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;", "`": "&#96;" };
function esc(deger) {
  return String(deger ?? "").replace(/[&<>"'`]/g, (c) => KACIS[c]);
}

// Resim adresleri: yalnızca http(s) ve göreli yollar (javascript:, data: vb. değil)
function guvenliAdres(adres) {
  const a = String(adres ?? "").trim();
  if (!a) return "";
  if (/^https?:\/\//i.test(a)) return a;
  if (/^[a-z][a-z0-9+.-]*:/i.test(a)) return "";
  return a;
}

// "#/ara?q=..." gibi uygulama içi adres üretir (boş değerler atlanır)
function hashAdres(yol, parametreler = {}) {
  const q = new URLSearchParams();
  Object.entries(parametreler).forEach(([k, v]) => {
    if (v !== undefined && v !== null && v !== "" && v !== false) q.set(k, String(v));
  });
  const s = q.toString();
  return `#${yol}${s ? "?" + s : ""}`;
}

// Harici bağlantıyı (YouTube vb.) sistem tarayıcısında açar; asla uygulama penceresinde değil
function hariciAc(adres) {
  if (!/^https?:\/\//i.test(String(adres || ""))) return;
  const opener = TAURI && TAURI.opener;
  const is_ = opener && typeof opener.openUrl === "function"
    ? opener.openUrl(adres)
    : invoke("plugin:opener|open_url", { url: adres });
  Promise.resolve(is_).catch((h) => console.error("Bağlantı açılamadı:", hataMetni(h)));
}

// Sayfadaki her harici bağlantıyı yakala (yakalama aşamasında, diğer dinleyicilerden önce)
function hariciBaglantiYakala(e) {
  const a = e.target.closest && e.target.closest("a[href]");
  if (!a) return;
  const href = a.getAttribute("href") || "";
  if (/^(https?:)?\/\//i.test(href)) {
    e.preventDefault();
    e.stopPropagation();
    if (e.type === "click" || e.button === 1) hariciAc(a.href);
  }
}
document.addEventListener("click", hariciBaglantiYakala, true);
document.addEventListener("auxclick", hariciBaglantiYakala, true);

// API'den gelen Sarki nesnesini oynatıcının kullandığı düz biçime çevirir
// (data-* öznitelikleriyle aynı: hepsi metin; gömülemezse "calinamaz" anahtarı bulunur)
function sarkiNesnesi(s) {
  const o = {
    id: String(s.id ?? ""),
    baslik: String(s.baslik ?? ""),
    kanal: String(s.kanal ?? ""),
    kapak: String(s.kapak ?? ""),
    sure: String(s.sure ?? ""),
  };
  if (s.gomulebilir === false) o.calinamaz = "";
  return o;
}
