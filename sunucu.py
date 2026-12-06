"""İnternetteki sunucu (Render) için giriş noktası.

Başlatma komutu:  gunicorn sunucu:app

Bu dosya app.py'yi olduğu gibi kullanır; sadece internetteki sürümde:
1. İndirme özelliğini kapatır: indirme adresleri 404 döner, indirme butonları
   ve indirici.js sayfalardan çıkarılır. (Sunucuya yt-dlp de kurulmaz.)
2. Render'ın HTTPS vekil sunucusu (proxy) arkasında doğru adresleri üretir;
   bu olmadan Google girişi "redirect_uri_mismatch" hatası verir.

Bilgisayarda (python app.py / masaüstü) hiçbir şey değişmez.
"""

import re

from flask import abort, request
from werkzeug.middleware.proxy_fix import ProxyFix

from app import app

# 1) Render, isteği HTTPS ile alıp bize HTTP olarak iletiyor.
#    ProxyFix, Flask'ın gerçek adresi (https://...onrender.com) görmesini sağlar.
app.wsgi_app = ProxyFix(app.wsgi_app, x_for=1, x_proto=1, x_host=1)
app.config["SESSION_COOKIE_SECURE"] = True  # Oturum çerezi sadece HTTPS'te gönderilsin
app.config["TEMPLATES_AUTO_RELOAD"] = False  # Sunucuda şablonlar değişmez; her istekte kontrol etmeye gerek yok


# 2) İndirme adreslerini kapat
@app.before_request
def indirmeyi_kapat():
    if request.path.startswith("/indir") or request.path == "/static/indirici.js":
        abort(404)


# 3) İndirme arayüzünü sayfalardan çıkar
_INDIRICI_SCRIPT = re.compile(r'\s*<script[^>]*indirici\.js[^>]*>\s*</script>')
_GIZLE = (
    "<style>"
    ".indir-butonu,[data-tumunu-indir],[data-secilenleri-indir],.indirmeler-link"
    "{display:none!important}"
    "</style>"
)


@app.after_request
def indirme_arayuzunu_cikar(cevap):
    if cevap.mimetype == "text/html" and not cevap.direct_passthrough:
        html = cevap.get_data(as_text=True)
        html = _INDIRICI_SCRIPT.sub("", html)
        html = html.replace("</head>", _GIZLE + "</head>", 1)
        html = html.replace('title="İndirmek için şarkı seç"', 'title="Şarkı seç"')
        cevap.set_data(html)
    return cevap
