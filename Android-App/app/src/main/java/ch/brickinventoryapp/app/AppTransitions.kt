package ch.brickinventoryapp.app

import androidx.compose.animation.AnimatedContentTransitionScope
import androidx.compose.animation.EnterTransition
import androidx.compose.animation.ExitTransition
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.scaleOut
import androidx.compose.animation.slideInHorizontally
import androidx.compose.animation.slideOutHorizontally
import androidx.navigation.NavBackStackEntry

/**
 * The page transitions of the app's NavHost. Short and subtle: the default (700 ms crossfade) felt sluggish.
 * The back gesture seeks [popExit] with the finger, so a detail or page shrinks and moves aside while the page
 * below shows through: the preview Material asks of predictive back, and a cancelled swipe springs back.
 */
internal object AppTransitions {
    private const val MS = 220
    private const val PREVIEW_SCALE = 0.9f

    val enter: AnimatedContentTransitionScope<NavBackStackEntry>.() -> EnterTransition =
        { fadeIn(tween(MS)) + slideInHorizontally(tween(MS)) { it / 16 } }
    val exit: AnimatedContentTransitionScope<NavBackStackEntry>.() -> ExitTransition = { fadeOut(tween(MS / 2)) }
    val popEnter: AnimatedContentTransitionScope<NavBackStackEntry>.() -> EnterTransition = { fadeIn(tween(MS)) }
    val popExit: AnimatedContentTransitionScope<NavBackStackEntry>.() -> ExitTransition = {
        fadeOut(tween(MS / 2)) + slideOutHorizontally(tween(MS)) { it / 16 } + scaleOut(tween(MS), targetScale = PREVIEW_SCALE)
    }
}
