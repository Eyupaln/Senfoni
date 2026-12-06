"""MüzikApp - Flask web uygulaması.

Çalıştırmak için:  python app.py
Aynı Wi-Fi'deki telefondan, terminalde yazan adresi açın.
"""

import os
import secrets
import shutil
import socket
import sys
from datetime import timedelta
from pathlib import Path

from dotenv import load_dotenv
from flask import Flask, abort, jsonify, redirect, render_template, request, send_from_directory, session, url_for

import indirici
import youtube
from google_giris import ayarli_mi, gecerli_token, giris

# Paketlenmiş exe'de kaynaklar (templates/static) geçici _MEIPASS klasöründe olur.
KOK = Path(getattr(sys, "_MEIPASS", Path(__file__).parent))


def _veri_klasoru():
    """Ayarların (.env) tutulacağı klasör.

    Geliştirirken proje klasörü; exe olarak çalışırken önce exe'nin yanı,
    orası yazılamıyorsa %APPDATA%\\MuzikApp kullanılır.
    """
    if not getattr(sys, "frozen", False):
        return Path(__file__).parent

    yan = Path(sys.executable).parent
    appdata = Path(os.getenv("APPDATA", str(Path.home()))) / "MuzikApp"

    # Var olan .env'yi önce exe yanında, sonra AppData'da ara
    for aday in (yan, appdata):
        if (aday / ".env").exists():
            return aday

    # Hiçbiri yoksa ayarları AppData'da tut: exe tek dosya olarak taşınabilir,
    # masaüstünde .env gibi dosyalar bırakmaz.
    for aday in (appdata, yan):
        try:
            aday.mkdir(parents=True, exist_ok=True)
            deneme = aday / ".yazma-testi"
            deneme.write_text("", encoding="utf-8")
            deneme.unlink()
            return aday
        except OSError:
            continue
    return appdata


VERI_KLASORU = _veri_klasoru()
ENV_DOSYASI = VERI_KLASORU / ".env"

_ENV_ORNEK = """# MüzikApp ayarları
# YouTube Data API anahtarı (arama ve herkese açık playlistler için)
YOUTUBE_API_KEY=
# Google ile giriş (opsiyonel)
GOOGLE_CLIENT_ID=
GOOGLE_CLIENT_SECRET=
# Boş bırakılabilir; uygulama ilk çalıştırmada kendisi üretir
FLASK_SECRET_KEY=
"""

if getattr(sys, "frozen", False):
    gomulu = KOK / ".env"
    if not ENV_DOSYASI.exists():
        try:
            # Tek dosya exe'nin içine gömülü .env varsa onu kullan (anahtarlar hazır gelsin)
            if gomulu.exists():
                shutil.copyfile(gomulu, ENV_DOSYASI)
            else:
                ENV_DOSYASI.write_text(_ENV_ORNEK, encoding="utf-8")
        except OSError:
            pass
    load_dotenv(ENV_DOSYASI)
    # Daha önce boş .env oluşmuşsa gömülü .env içindeki dolu anahtarları yedek olarak yükle
    if gomulu.exists() and not os.getenv("YOUTUBE_API_KEY"):
        from dotenv import dotenv_values

        for anahtar, deger in dotenv_values(gomulu).items():
            if deger and not os.getenv(anahtar):
                os.environ[anahtar] = deger
else:
    load_dotenv(ENV_DOSYASI)


def gizli_anahtar():
    """Oturum çerezlerini imzalamak için gizli anahtar. Yoksa bir kere üretip .env'e yazar."""
    anahtar = os.getenv("FLASK_SECRET_KEY")
    if not anahtar:
        anahtar = secrets.token_hex(32)
        try:
            with open(ENV_DOSYASI, "a", encoding="utf-8") as f:
                f.write(f"\nFLASK_SECRET_KEY={anahtar}\n")
        except OSError:
            pass  # Yazamazsak da bu oturum için anahtar geçerli
    return anahtar


app = Flask(
    __name__,
    template_folder=str(KOK / "templates"),
    static_folder=str(KOK / "static"),
)
app.secret_key = gizli_anahtar()
app.permanent_session_lifetime = timedelta(days=30)
# HTML şablonları değişince sunucuyu yeniden başlatmadan yeni hali kullanılsın
app.config["TEMPLATES_AUTO_RELOAD"] = True
app.register_blueprint(giris)


@app.context_processor
def sablon_degiskenleri():
    """Her sayfada kullanılabilecek değişkenler (üst bardaki giriş butonu için)."""
    return {"girisli": "token" in session, "giris_ayarli": ayarli_mi()}


@app.route("/favicon.ico")
def favicon():
    # Bazı tarayıcılar ikonu her zaman bu adreste arar
    return redirect(url_for("static", filename="ikon.svg"))


@app.route("/")
def anasayfa():
    return render_template("index.html")


@app.route("/playlistlerim")
def playlistlerim():
    token = gecerli_token()
    if not token:
        return redirect(url_for("giris.giris_yap"))
    try:
        listeler = youtube.benim_playlistlerim(token)
    except youtube.YouTubeHatasi as hata:
        return render_template("playlistlerim.html", listeler=[], hata=str(hata)), 502
    return render_template("playlistlerim.html", listeler=listeler)


@app.route("/playlist")
def playlist():
    girdi = request.args.get("url", "")
    playlist_id = youtube.playlist_id_bul(girdi)
    if not playlist_id:
        return render_template("index.html", hata="Geçerli bir playlist linki bulunamadı."), 400
    token = gecerli_token()
    try:
        bilgi, sarkilar = youtube.playlist_tamami(playlist_id, token)
    except youtube.YouTubeHatasi as hata:
        return render_template("index.html", hata=str(hata)), 502
    if not bilgi["kapak"] and sarkilar:
        bilgi = {**bilgi, "kapak": sarkilar[0]["kapak"]}  # Önbellekteki kaydı değiştirmemek için kopya
    return render_template("playlist.html", bilgi=bilgi, sarkilar=sarkilar)


@app.route("/ara")
def ara():
    sorgu = request.args.get("q", "").strip()
    sadece_cc = request.args.get("cc") == "1"
    sayfa = request.args.get("sayfa", "").strip() or None
    if not sorgu:
        return render_template("ara.html", sorgu="", sarkilar=[], sadece_cc=sadece_cc)
    try:
        sonuc = youtube.ara(sorgu, sadece_cc, sayfa)
    except youtube.YouTubeHatasi as hata:
        return render_template("ara.html", sorgu=sorgu, sarkilar=[], sadece_cc=sadece_cc, hata=str(hata)), 502
    return render_template(
        "ara.html",
        sorgu=sorgu,
        sarkilar=sonuc["sarkilar"],
        sadece_cc=sadece_cc,
        sonraki_sayfa=sonuc["sonraki_sayfa"],
        onceki_sayfa=sonuc["onceki_sayfa"],
    )


@app.route("/begenilenler")
def begenilenler():
    return render_template("begenilenler.html")


@app.route("/son-dinlenenler")
def son_dinlenenler():
    return render_template("son_dinlenenler.html")


@app.route("/indir", methods=["POST"])
def indir():
    """Şarkı satırındaki 'İndir' butonu: videoyu indirme kuyruğuna ekler."""
    veri = request.get_json(silent=True) or request.form
    try:
        is_ = indirici.ekle(veri.get("id", ""), veri.get("baslik", ""), veri.get("kanal", ""))
    except indirici.IndirmeHatasi as hata:
        return jsonify({"hata": str(hata)}), 400
    return jsonify({"is": is_})


@app.route("/indir/toplu", methods=["POST"])
def indir_toplu():
    """Birden çok şarkıyı tek istekte kuyruğa ekler (Tümünü indir / Seçilenleri indir)."""
    veri = request.get_json(silent=True) or {}
    sarkilar = veri.get("sarkilar")
    if not isinstance(sarkilar, list) or not sarkilar:
        return jsonify({"hata": "İndirilecek şarkı seçilmedi."}), 400
    isler = []
    hatalar = []
    for sarki in sarkilar[:500]:  # tek istekte makul bir sınır
        if not isinstance(sarki, dict):
            continue
        try:
            isler.append(
                indirici.ekle(sarki.get("id", ""), sarki.get("baslik", ""), sarki.get("kanal", ""))
            )
        except indirici.IndirmeHatasi as hata:
            hatalar.append(str(hata))
    if not isler and hatalar:
        return jsonify({"hata": hatalar[0]}), 400
    return jsonify({"isler": isler, "hatalar": hatalar})


@app.route("/indirme-durum")
def indirme_durum():
    """Sayfa buradan kuyruğun anlık durumunu okur."""
    return jsonify({
        "isler": indirici.isler(),
        "indirilen": indirici.indirilen_idler(),
        "kuyruk_durdu": indirici.kuyruk_durdu(),
    })


@app.route("/indirmeler")
def indirmeler():
    return render_template("indirmeler.html", klasor=str(indirici.KLASOR))


@app.route("/indirmeler/dosyalar")
def indirmeler_dosyalar():
    return jsonify({"dosyalar": indirici.dosyalar(), "klasor": str(indirici.KLASOR)})


@app.route("/indirmeler/dosya/<path:ad>")
def indirmeler_dosya(ad):
    """Dosyayı tarayıcıya gönderir; telefon da bu bağlantıdan indirebilir."""
    try:
        return send_from_directory(str(indirici.KLASOR), ad, as_attachment=True)
    except FileNotFoundError:
        abort(404)


YEREL_SES_UZANTILARI = {".mp3", ".m4a", ".aac", ".opus", ".ogg", ".webm", ".wav", ".flac"}


@app.route("/yerel-medya/<path:ad>")
def yerel_medya(ad):
    """Klasördeki ses dosyasını oynatıcıda çalınacak şekilde (indirme olarak değil) sunar."""
    if Path(ad).suffix.lower() not in YEREL_SES_UZANTILARI:
        abort(404)
    try:
        return send_from_directory(str(indirici.KLASOR), ad, conditional=True)
    except FileNotFoundError:
        abort(404)


@app.route("/indirmeler/ac", methods=["POST"])
def indirmeler_ac():
    try:
        indirici.klasor_ac()
    except (indirici.IndirmeHatasi, OSError) as hata:
        return jsonify({"hata": str(hata)}), 500
    return jsonify({"tamam": True})


@app.route("/indirmeler/temizle", methods=["POST"])
def indirmeler_temizle():
    indirici.temizle()
    return jsonify({"tamam": True})


@app.route("/indir/duraklat", methods=["POST"])
def indir_duraklat():
    veri = request.get_json(silent=True) or {}
    video_id = (veri.get("id") or "").strip() or None
    degisen = indirici.duraklat(video_id)
    return jsonify({"tamam": True, "degisen": degisen})


@app.route("/indir/devam", methods=["POST"])
def indir_devam():
    veri = request.get_json(silent=True) or {}
    video_id = (veri.get("id") or "").strip() or None
    degisen = indirici.devam_et(video_id)
    return jsonify({"tamam": True, "degisen": degisen})


@app.route("/indir/kuyruk/duraklat", methods=["POST"])
def indir_kuyruk_duraklat():
    indirici.kuyruk_duraklat()
    return jsonify({"tamam": True, "kuyruk_durdu": True})


@app.route("/indir/kuyruk/devam", methods=["POST"])
def indir_kuyruk_devam():
    indirici.kuyruk_devam()
    return jsonify({"tamam": True, "kuyruk_durdu": False})


@app.route("/indir/iptal", methods=["POST"])
def indir_iptal():
    veri = request.get_json(silent=True) or {}
    video_id = (veri.get("id") or "").strip() or None
    degisen = indirici.iptal(video_id)
    return jsonify({"tamam": True, "degisen": degisen})


def yerel_ip():
    """Telefonun bağlanacağı bilgisayar adresini bulur."""
    s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    try:
        s.connect(("8.8.8.8", 80))  # Paket gönderilmez, sadece hangi ağ kartının kullanılacağı öğrenilir
        return s.getsockname()[0]
    except OSError:
        return "127.0.0.1"
    finally:
        s.close()


if __name__ == "__main__":
    PORT = 5000
    print("\n  MüzikApp çalışıyor!")
    print(f"  Bilgisayardan : http://127.0.0.1:{PORT}")
    print(f"  Telefondan    : http://{yerel_ip()}:{PORT}  (aynı Wi-Fi'de olmalı)\n")
    app.run(host="0.0.0.0", port=PORT, debug=False)
