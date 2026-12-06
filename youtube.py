"""YouTube Data API ile konuşan yardımcı fonksiyonlar.

Bu dosya sadece veri çeker; ekrana bir şey çizmez.
Böylece hem web sayfası hem de ileride başka bir arayüz aynı kodu kullanabilir.
"""

import os
import re
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from functools import lru_cache

import requests
from requests.adapters import HTTPAdapter

API_ADRESI = "https://www.googleapis.com/youtube/v3"
EN_FAZLA_SARKI = 300  # Çok uzun playlistlerde kotayı korumak için sınır
BEGENILENLER = "LL"  # YouTube'da "Beğendiğin videolar" listesinin özel kimliği
ONBELLEK_SURESI = 10 * 60  # Aynı playlist 10 dakika içinde tekrar açılırsa YouTube'a hiç gitme

# HIZ: Tek bir "oturum" kullanınca YouTube ile bağlantı açık kalır.
# Böylece her istekte bağlantıyı baştan kurmak (yaklaşık yarım saniye) gerekmez.
_oturum = requests.Session()
_oturum.mount("https://", HTTPAdapter(pool_connections=4, pool_maxsize=10))

# HIZ: YouTube'dan sadece kullandığımız alanları istiyoruz; cevaplar küçülür, daha hızlı gelir.
_KAPAK_ALANLARI = "thumbnails(default/url,medium/url,high/url)"
_SARKI_ALANLARI = (
    f"nextPageToken,items(snippet(title,channelTitle,videoOwnerChannelTitle,{_KAPAK_ALANLARI},resourceId/videoId))"
)
_AYRINTI_ALANLARI = "items(id,contentDetails/duration,status/license,status/embeddable)"


class YouTubeHatasi(Exception):
    """API'den gelen hataları kullanıcıya anlaşılır göstermek için."""


def _istek(yol, token=None, **parametreler):
    """token verilirse giriş yapan kullanıcı adına (gizli playlistler dahil), verilmezse API anahtarıyla istek atar."""
    basliklar = {}
    if token:
        basliklar["Authorization"] = f"Bearer {token}"
    else:
        anahtar = os.getenv("YOUTUBE_API_KEY")
        if not anahtar:
            raise YouTubeHatasi(
                "YouTube API anahtarı bulunamadı. .env dosyasına YOUTUBE_API_KEY=... satırını ekleyin."
            )
        parametreler["key"] = anahtar
    try:
        cevap = _oturum.get(f"{API_ADRESI}/{yol}", params=parametreler, headers=basliklar, timeout=10)
    except requests.RequestException:
        raise YouTubeHatasi("YouTube'a bağlanılamadı. İnternet bağlantınızı kontrol edin.")
    veri = cevap.json()
    if cevap.status_code != 200:
        mesaj = veri.get("error", {}).get("message", "Bilinmeyen hata")
        if cevap.status_code == 403 and "quota" in mesaj.lower():
            mesaj = "Günlük YouTube kotası doldu. Yarın tekrar deneyin."
        raise YouTubeHatasi(mesaj)
    return veri


def playlist_id_bul(metin):
    """Linkten (youtube.com, music.youtube.com, youtu.be) playlist kimliğini çıkarır."""
    metin = (metin or "").strip()
    eslesme = re.search(r"[?&]list=([\w-]+)", metin)
    if eslesme:
        return eslesme.group(1)
    if metin == BEGENILENLER:
        return metin
    if re.fullmatch(r"[\w-]{12,}", metin):  # Doğrudan kimlik yapıştırılmışsa
        return metin
    return None


def sure_cevir(iso):
    """'PT3M45S' gibi süreyi '3:45' yapar."""
    eslesme = re.fullmatch(r"P(?:(\d+)D)?T?(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?", iso or "")
    if not eslesme:
        return ""
    gun, saat, dakika, saniye = (int(x or 0) for x in eslesme.groups())
    saat += gun * 24
    if saat:
        return f"{saat}:{dakika:02}:{saniye:02}"
    return f"{dakika}:{saniye:02}"


def _kapak(snippet):
    resimler = snippet.get("thumbnails", {})
    for boyut in ("medium", "high", "default"):
        if boyut in resimler:
            return resimler[boyut]["url"]
    return ""


def _video_ayrintilari(video_idleri, token=None):
    """Süre ve lisans bilgisini 50'şerli gruplar halinde çeker."""
    ayrinti = {}
    for i in range(0, len(video_idleri), 50):
        grup = video_idleri[i : i + 50]
        veri = _istek(
            "videos", token, part="contentDetails,status", id=",".join(grup), maxResults=50, fields=_AYRINTI_ALANLARI
        )
        for v in veri.get("items", []):
            ayrinti[v["id"]] = {
                "sure": sure_cevir(v["contentDetails"].get("duration")),
                "lisans_cc": v["status"].get("license") == "creativeCommon",
                # Sahibi başka sitelerde oynatılmayı tamamen kapatmışsa False gelir
                "gomulebilir": v["status"].get("embeddable", True),
            }
    return ayrinti


def _sarki_olustur(video_id, snippet, ayrinti):
    ek = ayrinti.get(video_id, {})
    return {
        "id": video_id,
        "baslik": snippet.get("title", ""),
        "kanal": snippet.get("videoOwnerChannelTitle") or snippet.get("channelTitle", ""),
        "kapak": _kapak(snippet),
        "sure": ek.get("sure", ""),
        "lisans_cc": ek.get("lisans_cc", False),
        "gomulebilir": ek.get("gomulebilir", True),
    }


def playlist_bilgisi(playlist_id, token=None):
    if playlist_id == BEGENILENLER:
        if not token:
            raise YouTubeHatasi("Beğendiğin videoları görmek için Google ile giriş yapmalısın.")
        return {"id": playlist_id, "baslik": "Beğendiğin videolar", "kanal": "Sen", "kapak": "", "adet": None}

    veri = _istek("playlists", token, part="snippet,contentDetails", id=playlist_id)
    if not veri.get("items"):
        if token:
            raise YouTubeHatasi("Playlist bulunamadı ya da bu hesapla erişim izni yok.")
        raise YouTubeHatasi(
            "Playlist bulunamadı. Gizli (private) bir playlistse önce Google ile giriş yap; "
            "ya da playlisti 'Herkese açık' veya 'Liste dışı' yap."
        )
    item = veri["items"][0]
    return {
        "id": playlist_id,
        "baslik": item["snippet"]["title"],
        "kanal": item["snippet"]["channelTitle"],
        "kapak": _kapak(item["snippet"]),
        "adet": item["contentDetails"]["itemCount"],
    }


def playlist_sarkilari(playlist_id, token=None):
    ham = []
    sayfa = None
    # HIZ: YouTube şarkıları 50'şerli sayfalar halinde veriyor ve sayfalar sırayla alınmak zorunda.
    # Ama her sayfa gelir gelmez o sayfanın süre bilgisini arka planda istiyoruz;
    # böylece biz sonraki sayfayı beklerken süreler de paralel olarak geliyor.
    with ThreadPoolExecutor(max_workers=6) as havuz:
        bekleyenler = []
        while len(ham) < EN_FAZLA_SARKI:
            parametre = dict(part="snippet", playlistId=playlist_id, maxResults=50, fields=_SARKI_ALANLARI)
            if sayfa:
                parametre["pageToken"] = sayfa
            veri = _istek("playlistItems", token, **parametre)
            bu_sayfa = []
            for item in veri.get("items", []):
                snippet = item["snippet"]
                # Silinmiş veya gizlenmiş videoların kapağı olmaz; onları atlıyoruz
                if not snippet.get("thumbnails"):
                    continue
                bu_sayfa.append((snippet["resourceId"]["videoId"], snippet))
            ham.extend(bu_sayfa)
            if bu_sayfa:
                bekleyenler.append(havuz.submit(_video_ayrintilari, [vid for vid, _ in bu_sayfa], token))
            sayfa = veri.get("nextPageToken")
            if not sayfa:
                break

        ayrinti = {}
        for is_ in bekleyenler:
            ayrinti.update(is_.result())
    return [_sarki_olustur(vid, sn, ayrinti) for vid, sn in ham]


_onbellek = {}
_onbellek_kilidi = threading.Lock()


def playlist_tamami(playlist_id, token=None):
    """Playlist bilgisi ve şarkılarını birlikte, olabildiğince hızlı getirir.

    - Bilgi ve şarkılar aynı anda (paralel) istenir.
    - Sonuç 10 dakika hafızada tutulur; aynı playlist tekrar açılınca anında gelir.
    """
    anahtar = (playlist_id, token)
    with _onbellek_kilidi:
        kayit = _onbellek.get(anahtar)
        if kayit and time.time() - kayit[0] < ONBELLEK_SURESI:
            return kayit[1]

    with ThreadPoolExecutor(max_workers=2) as havuz:
        bilgi_isi = havuz.submit(playlist_bilgisi, playlist_id, token)
        sarki_isi = havuz.submit(playlist_sarkilari, playlist_id, token)
        bilgi = bilgi_isi.result()  # Hata varsa (ör. playlist bulunamadı) burada ortaya çıkar
        sarkilar = sarki_isi.result()

    sonuc = (bilgi, sarkilar)
    with _onbellek_kilidi:
        if len(_onbellek) > 50:  # Hafıza şişmesin
            _onbellek.clear()
        _onbellek[anahtar] = (time.time(), sonuc)
    return sonuc


def benim_playlistlerim(token):
    """Giriş yapan kullanıcının kendi playlistleri. En başa 'Beğendiğin videolar' eklenir."""
    listeler = [
        {"id": BEGENILENLER, "baslik": "Beğendiğin videolar", "kapak": "", "adet": None, "ozel": True}
    ]
    sayfa = None
    while True:
        parametre = dict(part="snippet,contentDetails", mine="true", maxResults=50)
        if sayfa:
            parametre["pageToken"] = sayfa
        try:
            veri = _istek("playlists", token, **parametre)
        except YouTubeHatasi as hata:
            # YouTube kanalı olmayan hesaplarda "channel not found" döner; beğenilenler yine de gösterilir.
            # Başka bir hataysa (API kapalı, kota vb.) kullanıcıya göster, gizleme.
            if "channel" in str(hata).lower() and "not found" in str(hata).lower():
                break
            raise
        for item in veri.get("items", []):
            listeler.append({
                "id": item["id"],
                "baslik": item["snippet"]["title"],
                "kapak": _kapak(item["snippet"]),
                "adet": item["contentDetails"]["itemCount"],
                "ozel": False,
            })
        sayfa = veri.get("nextPageToken")
        if not sayfa:
            break
    return listeler


@lru_cache(maxsize=200)
def ara(sorgu, sadece_cc=False, sayfa_token=None):
    """YouTube'da video arar (50'şerli sayfalar). Her arama 100 kota birimi harcar."""
    parametre = dict(part="snippet", q=sorgu, type="video", maxResults=50, videoEmbeddable="true")
    if sadece_cc:
        parametre["videoLicense"] = "creativeCommon"
    if sayfa_token:
        parametre["pageToken"] = sayfa_token
    veri = _istek("search", **parametre)
    # Sanatçı aramalarında YouTube bazen kanal ve playlist de döndürüyor; sadece videoları al
    ham = [
        (item["id"]["videoId"], item["snippet"])
        for item in veri.get("items", [])
        if "videoId" in item.get("id", {})
    ]
    ayrinti = _video_ayrintilari([vid for vid, _ in ham])
    return {
        "sarkilar": [_sarki_olustur(vid, sn, ayrinti) for vid, sn in ham],
        "sonraki_sayfa": veri.get("nextPageToken"),
        "onceki_sayfa": veri.get("prevPageToken"),
    }
