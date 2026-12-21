package ch.brickinventoryapp.data.di

import javax.inject.Qualifier

// The clients core-data builds on core-data-remote's base (BaseClient, ApiClient lie there): typed
// qualifiers, so a typo does not compile and the IDE finds every user of a client.

/** The client for images: own dispatcher, HTTP cache, image hosts. */
@Qualifier
@Retention(AnnotationRetention.BINARY)
internal annotation class ImageClient

/** The client for server-sent events: without read timeout. */
@Qualifier
@Retention(AnnotationRetention.BINARY)
public annotation class SseClient
