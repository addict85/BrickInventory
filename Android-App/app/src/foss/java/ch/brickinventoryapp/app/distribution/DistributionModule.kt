package ch.brickinventoryapp.app.distribution

import ch.brickinventoryapp.ui.screens.FrameReaders
import ch.brickinventoryapp.ui.screens.ZxingFrameReaders
import dagger.Module
import dagger.Provides
import dagger.hilt.InstallIn
import dagger.hilt.components.SingletonComponent

/** Distribution `foss`: ZXing reads codes, and without a free text recognition the scanner reads barcodes only. */
@Module
@InstallIn(SingletonComponent::class)
internal object DistributionModule {
    @Provides
    fun frameReaders(): FrameReaders = ZxingFrameReaders()
}
