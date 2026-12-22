package ch.brickinventoryapp.datasync.services.di

import androidx.hilt.work.HiltWorkerFactory
import androidx.work.WorkerFactory
import ch.brickinventoryapp.data.util.PartListGrants
import ch.brickinventoryapp.dataapi.alarm.PriceAlertRepository
import ch.brickinventoryapp.dataapi.collection.CsvImportRunner
import ch.brickinventoryapp.dataapi.device.AlarmPlanner
import ch.brickinventoryapp.datasync.services.RenamedWorkerFactory
import ch.brickinventoryapp.datasync.services.alarm.PriceAlertPass
import ch.brickinventoryapp.datasync.services.alarm.WorkManagerAlarmPlanner
import ch.brickinventoryapp.datasync.services.service.ProviderGrants
import ch.brickinventoryapp.datasync.services.service.WorkManagerCsvImportRunner
import dagger.Binds
import dagger.Module
import dagger.Provides
import dagger.hilt.InstallIn
import dagger.hilt.components.SingletonComponent

/** In the services module, because core-data doesn't know its classes; the AlarmPlanner interface stays there. */
@Module
@InstallIn(SingletonComponent::class)
internal abstract class ServicesModule {
    @Binds abstract fun csvService(d: WorkManagerCsvImportRunner): CsvImportRunner

    @Binds abstract fun alarm(p: WorkManagerAlarmPlanner): AlarmPlanner

    @Binds abstract fun priceAlarms(d: PriceAlertPass): PriceAlertRepository

    @Binds abstract fun partListGrants(g: ProviderGrants): PartListGrants

    companion object {
        @Provides
        fun workerFactory(hilt: HiltWorkerFactory): WorkerFactory = RenamedWorkerFactory(hilt)
    }
}
