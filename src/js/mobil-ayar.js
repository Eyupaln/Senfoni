// Mobilde ilk açılışta eksik API anahtarlarını uygulama içinden alır (.env veri klasörüne kaydedilir).
(function () {
  "use strict";
  var kok = document.documentElement;
  var T = window.__TAURI__;
  if (!kok.classList.contains("mobil") || !T || !T.core) return;

  var ALANLAR = [
    { ad: "YOUTUBE_API_KEY", etiket: "YouTube API anahtarı", zorunlu: true },
    { ad: "GOOGLE_CLIENT_ID", etiket: "Google Client ID (isteğe bağlı)" },
    { ad: "GOOGLE_CLIENT_SECRET", etiket: "Google Client Secret (isteğe bağlı)" },
  ];

  function goster() {
    var kaplama = document.createElement("div");
    kaplama.style.cssText =
      "position:fixed;inset:0;z-index:99999;display:flex;align-items:center;justify-content:center;" +
      "background:rgba(18,16,24,.92);padding:16px;";
    var kutu = document.createElement("form");
    kutu.className = "dialog";
    kutu.setAttribute("role", "dialog");
    kutu.style.cssText =
      "width:100%;max-width:420px;background:var(--yuzey,#1d1a26);color:var(--yazi,#f4f2fb);" +
      "border:1px solid var(--cizgi,#2c2a35);border-radius:16px;padding:20px;display:flex;" +
      "flex-direction:column;gap:12px;font-family:var(--yazi-tipi,system-ui);";
    var baslik = document.createElement("h2");
    baslik.textContent = "Senfoni ayarları";
    baslik.style.cssText = "margin:0;font-size:20px;";
    var bilgi = document.createElement("p");
    bilgi.textContent = "Başlamak için YouTube API anahtarını gir. Anahtar yalnızca bu cihazda saklanır.";
    bilgi.style.cssText = "margin:0;font-size:14px;color:var(--soluk,#9d98b3);";
    kutu.append(baslik, bilgi);

    var girdiler = {};
    ALANLAR.forEach(function (a) {
      var l = document.createElement("label");
      l.textContent = a.etiket;
      l.style.cssText = "display:flex;flex-direction:column;gap:4px;font-size:13px;color:var(--soluk,#9d98b3);";
      var i = document.createElement("input");
      i.type = "password";
      i.autocomplete = "off";
      i.autocapitalize = "off";
      i.spellcheck = false;
      i.style.cssText =
        "padding:10px 12px;border-radius:10px;border:1px solid var(--cizgi,#2c2a35);" +
        "background:var(--yuzey-2,#2c2a35);color:var(--yazi,#f4f2fb);font-size:15px;";
      l.appendChild(i);
      kutu.appendChild(l);
      girdiler[a.ad] = i;
    });

    var hata = document.createElement("div");
    hata.style.cssText = "min-height:18px;font-size:13px;color:var(--hata,#e5484d);";
    var dugme = document.createElement("button");
    dugme.type = "submit";
    dugme.textContent = "Kaydet";
    dugme.style.cssText =
      "padding:12px;border:0;border-radius:999px;background:var(--vurgu,#6546e8);color:#fff;font-size:15px;font-weight:600;";
    kutu.append(hata, dugme);

    kutu.addEventListener("submit", function (e) {
      e.preventDefault();
      hata.textContent = "";
      if (!girdiler.YOUTUBE_API_KEY.value.trim()) {
        hata.textContent = "YouTube API anahtarı gerekli.";
        return;
      }
      dugme.disabled = true;
      var is = Promise.resolve();
      ALANLAR.forEach(function (a) {
        var d = girdiler[a.ad].value.trim();
        if (d) is = is.then(function () { return T.core.invoke("ayar_kaydet", { anahtar: a.ad, deger: d }); });
      });
      is.then(function () { location.reload(); }).catch(function (err) {
        dugme.disabled = false;
        hata.textContent = "Kaydedilemedi: " + (err && err.message ? err.message : err);
      });
    });

    kaplama.appendChild(kutu);
    document.body.appendChild(kaplama);
  }

  T.core.invoke("ayar_durumu").then(function (d) {
    if (!d || !d.YOUTUBE_API_KEY) goster();
  }).catch(function () {});
})();
