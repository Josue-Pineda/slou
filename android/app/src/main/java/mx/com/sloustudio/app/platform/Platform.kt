package mx.com.sloustudio.app.platform

import android.content.Context
import android.util.Log
import androidx.credentials.CredentialManager
import androidx.credentials.CustomCredential
import androidx.credentials.GetCredentialRequest
import androidx.credentials.exceptions.GetCredentialCancellationException
import androidx.credentials.exceptions.GetCredentialException
import com.google.android.libraries.identity.googleid.GetSignInWithGoogleOption
import com.google.android.libraries.identity.googleid.GoogleIdTokenCredential
import mx.com.sloustudio.app.data.ApiError

// What the phone itself provides: Google's account sheet.
// The iPhone counterparts use AuthenticationServices.

object GoogleSignIn {
    /**
     * Google's own sheet (Credential Manager). The ID token's audience is
     * `serverClientId`, the web client the server already checks in
     * /auth/google; Google only answers if an Android OAuth client with this
     * app's package and signing SHA-1 exists in the same Cloud project.
     * Null when she closes the sheet.
     */
    suspend fun idToken(context: Context, serverClientId: String): String? {
        val request = GetCredentialRequest.Builder()
            .addCredentialOption(GetSignInWithGoogleOption.Builder(serverClientId).build())
            .build()
        return try {
            val credential = CredentialManager.create(context).getCredential(context, request).credential
            if (credential is CustomCredential && credential.type == GoogleIdTokenCredential.TYPE_GOOGLE_ID_TOKEN_CREDENTIAL) {
                GoogleIdTokenCredential.createFrom(credential.data).idToken
            } else throw ApiError(0, "invalid_credential")
        } catch (_: GetCredentialCancellationException) {
            null
        } catch (e: GetCredentialException) {
            Log.w("SLOU", "Google sign-in failed: ${e.type} ${e.message}")
            throw ApiError(0, "google_failed")
        }
    }
}
