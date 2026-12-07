(function () {
  const T = window.__TAURI__;
  const invoke = T.core.invoke;
  const baslikEl = document.getElementById('baslik');
  const metinEl = document.getElementById('metin');
  const ikOynat = document.getElementById('ikon-oynat');
  const ikDuraklat = document.getElementById('ikon-duraklat');

  function marquee() {
    baslikEl.classList.remove('kay');
    baslikEl.style.removeProperty('--mesafe');
    const tasan = baslikEl.scrollWidth - metinEl.clientWidth;
    if (tasan > 0) {
      // Metin + 40px boşluk kadar kaydır, sonra başa dön.
      const mesafe = baslikEl.scrollWidth + 40;
      baslikEl.textContent = baslikEl.dataset.tam + '  ' + baslikEl.dataset.tam;
      baslikEl.classList.add('kay');
      const tek = (baslikEl.scrollWidth / 2);
      baslikEl.style.setProperty('--mesafe', '-' + tek + 'px');
      baslikEl.style.setProperty('--sure', Math.max(6, tek / 40) + 's');
    }
  }

  function uygula(d) {
    const baslik = (d && d.baslik) || 'Senfoni';
    const caliyor = !!(d && d.caliyor);
    // SVG öğelerinde .hidden özelliği yok (yalnız HTML öğelerinde); öznitelik üzerinden değiştir
    ikOynat.toggleAttribute('hidden', caliyor);
    ikDuraklat.toggleAttribute('hidden', !caliyor);
    if (baslikEl.dataset.tam !== baslik) {
      baslikEl.dataset.tam = baslik;
      baslikEl.textContent = baslik;
      baslikEl.title = baslik;
      marquee();
    }
  }

  function komut(k) { invoke('mini_komut', { komut: k }); }
  document.getElementById('onceki').onclick = () => komut('onceki');
  document.getElementById('oynat').onclick = () => komut('oynat-duraklat');
  document.getElementById('sonraki').onclick = () => komut('sonraki');
  document.getElementById('kapat').onclick = () => T.window.getCurrentWindow().close();

  T.event.listen('mini-durum', (e) => uygula(e.payload));
  invoke('mini_durum_al').then(uygula).catch(() => uygula(null));
})();
