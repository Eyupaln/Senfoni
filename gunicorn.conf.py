"""Gunicorn ayarları (Render).

Gunicorn bu dosyayı çalışma klasöründen otomatik okur.

Neden tek işçi? İndirme kuyruğu ve ilerleme bilgisi bellekte tutuluyor.
Birden çok işçi süreci olsaydı, istekler farklı süreçlere düşünce kuyruk
karışırdı: bir süreçte başlayan indirme diğerinde görünmezdi. Tek işçi +
çok thread ile hem durum tutarlı kalır hem de aynı anda birden çok istek
karşılanabilir.
"""

workers = 1
worker_class = "gthread"
threads = 8
timeout = 240
