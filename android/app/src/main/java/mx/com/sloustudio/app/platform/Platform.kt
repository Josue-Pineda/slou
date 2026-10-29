package mx.com.sloustudio.app.platform

import android.content.Context
import android.graphics.Bitmap
import android.util.Log
import androidx.credentials.CredentialManager
import androidx.credentials.CustomCredential
import androidx.credentials.GetCredentialRequest
import androidx.credentials.exceptions.GetCredentialCancellationException
import androidx.credentials.exceptions.GetCredentialException
import com.google.android.gms.common.moduleinstall.ModuleInstall
import com.google.android.gms.common.moduleinstall.ModuleInstallRequest
import com.google.android.libraries.identity.googleid.GetSignInWithGoogleOption
import com.google.mlkit.common.MlKitException
import com.google.android.libraries.identity.googleid.GoogleIdTokenCredential
import com.google.mlkit.vision.barcode.common.Barcode
import com.google.mlkit.vision.codescanner.GmsBarcodeScannerOptions
import com.google.mlkit.vision.codescanner.GmsBarcodeScanning
import com.google.zxing.BarcodeFormat
import com.google.zxing.EncodeHintType
import com.google.zxing.qrcode.QRCodeWriter
import kotlinx.coroutines.suspendCancellableCoroutine
import mx.com.sloustudio.app.data.ApiError
import kotlin.coroutines.resume

// What the phone itself provides: Google's account sheet, the camera's QR
// reader and drawing a QR. The iPhone counterparts are StaffLogin.swift,
// VisionKit's DataScanner and CoreImage.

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

object QrScanner {
    /** Thrown while Play services is still downloading the scanner (first use on a phone). */
    class NotReady : Exception()

    /**
     * Asks Play services for the scanner's module ahead of time (the manifest
     * asks for it at install, but only Play Store installs honor that).
     */
    fun prepare(context: Context) {
        val request = ModuleInstallRequest.newBuilder().addApi(GmsBarcodeScanning.getClient(context)).build()
        ModuleInstall.getClient(context).installModules(request)
            .addOnFailureListener { Log.w("SLOU", "code scanner module request failed", it) }
    }

    /**
     * Google's code scanner, served by Play services: its own camera screen,
     * so the app needs no camera permission. Null when she backs out; throws
     * when the scanner is not available on this phone.
     */
    suspend fun scan(context: Context): String? = suspendCancellableCoroutine { done ->
        val options = GmsBarcodeScannerOptions.Builder().setBarcodeFormats(Barcode.FORMAT_QR_CODE).build()
        GmsBarcodeScanning.getClient(context, options).startScan()
            .addOnSuccessListener { done.resume(it.rawValue) }
            .addOnCanceledListener { done.resume(null) }
            .addOnFailureListener {
                val code = (it as? MlKitException)?.errorCode
                Log.w("SLOU", "code scanner failed ($code)", it)
                // Leaving the scanner with the Back gesture comes as a failure too
                // (INTERNAL, "Failed to scan code"), so any other failure counts as
                // her backing out: the paste field stays right there.
                if (code == MlKitException.UNAVAILABLE) done.resumeWith(Result.failure(NotReady())) else done.resume(null)
            }
    }
}

object QrImage {
    /** A crisp QR for `text`, black on white, `size` pixels square. */
    fun bitmap(text: String, size: Int = 660): Bitmap {
        val matrix = QRCodeWriter().encode(text, BarcodeFormat.QR_CODE, size, size, mapOf(EncodeHintType.MARGIN to 1))
        val pixels = IntArray(size * size) { i -> if (matrix[i % size, i / size]) 0xFF000000.toInt() else 0xFFFFFFFF.toInt() }
        return Bitmap.createBitmap(pixels, size, size, Bitmap.Config.ARGB_8888)
    }
}
