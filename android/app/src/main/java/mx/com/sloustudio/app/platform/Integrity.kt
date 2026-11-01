package mx.com.sloustudio.app.platform

import android.content.Context
import android.util.Base64
import com.google.android.play.core.integrity.IntegrityManagerFactory
import com.google.android.play.core.integrity.StandardIntegrityManager
import kotlinx.serialization.Serializable
import mx.com.sloustudio.app.data.Api
import mx.com.sloustudio.app.data.ApiError
import mx.com.sloustudio.app.data.LoginConfig
import java.security.MessageDigest

@Serializable data class IntegrityProof(val challengeId: String, val token: String)
@Serializable private data class IntegrityChallenge(val id: String, val challenge: String)

object Integrity {
    private var prepared: StandardIntegrityManager.StandardIntegrityTokenProvider? = null
    private var project: Long? = null
    suspend fun proof(context: Context, config: LoginConfig): IntegrityProof? {
        if (config.signup != "integrity") return null
        try {
            val number = config.integrityProjectNumber?.toLongOrNull() ?: throw ApiError(0, "bot_check_failed")
            if (project != number || prepared == null) {
                prepared = IntegrityManagerFactory.createStandard(context).prepareIntegrityToken(
                    StandardIntegrityManager.PrepareIntegrityTokenRequest.builder().setCloudProjectNumber(number).build()
                ).awaitResult()
                project = number
            }
            val challenge = Api.postFor<IntegrityChallenge, Map<String, String>>("/attest/challenge", emptyMap())
            val hash = Base64.encodeToString(MessageDigest.getInstance("SHA-256").digest(challenge.challenge.toByteArray()), Base64.URL_SAFE or Base64.NO_WRAP or Base64.NO_PADDING)
            val response = prepared!!.request(StandardIntegrityManager.StandardIntegrityTokenRequest.builder().setRequestHash(hash).build()).awaitResult()
            return IntegrityProof(challenge.id, response.token())
        } catch (_: Exception) {
            prepared = null
            throw ApiError(0, "bot_check_failed")
        }
    }
}
