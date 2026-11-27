package mx.com.sloustudio.app.data

import java.text.NumberFormat
import java.time.LocalDate
import java.time.format.DateTimeFormatter
import java.time.format.TextStyle
import java.util.Locale

// Dates arrive as plain "YYYY-MM-DD" and "HH:MM" in the studio's time
// (ios/SLOU/Models.swift · Fmt). Same words as the iPhone shows.
object Fmt {
    private val mx = Locale.forLanguageTag("es-MX")

    fun day(iso: String): LocalDate = runCatching { LocalDate.parse(iso) }.getOrElse { LocalDate.now() }

    fun iso(date: LocalDate): String = date.toString()

    /** "2026-11-01" → "Dom" */
    fun weekday(iso: String) = day(iso).dayOfWeek.getDisplayName(TextStyle.SHORT, mx).trimEnd('.').firstUpper()

    fun dayNumber(iso: String) = day(iso).dayOfMonth.toString()

    /** "2026-10-27" → "Martes 27 de octubre" */
    fun long(iso: String): String = day(iso).format(DateTimeFormatter.ofPattern("EEEE d 'de' MMMM", mx)).firstUpper()

    fun dateWithYear(iso: String): String = runCatching {
        LocalDate.parse(iso).format(DateTimeFormatter.ofPattern("d 'de' MMMM 'de' uuuu", mx))
    }.getOrDefault(iso)

    /**
     * "07:00" → "7:00 am". Also reads "7:00" and "7:00 pm" (rows imported from a
     * spreadsheet once had that), so a stray format never shows as "12:00 am am".
     */
    fun time(hhmm: String): String {
        val parts = hhmm.lowercase().split(':', ' ').filter { it.isNotEmpty() }
        if (parts.size < 2) return hhmm
        var h = parts[0].toIntOrNull() ?: return hhmm
        val m = parts[1].take(2).toIntOrNull() ?: return hhmm
        if (h !in 0..23 || m !in 0..59) return hhmm
        if (parts.size > 2) h = h % 12 + if (parts[2].startsWith("p")) 12 else 0
        val h12 = if (h % 12 == 0) 12 else h % 12
        return "$h12:${m.toString().padStart(2, '0')} ${if (h < 12) "am" else "pm"}"
    }
}

object Money {
    /** "$1,250" — centavos only when there are any ("$22,480.80"). */
    fun mxn(cents: Int): String = mxn(cents.toLong())

    fun mxn(cents: Long): String {
        val f = NumberFormat.getNumberInstance(Locale.forLanguageTag("es-MX"))
        val digits = if (cents % 100 == 0L) 0 else 2
        f.minimumFractionDigits = digits
        f.maximumFractionDigits = digits
        return "$" + f.format(cents / 100.0)
    }
}

object Plural {
    fun people(n: Int) = if (n == 1) "1 persona" else "$n personas"
}

/** "jueves 26 de noviembre" → "Jueves 26 de noviembre" (Spanish keeps the rest lowercase). */
fun String.firstUpper() = replaceFirstChar { it.uppercase() }
