package mx.com.sloustudio.app.platform

import android.content.Context
import android.content.Intent
import android.provider.CalendarContract
import java.time.LocalDate
import java.time.LocalTime
import java.time.ZoneId

// Native Android calendar intent (no calendar permissions required) + studio contact links.
object StudioLinks {
    const val ADDRESS = "Av. Insurgentes Sur 1216-PH1, Tlacoquemecatl del Valle, CDMX"
    const val MAPS_URL = "https://maps.google.com/?q=Av.+Insurgentes+Sur+1216-PH1,+Tlacoquemecatl+del+Valle,+CDMX"
    const val WHATSAPP_URL = "https://wa.me/525534167956"
    private val STUDIO_ZONE = ZoneId.of("America/Mexico_City")

    /** Start/end epoch millis (50-minute Reformer session) in Mexico City time. */
    fun classWindowMillis(dateIso: String, timeHm: String): Pair<Long, Long>? = runCatching {
        val date = LocalDate.parse(dateIso)
        val parts = timeHm.split(":")
        val time = LocalTime.of(parts[0].toInt(), parts[1].toInt())
        val start = date.atTime(time).atZone(STUDIO_ZONE).toInstant().toEpochMilli()
        start to (start + 50 * 60_000L)
    }.getOrNull()

    fun addClassToCalendar(context: Context, title: String, teacher: String?, dateIso: String, timeHm: String): Boolean {
        val (startMs, endMs) = classWindowMillis(dateIso, timeHm) ?: return false
        val intent = Intent(Intent.ACTION_INSERT).apply {
            data = CalendarContract.Events.CONTENT_URI
            putExtra(CalendarContract.EXTRA_EVENT_BEGIN_TIME, startMs)
            putExtra(CalendarContract.EXTRA_EVENT_END_TIME, endMs)
            putExtra(CalendarContract.Events.TITLE, "SLOU · $title")
            putExtra(CalendarContract.Events.EVENT_LOCATION, ADDRESS)
            teacher?.let { putExtra(CalendarContract.Events.DESCRIPTION, "Clase de Reformer Pilates con $it en SLOU Studio.") }
        }
        return runCatching { context.startActivity(intent); true }.getOrDefault(false)
    }
}
