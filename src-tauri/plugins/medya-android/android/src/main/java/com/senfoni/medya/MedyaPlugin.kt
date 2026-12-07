package com.senfoni.medya

import android.Manifest
import android.app.Activity
import android.content.Intent
import android.provider.Settings
import android.view.View
import android.content.pm.PackageManager
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.webkit.WebView
import androidx.core.app.ActivityCompat
import androidx.core.app.NotificationManagerCompat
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
    private var ayarlarAcildi = false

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
        // Android 13+: bildirim izni uygulama acilir acilmaz (on plandayken) istensin
        ana.post { izinIste() }
    }

    private val geriAc = Runnable {
        if (MedyaServisi.caliyor) {
            webView?.let {
                it.onResume()
                it.resumeTimers()
                // Pencere gorunmez olunca Chromium medyayi askiya almasin
                it.dispatchWindowVisibilityChanged(View.VISIBLE)
            }
        }
    }

    /**
     * Activity arka plana gidince WebView.onPause() zamanlayicilari/JS'i (ve bazen sesi) dondurur.
     * Eklenti onPause'u WebView.onPause()'dan ONCE calisir; bu yuzden calarken
     * ana donguye siradaki islerle WebView'i geri aciyoruz.
     */
    override fun onPause() {
        super.onPause()
        gerBaslat()
    }

    override fun onStop() {
        super.onStop()
        gerBaslat()
    }

    private fun gerBaslat() {
        if (!(servisAcik && MedyaServisi.caliyor)) return
        ana.removeCallbacks(geriAc)
        ana.post(geriAc)
        ana.postDelayed(geriAc, 50)
        ana.postDelayed(geriAc, 300)
        ana.postDelayed(geriAc, 1000)
        ana.postDelayed(geriAc, 3000)
    }

    override fun onDestroy() {
        super.onDestroy()
        ana.removeCallbacks(geriAc)
        MedyaServisi.komutDinleyici = null
        activity.stopService(Intent(activity, MedyaServisi::class.java))
        servisAcik = false
    }

    @Command
    fun medyaGuncelle(invoke: Invoke) {
        val a = invoke.parseArgs(GuncelleArgs::class.java)
        ana.post { izinIste() }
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

    /** Ana iş parçacığında çağrılır. Izin reddedilse de servis çalışır; yalnızca bildirim görünmez. */
    private fun izinIste() {
        if (Build.VERSION.SDK_INT < 33) return
        if (NotificationManagerCompat.from(activity).areNotificationsEnabled() &&
            ContextCompat.checkSelfPermission(activity, Manifest.permission.POST_NOTIFICATIONS) ==
            PackageManager.PERMISSION_GRANTED
        ) return
        try {
            if (!bildirimIzniIstendi) {
                bildirimIzniIstendi = true
                ActivityCompat.requestPermissions(
                    activity, arrayOf(Manifest.permission.POST_NOTIFICATIONS), 4711
                )
            } else if (MedyaServisi.caliyor && !ayarlarAcildi &&
                !ActivityCompat.shouldShowRequestPermissionRationale(
                    activity, Manifest.permission.POST_NOTIFICATIONS
                )
            ) {
                // Kalici reddedilmis: sistem penceresi cikmaz, bildirim ayarlarina yonlendir (surec basina 1 kez)
                ayarlarAcildi = true
                activity.startActivity(
                    Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS)
                        .putExtra(Settings.EXTRA_APP_PACKAGE, activity.packageName)
                        .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                )
            }
        } catch (e: Exception) {
            // Izin akisi basarisiz olsa da calma devam etmeli
        }
    }
}
