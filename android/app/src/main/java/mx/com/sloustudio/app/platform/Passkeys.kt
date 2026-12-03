package mx.com.sloustudio.app.platform

import android.content.Context
import android.os.Build
import android.util.Log
import androidx.credentials.CreatePublicKeyCredentialRequest
import androidx.credentials.CreatePublicKeyCredentialResponse
import androidx.credentials.CredentialManager
import androidx.credentials.GetCredentialRequest
import androidx.credentials.GetPublicKeyCredentialOption
import androidx.credentials.PublicKeyCredential
import androidx.credentials.exceptions.CreateCredentialCancellationException
import androidx.credentials.exceptions.CreateCredentialException
import androidx.credentials.exceptions.GetCredentialCancellationException
import androidx.credentials.exceptions.GetCredentialException
import androidx.credentials.exceptions.NoCredentialException
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import mx.com.sloustudio.app.data.Api
import mx.com.sloustudio.app.data.ApiError

// Native Android Passkeys backed by Credential Manager and the same /api/auth/passkeys/*
// WebAuthn endpoints the web app uses. Works with Google Password Manager and synced passkeys
// once /.well-known/assetlinks.json advertises delegate_permission/common.get_login_creds.
object Passkeys {
    /** Parse the server's { challengeId, options } envelope into its challengeId and raw JSON options string. */
    internal fun parseOptionsEnvelope(rawJson: String): Pair<String, String> {
        val obj = Api.json.parseToJsonElement(rawJson).jsonObject
        val challengeId = obj["challengeId"]?.jsonPrimitive?.content ?: throw ApiError(0, "invalid_passkey")
        val options = obj["options"]?.toString() ?: throw ApiError(0, "invalid_passkey")
        return challengeId to options
    }

    /** Build the JSON payload sent back to /auth/passkeys/{register,login}/verify. */
    internal fun buildVerifyPayload(challengeId: String, responseJson: String, name: String? = null): String {
        val parsed: JsonElement = Api.json.parseToJsonElement(responseJson)
        val payload: JsonObject = buildJsonObject {
            put("challengeId", JsonPrimitive(challengeId))
            put("response", parsed)
            if (!name.isNullOrBlank()) put("name", JsonPrimitive(name))
        }
        return payload.toString()
    }

    /**
     * Sign in with a Passkey saved in the phone's credential manager.
     * Returns true when a session was established, false if the user cancelled.
     */
    suspend fun signIn(context: Context): Boolean {
        val (challengeId, optionsJson) = parseOptionsEnvelope(Api.send("POST", "/auth/passkeys/login/options", "{}"))
        val request = GetCredentialRequest.Builder()
            .addCredentialOption(GetPublicKeyCredentialOption(optionsJson))
            .build()
        val cred = try {
            CredentialManager.create(context).getCredential(context, request).credential
        } catch (_: GetCredentialCancellationException) {
            return false
        } catch (_: NoCredentialException) {
            throw ApiError(404, "passkey_not_found")
        } catch (e: GetCredentialException) {
            Log.w("SLOU", "Passkey sign-in failed: ${e.type} ${e.message}")
            throw ApiError(0, "passkey_verify_failed")
        }
        if (cred !is PublicKeyCredential) throw ApiError(0, "invalid_passkey")
        Api.send("POST", "/auth/passkeys/login/verify", buildVerifyPayload(challengeId, cred.authenticationResponseJson))
        return true
    }

    /**
     * Register a new Passkey for the signed-in account.
     * Returns true when saved on the server, false if the user cancelled.
     */
    suspend fun register(context: Context, deviceName: String = Build.MODEL): Boolean {
        val (challengeId, optionsJson) = parseOptionsEnvelope(Api.send("POST", "/auth/passkeys/register/options", "{}"))
        val request = CreatePublicKeyCredentialRequest(optionsJson)
        val response = try {
            CredentialManager.create(context).createCredential(context, request)
        } catch (_: CreateCredentialCancellationException) {
            return false
        } catch (e: CreateCredentialException) {
            Log.w("SLOU", "Passkey register failed: ${e.type} ${e.message}")
            throw ApiError(0, "passkey_verify_failed")
        }
        if (response !is CreatePublicKeyCredentialResponse) throw ApiError(0, "invalid_passkey")
        Api.send("POST", "/auth/passkeys/register/verify", buildVerifyPayload(challengeId, response.registrationResponseJson, deviceName))
        return true
    }
}
