package ch.brickinventoryapp.datashare

import ch.brickinventoryapp.dataapi.share.SharedCollection
import ch.brickinventoryapp.dataapi.share.SharedContent
import ch.brickinventoryapp.dataapi.share.SharedPdfs
import ch.brickinventoryapp.dataapi.share.SharedPieces
import ch.brickinventoryapp.dataapi.share.SharedValues
import javax.inject.Inject
import javax.inject.Singleton

/**
 * What the guest screens read of a share, one reader per part of the owner's app over the access in
 * [ShareRepositoryImpl]: a route added to one part touches one file, not a class that knows all of them.
 */
@Singleton
internal class SharedContentImpl @Inject constructor(private val access: ShareRepositoryImpl) :
    SharedContent,
    SharedCollection by SharedCollectionReader(access),
    SharedPieces by SharedPiecesReader(access),
    SharedValues by SharedValuesReader(access),
    SharedPdfs by access {
    override suspend fun image(id: String, address: String): ByteArray? = access.image(id, address)
}
