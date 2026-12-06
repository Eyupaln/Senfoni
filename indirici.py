"""yt-dlp ile arka plan indirme kuyruğu.

Web sayfasındaki "İndir" butonu bir videoyu kuyruğa ekler. Tek bir arka plan
işçisi (thread) şarkıları sırayla indirir ve cihazın diskine kaydeder.
Sayfa, /indirme-durum adresinden ilerlemeyi okuyup butonları canlı günceller.

Klasör varsayılan olarak kullanıcının Müzik klasörüdür:
    Windows : C:\\Users\\<ad>\\Music\\MuzikApp
Değiştirmek için .env dosyasına INDIRME_KLASORU=... satırını ekleyin.
"""

import os
import queue
import re
import shutil
import subprocess
import sys
import threading
import time
from pathlib import Path

try:
    import yt_dlp
except ImportError:  # yt-dlp kurulu değilse uygulama yine de açılsın
    yt_dlp = None


class IndirmeHatasi(Exception):
    """İndirme kuyruğuyla ilgili, kullanıcıya gösterilebilir hata."""


def _klasor_bul():
    ozel = os.getenv("INDIRME_KLASORU")
    return Path(ozel).expanduser() if ozel else Path.home() / "Music" / "MuzikApp"


def _ffmpeg_bul():
    """Önce exe ile gelen ffmpeg'i, sonra sistemde kurulu olanı arar."""
    adaylar = []
    if getattr(sys, "frozen", False):
        adaylar.append(Path(sys.executable).parent / "ffmpeg.exe")
        meipass = getattr(sys, "_MEIPASS", None)
        if meipass:
            adaylar.append(Path(meipass) / "ffmpeg.exe")
    sistem = shutil.which("ffmpeg")
    if sistem:
        adaylar.append(Path(sistem))
    for aday in adaylar:
        try:
            if aday and aday.exists():
                return str(aday)
        except OSError:
            continue
    return None


KLASOR = _klasor_bul()
FFMPEG = _ffmpeg_bul()

_kilit = threading.Lock()
_kuyruk = queue.Queue()
_isler = {}  # video_id -> iş sözlüğü
_isci = None
_isci_pid = None  # işçi thread'inin başlatıldığı süreç


class _Sessiz:
    """yt-dlp'nin konsola yazmasını engeller; hataları kendimiz gösteriyoruz."""

    def debug(self, mesaj):
        pass

    def info(self, mesaj):
        pass

    def warning(self, mesaj):
        pass

    def error(self, mesaj):
        pass


def _insan_hiz(byte_sn):
    if not byte_sn:
        return None
    hiz = float(byte_sn)
    birimler = ["B/s", "KB/s", "MB/s", "GB/s"]
    i = 0
    while hiz >= 1024 and i < len(birimler) - 1:
        hiz /= 1024
        i += 1
    return f"{hiz:.0f} {birimler[i]}" if i == 0 else f"{hiz:.1f} {birimler[i]}"


def _ilerleme(veri, video_id):
    """yt-dlp'nin ilerleme kancası; iş sözlüğünü güncel tutar."""
    if veri.get("status") != "downloading":
        return
    toplam = veri.get("total_bytes") or veri.get("total_bytes_estimate") or 0
    inen = veri.get("downloaded_bytes") or 0
    yuzde = int(inen * 100 / toplam) if toplam else 0
    with _kilit:
        is_ = _isler.get(video_id)
        if not is_ or is_["durum"] != "indiriliyor":
            return
        # Ses ve video ayrı indirilirse yüzde geri sıçramasın
        is_["yuzde"] = max(is_.get("yuzde") or 0, min(yuzde, 99))
        is_["hiz"] = _insan_hiz(veri.get("speed"))
        is_["kalan"] = veri.get("eta")
        if toplam:
            is_["boyut"] = toplam


def _dosya_bul(video_id):
    """Klasörde bu videoya ait indirilmiş dosyayı arar (adında [video_id] geçer)."""
    if not KLASOR.exists():
        return None
    isaret = f"[{video_id}]"
    adaylar = [
        p
        for p in KLASOR.iterdir()
        if p.is_file() and isaret in p.name and p.suffix.lower() not in {".part", ".ytdl", ".temp"}
    ]
    if not adaylar:
        return None
    return max(adaylar, key=lambda p: p.stat().st_mtime)


def _klasor_hazir():
    try:
        KLASOR.mkdir(parents=True, exist_ok=True)
    except OSError as hata:
        raise IndirmeHatasi(f"İndirme klasörü oluşturulamadı: {KLASOR} ({hata})")


def _indir(video_id):
    if yt_dlp is None:
        raise IndirmeHatasi(
            "yt-dlp kurulu değil. Terminalde şu komutu çalıştırın: "
            ".venv\\Scripts\\python.exe -m pip install yt-dlp"
        )
    _klasor_hazir()
    secenekler = {
        "format": "bestaudio/best",
        "outtmpl": str(KLASOR / f"%(title)s [{video_id}].%(ext)s"),
        "noplaylist": True,
        "quiet": True,
        "no_warnings": True,
        "noprogress": True,
        "no_color": True,
        "windowsfilenames": True,
        "trim_file_name": 120,
        "logger": _Sessiz(),
        "progress_hooks": [lambda veri: _ilerleme(veri, video_id)],
    }
    if FFMPEG:
        secenekler["ffmpeg_location"] = FFMPEG
        secenekler["postprocessors"] = [
            {"key": "FFmpegExtractAudio", "preferredcodec": "mp3", "preferredquality": "192"},
            {"key": "FFmpegMetadata"},
        ]
    else:
        # ffmpeg yoksa dönüştürme yapamayız; en iyi ses dosyasını olduğu gibi sakla
        secenekler["format"] = "bestaudio[ext=m4a]/bestaudio/best"

    with yt_dlp.YoutubeDL(secenekler) as ydl:
        ydl.download([f"https://www.youtube.com/watch?v={video_id}"])


def _hata_metni(hata):
    mesaj = re.sub(r"\x1b\[[0-9;]*m", "", str(hata)).strip()
    for on_ek in ("ERROR: ", "ERROR:"):
        if mesaj.startswith(on_ek):
            mesaj = mesaj[len(on_ek):].strip()
    # İnternetteki sunucularda (Render gibi) YouTube veri merkezi IP'lerini engelliyor
    if "Failed to extract any player response" in mesaj:
        return "YouTube bu sunucudan indirmeye izin vermiyor. Şarkıyı masaüstü uygulamasıyla indirin."
    return mesaj or "İndirme başarısız oldu."


def _isci_calistir():
    while True:
        video_id = _kuyruk.get()
        try:
            with _kilit:
                is_ = _isler.get(video_id)
                if not is_ or is_["durum"] != "bekliyor":
                    continue
                is_["durum"] = "indiriliyor"
                is_["yuzde"] = 0
                is_["hata"] = None
            try:
                _indir(video_id)
                dosya = _dosya_bul(video_id)
                with _kilit:
                    is_["durum"] = "bitti"
                    is_["yuzde"] = 100
                    is_["hiz"] = None
                    is_["kalan"] = None
                    is_["bitti"] = time.time()
                    is_["dosya"] = dosya.name if dosya else None
                    if dosya:
                        is_["boyut"] = dosya.stat().st_size
            except Exception as hata:  # yt-dlp dahil her türlü indirme hatası
                with _kilit:
                    is_["durum"] = "hata"
                    is_["hiz"] = None
                    is_["kalan"] = None
                    is_["hata"] = _hata_metni(hata)
        finally:
            _kuyruk.task_done()


def _isciyi_baslat():
    global _isci, _isci_pid
    pid = os.getpid()
    # Gunicorn gibi sunucularda uygulama ana süreçte yüklenip fork edilebilir.
    # Fork edilen çocukta eski Thread nesnesi "yaşıyor" görünür ama gerçekte
    # çalışmaz; bu yüzden süreç kimliğini de kontrol ediyoruz.
    if _isci is not None and _isci_pid == pid and _isci.is_alive():
        return
    _isci = threading.Thread(target=_isci_calistir, name="muzik-indirici", daemon=True)
    _isci_pid = pid
    _isci.start()


def ekle(video_id, baslik="", kanal=""):
    """Videoyu kuyruğa ekler. Zaten kuyrukta/indirilmişse mevcut durumu döndürür."""
    video_id = (video_id or "").strip()
    if not re.fullmatch(r"[\w-]{6,}", video_id):
        raise IndirmeHatasi("Geçersiz video kimliği.")
    _klasor_hazir()
    with _kilit:
        mevcut = _isler.get(video_id)
        if mevcut and mevcut["durum"] in ("bekliyor", "indiriliyor", "bitti"):
            return dict(mevcut)

        dosya = _dosya_bul(video_id)
        if dosya:
            is_ = {
                "id": video_id,
                "baslik": baslik or video_id,
                "kanal": kanal or "",
                "durum": "bitti",
                "yuzde": 100,
                "hiz": None,
                "kalan": None,
                "dosya": dosya.name,
                "hata": None,
                "boyut": dosya.stat().st_size,
                "eklendi": time.time(),
                "bitti": dosya.stat().st_mtime,
            }
            _isler[video_id] = is_
            return dict(is_)

        is_ = {
            "id": video_id,
            "baslik": baslik or video_id,
            "kanal": kanal or "",
            "durum": "bekliyor",
            "yuzde": 0,
            "hiz": None,
            "kalan": None,
            "dosya": None,
            "hata": None,
            "boyut": None,
            "eklendi": time.time(),
            "bitti": None,
        }
        _isler[video_id] = is_
    # Gunicorn gibi sunucularda işçi thread'i fork'tan sonra başlamamış olabilir;
    # her eklemede gerekirse yeniden başlat (zaten çalışıyorsa hiçbir şey yapmaz).
    _isciyi_baslat()
    _kuyruk.put(video_id)
    return dict(is_)


def isler():
    """Kuyruktaki ve bitmiş işlerin anlık kopyası (eklenme sırasıyla)."""
    with _kilit:
        return [dict(is_) for is_ in _isler.values()]


def temizle():
    """Bitmiş ve hatalı işleri listeden kaldırır (dosyalara dokunmaz)."""
    with _kilit:
        for video_id in [v for v, i in _isler.items() if i["durum"] in ("bitti", "hata")]:
            _isler.pop(video_id, None)


def dosyalar():
    """İndirme klasöründeki gerçek dosyalar (en yeni en başta)."""
    if not KLASOR.exists():
        return []
    liste = []
    for p in KLASOR.iterdir():
        if not p.is_file() or p.suffix.lower() in {".part", ".ytdl", ".temp"}:
            continue
        try:
            bilgi = p.stat()
        except OSError:
            continue
        liste.append({"ad": p.name, "boyut": bilgi.st_size, "tarih": bilgi.st_mtime})
    liste.sort(key=lambda d: d["tarih"], reverse=True)
    return liste


def indirilen_idler():
    """Klasörde dosyası bulunan videoların kimlikleri (uygulama yeniden açılınca butonlar ✓ görünsün)."""
    kimlikler = set()
    if not KLASOR.exists():
        return []
    for p in KLASOR.iterdir():
        if not p.is_file():
            continue
        eslesme = re.search(r"\[([\w-]{6,})\]\.[^.]+$", p.name)
        if eslesme:
            kimlikler.add(eslesme.group(1))
    return sorted(kimlikler)


def klasor_ac():
    """İndirme klasörünü işletim sisteminin dosya yöneticisinde açar."""
    _klasor_hazir()
    if os.name == "nt":
        os.startfile(str(KLASOR))  # noqa: S606 - yerel klasörü açmak için
    elif sys.platform == "darwin":
        subprocess.Popen(["open", str(KLASOR)])
    else:
        subprocess.Popen(["xdg-open", str(KLASOR)])


# İşçi bilerek burada başlatılmıyor: ilk indirme isteğinde (ekle içinde) başlar.
# Gunicorn uygulamayı ana süreçte yükleyip fork ederse, import sırasında başlayan
# thread'in tuttuğu kuyruk kilidi çocuk süreçte kilitli kalıyor ve indirmeler
# sonsuza kadar "bekliyor" görünüyordu.
