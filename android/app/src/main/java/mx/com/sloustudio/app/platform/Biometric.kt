package mx.com.sloustudio.app.platform

import android.content.Context
import android.content.ContextWrapper
import android.os.Build
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyPermanentlyInvalidatedException
import android.security.keystore.KeyProperties
import android.util.Base64
import android.util.Log
import androidx.biometric.BiometricManager
import androidx.biometric.BiometricManager.Authenticators.BIOMETRIC_STRONG
import androidx.biometric.BiometricPrompt
import androidx.compose.foundation.layout.Column
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.platform.LocalContext
import androidx.core.content.ContextCompat
import androidx.fragment.app.FragmentActivity
import kotlinx.coroutines.launch
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.serialization.Serializable
import mx.com.sloustudio.app.data.Api
import mx.com.sloustudio.app.data.ApiError
import mx.com.sloustudio.app.ui.components.ToggleRow
import mx.com.sloustudio.app.ui.theme.Slou
import java.security.KeyStore
import java.util.UUID
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec
import kotlin.coroutines.resume

// "Entrar con huella o rostro", the Android side of Face ID (ios/SLOU/Login.swift ·
// FaceID): same server contract, a 90-day device token per install. The token
// is sealed with an AES-GCM Keystore key that only a strong biometric unlocks,
// per use; enrolling a new fingerprint or face invalidates the key (iOS:
// .biometryCurrentSet). Only the ciphertext and its IV are stored.
object Biometric {
    private const val KEY_ALIAS = "slou_device_token"
    private const val PREFS = "slou_biometric"
    private const val DEVICE_ID = "device_id"
    private const val TOKEN = "token"
    private const val IV = "iv"
    private const val OWNER = "owner"
    private const val ROTATABLE = "rotatable"

    private lateinit var appContext: Context
    private val prefs by lazy { appContext.getSharedPreferences(PREFS, Context.MODE_PRIVATE) }

    fun init(context: Context) {
        appContext = context.applicationContext
    }

    /** A strong biometric is enrolled on this phone. */
    val available: Boolean
        get() = BiometricManager.from(appContext).canAuthenticate(BIOMETRIC_STRONG) == BiometricManager.BIOMETRIC_SUCCESS

    /** Whether a token is saved, without asking for the finger or the face. */
    val saved: Boolean get() = prefs.contains(TOKEN)

    /** A shared phone must never offer the previous account's token. */
    fun retainFor(userId: String) {
        if (saved && prefs.getString(OWNER, null) != userId) remove()
    }

    /** One id per install, sent with the token so the server keeps one per device. */
    val deviceId: String
        get() = prefs.getString(DEVICE_ID, null) ?: UUID.randomUUID().toString().also { prefs.edit().putString(DEVICE_ID, it).apply() }

    @Serializable private data class Issued(val token: String)
    @Serializable private data class DeviceExchange(val token: String, val rotate: Boolean = false)
    @Serializable private data class DeviceSignedIn(val token: String? = null)

    /**
     * After she says yes: the server issues a token for this device and her
     * finger or face seals it here. False if she cancels the prompt (the
     * server's token is dropped again).
     */
    suspend fun enroll(activity: FragmentActivity, userId: String): Boolean {
        val issued = Api.postFor<Issued, Map<String, String>>("/auth/device/register", mapOf("deviceId" to deviceId, "name" to Build.MODEL))
        val cipher = try {
            Cipher.getInstance(TRANSFORMATION).apply { init(Cipher.ENCRYPT_MODE, key(fresh = true)) }
        } catch (e: Exception) {
            Log.w("SLOU", "biometric key unavailable", e)
            runCatching { forgetOnServer() }
            throw ApiError(0, "biometric_unavailable")
        }
        val ok = prompt(activity, cipher)
        if (ok == null) {
            runCatching { forgetOnServer() }
            return false
        }
        val sealed = try {
            ok.doFinal(issued.token.toByteArray())
        } catch (e: Exception) {
            runCatching { forgetOnServer() }
            throw ApiError(0, "biometric_unavailable")
        }
        prefs.edit()
            .putString(TOKEN, Base64.encodeToString(sealed, Base64.NO_WRAP))
            .putString(IV, Base64.encodeToString(ok.iv, Base64.NO_WRAP))
            .putString(OWNER, userId)
            .putBoolean(ROTATABLE, Build.VERSION.SDK_INT >= Build.VERSION_CODES.R)
            .apply()
        return true
    }

    /** Off: forget it here and on the server. */
    suspend fun forget() {
        remove()
        forgetOnServer()
    }

    private suspend fun forgetOnServer() = Api.post("/auth/device/forget", mapOf("deviceId" to deviceId))

    /**
     * Her finger or face passed: trade the token for a session. False if she
     * cancels. A token the server no longer knows, or a key a new enrollment
     * invalidated, is dropped and the ApiError (401) is thrown.
     * Newly enrolled keys (API 30+) request a rotated token and reseal it inside
     * the brief strong-biometric window without showing a second prompt.
     */
    suspend fun signIn(activity: FragmentActivity): Boolean {
        val sealed = prefs.getString(TOKEN, null) ?: return false
        val iv = prefs.getString(IV, null) ?: return false
        val owner = prefs.getString(OWNER, null)
        val canRotate = prefs.getBoolean(ROTATABLE, false) && Build.VERSION.SDK_INT >= Build.VERSION_CODES.R
        val cipher = try {
            Cipher.getInstance(TRANSFORMATION).apply {
                init(Cipher.DECRYPT_MODE, key(fresh = false), GCMParameterSpec(128, Base64.decode(iv, Base64.NO_WRAP)))
            }
        } catch (e: Exception) {
            // KeyPermanentlyInvalidatedException: a fingerprint or face was added.
            if (e !is KeyPermanentlyInvalidatedException) Log.w("SLOU", "biometric key unavailable", e)
            remove()
            throw ApiError(401, "device_expired")
        }
        val ok = prompt(activity, cipher) ?: return false
        val token = try {
            String(ok.doFinal(Base64.decode(sealed, Base64.NO_WRAP)))
        } catch (e: Exception) {
            Log.w("SLOU", "biometric token unreadable", e)
            remove()
            throw ApiError(401, "device_expired")
        }
        try {
            val res = Api.postFor<DeviceSignedIn, DeviceExchange>("/auth/device", DeviceExchange(token = token, rotate = canRotate))
            if (canRotate && !res.token.isNullOrEmpty()) {
                val resealed = runCatching {
                    val enc = Cipher.getInstance(TRANSFORMATION).apply { init(Cipher.ENCRYPT_MODE, key(fresh = false)) }
                    Pair(Base64.encodeToString(enc.doFinal(res.token.toByteArray()), Base64.NO_WRAP), Base64.encodeToString(enc.iv, Base64.NO_WRAP))
                }.getOrNull()
                if (resealed != null) {
                    prefs.edit().putString(TOKEN, resealed.first).putString(IV, resealed.second).apply {
                        if (owner != null) putString(OWNER, owner)
                    }.apply()
                } else {
                    // Server rotated the token but local reseal missed the window; drop stale ciphertext.
                    remove()
                }
            }
            return true
        } catch (e: ApiError) {
            if (e.status == 401) remove()
            throw e
        }
    }

    /** Drops the token and its key from this phone. */
    fun remove() {
        prefs.edit().remove(TOKEN).remove(IV).remove(OWNER).remove(ROTATABLE).apply()
        runCatching { keyStore().deleteEntry(KEY_ALIAS) }
    }

    // ---------- Keystore and prompt ----------

    private const val TRANSFORMATION = "AES/GCM/NoPadding"

    private fun keyStore() = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }

    private fun key(fresh: Boolean): SecretKey {
        val store = keyStore()
        if (fresh) store.deleteEntry(KEY_ALIAS)
        (store.getKey(KEY_ALIAS, null) as? SecretKey)?.let { return it }
        if (!fresh) throw KeyPermanentlyInvalidatedException()
        val spec = KeyGenParameterSpec.Builder(KEY_ALIAS, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
            .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
            .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
            .setKeySize(256)
            .setUserAuthenticationRequired(true)
            .setInvalidatedByBiometricEnrollment(true)
            .apply {
                // Strong biometric only (no device PIN fallback), with a 15-second window so a rotated token can be resealed immediately.
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) setUserAuthenticationParameters(15, KeyProperties.AUTH_BIOMETRIC_STRONG)
            }
            .build()
        return KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore").run { init(spec); generateKey() }
    }

    /** The system prompt; the cipher it unlocks, or null when she backs out. */
    private suspend fun prompt(activity: FragmentActivity, cipher: Cipher): Cipher? = suspendCancellableCoroutine { done ->
        val callback = object : BiometricPrompt.AuthenticationCallback() {
            override fun onAuthenticationSucceeded(result: BiometricPrompt.AuthenticationResult) {
                if (done.isActive) done.resume(result.cryptoObject?.cipher)
            }

            override fun onAuthenticationError(errorCode: Int, errString: CharSequence) {
                Log.d("SLOU", "biometric prompt closed ($errorCode): $errString")
                if (done.isActive) done.resume(null)
            }
        }
        val prompt = BiometricPrompt(activity, ContextCompat.getMainExecutor(activity), callback)
        val info = BiometricPrompt.PromptInfo.Builder()
            .setTitle("Entrar a SLOU")
            .setNegativeButtonText("Cancelar")
            .setAllowedAuthenticators(BIOMETRIC_STRONG)
            .build()
        prompt.authenticate(info, BiometricPrompt.CryptoObject(cipher))
        done.invokeOnCancellation { prompt.cancelAuthentication() }
    }
}

/** The activity behind a Compose context (BiometricPrompt needs a FragmentActivity). */
fun Context.fragmentActivity(): FragmentActivity? {
    var c: Context? = this
    while (c is ContextWrapper) {
        if (c is FragmentActivity) return c
        c = c.baseContext
    }
    return null
}

/** Cuenta (and the staff menu): switch fingerprint or face sign-in on or off for this phone. */
@Composable
fun BiometricToggle(userId: String?) {
    if (userId == null) return
    if (!Biometric.available) return
    val activity = LocalContext.current.fragmentActivity() ?: return
    val scope = rememberCoroutineScope()
    var on by remember(userId) { mutableStateOf(Biometric.saved) }
    var busy by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }
    Column {
        ToggleRow(on, { want ->
            if (busy) return@ToggleRow
            scope.launch {
                busy = true
                try {
                    if (want) Biometric.enroll(activity, userId) else runCatching { Biometric.forget() }
                    error = null
                } catch (_: ApiError) {
                    error = "No se pudo activar la huella o el rostro."
                }
                on = Biometric.saved
                busy = false
            }
        }, "Entrar con huella o rostro")
        if (error != null) Text(error!!, style = MaterialTheme.typography.bodySmall, color = Slou.danger)
    }
}
