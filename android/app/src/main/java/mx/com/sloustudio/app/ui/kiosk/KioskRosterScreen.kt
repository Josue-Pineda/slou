package mx.com.sloustudio.app.ui.kiosk

import android.net.Uri
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import com.composables.icons.lucide.Check
import com.composables.icons.lucide.Lucide
import com.composables.icons.lucide.X
import kotlinx.coroutines.delay
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import mx.com.sloustudio.app.data.Api
import mx.com.sloustudio.app.data.ApiError
import mx.com.sloustudio.app.data.Fmt
import mx.com.sloustudio.app.data.KioskRoster
import mx.com.sloustudio.app.ui.components.ErrorText
import mx.com.sloustudio.app.ui.components.Field
import mx.com.sloustudio.app.ui.components.LinkButton
import mx.com.sloustudio.app.ui.components.Logo
import mx.com.sloustudio.app.ui.components.PrimaryButton
import mx.com.sloustudio.app.ui.components.SecondaryButton
import mx.com.sloustudio.app.ui.components.SectionTitle
import mx.com.sloustudio.app.ui.components.Tag
import mx.com.sloustudio.app.ui.theme.Slou
import java.text.Normalizer
import java.time.Instant
import java.time.ZoneId
import java.time.format.DateTimeFormatter

private val accents = Regex("\\p{M}+")
private val studioTime = DateTimeFormatter.ofPattern("HH:mm").withZone(ZoneId.of("America/Mexico_City"))
private fun fold(text: String) = Normalizer.normalize(text, Normalizer.Form.NFD).replace(accents, "").lowercase()

@Composable
internal fun KioskRosterScreen(onExit: () -> Unit) {
    val scope = rememberCoroutineScope()
    var roster by remember { mutableStateOf<KioskRoster?>(null) }
    var query by remember { mutableStateOf("") }
    var error by remember { mutableStateOf<String?>(null) }
    var refreshing by remember { mutableStateOf(false) }
    var busy by remember { mutableStateOf<String?>(null) }

    suspend fun load() {
        if (refreshing) return
        refreshing = true
        try {
            val latest = Api.get<KioskRoster>("/kiosk/roster")
            if (roster?.date != latest.date || roster?.current?.time != latest.current?.time) query = ""
            roster = latest
            error = null
        } catch (e: ApiError) {
            roster = null
            error = if (e.status == 401) "La sesión del kiosco terminó. Pide a recepción que vuelva a abrirlo." else e.message
        } finally { refreshing = false }
    }

    fun mark(booking: KioskRoster.Booking, status: String) {
        if (busy != null || refreshing) return
        busy = booking.id
        error = null
        scope.launch {
            try {
                Api.post("/kiosk/bookings/${Uri.encode(booking.id)}/attendance", mapOf("status" to status))
                load()
            } catch (e: ApiError) {
                load()
                if (e.status != 401) error = if (e.code == "no_booking_now") "Cambió la clase activa. Revisa la lista actual." else e.message
            } finally { busy = null }
        }
    }

    LaunchedEffect(Unit) {
        while (isActive) {
            if (busy == null) load()
            delay(5_000)
        }
    }

    KioskLayout {
        Logo()
        LinkButton("Volver al kiosco", onExit, chevron = false)
        SectionTitle("Pasar lista")
        ErrorText(error)
        val active = roster
        val klass = active?.current
        if (active == null) {
            if (error == null) Text("Cargando lista…", color = Slou.muted)
            else SecondaryButton("Reintentar", { scope.launch { load() } }, enabled = !refreshing)
        } else {
            Text("${Fmt.long(active.date)} · Hora de CDMX", color = Slou.muted)
            if (klass == null) {
                SectionTitle("Todavía no hay una clase activa")
                val next = active.next
                Text(if (next == null) "Hoy no hay clases programadas." else {
                    "La lista de las ${Fmt.time(next.time)} abre a las ${Fmt.time(studioTime.format(Instant.parse(next.opensAt)))}."
                }, color = Slou.bodyText)
            } else {
                Column(Modifier.fillMaxWidth().background(Slou.surface, Slou.cardShape).padding(20.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                    Tag("Clase activa")
                    SectionTitle("${Fmt.time(klass.time)} · ${klass.name}")
                    Text("Con ${klass.teacher}", color = Slou.bodyText)
                    Tag("${active.bookings.count { it.status == "attended" }} de ${active.bookings.size} presentes")
                }
                if (active.bookings.isEmpty()) {
                    Text("Sin reservas por ahora", color = Slou.bodyText)
                } else {
                    Field(query, { query = it.take(80) }, "Buscar alumna por nombre")
                    val words = fold(query).split(Regex("\\s+")).filter { it.isNotEmpty() }
                    val rows = active.bookings.filter { booking -> words.all { fold(booking.name).contains(it) } }
                    if (rows.isEmpty()) Text("No encontramos un nombre con esa búsqueda.", color = Slou.bodyText)
                    rows.forEach { booking ->
                        AttendanceRow(booking, enabled = busy == null && !refreshing, saving = busy == booking.id) { mark(booking, it) }
                    }
                }
                LinkButton("Actualizar lista", { scope.launch { load() } }, enabled = busy == null && !refreshing)
            }
        }
    }
}

@Composable
private fun AttendanceRow(booking: KioskRoster.Booking, enabled: Boolean, saving: Boolean, onMark: (String) -> Unit) {
    val name = booking.name.ifBlank { "Alumna sin nombre" }
    val present = booking.status == "attended"
    val absent = booking.status == "no_show"
    val canMark = enabled && !saving
    Column(Modifier.fillMaxWidth().background(Slou.surface, Slou.tileShape).padding(16.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            Text(name, style = MaterialTheme.typography.titleMedium, color = Slou.ink, modifier = Modifier.weight(1f, fill = false))
            booking.milestoneTag?.takeIf { it.isNotBlank() }?.let { badge ->
                Text(
                    badge,
                    style = MaterialTheme.typography.labelSmall,
                    color = Slou.warnText,
                    modifier = Modifier.background(Slou.warnBg, CircleShape).padding(horizontal = 10.dp, vertical = 4.dp),
                )
            }
        }
        when {
            saving -> Tag("Guardando…", color = Slou.ink)
            present -> AttendanceStatus("Presente", Lucide.Check, Slou.ok)
            absent -> AttendanceStatus("No asistió", Lucide.X, Slou.danger)
            else -> Tag("Por llegar", color = Slou.ink)
        }
        BoxWithConstraints(Modifier.fillMaxWidth()) {
            val presentLabel = if (present) "Presente" else "Llegó"
            val presentButton: @Composable (Modifier) -> Unit = { modifier ->
                PrimaryButton(presentLabel, { onMark("attended") },
                    modifier.semantics { contentDescription = "$presentLabel · $name" }, enabled = canMark && !present)
            }
            val absentButton: @Composable (Modifier) -> Unit = { modifier ->
                SecondaryButton("No asistió", { onMark("no_show") },
                    modifier.semantics { contentDescription = "No asistió · $name" }, enabled = canMark && !absent)
            }
            if (maxWidth >= 480.dp) Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                presentButton(Modifier.weight(1f))
                absentButton(Modifier.weight(1f))
            } else Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                presentButton(Modifier)
                absentButton(Modifier)
            }
        }
    }
}

@Composable
private fun AttendanceStatus(label: String, icon: ImageVector, color: Color) {
    Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
        Icon(
            icon,
            contentDescription = null,
            tint = color,
            modifier = Modifier.size(28.dp).background(color.copy(alpha = 0.12f), CircleShape).padding(4.dp),
        )
        Tag(label, color = color)
    }
}
