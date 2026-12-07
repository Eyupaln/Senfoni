# Senfoni indirme eklentisi: uygulamanin R8 derlemesi bu kurallari uygular.
# Tauri eklentileri/yasam dongusu kancalari yansima ile bulunur; adlar degismemeli.
-keepattributes *Annotation*,Signature,InnerClasses,EnclosingMethod,RuntimeVisibleAnnotations

-keep class com.senfoni.indirici.** { *; }

-keep @app.tauri.annotation.TauriPlugin class * { *; }
-keep @app.tauri.annotation.InvokeArg class * { *; }
-keepclassmembers class * {
    @app.tauri.annotation.Command *;
    @app.tauri.annotation.PermissionCallback *;
    @app.tauri.annotation.ActivityCallback *;
}

# Jackson ile doldurulan arguman siniflari (alan/getter/setter adlari korunmali)
-keepclassmembers class * {
    @com.fasterxml.jackson.annotation.* *;
}
-keep class kotlin.Metadata { *; }

# youtubedl-android: yansima/Jackson (VideoInfo vb.) ve arsiv acma siniflari
-keep class com.yausername.** { *; }
-keep class org.apache.commons.compress.archivers.zip.** { *; }
-keep class org.apache.commons.io.** { *; }
-dontwarn org.apache.commons.compress.**
-dontwarn org.apache.commons.io.**
-dontwarn com.fasterxml.jackson.databind.**
