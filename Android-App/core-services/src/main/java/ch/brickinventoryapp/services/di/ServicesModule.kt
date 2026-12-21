package ch.brickinventoryapp.services.di

import ch.brickinventoryapp.data.util.PartListGrants
import ch.brickinventoryapp.dataapi.alarm.PriceAlertRepository
import ch.brickinventoryapp.dataapi.collection.CsvImportRunner
import ch.brickinventoryapp.dataapi.device.AlarmPlanner
import ch.brickinventoryapp.services.alarm.PriceAlertPass
import ch.brickinventoryapp.services.alarm.WorkManagerAlarmPlanner
import ch.brickinventoryapp.services.service.ProviderGrants
import ch.brickinventoryapp.services.service.WorkManagerCsvImportRunner
import dagger.Binds
import dagger.Module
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
}
