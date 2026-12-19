package ch.brickinventoryapp.data.di

import ch.brickinventoryapp.data.account.AccountDataDeleter
import ch.brickinventoryapp.data.account.AccountDataDeletion
import ch.brickinventoryapp.data.account.BindingReset
import ch.brickinventoryapp.data.account.BindingSchedule
import ch.brickinventoryapp.data.account.RequestBindingImpl
import ch.brickinventoryapp.data.account.SignInBinding
import ch.brickinventoryapp.data.account.StepBindingImpl
import ch.brickinventoryapp.data.account.WorkManagerBinding
import ch.brickinventoryapp.data.device.SecurityLoginTrust
import ch.brickinventoryapp.data.device.SecurityPasskeyOrigin
import ch.brickinventoryapp.data.device.ServerTrustRepository
import ch.brickinventoryapp.data.util.AppCompatLanguage
import ch.brickinventoryapp.data.util.InstructionStore
import ch.brickinventoryapp.dataapi.device.LoginTrust
import ch.brickinventoryapp.dataapi.device.PasskeyOrigin
import ch.brickinventoryapp.dataapi.device.TrustRepository
import ch.brickinventoryapp.dataapi.instructions.InstructionFiles
import ch.brickinventoryapp.dataapi.language.AppLanguage
import ch.brickinventoryapp.dataapi.session.RequestBinding
import ch.brickinventoryapp.model.step.StepBinding
import ch.brickinventoryapp.resources.LocalizedLanguage
import dagger.Binds
import dagger.Module
import dagger.hilt.InstallIn
import dagger.hilt.components.SingletonComponent

/**
 * The base's own interfaces: binding, language, instructions, trust. The area repositories bind in their
 * modules (core-data-account, -collection, -parts, -finances); whoever needs one does not see the implementation.
 */
@Module
@InstallIn(SingletonComponent::class)
internal abstract class RepositoryModule {
    @Binds abstract fun accountData(l: AccountDataDeletion): AccountDataDeleter

    @Binds abstract fun stepBinding(s: StepBindingImpl): StepBinding

    @Binds abstract fun requestBinding(r: RequestBindingImpl): RequestBinding

    @Binds abstract fun bindingReset(r: RequestBindingImpl): BindingReset

    @Binds abstract fun signInBinding(r: RequestBindingImpl): SignInBinding

    @Binds abstract fun bindingSchedule(w: WorkManagerBinding): BindingSchedule

    @Binds abstract fun appLanguage(l: AppCompatLanguage): AppLanguage

    @Binds abstract fun localizedLanguage(l: AppCompatLanguage): LocalizedLanguage

    @Binds abstract fun instructionFiles(s: InstructionStore): InstructionFiles

    @Binds abstract fun trust(t: ServerTrustRepository): TrustRepository

    @Binds abstract fun passkeyOrigin(o: SecurityPasskeyOrigin): PasskeyOrigin

    @Binds abstract fun loginTrust(t: SecurityLoginTrust): LoginTrust
}
