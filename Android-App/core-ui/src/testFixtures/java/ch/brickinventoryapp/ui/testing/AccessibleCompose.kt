package ch.brickinventoryapp.ui.testing

import android.os.Build
import androidx.activity.ComponentActivity
import androidx.compose.ui.test.junit4.AndroidComposeTestRule
import androidx.compose.ui.test.junit4.ComposeContentTestRule
import androidx.compose.ui.test.junit4.accessibility.enableAccessibilityChecks
import androidx.test.ext.junit.rules.ActivityScenarioRule

/**
 * The screen tests' compose rules with the Accessibility Test Framework switched on: every action checks the
 * whole window for missing names, small targets and weak contrast, and a finding turns the test red where it
 * tapped. One place, so no screen test can forget it; detekt (ComposeRuleWithChecks) forbids the plain rules.
 */
fun createComposeRule(): ComposeContentTestRule =
    androidx.compose.ui.test.junit4.v2.createComposeRule().also(::checkAccessibility)

/** As [createComposeRule], for a test that needs its own activity (Hilt, MainActivity, window size). */
inline fun <reified A : ComponentActivity> createAndroidComposeRule(): AndroidComposeTestRule<ActivityScenarioRule<A>, A> =
    androidx.compose.ui.test.junit4.v2.createAndroidComposeRule<A>().also(::checkAccessibility)

/** ATF hooks into the platform from API 34 on; a test pinned to an older SDK (@Config) runs without the checks. */
fun checkAccessibility(rule: ComposeContentTestRule) {
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) rule.enableAccessibilityChecks()
}
