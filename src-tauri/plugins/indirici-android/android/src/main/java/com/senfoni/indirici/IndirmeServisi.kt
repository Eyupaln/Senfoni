package com.senfoni.indirici

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.IBinder
import android.os.PowerManager
import androidx.core.app.NotificationCompat
import androidx.core.app.ServiceCompat
import androidx.core.content.ContextCompat

/**
 * Indirme surerken uygulama arka plana gidince surecin oldurulmemesi icin basit on plan servisi
 * (dataSync). Asil is IndirmeYoneticisi'nin is parcaciginda yapilir; servis yalnizca bildirim
 * gosterir ve sureci canli tutar.
 */
class IndirmeServisi : Service() {
    companion object {
        private const val KANAL = "senfoni_indirme"
        private const val BILDIRIM_ID = 4712
        private const val EK_METIN = "metin"

        /** Kullanici dokunusuyla (on planda) cagrilmali. Basarisiz olursa false doner. */
        fun baslat(ctx: Context, metin: String): Boolean {
            return try {
                val i = Intent(ctx, IndirmeServisi::class.java).putExtra(EK_METIN, metin)
                ContextCompat.startForegroundService(ctx, i)
                true
            } catch (e: Throwable) {
                false
            }
        }

        fun durdur(ctx: Context) {
            try {
                ctx.stopService(Intent(ctx, IndirmeServisi::class.java))
            } catch (e: Throwable) {
                // yoksay
            }
        }

        /** Servis calisirken bildirim metnini gunceller (servis baslatmaz). */
        fun metniGuncelle(ctx: Context, metin: String) {
            try {
                val nm = ctx.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
                nm.notify(BILDIRIM_ID, bildirim(ctx, metin))
            } catch (e: Throwable) {
                // bildirim izni yoksa sessiz gec
            }
        }

        private fun kanalHazirla(ctx: Context) {
            if (Build.VERSION.SDK_INT < 26) return
            val nm = ctx.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
            if (nm.getNotificationChannel(KANAL) == null) {
                val k = NotificationChannel(KANAL, "Indirmeler", NotificationManager.IMPORTANCE_LOW)
                k.setShowBadge(false)
                nm.createNotificationChannel(k)
            }
        }

        private fun bildirim(ctx: Context, metin: String): Notification {
            kanalHazirla(ctx)
            val ac = ctx.packageManager.getLaunchIntentForPackage(ctx.packageName)
            val pi = if (ac != null) {
                PendingIntent.getActivity(
                    ctx, 0, ac, PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT
                )
            } else null
            return NotificationCompat.Builder(ctx, KANAL)
                .setSmallIcon(android.R.drawable.stat_sys_download)
                .setContentTitle("Senfoni")
                .setContentText(metin)
                .setOngoing(true)
                .setOnlyAlertOnce(true)
                .setContentIntent(pi)
                .build()
        }
    }

    private var kilit: PowerManager.WakeLock? = null

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        val metin = intent?.getStringExtra(EK_METIN) ?: "Indiriliyor"
        val b = bildirim(this, metin)
        try {
            if (Build.VERSION.SDK_INT >= 29) {
                ServiceCompat.startForeground(
                    this, BILDIRIM_ID, b, ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC
                )
            } else {
                startForeground(BILDIRIM_ID, b)
            }
        } catch (e: Throwable) {
            stopSelf()
            return START_NOT_STICKY
        }
        if (kilit == null) {
            try {
                val pm = getSystemService(Context.POWER_SERVICE) as PowerManager
                kilit = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "senfoni:indirme").apply {
                    setReferenceCounted(false)
                    acquire(2 * 60 * 60 * 1000L)
                }
            } catch (e: Throwable) {
                // wake lock zorunlu degil
            }
        }
        return START_NOT_STICKY
    }

    /** Android 15+: dataSync servisinin ~6 saatlik siniri dolunca sistem cagirir. */
    override fun onTimeout(startId: Int, fgsType: Int) {
        stopSelf()
    }

    override fun onDestroy() {
        try {
            kilit?.let { if (it.isHeld) it.release() }
        } catch (e: Throwable) {
            // yoksay
        }
        kilit = null
        super.onDestroy()
    }
}
