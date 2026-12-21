package ch.brickinventoryapp.data.di

import ch.brickinventoryapp.data.util.AppCompatLanguage
import ch.brickinventoryapp.data.util.InstructionStore
import ch.brickinventoryapp.dataapi.instructions.InstructionFiles
import ch.brickinventoryapp.dataapi.language.AppLanguage
import ch.brickinventoryapp.resources.LocalizedLanguage
import dagger.Binds
import dagger.Module
import dagger.hilt.InstallIn
import dagger.hilt.components.SingletonComponent

/**
 * The base's own interfaces: language and instructions (binding and trust bind in core-data-remote). The area repositories bind in their
 * modules (core-data-account, -collection, -parts, -finances); whoever needs one does not see the implementation.
 */
@Module
@InstallIn(SingletonComponent::class)
internal abstract class RepositoryModule {

    @Binds abstract fun appLanguage(l: AppCompatLanguage): AppLanguage

    @Binds abstract fun localizedLanguage(l: AppCompatLanguage): LocalizedLanguage

    @Binds abstract fun instructionFiles(s: InstructionStore): InstructionFiles
}
