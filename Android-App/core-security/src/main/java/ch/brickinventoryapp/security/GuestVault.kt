package ch.brickinventoryapp.security

import javax.inject.Qualifier

/** The vault of guest credentials for received shares, apart from the account's token (SecurityModule). */
@Qualifier
@Retention(AnnotationRetention.BINARY)
public annotation class GuestVault
