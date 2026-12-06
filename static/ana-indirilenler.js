// Ana sayfadaki "İndirdiklerim" bölümü: /indirmeler/dosyalar listesini kart olarak gösterir.
(() => {
  const EN_FAZLA = 8;

  function boyutYaz(bayt) {
    if (bayt >= 1024 * 1024) return (bayt / 1024 / 1024).toFixed(1) + " MB";
    return Math.max(1, Math.round(bayt / 1024)) + " KB";
  }

  function tarihYaz(saniye) {
    return new Date(saniye * 1000).toLocaleDateString("tr-TR", { day: "numeric", month: "short" });
  }

  function kart(dosya) {
    const eslesme = dosya.ad.match(/\[([\w-]{6,})\]\.[^.]+$/);
    const baslik = dosya.ad.replace(/\s*\[[\w-]{6,}\](?=\.[^.]+$)/, "").replace(/\.[^.]+$/, "");
    const uzanti = (dosya.ad.match(/\.([^.]+)$/) || [, ""])[1].toUpperCase();

    const a = document.createElement("a");
    a.className = "indirilen-kart";
    a.href = "/yerel-medya/" + encodeURIComponent(dosya.ad);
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
    bilgi.textContent = `${boyutYaz(dosya.boyut)} · ${tarihYaz(dosya.tarih)}`;

    a.append(kapak, ad, bilgi);
    return a;
  }

  async function goster() {
    const bolum = document.getElementById("ana-indirilenler");
    const kap = document.getElementById("ana-indirilenler-liste");
    if (!bolum || !kap) return;
    try {
      const cevap = await fetch("/indirmeler/dosyalar", { cache: "no-store" });
      if (!cevap.ok) return;
      const { dosyalar } = await cevap.json();
      kap.textContent = "";
      dosyalar.slice(0, EN_FAZLA).forEach((d) => kap.append(kart(d)));
      bolum.hidden = dosyalar.length === 0;
    } catch {
      bolum.hidden = true;
    }
  }

  goster();
  window.addEventListener("sayfa-yuklendi", goster);
})();
