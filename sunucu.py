"""İnternetteki sunucu (Render) için giriş noktası.

Başlatma komutu:  gunicorn sunucu:app

app.py'yi olduğu gibi kullanır. Buradaki tek fark, Render'ın HTTPS vekil
sunucusu (proxy) arkasında doğru adresleri üretmek. İndirme özelliği açıktır:
indirilen dosyalar sunucunun geçici diskine kaydedilir, sonra /indirmeler
sayfasından telefona/bilgisayara indirilebilir.
"""

import os
import tempfile
import threading
from pathlib import Path

from werkzeug.middleware.proxy_fix import ProxyFix

# Sunucuda kalıcı disk yok; indirilenler geçici klasöre yazılsın.
# (Render'da /tmp; sunucu yeniden başlayınca dosyalar silinir.)
os.environ.setdefault("INDIRME_KLASORU", str(Path(tempfile.gettempdir()) / "MuzikApp"))

from app import app  # noqa: E402  (ortam değişkeni app'ten önce ayarlanmalı)
import indirici  # noqa: E402

# Render, isteği HTTPS ile alıp bize HTTP olarak iletiyor.
# ProxyFix, Flask'ın gerçek adresi (https://...onrender.com) görmesini sağlar;
# bu olmadan Google girişi "redirect_uri_mismatch" hatası verir.
app.wsgi_app = ProxyFix(app.wsgi_app, x_for=1, x_proto=1, x_host=1)
app.config["SESSION_COOKIE_SECURE"] = True  # Oturum çerezi sadece HTTPS'te gönderilsin
app.config["TEMPLATES_AUTO_RELOAD"] = False  # Sunucuda şablonlar değişmez

# Yayındaki sürümü uzaktan kontrol etmek için (dağıtımın gerçekten güncellendiğini anlarız)
SURUM = "2026-12-06-indirme-5"


@app.route("/surum")
def surum():
    return {"surum": SURUM, "pid": os.getpid()}


@app.after_request
def pid_basligi(cevap):
    cevap.headers["X-Pid"] = str(os.getpid())
    return cevap


@app.route("/tani/yt")
def tani_yt():
    """Geçici teşhis: YouTube istemcilerini tek tek dener (dosya indirmez)."""
    import yt_dlp

    denemeler = [
        ("varsayilan", None),
        ("tv", ["tv"]),
        ("android_vr", ["android_vr"]),
        ("web_embedded", ["web_embedded"]),
        ("ios", ["ios"]),
    ]
    sonuc = {"surum": yt_dlp.version.__version__}
    for ad, istemciler in denemeler:
        secenekler = {"quiet": True, "no_warnings": True, "skip_download": True, "socket_timeout": 15}
        if istemciler:
            secenekler["extractor_args"] = {"youtube": {"player_client": istemciler}}
        try:
            with yt_dlp.YoutubeDL(secenekler) as ydl:
                bilgi = ydl.extract_info("https://www.youtube.com/watch?v=jNQXAC9IVRw", download=False)
            sonuc[ad] = "OK: " + (bilgi.get("title") or "")
        except Exception as hata:  # noqa: BLE001 - teşhis için hepsi yakalanır
            sonuc[ad] = "HATA: " + str(hata)[:260]
    return sonuc


@app.route("/tani")
def tani():
    isci = indirici._isci
    return {
        "pid": os.getpid(),
        "surum": SURUM,
        "isci_var": isci is not None,
        "isci_canli": isci.is_alive() if isci else None,
        "isci_pid": indirici._isci_pid,
        "threadler": [t.name for t in threading.enumerate()],
        "kuyruk": indirici._kuyruk.qsize(),
        "isler": indirici.isler(),
    }
