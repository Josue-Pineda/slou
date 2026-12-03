package mx.com.sloustudio.app.platform

import android.Manifest
import android.app.AlarmManager
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat
import com.google.android.gms.tasks.Task
import com.google.firebase.messaging.FirebaseMessaging
import com.google.firebase.messaging.FirebaseMessagingService
import com.google.firebase.messaging.RemoteMessage
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withTimeoutOrNull
import kotlinx.serialization.Serializable
import mx.com.sloustudio.app.MainActivity
import mx.com.sloustudio.app.R
import mx.com.sloustudio.app.data.Api
import mx.com.sloustudio.app.data.Schedule
import java.time.LocalDateTime
import java.time.ZoneId
import java.util.UUID
import kotlin.coroutines.resume
import kotlin.coroutines.resumeWithException

internal suspend fun <T> Task<T>.awaitResult(): T = suspendCancellableCoroutine { c ->
    addOnSuccessListener { if (c.isActive) c.resume(it) }
    addOnFailureListener { if (c.isActive) c.resumeWithException(it) }
    addOnCanceledListener { c.cancel() }
}

// Shared by Firebase, Account and the local alarm. No reminders survive sign-out.
object Reminders {
    private lateinit var context: Context
    private val prefs get() = context.getSharedPreferences("reminders", Context.MODE_PRIVATE)
    private val mutex = Mutex()
    val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)
    var enabled by mutableStateOf(false); private set
    var busy by mutableStateOf(false); private set
    var status by mutableStateOf<String?>(null); private set
    var openClasses by mutableStateOf(false)
    var openTab by mutableStateOf<String?>(null)
    /** Contextual prompt shown once right after the client's first booking. */
    var offerAfterBooking by mutableStateOf(false)
    private const val CHANNEL = "class_reminders"
    private const val TOKEN_REFRESH_MS = 24 * 3_600_000L
    private val owner get() = prefs.getString("owner", null)
    private val deviceId get() = prefs.getString("device", null) ?: UUID.randomUUID().toString().also {
        prefs.edit().putString("device", it).apply()
    }

    /** True once per install while notifications are still off, to offer opt-in right after booking. */
    val shouldOfferAfterBooking: Boolean
        get() = !enabled && !prefs.getBoolean("prompted_booking", false)

    fun markBookingPrompted() {
        offerAfterBooking = false
        prefs.edit().putBoolean("prompted_booking", true).apply()
    }

    /**
     * Separate deduplication keys by event kind so a waitlist promotion ("promotion:<id>")
     * never silences the upcoming class reminder ("reminder:<id>") for the same booking.
     */
    internal fun deliveryKey(kind: String?, id: String): String {
        if (id == "test") return "test"
        val cleanKind = kind?.takeIf { it.isNotBlank() } ?: "reminder"
        return "$cleanKind:$id"
    }

    fun init(context: Context) {
        this.context = context.applicationContext
        enabled = prefs.getBoolean("enabled", false)
        context.getSystemService(NotificationManager::class.java).createNotificationChannel(
            NotificationChannel(CHANNEL, "Recordatorios de clase", NotificationManager.IMPORTANCE_DEFAULT),
        )
    }

    fun permitted() = (Build.VERSION.SDK_INT < 33 || ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED)
        && NotificationManagerCompat.from(context).areNotificationsEnabled()
        && context.getSystemService(NotificationManager::class.java).getNotificationChannel(CHANNEL)?.importance != NotificationManager.IMPORTANCE_NONE

    suspend fun bindUser(userId: String?) {
        if (owner != null && owner != userId) disable()
        prefs.edit().putString("owner", userId).apply()
        if (enabled && permitted()) runCatching { register(force = false) }.onFailure { status = "No se pudo actualizar el registro de notificaciones. Intenta de nuevo." }
    }

    @Serializable private data class TokenBody(val token: String, val deviceId: String)
    @Serializable private data class Registered(val configured: Boolean)
    @Serializable private data class TestResult(val fcm: Boolean = false, val androidSent: Int = 0, val androidFailed: Int = 0)

    private suspend fun register(force: Boolean = false) = mutex.withLock {
        val currentOwner = owner ?: return@withLock
        // Token addressing is retained for compatibility with the HTTP v1 token API.
        @Suppress("DEPRECATION")
        val token = FirebaseMessaging.getInstance().token.awaitResult()
        val nowMs = System.currentTimeMillis()
        if (!force &&
            prefs.getString("last_token", null) == token &&
            prefs.getString("last_token_owner", null) == currentOwner &&
            nowMs - prefs.getLong("last_token_at", 0L) < TOKEN_REFRESH_MS
        ) {
            return@withLock
        }
        val r = Api.postFor<Registered, TokenBody>("/me/push/android", TokenBody(token, deviceId))
        prefs.edit()
            .putString("last_token", token)
            .putString("last_token_owner", currentOwner)
            .putLong("last_token_at", nowMs)
            .apply()
        status = if (r.configured) null else "Este teléfono está registrado. Falta activar los envíos del estudio."
    }

    suspend fun enable() {
        if (busy) return
        if (!permitted()) { status = "Activa las notificaciones de SLOU en Ajustes de Android."; return }
        busy = true; status = null
        try {
            register(force = true)
            prefs.edit().putBoolean("enabled", true).putBoolean("prompted_booking", true).apply()
            enabled = true
            offerAfterBooking = false
            update(Api.get("/me/schedule"))
        } catch (_: Exception) { status = "No se pudieron activar los recordatorios. Revisa tu conexión e intenta de nuevo." }
        finally { busy = false }
    }

    suspend fun disable() {
        enabled = false
        prefs.edit()
            .putBoolean("enabled", false)
            .remove("last_token")
            .remove("last_token_owner")
            .remove("last_token_at")
            .apply()
        cancelAlarms()
        NotificationManagerCompat.from(context).cancelAll()
        mutex.withLock {
            withTimeoutOrNull(4000) { runCatching { Api.post("/me/push/android/off", mapOf("deviceId" to deviceId)) } }
            withTimeoutOrNull(3000) {
                runCatching {
                    @Suppress("DEPRECATION")
                    FirebaseMessaging.getInstance().deleteToken().awaitResult()
                }
            }
        }
        status = null
    }

    suspend fun signOut() {
        disable()
        prefs.edit().remove("owner").apply()
    }

    fun tokenChanged() { if (enabled) scope.launch { runCatching { register(force = true) } } }

    suspend fun test() {
        if (busy) return
        busy = true
        try {
            val r = Api.postFor<TestResult, Map<String, String>>("/me/push/test", emptyMap())
            status = when {
                !r.fcm -> "El estudio todavía no ha activado el envío de notificaciones."
                r.androidSent > 0 -> "Notificación enviada. Revisa los avisos de este teléfono."
                else -> "No se pudo enviar la notificación. Vuelve a activar los recordatorios."
            }
        } catch (_: Exception) { status = "No se pudo probar la notificación. Revisa tu conexión." }
        finally { busy = false }
    }

    fun localTest() = show("SLOU", "Las notificaciones de SLOU funcionan en este celular ✓", "test", "test", owner, "clases")

    private fun alarm(id: String) = PendingIntent.getBroadcast(context, 0,
        Intent(context, ReminderReceiver::class.java).setAction("slou.reminder.$id").putExtra("bookingId", id),
        PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)

    private fun cancelAlarms() {
        val alarms = context.getSystemService(AlarmManager::class.java)
        prefs.getStringSet("alarms", emptySet())!!.forEach { alarms.cancel(alarm(it)) }
        prefs.edit().remove("alarms").apply()
    }

    fun update(schedule: Schedule) {
        cancelAlarms()
        if (!enabled || !permitted()) return
        val hours = schedule.reminderHours ?: return // The server owns the timing rule.
        val ids = mutableSetOf<String>()
        val delivered = prefs.getStringSet("delivered", emptySet())!!
        schedule.bookings.filter { it.status == "booked" }.forEach { b ->
            val now = System.currentTimeMillis()
            val at = maxOf(now + 1000, reminderAt(b.date, b.time, hours))
            val key = deliveryKey("reminder", b.id)
            if (reminderAt(b.date, b.time, 0) > now && key !in delivered && b.id !in delivered) {
                context.getSystemService(AlarmManager::class.java).setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, alarm(b.id))
                ids.add(b.id)
            }
        }
        prefs.edit().putStringSet("alarms", ids).apply()
    }

    suspend fun deliver(data: Map<String, String>) {
        val userId = data["userId"] ?: return
        if (!enabled || userId != owner) return
        val bookingId = data["bookingId"]
        val nudgeId = data["nudgeId"]
        val kind = data["kind"] ?: if (bookingId == null) "test" else "reminder"
        val tab = data["tab"] ?: when (kind) {
            "milestone" -> "inicio"
            "expiring", "comeback" -> "reservar"
            else -> "clases"
        }
        // Check cancellations before showing a queued booking push.
        if (bookingId != null) {
            val s = runCatching { Api.get<Schedule>("/me/schedule") }.getOrNull() ?: return
            if (s.bookings.none { it.id == bookingId && it.status == "booked" && reminderAt(it.date, it.time, 0) > System.currentTimeMillis() }) return
        }
        val dedupId = bookingId ?: nudgeId ?: "test"
        show(data["title"] ?: "SLOU", data["body"] ?: "Revisa tus próximas clases.", kind, dedupId, userId, tab)
    }

    suspend fun localReminder(id: String) {
        val user = owner ?: return
        if (!enabled) return
        val s = Api.get<Schedule>("/me/schedule")
        val b = s.bookings.firstOrNull { it.id == id && it.status == "booked" } ?: return
        val starts = LocalDateTime.parse("${b.date}T${b.time}").atZone(ZoneId.of("America/Mexico_City")).toInstant().toEpochMilli()
        if (starts <= System.currentTimeMillis()) return
        show("Tu clase es a las ${mx.com.sloustudio.app.data.Fmt.time(b.time)}", "Si ya no puedes ir, cancela en la app para liberar tu lugar.", "reminder", id, user, "clases")
    }

    private fun show(title: String, body: String, kind: String?, id: String, userId: String?, tab: String = "clases") {
        if (!enabled || userId == null || userId != owner || !permitted()) return
        val key = deliveryKey(kind, id)
        val delivered = prefs.getStringSet("delivered", emptySet())!!.toMutableSet()
        if (key != "test" && (key in delivered || (kind == "reminder" && id in delivered))) return
        if (key != "test") {
            delivered.add(key)
            prefs.edit().putStringSet("delivered", delivered.toList().takeLast(100).toSet()).apply()
        }
        // Distinct tags per kind let a waitlist promotion and a class reminder both appear cleanly.
        val intent = Intent(context, MainActivity::class.java)
            .putExtra("SLOU_NOTIFICATION", true)
            .putExtra("SLOU_NOTIFICATION_TAB", tab)
            .addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP)
        val tap = PendingIntent.getActivity(context, key.hashCode(), intent, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
        val notification = NotificationCompat.Builder(context, CHANNEL).setSmallIcon(R.drawable.ic_notification)
            .setContentTitle(title).setContentText(body).setStyle(NotificationCompat.BigTextStyle().bigText(body))
            .setContentIntent(tap).setAutoCancel(true).setOnlyAlertOnce(true).build()
        NotificationManagerCompat.from(context).notify(key, 1, notification)
    }
}

fun reminderAt(date: String, time: String, hours: Int): Long =
    LocalDateTime.parse("${date}T$time").atZone(ZoneId.of("America/Mexico_City")).toInstant().toEpochMilli() - hours * 3_600_000L

class SlouMessagingService : FirebaseMessagingService() {
    @Suppress("OVERRIDE_DEPRECATION")
    override fun onNewToken(token: String) { Reminders.tokenChanged() }

    // Runs on Firebase's background executor: block up to 8s so Doze/Android keeps the
    // wakelock alive while deliver() revalidates the booking over the network.
    override fun onMessageReceived(message: RemoteMessage) {
        runBlocking {
            withTimeoutOrNull(8_000) {
                runCatching { Reminders.deliver(message.data) }
            }
        }
    }
}

class ReminderReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        val pending = goAsync()
        Reminders.scope.launch {
            try {
                withTimeoutOrNull(8000) {
                    if (intent.action == Intent.ACTION_BOOT_COMPLETED) {
                        if (Reminders.enabled) Reminders.update(Api.get("/me/schedule"))
                    } else intent.getStringExtra("bookingId")?.let { Reminders.localReminder(it) }
                }
            } catch (_: Exception) { /* Never show a cancelled class from a stale offline snapshot. */ }
            finally { pending.finish() }
        }
    }
}
