-keepattributes *Annotation*
# API models are renamed like any class: JSON field names live in the generated serializer,
# and kotlinx-serialization-core's own R8 rule keeps Companion, serializer() and INSTANCE.
# tools/apk-check.py checks on the finished APK that a model is renamed.

# Navigation loads a route's enum field type by name (Class.forName); renamed, it is not found.
# core-model and core-ui-state are pure Kotlin and have no @Keep.
-keep enum ch.brickinventoryapp.model.domain.ItemKind { *; }
-keep enum ch.brickinventoryapp.model.domain.Condition { *; }
-keep enum ch.brickinventoryapp.uistate.ScannerOrigin { *; }

# ── ML Kit / Play Services ────────────────────────────────────────────────────
# ML Kit is closed source and heavily reflective (registrars found via manifest metadata).
# Narrower rules (registrar constructors only) still crashed release builds under R8 full
# mode, so its packages are kept whole; that costs some APK size.
-keep class com.google.mlkit.** { *; }
-keep class com.google.android.gms.internal.mlkit_vision_barcode.** { *; }
-keep class com.google.android.gms.internal.mlkit_vision_common.** { *; }
-keep class com.google.android.gms.internal.mlkit_common.** { *; }
# Deliberately broad: Google's code, not ours, so its names reveal nothing about the app.
-keep class com.google.android.gms.common.** { *; }
-keep class * implements com.google.firebase.components.ComponentRegistrar {
    <init>();
}
-dontwarn com.google.mlkit.**
-dontwarn com.google.android.gms.**

# ── Own workers: constructor AND doWork() ──────────────────────────────────
# WorkManager's own rule keeps only the constructor; only the framework calls doWork(), so R8
# could remove it with everything behind it. Just these two members, only in our own tree;
# checked on the finished APK (tools/apk-check.py).
-keep class ch.brickinventoryapp.** extends androidx.work.ListenableWorker {
    public <init>(android.content.Context, androidx.work.WorkerParameters);
    *** doWork(...);
}

# ── Room's generated database implementations ───────────────────────────────
# Room loads them by name (Class.forName(…).getDeclaredConstructor()); nothing calls the
# no-arg constructor statically, so R8 full mode may remove it. `extends` is transitive and
# covers every Room database, not only WorkDatabase_Impl. Checked in the APK (apk-check.py).
-keep class * extends androidx.room.RoomDatabase { <init>(); }

# ── No Logcat in release ─────────────────────────────────────────────────────
# util/AppLog.kt writes nothing in release anyway; this also strips the libraries' calls:
# their texts name addresses with query strings, and anyone with adb or a bug report reads Logcat.
-assumenosideeffects class android.util.Log {
    public static int v(...);
    public static int d(...);
    public static int i(...);
    public static int w(...);
    public static int e(...);
    public static int wtf(...);
    public static int println(...);
}
