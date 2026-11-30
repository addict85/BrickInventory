package ch.brickinventoryapp.app

/**
 * Test files whose reading of source is structure, not behavior: module layout, build,
 * manifest, resources, workflow and bans over the whole tree. A check that asks what code
 * does belongs in a test that runs it; SourceRatchetTest counts everything else.
 */
internal val structureFiles: Map<String, String> = mapOf(
    "ModuleBoundariesTest.kt" to "module layout, dependencies and build tooling",
    "StringResourceParityTest.kt" to "the language files against each other",
    "NetworkSecurityTest.kt" to "network_security_config.xml and the manifest",
    "TargetSdkConfigTest.kt" to "SDK levels in build-logic and the manifest",
    "ServicePolishTest.kt" to "resources, manifest and ProGuard rules",
    "DesignTokensTest.kt" to "ban on fixed design values outside the theme",
    "CameraFocusConfigTest.kt" to "the camera setup lives in one place",
    "TileDimensionsTest.kt" to "tile dimensions live in one place, no fixed heights",
    "IconButtonLabelTest.kt" to "every icon button in the tree carries a label",
    "ApkNameTest.kt" to "Gradle and workflow name the same APK",
    "MessageChannelTest.kt" to "one snackbar channel in the whole tree",
    "LanguageTheMessagesTest.kt" to "texts only via the localized context",
    "ClientRendersOnlyTest.kt" to "ban on money sums in the UI",
    "SpacingScaleTest.kt" to "one spacing and one type scale",
    "NumericInputTest.kt" to "every number field uses NumericInput",
    "NumberFormatTest.kt" to "ban on hand-made amount formatting",
    "PercentFormatTest.kt" to "ban on hand-made percent formatting",
    "QuantityBadgeTest.kt" to "the badge lives in one place",
    "DarkTokensTest.kt" to "every design has its dark version",
    "ViewModelDesignTest.kt" to "no ViewModel inherits a context",
    "ScreenFetchesDataNotSelfTest.kt" to "screens do not reach the data layer",
    "NoFileWideStateTest.kt" to "ban on mutable state at file level",
    "NoEmojiTest.kt" to "ban on emoji",
    "ErrorMessageLayerTest.kt" to "the data layer forms no sentences",
    "DeadCodeTest.kt" to "every text and function is used",
    "AndroidWorkflowTest.kt" to "the CI workflow and the counter-check patches",
    "CounterChecksToolTest.kt" to "the counter-check tool works on files",
    "RepoReferencesInTestsTest.kt" to "tests name only calls that exist",
    "LazyGridItemKeyTest.kt" to "ban on keyless items in keyed lists",
    "InvariantsReferencesTest.kt" to "INVARIANTEN.md names only existing files",
    "ButtonWidthTest.kt" to "no button hides its label behind the spinner",
    "ActionReportsErrorTest.kt" to "every changing function in every ViewModel reports",
    "LogTest.kt" to "only the wrapper writes to logcat",
    "StockMigrationTest.kt" to "the checked-in database schema",
    "UiModelFigureTest.kt" to "every mapping file is in the list",
    "ColorGermanTest.kt" to "the same colour vocabulary as the web app",
    "SixteenKbAlignmentTest.kt" to "version catalog, manifest and packaging for 16 KB pages",
    "SetNumberCorpusTest.kt" to "the corpus file shared with the web app",
)

/** Single structure checks in files that otherwise check behavior: "File.kt: test name" to reason. */
internal val structureChecks: Map<String, String> = mapOf(
    "CameraXUpgradeTest.kt: CameraX is on a 16 KB capable version" to "version catalog",
    "ScannerPerformanceTest.kt: tapping focuses" to "the scanner uses the shared tapper (CameraSetupTest runs it)",
    "CameraXUpgradeTest.kt: the camera provider is fetched safely" to
        "a throwing camera provider cannot be produced in Robolectric; the try block is checked",
    "CatalogUsesLocalImagesTest.kt: every function with a resolveThumbUrl-fullUrl call declares serverUrl itself" to
        "rule over every image call",
    "ColorAloneTest.kt: whoever uses status colors is on the checked list" to "rule over every status colour",
    "ComposeLayoutRulesTest.kt: no FlowRow in a horizontal Row" to "ban",
    "EffectiveDesignTest.kt: the start does not flash white" to "themes.xml",
    "NumberPadTest.kt: whoever filters numbers also shows the number pad" to "rule over every field",
    "NumberPadTest.kt: whoever shows the number pad also filters" to "rule over every field",
    "ResourceAndCacheTest.kt: debug builds have a fixed version" to "build script",
    "ResourceAndCacheTest.kt: both camera screens release executor and ML Kit client" to
        "rule over every camera screen; ML Kit clients cannot be created under Robolectric",
    "ResourceAndCacheTest.kt: the version comes from Git, not from the clock" to "build script and workflow",
    "MediaAuthTest.kt: images are not loaded bypassing the ImageLoader" to "ban",
    "MediaAuthTest.kt: the app does not assemble image paths itself" to "ban",
    "MediaAuthTest.kt: no when over Result uses an else branch" to "ban",
    "MediaAuthTest.kt: every AsyncImage uses the injected ImageLoader" to "ban",
    "MediaAuthTest.kt: no UNUSED_PARAMETER suppress on an ImageLoader" to "ban",
    "PreviewStoreTest.kt: the manifest allows reading the network state" to "manifest",
    "PreviewStoreTest.kt: writing goes via a side file" to "atomic write; an abort in the middle cannot be produced in a test",
    "RejectedTest.kt: no snackbar gets the sentence past the rule" to "rule over every snackbar",
    "RejectedTest.kt: no file reads authToken or serverUrl bypassing the DataStore" to "ban",
    "SessionAndLifecycleTest.kt: the ImageLoader is a singleton from the DI module" to "DI module",
    "ScreenStateTest.kt: state entered by a human survives a rotation" to "rule over every screen",
    "ScreenStateTest.kt: running operation and scroll memory are NOT restored" to "rule over every screen",
    "ScreenStateTest.kt: passwords and codes are not saved in the bundle" to "rule over every screen",
    "ListFilterInStateTest.kt: no loader takes a list filter as a parameter" to "ban",
    "ListFilterInStateTest.kt: no search in the screen over a loaded list" to "ban",
    "OcrSetNumberTest.kt: text recognition runs ONLY when adding, not in the price comparison" to
        "which call sites switch it on; the camera with ML Kit cannot run under Robolectric, ScanDeciderTest runs the switch",
)
