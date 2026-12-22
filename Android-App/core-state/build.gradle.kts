import java.time.LocalDate

// What the areas share without knowing each other: the session (state.session), the scope (Scope.kt),
// texts, the foundation of the area ViewModels, the AppViewModel and the purchases of an entry
// (state.purchases) — without Compose; the surroundings of destinations live in core-ui-shell.
// What only the app knows (widget) comes in as an interface.
plugins {
    alias(libs.plugins.brickinventory.android.library)
    alias(libs.plugins.brickinventory.android.unittests)
    alias(libs.plugins.brickinventory.android.hilt)
    alias(libs.plugins.brickinventory.mutation)
}

android {
    namespace = "ch.brickinventoryapp.core.state"
    // The scope ViewModels' shared services (TestServices) for the areas' tests.
    testFixtures.enable = true
}

dependencies {
    api(project(":core-model"))
    implementation(project(":core-ui-state"))
    implementation(project(":core-data-api"))
    implementation(project(":core-resources"))
    implementation(libs.androidx.core.ktx)
    api(libs.androidx.lifecycle.runtime.ktx)
    // The ViewModels here are the public base of all scopes; whoever
    // extends them or starts them in a test needs ViewModel and viewModelScope.
    api(libs.androidx.lifecycle.viewmodel)

    testFixturesApi(testFixtures(project(":core-data")))
    // The area repositories without Hilt (test<Name>Repository), for the tests here and in every feature.
    testFixturesApi(testFixtures(project(":core-data-collection")))
    // The outbox's report to the screens (testStockReconciliation).
    testFixturesApi(testFixtures(project(":core-data-sync")))
    // Sessions and the sign-out fake build on their own coroutines.
    testFixturesImplementation(libs.kotlinx.coroutines.android)
    testFixturesImplementation(project(":core-data"))
    testFixturesImplementation(project(":core-data-remote"))
    testFixturesImplementation(project(":core-ui-state"))
    testFixturesImplementation(project(":core-offline"))
    // The tests assemble real repositories and the preview store; the main code sees only core-data-api.
    testImplementation(project(":core-data"))
    testImplementation(project(":core-data-remote"))
    // Trust tests hand real pin stores and certificate questions to the repository.
    testImplementation(project(":core-security"))
    // The test servers answer in the wire format.
    testImplementation(project(":core-contract"))
    testImplementation(testFixtures(project(":core-contract")))
    // The guard tests and the real address rules (NetworkAddressRules) behind the session.
    testImplementation(project(":core-network"))
    // OutboxSyncTest builds the store and the outbox in memory.
    testImplementation(project(":core-offline"))
    testImplementation(testFixtures(project(":core-offline")))
}

// Share links with the plaintext token (`t=`) open until LEGACY_TOKEN_LINKS_UNTIL (ShareLink.kt); the app refuses them
// afterwards on its own. Once the day has passed a release build stops, so the dead branch goes instead of lingering.
val legacyShareLinksGate = tasks.register("legacyShareLinksGate") {
    val source = layout.projectDirectory.file("src/main/java/ch/brickinventoryapp/state/ui/ShareLink.kt")
    inputs.file(source)
    doLast {
        val found = Regex("LEGACY_TOKEN_LINKS_UNTIL: String = \"(\\d{4}-\\d{2}-\\d{2})\"").find(source.asFile.readText())
            ?: throw GradleException("LEGACY_TOKEN_LINKS_UNTIL not found in ShareLink.kt")
        val until = LocalDate.parse(found.groupValues[1])
        if (!LocalDate.now().isAfter(until)) return@doLast
        throw GradleException("Share links with t= stopped opening after $until: remove the t= branch (ShareLink.kt, docs/APP-LINKS.md).")
    }
}
tasks.matching { it.name == "preReleaseBuild" }.configureEach { dependsOn(legacyShareLinksGate) }

// pitest (build-logic, Mutation.kt): the session, scope and error rules every area builds on.
// Tests on the test server stay out: pitest's minions do not run it (docs/CI.md).
mutation {
    targetClasses.add("ch.brickinventoryapp.state.*")
    excludedTests.addAll(
        listOf("RepoCacheFallbackTest", "ScopeTest", "ServerGuardTest", "BrickRepositoryErrorMappingTest").map { "ch.brickinventoryapp.state.$it" },
    )
    threshold.set(80)
}
