package com.senfoni.indirici

import android.app.Activity
import app.tauri.annotation.Command
import app.tauri.annotation.InvokeArg
import app.tauri.annotation.TauriPlugin
import app.tauri.plugin.Invoke
import app.tauri.plugin.JSObject
import app.tauri.plugin.Plugin

@InvokeArg
class EkleArgs {
    var id: String? = null
    var baslik: String? = null
    var kanal: String? = null
}

@InvokeArg
class AdArgs {
    var ad: String? = null
}

@InvokeArg
class IdArgs {
    var id: String? = null
}

/**
 * Cihazin kendi interneti uzerinden yt-dlp (youtubedl-android) ile ses indirir.
 * Komutlar Rust tarafindan run_mobile_plugin ile cagrilir; JSON masaustu indirici.rs ile ayni.
 */
@TauriPlugin
class IndiriciPlugin(private val activity: Activity) : Plugin(activity) {

    init {
        IndirmeYoneticisi.baslat(activity.applicationContext)
    }

    private inline fun guvenli(invoke: Invoke, blok: () -> Unit) {
        try {
            blok()
        } catch (e: IllegalArgumentException) {
            invoke.reject(e.message ?: "Geçersiz istek.")
        } catch (e: Throwable) {
            invoke.reject(e.message ?: e.javaClass.simpleName)
        }
    }

    private fun sayiSonuc(invoke: Invoke, n: Int) {
        val o = JSObject()
        o.put("sayi", n)
        invoke.resolve(o)
    }

    @Command
    fun ekle(invoke: Invoke) = guvenli(invoke) {
        val a = invoke.parseArgs(EkleArgs::class.java)
        invoke.resolve(IndirmeYoneticisi.ekle(a.id, a.baslik, a.kanal))
    }

    @Command
    fun durum(invoke: Invoke) = guvenli(invoke) {
        invoke.resolve(IndirmeYoneticisi.durum())
    }

    @Command
    fun dosyalar(invoke: Invoke) = guvenli(invoke) {
        invoke.resolve(IndirmeYoneticisi.dosyalar())
    }

    /** Mutlak yol: {"yol": "..."} */
    @Command
    fun dosyaYolu(invoke: Invoke) = guvenli(invoke) {
        val a = invoke.parseArgs(AdArgs::class.java)
        val o = JSObject()
        o.put("yol", IndirmeYoneticisi.dosyaYolu(a.ad))
        invoke.resolve(o)
    }

    @Command
    fun sil(invoke: Invoke) = guvenli(invoke) {
        val a = invoke.parseArgs(AdArgs::class.java)
        IndirmeYoneticisi.sil(a.ad)
        invoke.resolve()
    }

    /** {"sayi": degisen is sayisi} */
    @Command
    fun iptal(invoke: Invoke) = guvenli(invoke) {
        sayiSonuc(invoke, IndirmeYoneticisi.iptal(idAl(invoke)))
    }

    @Command
    fun duraklat(invoke: Invoke) = guvenli(invoke) {
        sayiSonuc(invoke, IndirmeYoneticisi.duraklat(idAl(invoke)))
    }

    @Command
    fun devam(invoke: Invoke) = guvenli(invoke) {
        sayiSonuc(invoke, IndirmeYoneticisi.devam(idAl(invoke)))
    }

    @Command
    fun temizle(invoke: Invoke) = guvenli(invoke) {
        IndirmeYoneticisi.temizle()
        invoke.resolve()
    }

    /** {"durdu": true} */
    @Command
    fun kuyrukDuraklat(invoke: Invoke) = guvenli(invoke) {
        val o = JSObject()
        o.put("durdu", IndirmeYoneticisi.kuyrukDuraklat())
        invoke.resolve(o)
    }

    /** {"durdu": false} */
    @Command
    fun kuyrukDevam(invoke: Invoke) = guvenli(invoke) {
        val o = JSObject()
        o.put("durdu", IndirmeYoneticisi.kuyrukDevam())
        invoke.resolve(o)
    }

    /** Args "null"/bos olabilir (id yok = hepsi) */
    private fun idAl(invoke: Invoke): String? {
        val ham = invoke.getRawArgs().trim()
        if (ham.isEmpty() || ham == "null" || ham == "{}") return null
        return invoke.parseArgs(IdArgs::class.java).id
    }
}
