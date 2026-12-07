package com.senfoni.indirici

import android.content.Context
import android.os.Environment
import android.util.Log
import app.tauri.plugin.JSObject
import com.yausername.ffmpeg.FFmpeg
import com.yausername.youtubedl_android.YoutubeDL
import com.yausername.youtubedl_android.YoutubeDLException
import com.yausername.youtubedl_android.YoutubeDLRequest
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.util.concurrent.LinkedBlockingQueue

/** Kuyruktaki bir is. durum: "bekliyor" | "indiriliyor" | "duraklatildi" | "bitti" | "hata" */
class Is(val id: String, var baslik: String, var kanal: String) {
    var durum: String = "bekliyor"
    var yuzde: Int = 0
    var hiz: String? = null
    var kalan: Long? = null
    var dosya: String? = null
    var hata: String? = null
    var boyut: Long? = null
    val eklendi: Double = System.currentTimeMillis() / 1000.0
    var bitti: Double? = null
    var zatenVardi: Boolean = false

    /** Komut (duraklat/iptal/kuyruk duraklat) bu isin surecini oldurmek istedi */
    @Volatile var durdurIstegi: Boolean = false

    fun json(): JSObject {
        val o = JSObject()
        o.put("id", id)
        o.put("baslik", baslik)
        o.put("kanal", kanal)
        o.put("durum", durum)
        o.put("yuzde", yuzde)
        o.put("hiz", hiz ?: JSONObject.NULL)
        o.put("kalan", kalan ?: JSONObject.NULL)
        o.put("dosya", dosya ?: JSONObject.NULL)
        o.put("hata", hata ?: JSONObject.NULL)
        o.put("boyut", boyut ?: JSONObject.NULL)
        o.put("eklendi", eklendi)
        o.put("bitti", bitti ?: JSONObject.NULL)
        o.put("zaten_vardi", zatenVardi)
        return o
    }

    fun kopya(): Is {
        val k = Is(id, baslik, kanal)
        k.durum = durum; k.yuzde = yuzde; k.hiz = hiz; k.kalan = kalan; k.dosya = dosya
        k.hata = hata; k.boyut = boyut; k.bitti = bitti; k.zatenVardi = zatenVardi
        return k
    }
}

class DosyaBilgisi(val ad: String, val boyut: Long, val tarih: Double)

/**
 * Surec capinda tek kuyruk (Activity yeniden olusturulsa da durum kaybolmaz).
 * Masaustu src-tauri/src/indirici.rs ile ayni anlam/JSON: tek iscı, sirayla indirir.
 * Tum is/durum alanlari `this` kilidi altinda okunur/yazilir.
 */
object IndirmeYoneticisi {
    private const val TAG = "SenfoniIndirici"
    private val SES_UZANTILARI = setOf("mp3", "m4a", "opus", "ogg", "webm", "aac", "flac", "wav", "mka")
    private val KIMLIK_RE = Regex("^[\\w-]{6,}$")
    private val DOSYA_ID_RE = Regex("\\[([\\w-]{6,})\\]\\.[^.]+$")
    private val ARA_FORMAT_RE = Regex("\\.f\\d+\\.")
    private val ANSI_RE = Regex("\u001B\\[[0-9;]*m")

    private lateinit var ctx: Context
    private val isler = ArrayList<Is>()
    private var aktif: Is? = null
    private var kuyrukDurdu = false
    private var isci: Thread? = null
    private var servisAcik = false
    private val uyandir = LinkedBlockingQueue<Unit>()

    // Motor (yt-dlp/python/ffmpeg) durumu: yalniz isci iparcaciginda dokunulur
    private var motorHazir = false
    private var guncellemeDenendi = false

    fun baslat(context: Context) {
        if (!::ctx.isInitialized) ctx = context.applicationContext
    }

    // ------------------------------------------------------------------ klasor

    fun klasor(): File {
        val muzik = try {
            ctx.getExternalFilesDir(Environment.DIRECTORY_MUSIC)
        } catch (e: Throwable) {
            null
        }
        val k = if (muzik != null) File(muzik, "Senfoni") else File(ctx.filesDir, "Muzik")
        if (!k.exists()) k.mkdirs()
        return k
    }

    private fun uzanti(ad: String): String = ad.substringAfterLast('.', "").lowercase()

    private fun sesDosyasiMi(ad: String): Boolean {
        val k = ad.lowercase()
        // Kaynak/yarim ara dosyalar (.part, .temp., .fNNN., .ytdl, .kaynak.) sayilmaz
        if (k.contains(".part") || k.contains(".temp.") || k.contains(".kaynak.") || k.endsWith(".ytdl")) return false
        if (ARA_FORMAT_RE.containsMatchIn(k)) return false
        return SES_UZANTILARI.contains(uzanti(k))
    }

    private fun sesDosyalari(): List<File> {
        val liste = klasor().listFiles() ?: return emptyList()
        return liste.filter { it.isFile && it.length() > 0 && sesDosyasiMi(it.name) }
    }

    /** `[id]` iceren en yeni tam ses dosyasi */
    private fun dosyaBul(id: String): File? {
        val isaret = "[$id]"
        return sesDosyalari().filter { it.name.contains(isaret) }.maxByOrNull { it.lastModified() }
    }

    fun dosyalar(): JSObject {
        val arr = JSONArray()
        for (f in sesDosyalari().sortedByDescending { it.lastModified() }) {
            val o = JSObject()
            o.put("ad", f.name)
            o.put("boyut", f.length())
            o.put("tarih", f.lastModified() / 1000.0)
            arr.put(o)
        }
        val s = JSObject()
        s.put("dosyalar", arr)
        s.put("klasor", klasor().absolutePath)
        return s
    }

    private fun adGecerli(ad: String?): Boolean =
        !(ad == null || ad.isBlank() || ad.contains('/') || ad.contains('\\') || ad.contains("..") || ad.contains(':'))

    /** Mutlak yol; ad klasor disina cikamaz, dosya var olmali. Hata: IllegalArgumentException(mesaj) */
    fun dosyaYolu(ad: String?): String {
        if (!adGecerli(ad)) throw IllegalArgumentException("Geçersiz dosya adı.")
        val k = klasor()
        val f = File(k, ad!!)
        if (!f.isFile || f.canonicalFile.parentFile != k.canonicalFile) {
            throw IllegalArgumentException("Dosya bulunamadı.")
        }
        return f.absolutePath
    }

    fun sil(ad: String?) {
        if (!adGecerli(ad)) throw IllegalArgumentException("Geçersiz dosya adı.")
        val k = klasor()
        val f = File(k, ad!!)
        if (!f.isFile || f.canonicalFile.parentFile != k.canonicalFile) {
            throw IllegalArgumentException("Dosya bulunamadı.")
        }
        if (!sesDosyasiMi(ad)) throw IllegalArgumentException("Bu bir ses dosyası değil.")
        if (!f.delete()) throw IllegalArgumentException("Dosya silinemedi.")
        synchronized(this) { isler.removeAll { it.durum == "bitti" && it.dosya == ad } }
    }

    // ------------------------------------------------------------------ komutlar

    fun durum(): JSObject {
        val arr = JSONArray()
        val durdu: Boolean
        synchronized(this) {
            for (i in isler) arr.put(i.json())
            durdu = kuyrukDurdu
        }
        val ids = sortedSetOf<String>()
        for (f in sesDosyalari()) {
            DOSYA_ID_RE.find(f.name)?.let { ids.add(it.groupValues[1]) }
        }
        val idArr = JSONArray()
        for (x in ids) idArr.put(x)
        val s = JSObject()
        s.put("isler", arr)
        s.put("indirilen", idArr)
        s.put("kuyruk_durdu", durdu)
        // Isci bir nedenle olmusse ve bekleyen is varsa yeniden uyandir
        val bekleyenVar = synchronized(this) { !kuyrukDurdu && isler.any { it.durum == "bekliyor" } }
        if (bekleyenVar && isci?.isAlive != true) iscileriUyandir()
        return s
    }

    /** Hata: IllegalArgumentException(mesaj) */
    fun ekle(idHam: String?, baslik: String?, kanal: String?): JSObject {
        val id = idHam?.trim() ?: ""
        if (!KIMLIK_RE.matches(id)) throw IllegalArgumentException("Geçersiz video kimliği.")
        val dosya = dosyaBul(id)
        var uyandirilacak = false
        val sonuc: Is
        synchronized(this) {
            val i = isler.indexOfFirst { it.id == id }
            var yeni: Is? = null
            if (i >= 0) {
                val m = isler[i]
                when {
                    m.durum == "bitti" && dosya != null -> {
                        m.dosya = dosya.name
                        val k = m.kopya()
                        k.zatenVardi = true
                        return k.json()
                    }
                    m.durum == "bekliyor" || m.durum == "indiriliyor" -> return m.json()
                    m.durum == "duraklatildi" -> {
                        m.durum = "bekliyor"
                        m.hata = null
                        uyandirilacak = true
                        sonuc = m.kopya()
                    }
                    else -> {
                        // Hatali ya da dosyasi silinmis bitmis is: yeniden eklenir
                        isler.removeAt(i)
                        yeni = yeniIs(id, baslik, kanal)
                        sonuc = yeni
                    }
                }
            } else {
                yeni = yeniIs(id, baslik, kanal)
                sonuc = yeni
            }
            if (yeni != null) {
                if (dosya != null) {
                    yeni.durum = "bitti"
                    yeni.yuzde = 100
                    yeni.dosya = dosya.name
                    yeni.boyut = dosya.length()
                    yeni.bitti = dosya.lastModified() / 1000.0
                    yeni.zatenVardi = true
                } else {
                    uyandirilacak = true
                }
                isler.add(yeni)
            }
        }
        val cikti = sonuc.json()
        if (uyandirilacak) iscileriUyandir()
        return cikti
    }

    private fun yeniIs(id: String, baslik: String?, kanal: String?): Is =
        Is(id, if (baslik.isNullOrBlank()) id else baslik, kanal ?: "")

    /** id null ise tum aktif isler (bekleyen + inen). Donus: degisen is sayisi */
    fun duraklat(id: String?): Int {
        var degisen = 0
        var oldurulecek: Is? = null
        synchronized(this) {
            for (i in isler) {
                if ((id == null || id == i.id) && (i.durum == "bekliyor" || i.durum == "indiriliyor")) {
                    if (i === aktif) {
                        i.durdurIstegi = true
                        oldurulecek = i
                    }
                    i.durum = "duraklatildi"
                    i.hiz = null
                    i.kalan = null
                    degisen++
                }
            }
        }
        oldurulecek?.let { YoutubeDL.destroyProcessById(it.id) }
        return degisen
    }

    fun devam(id: String?): Int {
        var degisen = 0
        synchronized(this) {
            for (i in isler) {
                if ((id == null || id == i.id) && i.durum == "duraklatildi") {
                    i.durum = "bekliyor"
                    i.hata = null
                    degisen++
                }
            }
        }
        if (degisen > 0) iscileriUyandir()
        return degisen
    }

    fun iptal(id: String?): Int {
        var degisen = 0
        val temizlenecek = ArrayList<String>()
        var oldurulecek: Is? = null
        synchronized(this) {
            val dolas = isler.iterator()
            while (dolas.hasNext()) {
                val i = dolas.next()
                if (id != null && id != i.id) continue
                degisen++
                if (i === aktif && i.durum == "indiriliyor") {
                    i.durdurIstegi = true
                    oldurulecek = i
                } else if (i.durum != "bitti") {
                    temizlenecek.add(i.id)
                }
                dolas.remove()
            }
        }
        oldurulecek?.let { YoutubeDL.destroyProcessById(it.id) }
        for (v in temizlenecek) parcaTemizle(v)
        return degisen
    }

    fun temizle() {
        synchronized(this) { isler.removeAll { it.durum == "bitti" || it.durum == "hata" } }
    }

    fun kuyrukDuraklat(): Boolean {
        var oldurulecek: Is? = null
        synchronized(this) {
            kuyrukDurdu = true
            aktif?.let {
                if (it.durum == "indiriliyor") {
                    it.durdurIstegi = true
                    oldurulecek = it
                }
            }
        }
        oldurulecek?.let { YoutubeDL.destroyProcessById(it.id) }
        return true
    }

    fun kuyrukDevam(): Boolean {
        synchronized(this) { kuyrukDurdu = false }
        devam(null)
        iscileriUyandir()
        return false
    }

    // ------------------------------------------------------------------ isci

    /** Kullanici komutu sonrasi cagrilir (on plan): servisi baslatir, isciyi uyandirir. */
    private fun iscileriUyandir() {
        synchronized(this) {
            val bekleyen = !kuyrukDurdu && isler.any { it.durum == "bekliyor" }
            if (bekleyen && !servisAcik) {
                servisAcik = IndirmeServisi.baslat(ctx, "Indirme hazirlaniyor")
            }
            if (isci?.isAlive != true) {
                isci = Thread({ iscideDon() }, "senfoni-indirici").apply {
                    isDaemon = true
                    start()
                }
            }
        }
        uyandir.offer(Unit)
    }

    private fun sonrakiniSec(): Is? = synchronized(this) {
        if (kuyrukDurdu) {
            null
        } else {
            val j = isler.firstOrNull { it.durum == "bekliyor" }
            if (j != null) {
                j.durum = "indiriliyor"
                j.durdurIstegi = false
                j.hata = null
                aktif = j
            }
            j
        }
    }

    private fun bosta() {
        synchronized(this) {
            aktif = null
            // Bekleyen is kalmadiysa (ya da kuyruk durdurulduysa) servis kapanir
            val bekleyen = !kuyrukDurdu && isler.any { it.durum == "bekliyor" }
            if (!bekleyen && servisAcik) {
                IndirmeServisi.durdur(ctx)
                servisAcik = false
            }
        }
    }

    private fun iscideDon() {
        while (true) {
            val j = sonrakiniSec()
            if (j == null) {
                bosta()
                try {
                    uyandir.take()
                    uyandir.clear()
                } catch (e: InterruptedException) {
                    return
                }
                continue
            }
            try {
                isiYurut(j)
            } catch (e: Throwable) {
                Log.e(TAG, "is hatasi", e)
                synchronized(this) {
                    if (isler.contains(j) && j.durum == "indiriliyor") {
                        j.durum = "hata"
                        j.hata = hataMetni(e.message ?: "")
                        j.hiz = null
                        j.kalan = null
                        j.bitti = System.currentTimeMillis() / 1000.0
                    }
                }
            } finally {
                synchronized(this) { aktif = null }
            }
        }
    }

    private fun servisMetni(j: Is, ek: String? = null): String {
        val bekleyen = synchronized(this) { isler.count { it.durum == "bekliyor" } }
        val s = StringBuilder(ek ?: "Indiriliyor: ${j.baslik}")
        if (bekleyen > 0) s.append(" (+$bekleyen sirada)")
        return s.toString()
    }

    private fun servisGuncelle(j: Is, ek: String? = null) {
        val acik = synchronized(this) { servisAcik }
        if (acik) IndirmeServisi.metniGuncelle(ctx, servisMetni(j, ek))
    }

    private fun asamaGoster(j: Is, metin: String) {
        synchronized(this) {
            if (j.durum == "indiriliyor") {
                j.hiz = metin
                j.kalan = null
            }
        }
    }

    /** yt-dlp + python acilisi (ilk calismada arsivler acilir: saniyeler surebilir) */
    private fun motoruHazirla(j: Is) {
        if (!motorHazir) {
            asamaGoster(j, "Hazırlanıyor")
            YoutubeDL.init(ctx)
            FFmpeg.init(ctx)
            motorHazir = true
        }
        if (!guncellemeDenendi) {
            guncellemeDenendi = true
            asamaGoster(j, "yt-dlp güncelleniyor")
            try {
                YoutubeDL.updateYoutubeDL(ctx, YoutubeDL.UpdateChannel.STABLE)
            } catch (e: Throwable) {
                Log.w(TAG, "yt-dlp guncellenemedi: ${e.message}")
            }
        }
    }

    private fun isiYurut(j: Is) {
        servisGuncelle(j)
        try {
            motoruHazirla(j)
        } catch (e: Throwable) {
            synchronized(this) {
                if (isler.contains(j) && j.durum == "indiriliyor") {
                    j.durum = "hata"
                    j.hata = "İndirme motoru başlatılamadı: ${e.message ?: e.javaClass.simpleName}"
                    j.hiz = null
                    j.bitti = System.currentTimeMillis() / 1000.0
                }
            }
            return
        }
        if (istekleDurduruldu(j)) return

        val klasor = klasor()
        var sonHata = ""
        // 1. deneme varsayilan istemciler; olmazsa JS/PO token gerektirmeyen android_vr istemcisi
        val ekler = listOf(emptyList<String>(), listOf("--extractor-args", "youtube:player_client=android_vr"))
        for ((n, ek) in ekler.withIndex()) {
            if (istekleDurduruldu(j)) return
            val r = YoutubeDLRequest("https://www.youtube.com/watch?v=${j.id}")
            r.addOption("-f", "bestaudio[ext=m4a]/bestaudio/best")
            r.addOption("--no-playlist")
            r.addOption("--embed-metadata")
            r.addOption("--windows-filenames")
            r.addOption("--trim-filenames", 120)
            r.addOption("--continue")
            r.addOption("--no-mtime")
            r.addOption("--newline")
            r.addOption("--no-color")
            r.addOption(
                "--progress-template",
                "download:SENFONI|%(progress.downloaded_bytes)s|%(progress.total_bytes)s|" +
                    "%(progress.total_bytes_estimate)s|%(progress.speed)s|%(progress.eta)s"
            )
            r.addOption("-P", klasor.absolutePath)
            r.addOption("-o", "%(title)s [${j.id}].%(ext)s")
            var k = 0
            while (k + 1 < ek.size) {
                r.addOption(ek[k], ek[k + 1])
                k += 2
            }
            try {
                YoutubeDL.execute(r, j.id) { _, _, satir -> satirIsle(j, satir) }
                bitir(j)
                return
            } catch (e: YoutubeDL.CanceledException) {
                if (!istekleDurduruldu(j)) hataYaz(j, "İndirme iptal edildi.")
                return
            } catch (e: InterruptedException) {
                if (!istekleDurduruldu(j)) hataYaz(j, "İndirme kesildi.")
                return
            } catch (e: YoutubeDLException) {
                if (istekleDurduruldu(j)) return
                sonHata = e.message ?: ""
                Log.w(TAG, "deneme ${n + 1} basarisiz: $sonHata")
                if (n == 0 && yenidenDenenebilir(sonHata)) {
                    asamaGoster(j, "Yeniden deneniyor")
                    continue
                }
                break
            }
        }
        hataYaz(j, hataMetni(sonHata))
    }

    /**
     * Surec komutla oldurulduyse isin son durumunu duzenler. True: komut kaynakli durdurma
     * (duraklat -> "duraklatildi" zaten yazili; iptal -> listeden cikti; kuyruk duraklat -> "bekliyor").
     */
    private fun istekleDurduruldu(j: Is): Boolean {
        synchronized(this) {
            if (!j.durdurIstegi && isler.contains(j) && j.durum == "indiriliyor") return false
            if (isler.contains(j) && j.durum == "indiriliyor") {
                // kuyruk duraklatildi: is siraya geri doner
                j.durum = "bekliyor"
                j.hiz = null
                j.kalan = null
            }
        }
        if (synchronized(this) { !isler.contains(j) }) parcaTemizle(j.id)
        return true
    }

    private fun hataYaz(j: Is, mesaj: String) {
        synchronized(this) {
            if (isler.contains(j) && j.durum == "indiriliyor") {
                j.durum = "hata"
                j.hata = mesaj
                j.hiz = null
                j.kalan = null
                j.bitti = System.currentTimeMillis() / 1000.0
            }
        }
    }

    private fun bitir(j: Is) {
        val f = dosyaBul(j.id)
        synchronized(this) {
            if (!isler.contains(j)) return // iptal edilmis ama yine de inmis: dosyaya dokunma
            if (j.durum != "indiriliyor") return // duraklatilmis
            if (f == null) {
                j.durum = "hata"
                j.hata = "İndirilen dosya bulunamadı."
                j.bitti = System.currentTimeMillis() / 1000.0
            } else {
                j.durum = "bitti"
                j.yuzde = 100
                j.dosya = f.name
                j.boyut = f.length()
                j.hiz = null
                j.kalan = null
                j.bitti = System.currentTimeMillis() / 1000.0
            }
        }
        servisGuncelle(j, "Indirme tamamlandi")
    }

    private fun yenidenDenenebilir(hata: String): Boolean {
        val k = hata.lowercase()
        val kesin = listOf(
            "private video", "sign in to confirm your age", "video unavailable",
            "is not available", "getaddrinfo", "unable to download", "no space left"
        )
        return kesin.none { k.contains(it) }
    }

    /** "SENFONI|inen|toplam|tahmini|hiz|kalan" satirini ise isler; ara asamalari gosterir */
    private fun satirIsle(j: Is, satir: String) {
        val s = satir.trim()
        if (j.durdurIstegi) {
            // Oldurme istegi erken (surec kaydi oncesi) gelmis olabilir: tekrar dene
            YoutubeDL.destroyProcessById(j.id)
            return
        }
        if (s.startsWith("SENFONI|")) {
            val p = s.removePrefix("SENFONI|").split('|')
            if (p.size < 5) return
            val inen = sayi(p[0]) ?: 0.0
            val toplam = sayi(p[1]) ?: sayi(p[2]) ?: 0.0
            synchronized(this) {
                if (j.durum != "indiriliyor") return
                val yuzde = if (toplam > 0.0) (inen * 100.0 / toplam).toInt() else 0
                // Ses ve video ayri inerse yuzde geri sicramasin
                j.yuzde = maxOf(j.yuzde, minOf(yuzde, 99))
                j.hiz = sayi(p[3])?.let { insanHiz(it) }
                j.kalan = sayi(p[4])?.let { maxOf(it, 0.0).toLong() }
                if (toplam > 0.0) j.boyut = toplam.toLong()
            }
        } else if (s.startsWith("[Metadata]") || s.startsWith("[FixupM4a]") ||
            s.startsWith("[ExtractAudio]") || s.startsWith("[MoveFiles]") || s.startsWith("[Fixup")
        ) {
            synchronized(this) {
                if (j.durum == "indiriliyor") j.yuzde = 99
            }
            asamaGoster(j, "İşleniyor")
        }
    }

    private fun sayi(s: String): Double? {
        val v = s.trim().toDoubleOrNull() ?: return null
        return if (v.isNaN() || v.isInfinite()) null else v
    }

    private fun insanHiz(byteSn: Double): String? {
        if (!(byteSn > 0.0)) return null
        val birimler = arrayOf("B/s", "KB/s", "MB/s", "GB/s")
        var hiz = byteSn
        var i = 0
        while (hiz >= 1024.0 && i < birimler.size - 1) {
            hiz /= 1024.0
            i++
        }
        return if (i == 0) String.format(java.util.Locale.US, "%.0f %s", hiz, birimler[i])
        else String.format(java.util.Locale.US, "%.1f %s", hiz, birimler[i])
    }

    /** Iptal edilen isin yarim/ara dosyalarini siler (tam ses dosyasina dokunmaz) */
    private fun parcaTemizle(id: String) {
        val isaret = "[$id]"
        val liste = try { klasor().listFiles() } catch (e: Throwable) { null } ?: return
        for (f in liste) {
            if (!f.isFile || !f.name.contains(isaret)) continue
            val k = f.name.lowercase()
            val ara = k.contains(".part") || k.contains(".temp.") || k.endsWith(".ytdl") ||
                ARA_FORMAT_RE.containsMatchIn(k) ||
                listOf("jpg", "jpeg", "webp", "png").contains(uzanti(k))
            if (ara) f.delete()
        }
    }

    /** yt-dlp hata metnini kullaniciya gosterilecek Turkceye cevirir (masaustu hata_metni) */
    private fun hataMetni(ham: String): String {
        val satirlar = ANSI_RE.replace(ham, "").lines().map { it.trim() }.filter { it.isNotEmpty() }
        var m = satirlar.lastOrNull { it.contains("ERROR:") } ?: satirlar.lastOrNull() ?: ""
        val e = m.indexOf("ERROR:")
        if (e >= 0) m = m.substring(e + 6).trim()
        if (m.startsWith("[")) {
            val a = m.indexOf("]: ")
            if (a >= 0) m = m.substring(a + 3).trim()
            else {
                val b = m.indexOf(": ")
                if (b >= 0) m = m.substring(b + 2).trim()
            }
        }
        val k = m.lowercase()
        return when {
            k.contains("failed to extract any player response") ->
                "YouTube bu bağlantıdan indirmeye izin vermiyor. Biraz sonra yeniden deneyin."
            k.contains("confirm you") && k.contains("not a bot") ->
                "YouTube bot doğrulaması istiyor. Biraz sonra yeniden deneyin."
            k.contains("private video") -> "Bu video gizli; indirilemiyor."
            k.contains("sign in to confirm your age") -> "Yaş doğrulaması isteyen video indirilemiyor."
            k.contains("video unavailable") || k.contains("is not available") -> "Video kullanılamıyor."
            k.contains("unable to download") && (k.contains("getaddrinfo") || k.contains("connection")) ->
                "İnternet bağlantısı kurulamadı."
            m.isEmpty() -> "İndirme başarısız oldu."
            else -> m
        }
    }
}
