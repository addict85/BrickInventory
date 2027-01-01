# Only annotations a reader can see at run time (Retrofit's on methods and parameters, defaults of
# annotation members) stay in the APK; the invisible ones serve only tools that ran before R8.
-keepattributes RuntimeVisibleAnnotations,RuntimeVisibleParameterAnnotations,RuntimeVisibleTypeAnnotations,AnnotationDefault
# API models are renamed like any class: JSON field names live in the generated serializer,
# and kotlinx-serialization-core's own R8 rule keeps Companion, serializer() and INSTANCE.
# tools/apk-check.py checks on the finished APK that a model is renamed.
# The classes themselves stay: Retrofit reads a call's answer type from the generic signature, and its
# own rule keeps only Response<…> around it. An answer whose fields nobody reads was dropped, the type
# became Object, and the call failed on the device before anything was sent (apk-check.py, point 5).
-keep,allowobfuscation,allowoptimization @kotlinx.serialization.Serializable class ch.brickinventoryapp.contract.**

# Navigation loads a route's enum field type by name (Class.forName); renamed, it is not found.
# core-model and core-ui-state are pure Kotlin and have no @Keep.
-keep enum ch.brickinventoryapp.model.domain.ItemKind { *; }
-keep enum ch.brickinventoryapp.model.domain.Condition { *; }
-keep enum ch.brickinventoryapp.uistate.ScannerOrigin { *; }

# ── ML Kit / Play Services ────────────────────────────────────────────────────
# ML Kit and Play Services ship their own consumer rules; keeping their packages whole only cost
# APK size. The registrars are found by name via manifest metadata, so their constructors stay.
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
