package ch.brickinventoryapp.data.api

import ch.brickinventoryapp.contract.AcquisitionsResponse
import ch.brickinventoryapp.contract.DeleteWithQuantityResponse
import ch.brickinventoryapp.contract.GenericResponse
import ch.brickinventoryapp.contract.HouseholdInviteCheckResponse
import ch.brickinventoryapp.contract.HouseholdInviteResponse
import ch.brickinventoryapp.contract.HouseholdMembersResponse
import ch.brickinventoryapp.contract.HouseholdRedeemCheckRequest
import ch.brickinventoryapp.contract.HouseholdRedeemRequest
import ch.brickinventoryapp.contract.HouseholdStatusResponse
import ch.brickinventoryapp.contract.UpdateAcquisitionRequest
import retrofit2.Response
import retrofit2.http.Body
import retrofit2.http.DELETE
import retrofit2.http.GET
import retrofit2.http.POST
import retrofit2.http.PUT
import retrofit2.http.Path

/**
 * Purchases per set, part and figure as well as the household (HouseholdRepository).
 */
interface HouseholdApi {

    // Kaufpreis-Historie
    @GET("api/v2/sets/{setNumber}/acquisitions")
    suspend fun getAcquisitions(
        @Path("setNumber") setNumber: String
    ): Response<AcquisitionsResponse>

    @PUT("api/v2/sets/{setNumber}/acquisitions/{acqId}")
    suspend fun updateAcquisition(
        @Path("setNumber") setNumber: String,
        @Path("acqId") acqId: Int,
        @Body body: UpdateAcquisitionRequest
    ): Response<GenericResponse>

    @DELETE("api/v2/sets/{setNumber}/acquisitions/{acqId}")
    suspend fun deleteAcquisition(
        @Path("setNumber") setNumber: String,
        @Path("acqId") acqId: Int
    ): Response<GenericResponse>

    // Parts acquisitions
    @GET("api/v2/parts/{partNumber}/{colorId}/acquisitions")
    suspend fun getPartAcquisitions(
        @Path("partNumber") partNumber: String,
        @Path("colorId") colorId: Int
    ): Response<AcquisitionsResponse>

    @PUT("api/v2/parts/{partNumber}/{colorId}/acquisitions/{id}")
    suspend fun updatePartAcquisition(
        @Path("partNumber") partNumber: String,
        @Path("colorId") colorId: Int,
        @Path("id") id: Int,
        @Body body: UpdateAcquisitionRequest
    ): Response<GenericResponse>

    @DELETE("api/v2/parts/{partNumber}/{colorId}/acquisitions/{id}")
    suspend fun deletePartAcquisition(
        @Path("partNumber") partNumber: String,
        @Path("colorId") colorId: Int,
        @Path("id") id: Int
    ): Response<DeleteWithQuantityResponse>

    // Minifig acquisitions
    @GET("api/v2/minifigs/{figNumber}/acquisitions")
    suspend fun getFigAcquisitions(
        @Path("figNumber") figNumber: String
    ): Response<AcquisitionsResponse>

    @PUT("api/v2/minifigs/{figNumber}/acquisitions/{id}")
    suspend fun updateFigAcquisition(
        @Path("figNumber") figNumber: String,
        @Path("id") id: Int,
        @Body body: UpdateAcquisitionRequest
    ): Response<GenericResponse>

    @DELETE("api/v2/minifigs/{figNumber}/acquisitions/{id}")
    suspend fun deleteFigAcquisition(
        @Path("figNumber") figNumber: String,
        @Path("id") id: Int
    ): Response<DeleteWithQuantityResponse>

    // ── Household: link accounts ──────────────────────────────────────────────
    //
    // BOTH sides must agree: the main account creates an
    // invitation code, the other account redeems it in ITS settings.
    @GET("api/v2/settings/household")
    suspend fun getHousehold(): Response<HouseholdStatusResponse>

    @POST("api/v2/settings/household/invite")
    suspend fun createHouseholdInvite(): Response<HouseholdInviteResponse>

    @POST("api/v2/settings/household/redeem/check")
    suspend fun checkHouseholdInvite(
        @Body body: HouseholdRedeemCheckRequest
    ): Response<HouseholdInviteCheckResponse>

    @POST("api/v2/settings/household/redeem")
    suspend fun redeemHouseholdInvite(
        @Body body: HouseholdRedeemRequest
    ): Response<GenericResponse>

    @POST("api/v2/settings/household/unlink")
    suspend fun unlinkHousehold(
        @Body body: Map<String, Int>
    ): Response<GenericResponse>

    @POST("api/v2/settings/household/former/dismiss")
    suspend fun discardSeparateAccount(
        @Body body: Map<String, Int>
    ): Response<GenericResponse>

    /** Accounts of the household — for account filter, account selection and moving. */
    @GET("api/v2/sets/household-members")
    suspend fun getHouseholdMembers(): Response<HouseholdMembersResponse>
}
