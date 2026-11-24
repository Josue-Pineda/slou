package mx.com.sloustudio.app.data

import android.content.Context
import android.content.SharedPreferences
import okhttp3.Cookie
import okhttp3.CookieJar
import okhttp3.HttpUrl
import okhttp3.HttpUrl.Companion.toHttpUrl

// Only the API's host is stored or sent. Kiosk mode discards ordinary sign-in
// cookies, including late responses from requests started before activation.
class SessionCookies private constructor(private val prefs: SharedPreferences?) : CookieJar {
    constructor(context: Context) : this(context.getSharedPreferences("slou_cookies", Context.MODE_PRIVATE))
    private val home = ApiConfig.base.toHttpUrl()
    private val jar = mutableMapOf<String, Cookie>()
    @get:Synchronized var kioskActive = prefs?.getBoolean(KIOSK_MODE, false) == true; private set

    init {
        prefs?.getStringSet(KEY, emptySet()).orEmpty().mapNotNull { Cookie.parse(home, it) }.forEach { jar[it.name] = it }
        kioskActive = kioskActive || KIOSK_COOKIE in jar
        if (kioskActive) jar.remove(USER_COOKIE)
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

    private fun persist() {
        prefs?.edit()?.putStringSet(KEY, jar.values.map { it.toString() }.toSet())
            ?.putBoolean(KIOSK_MODE, kioskActive)?.apply()
    }

    companion object {
        fun inMemory() = SessionCookies(null)
        private const val KEY = "cookies"
        private const val KIOSK_MODE = "kiosk_active"
        private const val KIOSK_COOKIE = "slou_kiosk"
        private const val USER_COOKIE = "slou_session"
    }
}
