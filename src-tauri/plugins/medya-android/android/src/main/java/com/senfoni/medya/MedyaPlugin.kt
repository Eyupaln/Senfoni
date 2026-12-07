package com.senfoni.medya

import android.Manifest
import android.app.Activity
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.webkit.WebView
import androidx.core.app.ActivityCompat
import androidx.core.content.ContextCompat
import app.tauri.annotation.Command
import app.tauri.annotation.InvokeArg
import app.tauri.annotation.TauriPlugin
import app.tauri.plugin.Invoke
import app.tauri.plugin.JSObject
import app.tauri.plugin.Plugin

@InvokeArg
class GuncelleArgs {
    var caliyor: Boolean = false
    var baslik: String = ""
    var kanal: String = ""
    var kapak: String = ""
}

@TauriPlugin
class MedyaPlugin(private val activity: Activity) : Plugin(activity) {
    private var webView: WebView? = null
    private val ana = Handler(Looper.getMainLooper())
    private var servisAcik = false
    private var bildirimIzniIstendi = false

    override fun load(webView: WebView) {
        super.load(webView)
        this.webView = webView
        // Kullanici dokunusu olmadan ses calabilsin (siradaki sarki otomatik baslar)
        webView.settings.mediaPlaybackRequiresUserGesture = false
        // Bildirim dugmeleri -> JS olayi "medya-komut"
        MedyaServisi.komutDinleyici = { komut ->
            val yuk = JSObject()
            yuk.put("komut", komut)
            trigger("medya-komut", yuk)
        }
    }

    /** Activity arka plana gidince WebView.onPause() zamanlayicilari/JS'i dondurur; calarken geri ac. */
    override fun onPause() {
        super.onPause()
        if (servisAcik && MedyaServisi.caliyor) {
            val geriAc = Runnable {
                webView?.onResume()
                webView?.resumeTimers()
            }
            // Activity'nin kendi webView.onPause() cagrisi bundan sonra gelebilir; birkac kez dene
            ana.postDelayed(geriAc, 50)
            ana.postDelayed(geriAc, 500)
            ana.postDelayed(geriAc, 2000)
        }
    }

    override fun onDestroy() {
        super.onDestroy()
        MedyaServisi.komutDinleyici = null
        activity.stopService(Intent(activity, MedyaServisi::class.java))
        servisAcik = false
    }

    @Command
    fun medyaGuncelle(invoke: Invoke) {
        val a = invoke.parseArgs(GuncelleArgs::class.java)
        izinIste()
        val i = Intent(activity, MedyaServisi::class.java).apply {
            action = MedyaServisi.EYLEM_GUNCELLE
            putExtra("caliyor", a.caliyor)
            putExtra("baslik", a.baslik)
            putExtra("kanal", a.kanal)
            putExtra("kapak", a.kapak)
        }
        try {
            ContextCompat.startForegroundService(activity, i)
            servisAcik = true
            invoke.resolve()
        } catch (e: Exception) {
            invoke.reject("Servis baslatilamadi: ${e.message}")
        }
    }

    @Command
    fun medyaDurdur(invoke: Invoke) {
        activity.stopService(Intent(activity, MedyaServisi::class.java))
        servisAcik = false
        invoke.resolve()
    }

    private fun izinIste() {
        if (Build.VERSION.SDK_INT < 33 || bildirimIzniIstendi) return
        if (ContextCompat.checkSelfPermission(activity, Manifest.permission.POST_NOTIFICATIONS)
            != PackageManager.PERMISSION_GRANTED
        ) {
            bildirimIzniIstendi = true
            ActivityCompat.requestPermissions(
                activity, arrayOf(Manifest.permission.POST_NOTIFICATIONS), 4711
            )
        }
    }
}
