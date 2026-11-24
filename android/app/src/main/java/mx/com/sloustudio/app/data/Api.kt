package mx.com.sloustudio.app.data

import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import mx.com.sloustudio.app.BuildConfig
import okhttp3.HttpUrl.Companion.toHttpUrl
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody
import okhttp3.RequestBody.Companion.toRequestBody
import java.io.IOException
import java.util.concurrent.TimeUnit

// The same API the web app uses (worker/), with the same session cookie: the
// app is one more client of the studio's backend, not a copy of its data.
// Mirrors ios/SLOU/API.swift.
object ApiConfig {
    val base: String = BuildConfig.API_BASE.trimEnd('/')

    /** scheme://host[:port], what the server compares the Origin header against. */
    val origin: String = base.toHttpUrl().let { u ->
        val port = if (u.port == okhttp3.HttpUrl.defaultPort(u.scheme)) "" else ":${u.port}"
        "${u.scheme}://${u.host}$port"
    }

    fun page(path: String) = "$base/${path.trimStart('/')}"
}

class ApiError(val status: Int, val code: String) : Exception(code) {
    override val message: String
        get() = ApiErrors.messages[code] ?: "Algo salió mal ($code). Intenta de nuevo."
}

object Api {
    val json = Json {
        ignoreUnknownKeys = true   // new server fields never break the app; missing required ones do
        explicitNulls = false
        encodeDefaults = true
    }

    private lateinit var cookies: SessionCookies
    private val jsonType = "application/json".toMediaType()

    /** The one HTTP client: also loads the community photos (Coil), with the same headers. */
    val http: OkHttpClient by lazy {
        OkHttpClient.Builder()
            .cookieJar(cookies)    // the session cookie survives app restarts
            .callTimeout(20, TimeUnit.SECONDS)
            .addInterceptor { chain ->
                // The server only accepts writes from its own origin (CSRF guard for browsers).
                chain.proceed(
                    chain.request().newBuilder()
                        .header("Origin", ApiConfig.origin)
                        .header("Accept", "application/json")
                        .build()
                )
            }
            .build()
    }

    fun init(cookies: SessionCookies) {
        this.cookies = cookies
    }

    suspend inline fun <reified T> get(path: String): T = json.decodeFromString(send("GET", path, null))

    /** A POST whose answer the caller reads (iOS: `post(_, body:, as:)`). */
    suspend inline fun <reified T, reified B> postFor(path: String, body: B?): T =
        json.decodeFromString(send("POST", path, body?.let { json.encodeToString(it) }))

    /** A write whose answer the caller does not need. */
    suspend inline fun <reified B> post(path: String, body: B?) {
        send("POST", path, body?.let { json.encodeToString(it) })
    }

    suspend inline fun <reified B> patch(path: String, body: B) {
        send("PATCH", path, json.encodeToString(body))
    }

    suspend fun delete(path: String) {
        send("DELETE", path, null)
    }

    /** Sends raw bytes (a photo) and decodes the JSON answer. */
    suspend inline fun <reified T> upload(path: String, data: ByteArray, mime: String): T =
        json.decodeFromString(sendBytes(path, data.toRequestBody(mime.toMediaType())))

    suspend fun send(method: String, path: String, body: String?): String =
        // A POST without a body goes out empty and untyped, as from iOS.
        execute(method, path, body?.toRequestBody(jsonType) ?: if (method == "GET" || method == "DELETE") null else ByteArray(0).toRequestBody(null))

    suspend fun sendBytes(path: String, body: RequestBody): String = execute("POST", path, body)

    private suspend fun execute(method: String, path: String, body: RequestBody?): String = withContext(Dispatchers.IO) {
        // Resolved as a string so a query ("?date=…") stays a query.
        val request = Request.Builder().url("${ApiConfig.base}/api$path").method(method, body).build()
        val response = try {
            http.newCall(request).execute()
        } catch (_: IOException) {
            throw ApiError(0, "offline")
        }
        response.use {
            val text = it.body.string()
            if (!it.isSuccessful) throw ApiError(it.code, errorCode(text) ?: "http_${it.code}")
            text
        }
    }

    private fun errorCode(text: String): String? = runCatching {
        json.parseToJsonElement(text).jsonObject["error"]?.jsonPrimitive?.content
    }.getOrNull()

    val kioskActive get() = cookies.kioskActive
    fun clearSession() = cookies.clear()
}
