package mx.com.sloustudio.app.data

import android.content.Context
import android.content.SharedPreferences
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import android.util.Log
import okhttp3.Cookie
import okhttp3.CookieJar
import okhttp3.HttpUrl
import okhttp3.HttpUrl.Companion.toHttpUrl
import java.security.KeyStore
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

// Only the API's host is stored or sent. Kiosk mode discards ordinary sign-in
// cookies, including late responses from requests started before activation.
// Persisted cookies are sealed with an AndroidKeyStore AES-GCM key (no biometric
// prompt so cold launches restore the session seamlessly) and migrated from legacy
// plaintext entries on first launch.
class SessionCookies private constructor(
    private val prefs: SharedPreferences?,
    private val sealer: CookieSealer? = null,
) : CookieJar {
    constructor(context: Context) : this(
        context.getSharedPreferences("slou_cookies", Context.MODE_PRIVATE),
        KeystoreCookieSealer,
    )

    private val home = ApiConfig.base.toHttpUrl()
    private val jar = mutableMapOf<String, Cookie>()
    @get:Synchronized var kioskActive = prefs?.getBoolean(KIOSK_MODE, false) == true; private set

    init {
        val stored = readStoredCookies()
        stored.mapNotNull { Cookie.parse(home, it) }.forEach { jar[it.name] = it }
        kioskActive = kioskActive || KIOSK_COOKIE in jar
        if (kioskActive) jar.remove(USER_COOKIE)
        // Upgrade any legacy plaintext cookies into sealed storage immediately.
        if (prefs?.contains(LEGACY_KEY) == true) persist()
    }

    @Synchronized
    override fun saveFromResponse(url: HttpUrl, cookies: List<Cookie>) {
        if (url.host != home.host) return
        val now = System.currentTimeMillis()
        cookies.forEach { c ->
            if (c.expiresAt <= now) jar.remove(c.name)
            else {
                jar[c.name] = c
                if (c.name == KIOSK_COOKIE) kioskActive = true
            }
        }
        if (kioskActive) jar.remove(USER_COOKIE)
        persist()
    }

    @Synchronized
    override fun loadForRequest(url: HttpUrl): List<Cookie> {
        if (url.host != home.host) return emptyList()
        val now = System.currentTimeMillis()
        jar.values.removeAll { it.expiresAt < now }
        return jar.values.filter { it.matches(url) }
    }

    @Synchronized
    fun clear() {
        jar.clear()
        kioskActive = false
        persist()
    }

    private fun readStoredCookies(): List<String> {
        val p = prefs ?: return emptyList()
        val sealed = p.getString(SEALED_KEY, null)
        if (sealed != null && sealer != null) {
            val plain = sealer.unseal(sealed)
            if (plain != null) return plain.split('\n').filter { it.isNotEmpty() }
        }
        return p.getStringSet(LEGACY_KEY, emptySet()).orEmpty().toList()
    }

    private fun persist() {
        val p = prefs ?: return
        val raw = jar.values.map { it.toString() }
        val sealed = if (raw.isEmpty()) "" else sealer?.seal(raw.joinToString("\n"))
        val edit = p.edit().putBoolean(KIOSK_MODE, kioskActive)
        if (sealed != null) {
            if (sealed.isEmpty()) edit.remove(SEALED_KEY) else edit.putString(SEALED_KEY, sealed)
            edit.remove(LEGACY_KEY)
        } else {
            // Fallback only if Keystore is unavailable on a device.
            edit.putStringSet(LEGACY_KEY, raw.toSet())
        }
        edit.apply()
    }

    companion object {
        fun inMemory() = SessionCookies(null, null)
        private const val LEGACY_KEY = "cookies"
        private const val SEALED_KEY = "cookies_sealed"
        private const val KIOSK_MODE = "kiosk_active"
        private const val KIOSK_COOKIE = "slou_kiosk"
        private const val USER_COOKIE = "slou_session"
    }
}

internal interface CookieSealer {
    fun seal(plain: String): String?
    fun unseal(blob: String): String?
}

private object KeystoreCookieSealer : CookieSealer {
    private const val ALIAS = "slou_cookie_key"
    private const val TRANSFORMATION = "AES/GCM/NoPadding"

    private fun secretKey(): SecretKey {
        val ks = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
        (ks.getKey(ALIAS, null) as? SecretKey)?.let { return it }
        val spec = KeyGenParameterSpec.Builder(ALIAS, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
            .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
            .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
            .setKeySize(256)
            .build()
        return KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore").run { init(spec); generateKey() }
    }

    override fun seal(plain: String): String? = runCatching {
        val cipher = Cipher.getInstance(TRANSFORMATION).apply { init(Cipher.ENCRYPT_MODE, secretKey()) }
        val ct = cipher.doFinal(plain.toByteArray(Charsets.UTF_8))
        "${Base64.encodeToString(cipher.iv, Base64.NO_WRAP)}.${Base64.encodeToString(ct, Base64.NO_WRAP)}"
    }.onFailure { Log.w("SLOU", "cookie seal failed", it) }.getOrNull()

    override fun unseal(blob: String): String? = runCatching {
        val parts = blob.split('.', limit = 2)
        if (parts.size != 2) return null
        val iv = Base64.decode(parts[0], Base64.NO_WRAP)
        val ct = Base64.decode(parts[1], Base64.NO_WRAP)
        val cipher = Cipher.getInstance(TRANSFORMATION).apply { init(Cipher.DECRYPT_MODE, secretKey(), GCMParameterSpec(128, iv)) }
        String(cipher.doFinal(ct), Charsets.UTF_8)
    }.onFailure { Log.w("SLOU", "cookie unseal failed", it) }.getOrNull()
}
