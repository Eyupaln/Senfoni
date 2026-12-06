"""Google ile giriş (OAuth 2.0).

Akış:
1. /giris        -> Kullanıcıyı Google'ın giriş sayfasına yollarız
2. Google        -> Kullanıcı "İzin ver" der, Google bizi /oauth2callback'e geri yollar
3. /oauth2callback -> Gelen kodu "erişim anahtarı" (token) ile değiştiririz
4. Token'ı oturumda (session) saklarız, YouTube isteklerinde kullanırız
"""

import os
import secrets
import time
from urllib.parse import urlencode

import requests
from flask import Blueprint, redirect, render_template, request, session, url_for

YETKI_ADRESI = "https://accounts.google.com/o/oauth2/v2/auth"
TOKEN_ADRESI = "https://oauth2.googleapis.com/token"
IPTAL_ADRESI = "https://oauth2.googleapis.com/revoke"
KAPSAM = "https://www.googleapis.com/auth/youtube.readonly"  # Sadece okuma izni istiyoruz

giris = Blueprint("giris", __name__)


def ayarli_mi():
    return bool(os.getenv("GOOGLE_CLIENT_ID") and os.getenv("GOOGLE_CLIENT_SECRET"))


def _donus_adresi():
    return url_for("giris.donus", _external=True)


def _kaydet(veri):
    token = session.get("token", {})
    token["access_token"] = veri["access_token"]
    token["bitis"] = time.time() + veri.get("expires_in", 3600) - 60
    if "refresh_token" in veri:  # Google bunu sadece ilk girişte verir
        token["refresh_token"] = veri["refresh_token"]
    session["token"] = token
    session.permanent = True


def gecerli_token():
    """Giriş yapılmışsa geçerli erişim anahtarını döndürür, süresi dolmuşsa yeniler."""
    token = session.get("token")
    if not token:
        return None
    if time.time() < token["bitis"]:
        return token["access_token"]
    if not token.get("refresh_token"):
        session.pop("token", None)
        return None
    cevap = requests.post(
        TOKEN_ADRESI,
        data={
            "client_id": os.getenv("GOOGLE_CLIENT_ID"),
            "client_secret": os.getenv("GOOGLE_CLIENT_SECRET"),
            "refresh_token": token["refresh_token"],
            "grant_type": "refresh_token",
        },
        timeout=10,
    )
    if cevap.status_code != 200:
        session.pop("token", None)
        return None
    _kaydet(cevap.json())
    return session["token"]["access_token"]


@giris.route("/giris")
def giris_yap():
    if not ayarli_mi():
        return render_template(
            "index.html",
            hata="Google ile giriş henüz ayarlanmadı: .env dosyasına GOOGLE_CLIENT_ID ve GOOGLE_CLIENT_SECRET ekleyin.",
        ), 503
    # "durum" kodu: geri dönen isteğin gerçekten bizim başlattığımız giriş olduğunu doğrular
    durum = secrets.token_urlsafe(16)
    session["oauth_durum"] = durum
    parametreler = {
        "client_id": os.getenv("GOOGLE_CLIENT_ID"),
        "redirect_uri": _donus_adresi(),
        "response_type": "code",
        "scope": KAPSAM,
        "access_type": "offline",  # Bir saat sonra yeniden giriş istememek için
        "prompt": "consent",
        "state": durum,
    }
    return redirect(f"{YETKI_ADRESI}?{urlencode(parametreler)}")


@giris.route("/oauth2callback")
def donus():
    if request.args.get("error"):
        return render_template("index.html", hata="Google ile giriş iptal edildi."), 400
    if not request.args.get("state") or request.args.get("state") != session.pop("oauth_durum", None):
        return render_template("index.html", hata="Giriş doğrulanamadı, lütfen tekrar deneyin."), 400

    cevap = requests.post(
        TOKEN_ADRESI,
        data={
            "code": request.args.get("code", ""),
            "client_id": os.getenv("GOOGLE_CLIENT_ID"),
            "client_secret": os.getenv("GOOGLE_CLIENT_SECRET"),
            "redirect_uri": _donus_adresi(),
            "grant_type": "authorization_code",
        },
        timeout=10,
    )
    if cevap.status_code != 200:
        return render_template("index.html", hata="Google girişi tamamlanamadı, lütfen tekrar deneyin."), 502
    _kaydet(cevap.json())
    return redirect(url_for("playlistlerim"))


@giris.route("/cikis")
def cikis():
    token = session.get("token", {})
    anahtar = token.get("refresh_token") or token.get("access_token")
    if anahtar:
        # Uygulamaya verilen izni Google tarafında da geri al
        try:
            requests.post(IPTAL_ADRESI, data={"token": anahtar}, timeout=5)
        except requests.RequestException:
            pass
    session.clear()
    return redirect(url_for("anasayfa"))
