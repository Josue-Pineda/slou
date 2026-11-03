package mx.com.sloustudio.app.data

import android.content.Context
import okhttp3.Cookie
import okhttp3.CookieJar
import okhttp3.HttpUrl
import okhttp3.HttpUrl.Companion.toHttpUrl

// The server's session cookie (slou_session, httpOnly, revocable and without automatic client expiry),
// kept on this phone so she stays signed in across launches. Only the API's
// own host is ever stored or sent.
class SessionCookies(context: Context) : CookieJar {
    private val prefs = context.getSharedPreferences("slou_cookies", Context.MODE_PRIVATE)
    private val home = ApiConfig.base.toHttpUrl()
    private val jar = mutableMapOf<String, Cookie>()

    init {
        prefs.getStringSet(KEY, emptySet())!!.mapNotNull { Cookie.parse(home, it) }.forEach { jar[it.name] = it }
    }

    @Synchronized
    override fun saveFromResponse(url: HttpUrl, cookies: List<Cookie>) {
        if (url.host != home.host) return
        cookies.forEach { c -> if (c.expiresAt < System.currentTimeMillis()) jar.remove(c.name) else jar[c.name] = c }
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
        persist()
    }

    private fun persist() = prefs.edit().putStringSet(KEY, jar.values.map { it.toString() }.toSet()).apply()

    private companion object {
        const val KEY = "cookies"
    }
}
