"""Senfoni'yi masaüstünde kendi penceresinde açar.

Çalıştırmak için:  python masaustu.py
Exe olarak derlemek için:  derle.ps1

Neden Edge "uygulama modu"? Google, programların içine gömülü tarayıcılarda
(pywebview gibi) güvenlik nedeniyle girişe izin vermiyor. Edge'in --app modu
adres çubuğu ve sekmesi olmayan gerçek bir uygulama penceresi açar ve
Google girişi orada sorunsuz çalışır. Edge her Windows 10/11'de hazır gelir.
"""

import os
import shutil
import socket
import subprocess
import sys
import threading
import time
import traceback
import webbrowser
from pathlib import Path

from app import VERI_KLASORU, app

# Google girişi yalnızca Google Cloud'da tanımlı adreslerde çalışır.
# README'de 5000 ve 5001 için yönlendirme adresi tanımlı; önce onları dene.
TERCIH_EDILEN_PORTLAR = (5001, 5000)

EDGE_YERLERI = [
    shutil.which("msedge"),
    r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe",
    r"C:\Program Files\Microsoft\Edge\Application\msedge.exe",
]


def port_bos_mu(port):
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        try:
            s.bind(("127.0.0.1", port))
        except OSError:
            return False
        return True


def port_sec():
    """Ayarlıysa onu, değilse Google girişinin çalıştığı bilinen portları kullanır."""
    deger = (os.getenv("MUZIKAPP_PORT") or "").strip()
    if deger.isdigit():
        return int(deger)

    for port in TERCIH_EDILEN_PORTLAR:
        if port_bos_mu(port):
            return port

    # İkisi de doluysa (örneğin geliştirme sunucusu açık) rastgele bir port kullan.
    # Uygulama çalışır; yalnızca Google girişi kayıtlı adres olmadığı için çalışmayabilir.
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


PORT = port_sec()
ADRES = f"http://127.0.0.1:{PORT}"


def log(mesaj):
    satir = f"[{time.strftime('%Y-%m-%d %H:%M:%S')}] {mesaj}\n"
    try:
        with open(VERI_KLASORU / "muzikapp.log", "a", encoding="utf-8") as f:
            f.write(satir)
    except OSError:
        pass
    if sys.stdout is not None:
        print(mesaj)


def hata_goster(mesaj):
    log(mesaj)
    if os.name == "nt":
        try:
            import ctypes

            ctypes.windll.user32.MessageBoxW(0, mesaj, "Senfoni", 0x10)
        except Exception:
            pass


def sunucuyu_baslat():
    app.run(host="127.0.0.1", port=PORT, use_reloader=False, threaded=True)


def sunucuyu_bekle(zaman_asimi=20.0):
    bitis = time.time() + zaman_asimi
    while time.time() < bitis:
        try:
            with socket.create_connection(("127.0.0.1", PORT), timeout=0.3):
                return True
        except OSError:
            time.sleep(0.1)
    return False


def edge_bul():
    for yol in EDGE_YERLERI:
        if yol and Path(yol).exists():
            return yol
    return None


def pencereleri_sessize_ayarla():
    """--noconsole exe'de stdout/stderr None olur; kütüphaneler yazarken hata vermesin."""
    if sys.stdout is None or sys.stderr is None:
        bos = open(os.devnull, "w", encoding="utf-8")
        if sys.stdout is None:
            sys.stdout = bos
        if sys.stderr is None:
            sys.stderr = bos


def _profil_acik_mi(profil):
    """Edge bu profili kullanmaya devam ediyorsa True döndürür."""
    kilit = profil / "lockfile"
    if not kilit.exists():
        return False
    try:
        with open(kilit, "r+b"):
            return False
    except OSError:
        return True


def main():
    pencereleri_sessize_ayarla()
    log(f"Senfoni başlıyor: {ADRES}")

    threading.Thread(target=sunucuyu_baslat, daemon=True).start()
    if not sunucuyu_bekle():
        hata_goster(
            "Senfoni sunucusu başlatılamadı.\n\n"
            f"Ayrıntılar için şu dosyaya bakın:\n{VERI_KLASORU / 'muzikapp.log'}"
        )
        return

    # Test/otomasyon modu: pencere açmadan sunucu çalışsın
    if os.getenv("MUZIKAPP_TEST") == "1":
        try:
            (Path(os.getenv("TEMP", ".")) / "muzikapp-test-url.txt").write_text(ADRES, encoding="utf-8")
        except OSError:
            pass
        log(f"Test modu: {ADRES}")
        while True:
            time.sleep(1)

    edge = edge_bul()
    if not edge:
        log("Edge bulunamadı, varsayılan tarayıcıda açılıyor.")
        webbrowser.open(ADRES)
        while True:
            time.sleep(1)

    # Kalıcı profil: Google oturumu pencereler arasında korunur.
    # Ayrı profil klasörü sayesinde günlük Edge'inizle karışmaz.
    # Uygulama klasörünü şişirmemek için %LOCALAPPDATA% altında tutulur.
    profil = Path(os.getenv("LOCALAPPDATA", str(VERI_KLASORU))) / "MuzikApp" / "pencere"
    try:
        profil.mkdir(parents=True, exist_ok=True)
        pencere = subprocess.Popen(
            [
                edge,
                f"--app={ADRES}",
                f"--user-data-dir={profil}",
                "--window-size=1100,780",
                "--no-first-run",
                "--no-default-browser-check",
                "--disable-background-mode",
            ]
        )
    except OSError as hata:
        hata_goster(f"Edge açılamadı:\n{hata}")
        return

    baslangic = time.monotonic()
    pencere.wait()  # Pencere kapanana kadar bekle, sonra sunucu da kapansın
    if time.monotonic() - baslangic < 5.0:
        # Edge mevcut bir işleme devredip hemen çıkmış olabilir; profil kilidi
        # açık kaldığı sürece sunucuyu ayakta tut.
        log("Edge başlangıç işlemi hızlı kapandı; profil kilidi kontrol ediliyor.")
        time.sleep(2.0)
        while _profil_acik_mi(profil):
            time.sleep(1.5)
    log("Pencere kapandı, uygulama kapanıyor.")


if __name__ == "__main__":
    try:
        main()
    except Exception:
        hata_goster("Senfoni beklenmedik bir hata ile kapandı:\n\n" + traceback.format_exc())
