package com.senfoni.indirici

import android.Manifest
import android.app.Activity
import android.content.pm.PackageManager
import android.os.Build
import android.provider.MediaStore
import androidx.core.content.ContextCompat
import app.tauri.annotation.Command
import app.tauri.annotation.InvokeArg
import app.tauri.annotation.Permission
import app.tauri.annotation.PermissionCallback
import app.tauri.annotation.TauriPlugin
import app.tauri.plugin.Invoke
import app.tauri.plugin.JSArray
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
class TaraArgs {
    /** true: izin yoksa pencere acma, bos liste don (acilista sessiz tarama icin) */
    var sessiz: Boolean? = null
}

@InvokeArg
class UrlArgs {
    var url: String? = null
}

@InvokeArg
class IdArgs {
    var id: String? = null
}

/**
 * Cihazin kendi interneti uzerinden yt-dlp (youtubedl-android) ile ses indirir.
 * Komutlar Rust tarafindan run_mobile_plugin ile cagrilir; JSON masaustu indirici.rs ile ayni.
 */
@TauriPlugin(
    permissions = [
        Permission(strings = [Manifest.permission.READ_MEDIA_AUDIO], alias = "sesYeni"),
        Permission(strings = [Manifest.permission.READ_EXTERNAL_STORAGE], alias = "sesEski")
    ]
)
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

    // ---------- Telefondaki muzikler (MediaStore) ----------

    /** Android 13+ READ_MEDIA_AUDIO, altinda READ_EXTERNAL_STORAGE. */
    private val sesIzniAdi: String
        get() = if (Build.VERSION.SDK_INT >= 33) Manifest.permission.READ_MEDIA_AUDIO
        else Manifest.permission.READ_EXTERNAL_STORAGE

    private val sesIzinTakmaAdi: String
        get() = if (Build.VERSION.SDK_INT >= 33) "sesYeni" else "sesEski"

    private fun sesIzniVar(): Boolean =
        ContextCompat.checkSelfPermission(activity, sesIzniAdi) == PackageManager.PERMISSION_GRANTED

    /** Izin yoksa sistem penceresini acar; sonuc izinSonucu'nda taranir. Reddedilirse anlasilir hata doner. */
    @Command
    fun yerelMuzikleriTara(invoke: Invoke) = guvenli(invoke) {
        val sessiz = try {
            invoke.parseArgs(TaraArgs::class.java).sessiz == true
        } catch (e: Throwable) {
            false
        }
        if (sesIzniVar()) {
            muzikleriDondur(invoke)
        } else if (sessiz) {
            val bos = JSObject()
            bos.put("sarkilar", JSArray())
            invoke.resolve(bos)
        } else {
            requestPermissionForAlias(sesIzinTakmaAdi, invoke, "izinSonucu")
        }
    }

    @PermissionCallback
    fun izinSonucu(invoke: Invoke) = guvenli(invoke) {
        if (sesIzniVar()) {
            muzikleriDondur(invoke)
        } else {
            invoke.reject(
                "Telefondaki müzikleri listelemek için ses dosyalarına erişim izni gerekli. " +
                    "İzni Android ayarlarından (Uygulamalar > Senfoni > İzinler) verebilirsin."
            )
        }
    }

    /** {"sarkilar": [{id, baslik, sanatci, album, sure_ms, yol}]} */
    private fun muzikleriDondur(invoke: Invoke) {
        val liste = JSArray()
        val kaynak = MediaStore.Audio.Media.EXTERNAL_CONTENT_URI
        val kolonlar = arrayOf(
            MediaStore.Audio.Media._ID,
            MediaStore.Audio.Media.TITLE,
            MediaStore.Audio.Media.ARTIST,
            MediaStore.Audio.Media.ALBUM,
            MediaStore.Audio.Media.DURATION,
            MediaStore.Audio.Media.DATA
        )
        // Muzik olanlar; zil sesi / bildirim / alarm ve 30 sn altindaki kayitlar (WhatsApp ses notlari vb.) haric
        val kosul = "(${MediaStore.Audio.Media.IS_MUSIC} != 0 OR ${MediaStore.Audio.Media.DURATION} > 30000)" +
            " AND ${MediaStore.Audio.Media.IS_RINGTONE} = 0" +
            " AND ${MediaStore.Audio.Media.IS_NOTIFICATION} = 0" +
            " AND ${MediaStore.Audio.Media.IS_ALARM} = 0" +
            " AND ${MediaStore.Audio.Media.DURATION} > 30000"
        val imlec = activity.contentResolver.query(
            kaynak, kolonlar, kosul, null, "${MediaStore.Audio.Media.TITLE} ASC"
        )
        imlec?.use { c ->
            val iId = c.getColumnIndexOrThrow(MediaStore.Audio.Media._ID)
            val iBaslik = c.getColumnIndexOrThrow(MediaStore.Audio.Media.TITLE)
            val iSanatci = c.getColumnIndexOrThrow(MediaStore.Audio.Media.ARTIST)
            val iAlbum = c.getColumnIndexOrThrow(MediaStore.Audio.Media.ALBUM)
            val iSure = c.getColumnIndexOrThrow(MediaStore.Audio.Media.DURATION)
            val iYol = c.getColumnIndexOrThrow(MediaStore.Audio.Media.DATA)
            while (c.moveToNext()) {
                val yol = c.getString(iYol) ?: continue
                if (yol.isEmpty()) continue
                val sanatci = c.getString(iSanatci)?.takeIf { it != "<unknown>" } ?: ""
                val album = c.getString(iAlbum)?.takeIf { it != "<unknown>" } ?: ""
                val o = JSObject()
                o.put("id", c.getLong(iId))
                o.put("baslik", c.getString(iBaslik) ?: yol.substringAfterLast('/'))
                o.put("sanatci", sanatci)
                o.put("album", album)
                o.put("sure_ms", c.getLong(iSure))
                o.put("yol", yol)
                liste.put(o)
            }
        }
        val sonuc = JSObject()
        sonuc.put("sarkilar", liste)
        invoke.resolve(sonuc)
    }

    /** APK indirmesini baslatir (veya kurulum izni ekranini acar); ilerleme `guncelleDurum` ile. */
    @Command
    fun guncelleIndir(invoke: Invoke) = guvenli(invoke) {
        val a = invoke.parseArgs(UrlArgs::class.java)
        Guncelleyici.baslat(activity, a.url ?: throw IllegalArgumentException("Adres yok."))
        guncelleDurum(invoke)
    }

    /** {"durum": "bos|indiriyor|bitti|izin|hata", "yuzde": n, "hata": "..."} */
    @Command
    fun guncelleDurum(invoke: Invoke) = guvenli(invoke) {
        val o = JSObject()
        o.put("durum", Guncelleyici.durum)
        o.put("yuzde", Guncelleyici.yuzde)
        o.put("hata", Guncelleyici.hata)
        invoke.resolve(o)
    }

    /** Args "null"/bos olabilir (id yok = hepsi) */
    private fun idAl(invoke: Invoke): String? {
        val ham = invoke.getRawArgs().trim()
        if (ham.isEmpty() || ham == "null" || ham == "{}") return null
        return invoke.parseArgs(IdArgs::class.java).id
    }
}
