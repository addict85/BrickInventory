package ch.brickinventoryapp.datasync.di

import ch.brickinventoryapp.data.session.SessionWork
import ch.brickinventoryapp.dataapi.stock.OutboxState
import ch.brickinventoryapp.dataapi.stock.StockReconciliation
import ch.brickinventoryapp.datasync.EditingSender
import ch.brickinventoryapp.datasync.Reconcile
import ch.brickinventoryapp.datasync.ServerSender
import ch.brickinventoryapp.datasync.StoreStockReconciliation
import ch.brickinventoryapp.datasync.WorkManagerPlanner
import ch.brickinventoryapp.datasync.services.service.SessionWorkers
import ch.brickinventoryapp.offline.OutboxPlanner
import dagger.Binds
import dagger.Module
import dagger.hilt.InstallIn
import dagger.hilt.components.SingletonComponent

/** Sending the outbox: WorkManager plans, the sender talks to the server, Reconcile keeps the order. */
@Module
@InstallIn(SingletonComponent::class)
internal abstract class SyncModule {
    @Binds abstract fun planner(p: WorkManagerPlanner): OutboxPlanner

    @Binds abstract fun sender(s: ServerSender): EditingSender

    @Binds abstract fun outboxState(a: Reconcile): OutboxState

    @Binds abstract fun sessionWork(s: SessionWorkers): SessionWork

    @Binds abstract fun stock(s: StoreStockReconciliation): StockReconciliation
}
