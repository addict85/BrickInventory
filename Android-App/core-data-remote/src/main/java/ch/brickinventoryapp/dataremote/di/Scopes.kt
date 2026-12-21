package ch.brickinventoryapp.dataremote.di

import ch.brickinventoryapp.model.coroutines.ApplicationScope
import ch.brickinventoryapp.model.coroutines.BrickDispatchers
import ch.brickinventoryapp.model.coroutines.Dispatcher
import kotlinx.coroutines.CoroutineDispatcher
import kotlinx.coroutines.CoroutineScope
import javax.inject.Inject

/**
 * For classes that Android creates itself (Application, services) and that are therefore
 * supplied via a field instead of a constructor: a type without a qualifier.
 */
public class Scopes @Inject constructor(
    @param:ApplicationScope public val application: CoroutineScope,
    @param:Dispatcher(BrickDispatchers.IO) public val io: CoroutineDispatcher,
    @param:Dispatcher(BrickDispatchers.Main) public val main: CoroutineDispatcher,
)
