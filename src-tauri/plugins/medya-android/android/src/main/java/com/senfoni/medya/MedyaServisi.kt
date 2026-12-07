package com.senfoni.medya

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.net.wifi.WifiManager
import android.os.Build
import android.os.IBinder
import android.os.PowerManager
import android.support.v4.media.MediaMetadataCompat
import android.support.v4.media.session.MediaSessionCompat
import android.support.v4.media.session.PlaybackStateCompat
import androidx.core.app.NotificationCompat
import androidx.media.app.NotificationCompat.MediaStyle
import java.net.URL
import kotlin.concurrent.thread

class MedyaServisi : Service() {
    companion object {
        const val EYLEM_GUNCELLE = "com.senfoni.medya.GUNCELLE"
        const val EYLEM_OYNAT_DURAKLAT = "com.senfoni.medya.OYNAT_DURAKLAT"
        const val EYLEM_SONRAKI = "com.senfoni.medya.SONRAKI"
        const val EYLEM_ONCEKI = "com.senfoni.medya.ONCEKI"
        const val KANAL = "senfoni_medya_v2"
        private const val ESKI_KANAL = "senfoni_medya"
        private const val BILDIRIM_ID = 4711

        // Tani (medyaTani) icin durum
        @Volatile var servisHayatta: Boolean = false
        @Volatile var oturumAktif: Boolean = false
        @Volatile var onPlandaYayinlandi: Boolean = false
        @Volatile var yayinSayisi: Int = 0
        @Volatile var sonHata: String = ""
        @Volatile var caliyor: Boolean = false
        @Volatile var komutDinleyici: ((String) -> Unit)? = null
    }

    private var oturum: MediaSessionCompat? = null
    private var kilit: PowerManager.WakeLock? = null
    private var wifiKilit: WifiManager.WifiLock? = null
    @Volatile private var bitti = false
    private var baslik = ""
    private var kanalAdi = ""
    private var kapakUrl = ""
    private var kapak: Bitmap? = null

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onCreate() {
        super.onCreate()
        servisHayatta = true
        val nm = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        if (Build.VERSION.SDK_INT >= 26) {
            // Kanal startForeground'dan ONCE kurulur. Yeni kimlik: eski kanal kullanici/sistem tarafindan kisilmis olabilir.
            try { nm.deleteNotificationChannel(ESKI_KANAL) } catch (e: Exception) { }
            nm.createNotificationChannel(
                NotificationChannel(KANAL, "Senfoni medya", NotificationManager.IMPORTANCE_LOW).apply {
                    setShowBadge(false)
                    lockscreenVisibility = Notification.VISIBILITY_PUBLIC
                    description = "Calan sarki ve oynatma dugmeleri"
                }
            )
        }
        try {
            oturum = MediaSessionCompat(this, "Senfoni").apply {
                setCallback(object : MediaSessionCompat.Callback() {
                    override fun onPlay() = komut("oynat-duraklat")
                    override fun onPause() = komut("oynat-duraklat")
                    override fun onSkipToNext() = komut("sonraki")
                    override fun onSkipToPrevious() = komut("onceki")
                })
                packageManager.getLaunchIntentForPackage(packageName)?.let {
                    setSessionActivity(
                        PendingIntent.getActivity(
                            this@MedyaServisi, 0, it,
                            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
                        )
                    )
                }
                isActive = true
            }
            oturumAktif = oturum?.isActive == true
        } catch (e: Exception) {
            sonHata = "MediaSession: ${e.javaClass.simpleName}: ${e.message}"
        }
        val pm = getSystemService(Context.POWER_SERVICE) as PowerManager
        kilit = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "Senfoni:medya").apply {
            setReferenceCounted(false)
        }
        try {
            val wm = applicationContext.getSystemService(Context.WIFI_SERVICE) as WifiManager
            @Suppress("DEPRECATION")
            val mod = if (Build.VERSION.SDK_INT >= 29) WifiManager.WIFI_MODE_FULL_LOW_LATENCY else WifiManager.WIFI_MODE_FULL_HIGH_PERF
            wifiKilit = wm.createWifiLock(mod, "Senfoni:wifi").apply { setReferenceCounted(false) }
        } catch (e: Exception) {
            wifiKilit = null
        }
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        try {
            when (intent?.action) {
                EYLEM_OYNAT_DURAKLAT -> komut("oynat-duraklat")
                EYLEM_SONRAKI -> komut("sonraki")
                EYLEM_ONCEKI -> komut("onceki")
                else -> if (intent != null) guncelle(intent)
            }
        } catch (e: Exception) {
            sonHata = "komut: ${e.javaClass.simpleName}: ${e.message}"
        }
        // startForegroundService sonrasi 5 sn icinde startForeground zorunlu: her durumda bildirimi kur
        yayinla()
        return START_NOT_STICKY
    }

    private fun komut(k: String) {
        komutDinleyici?.invoke(k)
    }

    private fun guncelle(i: Intent) {
        caliyor = i.getBooleanExtra("caliyor", false)
        val yeniBaslik = i.getStringExtra("baslik") ?: ""
        val yeniKanal = i.getStringExtra("kanal") ?: ""
        val yeniKapak = i.getStringExtra("kapak") ?: ""
        baslik = yeniBaslik
        kanalAdi = yeniKanal
        if (yeniKapak != kapakUrl) {
            kapakUrl = yeniKapak
            kapak = null
            if (yeniKapak.startsWith("http")) kapakYukle(yeniKapak)
        }
        if (caliyor) {
            if (kilit?.isHeld == false) kilit?.acquire(6 * 60 * 60 * 1000L)
            if (wifiKilit?.isHeld == false) wifiKilit?.acquire()
        } else {
            if (kilit?.isHeld == true) kilit?.release()
            if (wifiKilit?.isHeld == true) wifiKilit?.release()
        }
    }

    private fun kapakYukle(url: String) {
        thread(start = true) {
            val bmp = try {
                URL(url).openStream().use { BitmapFactory.decodeStream(it) }
            } catch (e: Exception) {
                null
            }
            if (bmp != null && url == kapakUrl) {
                kapak = bmp
                yayinla()
            }
        }
    }

    private fun eylem(ad: String, kod: Int): PendingIntent {
        val i = Intent(this, MedyaServisi::class.java).setAction(ad)
        return PendingIntent.getService(
            this, kod, i, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )
    }

    private fun yayinla() {
        if (bitti) return
        try {
            yayinlaAsil()
        } catch (e: Exception) {
            sonHata = "yayinla: ${e.javaClass.simpleName}: ${e.message}"
            // Yine de 5 sn kurali icin en yalin bildirimle on plana gec
            try {
                val yalin = NotificationCompat.Builder(this, KANAL)
                    .setSmallIcon(R.drawable.ic_stat_medya)
                    .setContentTitle(if (baslik.isEmpty()) "Senfoni" else baslik)
                    .build()
                if (Build.VERSION.SDK_INT >= 29) {
                    startForeground(BILDIRIM_ID, yalin, ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK)
                } else {
                    startForeground(BILDIRIM_ID, yalin)
                }
            } catch (e2: Exception) {
                sonHata += " | yalin: ${e2.javaClass.simpleName}: ${e2.message}"
            }
        }
    }

    private fun yayinlaAsil() {
        val o = oturum
        if (o == null) throw IllegalStateException("MediaSession yok")
        if (!o.isActive) o.isActive = true
        oturumAktif = o.isActive
        o.setMetadata(
            MediaMetadataCompat.Builder()
                .putString(MediaMetadataCompat.METADATA_KEY_TITLE, baslik)
                .putString(MediaMetadataCompat.METADATA_KEY_ARTIST, kanalAdi)
                .apply { kapak?.let { putBitmap(MediaMetadataCompat.METADATA_KEY_ALBUM_ART, it) } }
                .build()
        )
        o.setPlaybackState(
            PlaybackStateCompat.Builder()
                .setActions(
                    PlaybackStateCompat.ACTION_PLAY or PlaybackStateCompat.ACTION_PAUSE or
                        PlaybackStateCompat.ACTION_PLAY_PAUSE or
                        PlaybackStateCompat.ACTION_SKIP_TO_NEXT or
                        PlaybackStateCompat.ACTION_SKIP_TO_PREVIOUS
                )
                .setState(
                    if (caliyor) PlaybackStateCompat.STATE_PLAYING else PlaybackStateCompat.STATE_PAUSED,
                    PlaybackStateCompat.PLAYBACK_POSITION_UNKNOWN, 1f
                )
                .build()
        )

        val acIntent = packageManager.getLaunchIntentForPackage(packageName) ?: Intent()
        val acPi = PendingIntent.getActivity(
            this, 0, acIntent, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )
        val ortaIkon = if (caliyor) android.R.drawable.ic_media_pause else android.R.drawable.ic_media_play
        val n: Notification = NotificationCompat.Builder(this, KANAL)
            .setSmallIcon(R.drawable.ic_stat_medya)
            .setForegroundServiceBehavior(NotificationCompat.FOREGROUND_SERVICE_IMMEDIATE)
            .setContentTitle(if (baslik.isEmpty()) "Senfoni" else baslik)
            .setContentText(kanalAdi)
            .setLargeIcon(kapak)
            .setContentIntent(acPi)
            .setOnlyAlertOnce(true)
            .setOngoing(caliyor)
            .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
            .setCategory(NotificationCompat.CATEGORY_TRANSPORT)
            .addAction(android.R.drawable.ic_media_previous, "Onceki", eylem(EYLEM_ONCEKI, 1))
            .addAction(ortaIkon, if (caliyor) "Duraklat" else "Oynat", eylem(EYLEM_OYNAT_DURAKLAT, 2))
            .addAction(android.R.drawable.ic_media_next, "Sonraki", eylem(EYLEM_SONRAKI, 3))
            .setStyle(
                MediaStyle()
                    .setMediaSession(o.sessionToken)
                    .setShowActionsInCompactView(0, 1, 2)
            )
            .build()

        try {
            if (Build.VERSION.SDK_INT >= 29) {
                startForeground(BILDIRIM_ID, n, ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK)
            } else {
                startForeground(BILDIRIM_ID, n)
            }
            onPlandaYayinlandi = true
            yayinSayisi++
        } catch (e: Exception) {
            // Izin/Android 12+ kisitlamasi: servis cokmesin; bildirimi dogrudan yayinlamayi dene
            sonHata = "startForeground: ${e.javaClass.simpleName}: ${e.message}"
            onPlandaYayinlandi = false
            try {
                (getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager).notify(BILDIRIM_ID, n)
            } catch (e2: Exception) {
                sonHata += " | notify: ${e2.javaClass.simpleName}: ${e2.message}"
            }
        }
        // Duraklatilinca bildirim kaydirilarak kapatilabilsin, servis on planda kalmasin
        if (!caliyor && Build.VERSION.SDK_INT >= 24) {
            stopForeground(Service.STOP_FOREGROUND_DETACH)
        }
    }

    /** Android 15+: sure asimi olursa (mediaPlayback icin beklenmez) servis sessizce durur. */
    override fun onTimeout(startId: Int, fgsType: Int) {
        sonHata = "onTimeout fgsType=$fgsType"
        stopSelf()
    }

    override fun onDestroy() {
        bitti = true
        servisHayatta = false
        oturumAktif = false
        onPlandaYayinlandi = false
        caliyor = false
        if (wifiKilit?.isHeld == true) wifiKilit?.release()
        if (kilit?.isHeld == true) kilit?.release()
        oturum?.isActive = false
        oturum?.release()
        super.onDestroy()
    }
}
