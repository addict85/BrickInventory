-keepattributes *Annotation*
# Die API-Modelle werden umbenannt wie jede Klasse: Die Feldnamen im JSON
# stehen im erzeugten Serializer; Companion, serializer() und INSTANCE hält die Regel, die
# kotlinx-serialization-core mitbringt (META-INF/com.android.tools/r8). Die Bibliothek lädt
# selbst nichts über Namen, darum bleibt sie nicht mehr ganz stehen.
# tools/apk-check.py prüft am fertigen APK, dass ein Modell umbenannt ist.

# Navigation lädt den Typ eines Enum-Felds einer Route über seinen Namen (Class.forName);
# umbenannt fände es ihn nicht. core-model und core-ui-state sind reines Kotlin und kennen kein @Keep.
-keep enum ch.brickinventoryapp.model.domain.ItemKind { *; }
-keep enum ch.brickinventoryapp.model.domain.Condition { *; }
-keep enum ch.brickinventoryapp.uistate.ScannerOrigin { *; }

# ── ML Kit / Play Services ────────────────────────────────────────────────────
# ML Kit ist Closed Source und stark reflexionsbasiert (Registrar-Discovery über
# Manifest-Metadaten, interne Komponenten-Verdrahtung). Das aggressivere R8 unter
# AGP 9 verursachte nacheinander zwei Release-Crashes:
#   1. "Invalid component registrar … NoSuchMethodException: <init> []"
#   2. NPE auf internem Feld in BarcodeScanning.getClient()
# Chirurgische Regeln (nur Registrar-Konstruktoren) reichten nicht — daher werden
# die ML-Kit-Pakete komplett vom Shrinking/Optimieren ausgenommen. Kostet etwas
# APK-Grösse, ist aber der zuverlässige, etablierte Gone für ML Kit + R8 full mode.
-keep class com.google.mlkit.** { *; }
-keep class com.google.android.gms.internal.mlkit_vision_barcode.** { *; }
-keep class com.google.android.gms.internal.mlkit_vision_common.** { *; }
-keep class com.google.android.gms.internal.mlkit_common.** { *; }
# Bewusst breit: Code von Google, kein eigener; sein Plaintext verrät
# nichts über die App. Enger gefasst kamen die beiden Abstürze oben.
-keep class com.google.android.gms.common.** { *; }
-keep class * implements com.google.firebase.components.ComponentRegistrar {
    <init>();
}
-dontwarn com.google.mlkit.**
-dontwarn com.google.android.gms.**

# ── Own Worker: Konstruktor UND doWork() ──────────────────────────────────
# WorkManagers eigene Regel hält nur den Konstruktor; doWork() ruft allein das
# Framework, und R8 nahm es einmal samt allem Dahinter heraus (Preisalarm stumm).
# Nur diese beiden Glieder, nur im eigenen Baum: Der Rest wird geschrumpft und
# umbenannt wie jede andere Klasse. Geprüft am fertigen APK (tools/apk-check.py).
-keep class ch.brickinventoryapp.** extends androidx.work.ListenableWorker {
    public <init>(android.content.Context, androidx.work.WorkerParameters);
    *** doWork(...);
}

# ── Room's generated database implementations ───────────────────────────────
# Room loads them by name (Class.forName(…).getDeclaredConstructor()); nothing calls
# the no-arg constructor statically, so R8 full mode removed it and WorkManager failed
# with "WorkDatabase_Impl.<init> []". `extends` is transitive, so every Room database
# in this tree is covered, not only WorkDatabase_Impl. Checked in the APK (apk-check.py).
-keep class * extends androidx.room.RoomDatabase { <init>(); }

# ── Kein Logcat im Release ───────────────────────────────────────────────────
# util/AppLog.kt schreibt im Release ohnehin nichts. Diese Regel nimmt auch
# die Aufrufe der Bibliotheken heraus: Deren Texts nennen Adressen samt Abfrage
# und Ausnahmen, und Logcat liest jeder mit adb oder einem Fehlerbericht mit.
-assumenosideeffects class android.util.Log {
    public static int v(...);
    public static int d(...);
    public static int i(...);
    public static int w(...);
    public static int e(...);
    public static int wtf(...);
    public static int println(...);
}
