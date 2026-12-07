// "Telefondaki müzikler" (yalnız Android): cihazın kendi hafızasındaki ses dosyalarını listeler ve çalar.
// Tarama Kotlin tarafında MediaStore ile yapılır (yerel_muzikleri_tara); ilk kullanımda ses erişim izni istenir.
// Şarkılar indirilmiş dosyalarla aynı yerel çalma yolunu kullanır: yerel + yol (mutlak dosya yolu) alanları.
// oynatici.js'teki kuyruguKur, sarkiListesiHTML, esc, hataMetni küresel işlevleri kullanılır.
(() => {
  const SAYFA_ADIM = 1000; // Tek seferde çizilen en fazla satır; gerisi "Daha fazla göster" ile gelir
  let tumu = null;         // Tarama sonucu (oturum boyunca önbellekte)
  let sorgu = "";
  let gosterilen = SAYFA_ADIM;
  let taraniyor = false;

  const trKucuk = (m) => String(m || "").toLocaleLowerCase("tr");

  function sureMetni(ms) {
    const sn = Math.max(0, Math.round((Number(ms) || 0) / 1000));
    const s = sn % 60;
    const d = Math.floor(sn / 60) % 60;
    const sa = Math.floor(sn / 3600);
    const iki = (n) => String(n).padStart(2, "0");
    return sa ? `${sa}:${iki(d)}:${iki(s)}` : `${d}:${iki(s)}`;
  }

  // MediaStore kaydı -> oynatıcının şarkı nesnesi
  function sarkiYap(m) {
    return {
      id: `yerel:telefon:${m.id}`,
      yerel: `telefon:${m.id}`, // oynatıcıda "yerel mod" işareti; dosya yolu yol alanından gelir
      yol: m.yol,
      baslik: m.baslik || "Adsız",
      kanal: m.sanatci || "Bilinmeyen sanatçı",
      album: m.album || "",
      kapak: "ikon.svg", // Kapak okunmuyor: varsayılan görsel
      sure: sureMetni(m.sure_ms),
    };
  }

  function suzulmus() {
    if (!tumu) return [];
    const q = trKucuk(sorgu).trim();
    if (!q) return tumu;
    return tumu.filter((s) => trKucuk(`${s.baslik} ${s.kanal} ${s.album}`).includes(q));
  }

  const kok = () => document.getElementById("telefon-sayfa");
  const durumKutusu = () => document.getElementById("telefon-durum");

  function durumYaz(metin, hata) {
    const k = durumKutusu();
    if (!k) return;
    k.textContent = metin || "";
    k.hidden = !metin;
    k.classList.toggle("hata-kutusu", !!hata);
  }

  function listeyiCiz() {
    const kap = document.getElementById("telefon-liste");
    if (!kap) return;
    const liste = suzulmus();
    const butonlar = document.getElementById("telefon-butonlar");
    if (butonlar) butonlar.hidden = !liste.length;
    if (!liste.length) {
      kap.innerHTML = `<p class="bos">${tumu && tumu.length ? "Aramaya uyan şarkı yok." : "Telefonda müzik bulunamadı."}</p>`;
      return;
    }
    const gorunen = liste.slice(0, gosterilen);
    kap.innerHTML =
      sarkiListesiHTML(gorunen, { baslik: sorgu ? "Sonuçlar" : "Şarkılar" }) +
      (liste.length > gorunen.length
        ? `<button type="button" class="arac-buton telefon-daha" data-telefon-daha>Daha fazla göster (${liste.length - gorunen.length})</button>`
        : "");
    const bolum = kap.querySelector(".sarki-bolum");
    if (bolum && typeof aracDurumGuncelle === "function") aracDurumGuncelle(bolum);
    if (typeof butonlariGuncelle === "function") butonlariGuncelle();
  }

  async function tara() {
    if (taraniyor) return;
    taraniyor = true;
    const yenile = document.getElementById("telefon-yenile");
    if (yenile) yenile.disabled = true;
    durumYaz("Müzikler taranıyor…");
    try {
      const v = await window.__TAURI__.core.invoke("yerel_muzikleri_tara");
      tumu = ((v && v.sarkilar) || []).map(sarkiYap);
      // Senfoni ile indirilenler uygulamanın kendi klasöründedir (MediaStore'da yok): onları da ekle
      try {
        const d = await window.__TAURI__.core.invoke("indirmeler_dosyalar");
        const var_ = new Set(tumu.map((x) => x.baslik));
        ((d && d.dosyalar) || []).forEach((f) => {
          const ad = String(f.ad || "");
          const baslik = ad.replace(/\.[a-z0-9]{1,5}$/i, "");
          if (!ad || var_.has(baslik)) return;
          tumu.push({
            id: `yerel:${ad}`, yerel: ad, baslik, kanal: "İndirilen dosya",
            album: "", kapak: "ikon.svg", sure: "",
          });
        });
      } catch (_) { /* indirilenler okunamazsa yalnız telefon müzikleri gösterilir */ }
      tumu.sort((a, b) => a.baslik.localeCompare(b.baslik, "tr"));
      durumYaz("");
    } catch (h) {
      tumu = null;
      durumYaz(hataMetni(h), true);
    } finally {
      taraniyor = false;
      const y = document.getElementById("telefon-yenile");
      if (y) y.disabled = false;
    }
    if (kok() && tumu) {
      const ozet = document.getElementById("telefon-ozet");
      if (ozet) ozet.textContent = `${tumu.length} şarkı bulundu`;
      listeyiCiz();
    }
  }

  window.SenfoniTelefon = {
    sayfa() {
      return {
        baslik: "Telefondaki müzikler",
        html: `
<section id="telefon-sayfa" class="telefon-sayfa">
  <div class="indirmeler-ust">
    <div>
      <h1>Telefondaki müzikler</h1>
      <p class="alt-bilgi" id="telefon-ozet">Telefonunun hafızasındaki ses dosyaları</p>
    </div>
    <div class="indirmeler-arac">
      <button type="button" class="arac-buton" id="telefon-yenile" data-telefon-yenile>Yeniden tara</button>
      <button type="button" class="arac-buton" data-telefon-tani>Bildirim tanısı</button>
    </div>
  </div>
  <input type="search" id="telefon-ara" class="telefon-ara" placeholder="Telefondaki müziklerde ara..." aria-label="Telefondaki müziklerde ara" autocomplete="off" value="${esc(sorgu)}">
  <div id="telefon-butonlar" class="playlist-butonlar" hidden>
    <button type="button" class="tumunu-cal" data-telefon-cal>Tümünü çal</button>
    <button type="button" class="arac-buton" data-telefon-karistir>Karıştır</button>
  </div>
  <p id="telefon-durum" class="ipucu" role="status" hidden></p>
  <div id="telefon-liste"></div>
</section>`,
      };
    },
  };

  // Sayfa açılınca: önbellek varsa hemen çiz, yoksa tara (izin ilk seferde burada istenir)
  window.addEventListener("sayfa-yuklendi", () => {
    if (!kok()) return;
    gosterilen = SAYFA_ADIM;
    if (tumu) {
      const ozet = document.getElementById("telefon-ozet");
      if (ozet) ozet.textContent = `${tumu.length} şarkı bulundu`;
      listeyiCiz();
    } else {
      tara();
    }
  });

  document.addEventListener("input", (e) => {
    if (e.target.id !== "telefon-ara") return;
    sorgu = e.target.value;
    gosterilen = SAYFA_ADIM;
    listeyiCiz();
  });

  document.addEventListener("click", (e) => {
    if (!kok()) return;
    if (e.target.closest("[data-telefon-tani]")) {
      window.__TAURI__.core.invoke("plugin:medya-android|medya_tani")
        .then((t) => durumYaz("Tanı: " + JSON.stringify(t)))
        .catch((h) => durumYaz("Tanı alınamadı: " + hataMetni(h), true));
    } else if (e.target.closest("[data-telefon-yenile]")) {
      tara();
    } else if (e.target.closest("[data-telefon-daha]")) {
      gosterilen += SAYFA_ADIM;
      listeyiCiz();
    } else if (e.target.closest("[data-telefon-cal]") || e.target.closest("[data-telefon-karistir]")) {
      const liste = suzulmus();
      if (!liste.length) return;
      const karistir = !!e.target.closest("[data-telefon-karistir]");
      dogrudanTiklandi = true;
      // Karıştır: listeyi rastgele sıralayıp baştan çal (oynatıcının karıştır düğmesi ayrıca çalışır)
      kuyruguKur(karistir ? karisikSirala(liste) : liste, karistir || !karistirAcik ? 0 : Math.floor(Math.random() * liste.length));
    }
  });
})();
