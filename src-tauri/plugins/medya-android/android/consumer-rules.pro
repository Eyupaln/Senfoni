# Senfoni medya eklentisi: uygulamanin R8 derlemesi bu kurallari uygular.
# Tauri eklentileri/yasam dongusu kancalari yansima ile bulunur; adlar degismemeli.
-keepattributes *Annotation*,Signature,InnerClasses,EnclosingMethod,RuntimeVisibleAnnotations

-keep class com.senfoni.medya.** { *; }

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
