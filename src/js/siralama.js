// Sürükle-bırak sıralama (listeler ve "Sıradaki" paneli ortak kullanır).
// HTML5 sürükle-bırak yerine işaretçi (pointer) olayları kullanılır: Tauri'nin dosya bırakma
// yakalaması Windows'ta sayfa içi HTML5 sürüklemeyi bozabiliyor.
//
//   suruklenebilir(kap, { oge, tutamac, bitti })
//     kap     : öğelerin doğrudan çocuğu olduğu kap (ol / div)
//     oge     : sıralanan öğe seçicisi
//     tutamac : öğenin içindeki tutma yeri seçicisi (yalnız buradan sürüklenir)
//     bitti   : (eskiIndex, yeniIndex) => void  — sıra değiştiyse bir kez çağrılır
// Klavye: tutamaçta Alt+↑ / Alt+↓ öğeyi bir adım taşır.
function suruklenebilir(kap, { oge, tutamac, bitti }) {
  const ogeler = () => [...kap.children].filter((c) => c.matches(oge));
  let durum = null;
  let kaydirma = 0;

  function konumla() {
    const d = durum;
    if (!d) return;
    // Öğenin yerleşim üstü (kaydırma hariç) ve imlecin altında kalması için gereken kayma
    for (let tur = 0; tur < 6; tur++) {
      const r = d.el.getBoundingClientRect();
      const yerlesimUst = r.top - d.kayma;
      d.kayma = d.y - d.tutus - yerlesimUst;
      d.el.style.transform = `translateY(${d.kayma}px)`;
      const merkez = yerlesimUst + d.kayma + r.height / 2;
      const onceki = d.el.previousElementSibling;
      const sonraki = d.el.nextElementSibling;
      const orta = (x) => {
        const b = x.getBoundingClientRect();
        return b.top + b.height / 2;
      };
      if (onceki && onceki.matches(oge) && merkez < orta(onceki)) {
        kap.insertBefore(d.el, onceki);
      } else if (sonraki && sonraki.matches(oge) && merkez > orta(sonraki)) {
        kap.insertBefore(d.el, sonraki.nextElementSibling);
      } else {
        break;
      }
    }
  }

  function kaydirmaDongusu() {
    if (!durum) return;
    const kenar = 90;
    const y = durum.y;
    const hiz = y < kenar ? -Math.ceil((kenar - y) / 6) : y > innerHeight - kenar - 90 ? Math.ceil((y - (innerHeight - kenar - 90)) / 6) : 0;
    if (hiz) {
      window.scrollBy(0, hiz);
      konumla();
    }
    kaydirma = requestAnimationFrame(kaydirmaDongusu);
  }

  function bitir(iptal) {
    const d = durum;
    if (!d) return;
    durum = null;
    cancelAnimationFrame(kaydirma);
    window.removeEventListener("pointermove", tasi);
    window.removeEventListener("pointerup", birak);
    window.removeEventListener("pointercancel", iptalEt);
    d.el.style.transform = "";
    d.el.classList.remove("suruklenen");
    kap.classList.remove("suruklenirken");
    document.body.classList.remove("suruklenirken-sayfa");
    if (d.basladi) {
      // Bırakınca gelen tıklama şarkıyı çalmasın
      const engel = (e) => { e.stopPropagation(); e.preventDefault(); };
      window.addEventListener("click", engel, { capture: true, once: true });
      setTimeout(() => window.removeEventListener("click", engel, true), 0);
    }
    if (iptal) {
      // Eski yerine koy
      const ref = ogeler().filter((x) => x !== d.el)[d.eski] || null;
      kap.insertBefore(d.el, ref);
      return;
    }
    const yeni = ogeler().indexOf(d.el);
    if (d.basladi && yeni !== d.eski && yeni >= 0) bitti(d.eski, yeni);
  }

  function tasi(e) {
    const d = durum;
    if (!d) return;
    d.y = e.clientY;
    if (!d.basladi) {
      if (Math.abs(e.clientY - d.baslangicY) < 4) return;
      d.basladi = true;
      d.el.classList.add("suruklenen");
      kap.classList.add("suruklenirken");
      document.body.classList.add("suruklenirken-sayfa");
      kaydirma = requestAnimationFrame(kaydirmaDongusu);
    }
    konumla();
  }
  const birak = () => bitir(false);
  const iptalEt = () => bitir(true);

  kap.addEventListener("pointerdown", (e) => {
    if (e.button !== 0 || durum) return;
    const t = e.target.closest(tutamac);
    if (!t) return;
    const el = t.closest(oge);
    if (!el || el.parentElement !== kap) return;
    e.preventDefault();
    const r = el.getBoundingClientRect();
    durum = { el, eski: ogeler().indexOf(el), y: e.clientY, baslangicY: e.clientY, tutus: e.clientY - r.top, kayma: 0, basladi: false };
    window.addEventListener("pointermove", tasi);
    window.addEventListener("pointerup", birak);
    window.addEventListener("pointercancel", iptalEt);
  });

  kap.addEventListener("keydown", (e) => {
    if (!e.altKey || (e.key !== "ArrowUp" && e.key !== "ArrowDown")) return;
    const t = e.target.closest(tutamac);
    const el = t && t.closest(oge);
    if (!el || el.parentElement !== kap) return;
    e.preventDefault();
    const eski = ogeler().indexOf(el);
    const yeni = e.key === "ArrowUp" ? eski - 1 : eski + 1;
    const dizi = ogeler();
    if (yeni < 0 || yeni >= dizi.length) return;
    if (e.key === "ArrowUp") kap.insertBefore(el, dizi[yeni]);
    else kap.insertBefore(el, dizi[yeni].nextElementSibling);
    t.focus();
    bitti(eski, yeni);
  });
}
