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


class _IndirmeIptal(Exception):
    """Kullanıcı indirmeyi iptal ettiğinde yt-dlp'yi durdurmak için iç sinyal."""


class _IndirmeDuraklatildi(Exception):
    """Kullanıcı indirmeyi duraklattığında yt-dlp'yi durdurmak için iç sinyal."""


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
_uyandir = threading.Condition(_kilit)  # işçiye "yeni iş var" sinyali
_isler = {}  # video_id -> iş sözlüğü
_isci = None
_isci_pid = None  # işçi thread'inin başlatıldığı süreç
_kuyruk_acik = threading.Event()  # kapalıyken işçi yeni iş almaz, inen iş yarıda durur
_kuyruk_acik.set()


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
    with _kilit:
        is_ = _isler.get(video_id)
        if not is_:
            raise _IndirmeIptal()
        if is_["durum"] == "iptal":
            raise _IndirmeIptal()
        if is_["durum"] == "duraklatildi" or not _kuyruk_acik.is_set():
            raise _IndirmeDuraklatildi()
        if veri.get("status") != "downloading" or is_["durum"] != "indiriliyor":
            return
        toplam = veri.get("total_bytes") or veri.get("total_bytes_estimate") or 0
        inen = veri.get("downloaded_bytes") or 0
        yuzde = int(inen * 100 / toplam) if toplam else 0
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
    adaylar = []
    for p in KLASOR.iterdir():
        if not p.is_file() or isaret not in p.name or p.suffix.lower() in {".part", ".ytdl", ".temp"}:
            continue
        try:
            bilgi = p.stat()
        except OSError:
            continue
        if bilgi.st_size > 0:  # Boş (yarıda bozulmuş) dosya indirilmiş sayılmaz
            adaylar.append((bilgi.st_mtime, p))
    if not adaylar:
        return None
    return max(adaylar)[1]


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


def _bekleyen_sec():
    """Sıradaki bekleyen işi seçer. Çağrı sırasında kilit tutulmalı."""
    adaylar = [
        (is_.get("eklendi") or 0, video_id)
        for video_id, is_ in _isler.items()
        if is_.get("durum") == "bekliyor"
    ]
    if not adaylar:
        return None
    adaylar.sort()
    return adaylar[0][1]


def _parca_temizle(video_id):
    """İptal edilen indirmeye ait yarım kalmış geçici dosyaları siler."""
    if not KLASOR.exists():
        return
    isaret = f"[{video_id}]"
    for p in KLASOR.iterdir():
        if p.is_file() and isaret in p.name and p.suffix.lower() in {".part", ".ytdl", ".temp"}:
            try:
                p.unlink()
            except OSError:
                pass


def _tek_is(video_id):
    """Bir videoyu indirir ve durumunu günceller."""
    with _kilit:
        is_ = _isler.get(video_id)
        if not is_ or is_["durum"] != "bekliyor":
            return
        is_["durum"] = "indiriliyor"
        is_["hata"] = None
    try:
        _indir(video_id)
        dosya = _dosya_bul(video_id)
        with _kilit:
            is_ = _isler.get(video_id)
            if not is_ or is_["durum"] == "iptal":
                _isler.pop(video_id, None)
                return
            if is_["durum"] == "duraklatildi":
                is_["hiz"] = None
                is_["kalan"] = None
                return
            is_["durum"] = "bitti"
            is_["yuzde"] = 100
            is_["hiz"] = None
            is_["kalan"] = None
            is_["bitti"] = time.time()
            is_["dosya"] = dosya.name if dosya else None
            if dosya:
                is_["boyut"] = dosya.stat().st_size
    except _IndirmeDuraklatildi:
        with _kilit:
            is_ = _isler.get(video_id)
            if is_:
                # Kuyruk durdurulduysa iş sıraya geri döner; kuyruk açılınca kaldığı yerden sürer.
                is_["durum"] = "bekliyor" if is_["durum"] == "indiriliyor" else "duraklatildi"
                is_["hiz"] = None
                is_["kalan"] = None
    except _IndirmeIptal:
        with _kilit:
            _isler.pop(video_id, None)
        _parca_temizle(video_id)
    except Exception as hata:  # yt-dlp dahil her türlü indirme hatası
        with _kilit:
            is_ = _isler.get(video_id)
            if not is_ or is_["durum"] == "iptal":
                _isler.pop(video_id, None)
                _parca_temizle(video_id)
                return
            if is_["durum"] == "duraklatildi":
                is_["hiz"] = None
                is_["kalan"] = None
                return
            if not _kuyruk_acik.is_set():
                is_["durum"] = "bekliyor"
                is_["hiz"] = None
                is_["kalan"] = None
                return
            is_["durum"] = "hata"
            is_["hiz"] = None
            is_["kalan"] = None
            is_["hata"] = _hata_metni(hata)


def _isci_calistir():
    """Kuyruk yerine _isler içindeki "bekliyor" işlerini tarar.

    Böylece işçi thread'i herhangi bir nedenle ölürse yeniden başlatıldığında
    bekleyen işleri kendiliğinden bulur; kuyrukta kaybolan iş kalmaz.
    """
    while True:
        try:
            with _kilit:
                if not _kuyruk_acik.is_set():
                    _uyandir.wait(timeout=30)
                    continue
                video_id = _bekleyen_sec()
                if video_id is None:
                    _uyandir.wait(timeout=30)
                    continue
            _tek_is(video_id)
        except Exception:
            # İşçi asla sessizce ölmesin; kısa bir beklemeden sonra devam et.
            time.sleep(1)


def _isciyi_baslat():
    global _isci, _isci_pid
    pid = os.getpid()
    # Gunicorn gibi sunucularda uygulama ana süreçte yüklenip fork edilebilir.
    # Fork edilen çocukta eski Thread nesnesi "yaşıyor" görünür ama gerçekte
    # çalışmaz; bu yüzden süreç kimliğini de kontrol ediyoruz.
    if _isci is not None and _isci_pid == pid and _isci.is_alive():
        return
    # Ölmüş/eski işçiden yarıda kalan işleri yeniden "bekliyor" yap.
    with _kilit:
        for is_ in _isler.values():
            if is_.get("durum") == "indiriliyor":
                is_["durum"] = "bekliyor"
                is_["yuzde"] = 0
    _isci = threading.Thread(target=_isci_calistir, name="muzik-indirici", daemon=True)
    _isci_pid = pid
    _isci.start()


def ekle(video_id, baslik="", kanal=""):
    """Videoyu kuyruğa ekler. Zaten kuyrukta/indirilmişse mevcut durumu döndürür."""
    video_id = (video_id or "").strip()
    if not re.fullmatch(r"[\w-]{6,}", video_id):
        raise IndirmeHatasi("Geçersiz video kimliği.")
    _klasor_hazir()
    devam_edilecek = None
    with _kilit:
        mevcut = _isler.get(video_id)
        if mevcut and mevcut["durum"] == "bitti":
            dosya = _dosya_bul(video_id)
            if dosya:
                mevcut["dosya"] = dosya.name
                return {**mevcut, "zaten_vardi": True}
            _isler.pop(video_id, None)  # Dosya diskten silinmiş: yeniden indirilebilir
            mevcut = None
        if mevcut and mevcut["durum"] in ("bekliyor", "indiriliyor"):
            return dict(mevcut)
        if mevcut and mevcut["durum"] == "duraklatildi":
            mevcut["durum"] = "bekliyor"
            mevcut["hata"] = None
            devam_edilecek = dict(mevcut)
    if devam_edilecek is not None:
        _isciyi_baslat()
        with _kilit:
            _uyandir.notify_all()
        return devam_edilecek

    with _kilit:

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
            return {**is_, "zaten_vardi": True}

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
    with _kilit:
        _uyandir.notify_all()
    return dict(is_)


def isler():
    """Kuyruktaki ve bitmiş işlerin anlık kopyası (eklenme sırasıyla)."""
    with _kilit:
        liste = [dict(is_) for is_ in _isler.values()]
        bekleyen = any(is_.get("durum") in ("bekliyor", "indiriliyor") for is_ in _isler.values())
    # İşçi herhangi bir nedenle ölmüşse ve bekleyen iş varsa yeniden başlat.
    if bekleyen and (_isci is None or _isci_pid != os.getpid() or not _isci.is_alive()):
        try:
            _isciyi_baslat()
        except Exception:
            pass
    return liste


def temizle():
    """Bitmiş ve hatalı işleri listeden kaldırır (dosyalara dokunmaz)."""
    with _kilit:
        for video_id in [v for v, i in _isler.items() if i["durum"] in ("bitti", "hata")]:
            _isler.pop(video_id, None)


def duraklat(video_id=None):
    """Tek bir indirmeyi (veya video_id None ise tüm aktif indirmeleri) duraklatır."""
    with _kilit:
        hedefler = [_isler[video_id]] if video_id and video_id in _isler else list(_isler.values())
        degisen = 0
        for is_ in hedefler:
            if is_["durum"] in ("bekliyor", "indiriliyor"):
                is_["durum"] = "duraklatildi"
                is_["hiz"] = None
                is_["kalan"] = None
                degisen += 1
        return degisen


def devam_et(video_id=None):
    """Duraklatılmış tek bir indirmeyi (veya tümünü) yeniden kuyruğa alır."""
    with _kilit:
        hedefler = [_isler[video_id]] if video_id and video_id in _isler else list(_isler.values())
        degisen = 0
        for is_ in hedefler:
            if is_["durum"] == "duraklatildi":
                is_["durum"] = "bekliyor"
                is_["hata"] = None
                degisen += 1
    if degisen:
        _isciyi_baslat()
        with _kilit:
            _uyandir.notify_all()
    return degisen


def kuyruk_duraklat():
    """Kuyruğun tamamını durdurur: inen iş yarıda kalır, sıradakiler başlamaz."""
    _kuyruk_acik.clear()


def kuyruk_devam():
    """Kuyruğu yeniden açar ve tek tek duraklatılmış işleri de sıraya alır."""
    _kuyruk_acik.set()
    devam_et()
    _isciyi_baslat()
    with _kilit:
        _uyandir.notify_all()


def kuyruk_durdu():
    return not _kuyruk_acik.is_set()


def iptal(video_id=None):
    """Tek bir indirmeyi (veya video_id None ise tüm kuyruğu) iptal eder/kaldırır."""
    temizlenecek = []
    with _kilit:
        kimlikler = [video_id] if video_id else list(_isler.keys())
        degisen = 0
        for vid in kimlikler:
            is_ = _isler.get(vid)
            if not is_:
                continue
            degisen += 1
            if is_["durum"] == "indiriliyor":
                is_["durum"] = "iptal"
                is_["hiz"] = None
                is_["kalan"] = None
            else:
                durum = is_["durum"]
                _isler.pop(vid, None)
                if durum != "bitti":
                    temizlenecek.append(vid)
    for vid in temizlenecek:
        _parca_temizle(vid)
    return degisen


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
