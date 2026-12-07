package com.senfoni.indirici

import android.app.Activity
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.provider.Settings
import androidx.core.content.FileProvider
import java.io.File
import java.net.HttpURLConnection
import java.net.URL

/**
 * Uygulama ici guncelleme: APK'yi cache/updates klasorune indirir, sistem paket yukleyicisini acar.
 * Durum bellekte tutulur; JS `guncelleDurum` ile sorgular.
 */
object Guncelleyici {
    @Volatile var durum = "bos" // bos | indiriyor | bitti | izin | hata
    @Volatile var yuzde = 0
    @Volatile var hata = ""

    private fun guvenliUrl(url: String): Boolean {
        val u = try { URL(url) } catch (e: Exception) { return false }
        val h = u.host.lowercase()
        return u.protocol == "https" &&
            (h == "github.com" || h.endsWith(".github.com") || h.endsWith(".githubusercontent.com"))
    }

    fun baslat(activity: Activity, url: String) {
        if (durum == "indiriyor") return
        if (!guvenliUrl(url)) {
            hata = "Geçersiz güncelleme adresi."; durum = "hata"; return
        }
        // Bilinmeyen kaynaklardan yukleme izni (Android 8+)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && !activity.packageManager.canRequestPackageInstalls()) {
            durum = "izin"
            try {
                val i = Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:" + activity.packageName))
                activity.startActivity(i)
            } catch (e: Throwable) { /* ayar ekrani acilamazsa JS yine aciklama gosterir */ }
            return
        }
        durum = "indiriyor"; yuzde = 0; hata = ""
        Thread {
            var baglanti: HttpURLConnection? = null
            try {
                val klasor = File(activity.cacheDir, "updates")
                klasor.mkdirs()
                klasor.listFiles()?.forEach { it.delete() }
                val hedef = File(klasor, "senfoni-guncelleme.apk")
                baglanti = (URL(url).openConnection() as HttpURLConnection).apply {
                    connectTimeout = 15000
                    readTimeout = 30000
                    instanceFollowRedirects = true
                }
                if (baglanti.responseCode !in 200..299) throw RuntimeException("Sunucu hata verdi (${baglanti.responseCode}).")
                val toplam = baglanti.contentLengthLong
                var okunan = 0L
                baglanti.inputStream.use { girdi ->
                    hedef.outputStream().use { cikti ->
                        val tampon = ByteArray(64 * 1024)
                        while (true) {
                            val n = girdi.read(tampon)
                            if (n < 0) break
                            cikti.write(tampon, 0, n)
                            okunan += n
                            if (toplam > 0) yuzde = (okunan * 100 / toplam).toInt().coerceIn(0, 100)
                        }
                    }
                }
                if (hedef.length() < 1024 * 1024) throw RuntimeException("İndirilen dosya geçersiz.")
                yuzde = 100
                val uri = FileProvider.getUriForFile(activity, activity.packageName + ".guncelleme", hedef)
                val i = Intent(Intent.ACTION_VIEW).apply {
                    setDataAndType(uri, "application/vnd.android.package-archive")
                    addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_ACTIVITY_NEW_TASK)
                }
                durum = "bitti"
                activity.runOnUiThread {
                    try { activity.startActivity(i) } catch (e: Throwable) {
                        hata = e.message ?: "Yükleyici açılamadı."; durum = "hata"
                    }
                }
            } catch (e: Throwable) {
                hata = e.message ?: e.javaClass.simpleName
                durum = "hata"
            } finally {
                baglanti?.disconnect()
            }
        }.start()
    }
}
