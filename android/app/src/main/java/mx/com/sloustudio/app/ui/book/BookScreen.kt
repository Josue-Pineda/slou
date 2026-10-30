package mx.com.sloustudio.app.ui.book

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.OutlinedTextFieldDefaults
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.composables.icons.lucide.CircleCheck
import com.composables.icons.lucide.Lucide
import com.composables.icons.lucide.RectangleVertical
import com.composables.icons.lucide.ShoppingBag
import com.composables.icons.lucide.User
import com.composables.icons.lucide.X
import kotlinx.coroutines.launch
import kotlinx.serialization.Serializable
import mx.com.sloustudio.app.data.Api
import mx.com.sloustudio.app.data.ApiError
import mx.com.sloustudio.app.data.Fmt
import mx.com.sloustudio.app.data.Schedule
import mx.com.sloustudio.app.session.AppViewModel
import mx.com.sloustudio.app.ui.components.ErrorText
import mx.com.sloustudio.app.ui.components.PillSwitch
import mx.com.sloustudio.app.ui.components.PrimaryButton
import mx.com.sloustudio.app.ui.components.SkeletonList
import mx.com.sloustudio.app.ui.components.Tag
import mx.com.sloustudio.app.ui.components.riseIn
import mx.com.sloustudio.app.ui.theme.Slou

// Reservar: pick a day, a class, and a bed (ios/SLOU/BookView.swift), and Mis
// clases with cancel (ios/SLOU/MyClassesView.swift). The rules (credits, caps,
// waitlist, cancellation window) live on the server; the app only shows what
// it allows.

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun BookScreen(model: AppViewModel, onBuy: () -> Unit) {
    var refreshing by remember { mutableStateOf(false) }
    val scope = rememberCoroutineScope()
    Column(Modifier.fillMaxSize()) {
        Row(
            Modifier.fillMaxWidth().padding(start = 16.dp, end = 16.dp, top = 12.dp, bottom = 4.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Text(
                if (model.showMine) "Mis clases" else "Reservar",
                style = MaterialTheme.typography.headlineMedium, color = Slou.ink, modifier = Modifier.weight(1f),
            )
            PillSwitch(model.showMine, listOf(false to "Clases", true to "Mis clases"), onSelect = { model.showMine = it })
        }
        PullToRefreshBox(
            isRefreshing = refreshing,
            onRefresh = { scope.launch { refreshing = true; model.refreshSchedule(); refreshing = false } },
            modifier = Modifier.fillMaxSize(),
        ) {
            when {
                model.schedule == null -> SkeletonList(rows = 4)
                model.showMine -> MyClasses(model, onBuy)
                else -> Classes(model)
            }
        }
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun Classes(model: AppViewModel) {
    val s = model.schedule ?: return
    val days = remember(s.classes) { s.classes.map { it.date }.distinct().sorted() }
    var day by rememberSaveable { mutableStateOf<String?>(null) }
    val selected = day?.takeIf { it in days } ?: days.firstOrNull()
    var picked by remember { mutableStateOf<Schedule.Klass?>(null) }

    LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(vertical = 12.dp), verticalArrangement = Arrangement.spacedBy(14.dp)) {
        if (!s.open) item {
            Text(
                "Muy pronto vas a reservar aquí. Por ahora, reserva en recepción.",
                style = MaterialTheme.typography.bodyMedium, color = Slou.bodyText,
                modifier = Modifier.padding(horizontal = 16.dp).fillMaxWidth().background(Slou.passMid, Slou.tileShape).padding(16.dp),
            )
        }
        item {
            LazyRow(contentPadding = PaddingValues(horizontal = 16.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                items(days, key = { it }) { d -> DayChip(d, on = d == selected) { day = d } }
            }
        }
        val classes = s.classes.filter { it.date == selected }
        if (classes.isNotEmpty()) item(key = selected) {
            Column(Modifier.padding(horizontal = 16.dp).riseIn(0).fillMaxWidth().background(Slou.surface, Slou.tileShape)) {
                classes.forEachIndexed { i, k ->
                    if (i > 0) HorizontalDivider(Modifier.padding(start = 16.dp), color = Slou.ink.copy(alpha = 0.08f))
                    ClassRow(k) { picked = k }
                }
            }
        }
    }

    picked?.let { k -> BookSheet(model, k, onClose = { picked = null }) }
}

@Composable
private fun DayChip(iso: String, on: Boolean, onClick: () -> Unit) {
    Column(
        Modifier
            .size(width = 56.dp, height = 62.dp)
            .clip(RoundedCornerShape(16.dp))
            .background(if (on) Slou.ink else Slou.surface)
            .semantics { selected = on }
            .clickable(role = Role.Tab, onClick = onClick),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(2.dp, Alignment.CenterVertically),
    ) {
        val color = if (on) Slou.surface else Slou.ink
        Text(Fmt.weekday(iso), style = MaterialTheme.typography.labelMedium, color = color)
        Text(Fmt.dayNumber(iso), style = MaterialTheme.typography.titleLarge, color = color)
    }
}

@Composable
private fun ClassRow(k: Schedule.Klass, onClick: () -> Unit) {
    Row(
        Modifier.fillMaxWidth().clickable(role = Role.Button, onClick = onClick).padding(horizontal = 16.dp, vertical = 12.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(14.dp),
    ) {
        Text(
            Fmt.time(k.time), maxLines = 1, color = Slou.muted, modifier = Modifier.widthIn(min = 74.dp),
            style = MaterialTheme.typography.bodyMedium.copy(fontWeight = FontWeight.Medium, fontFeatureSettings = "tnum"),
        )
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Text(k.name, style = MaterialTheme.typography.titleMedium, color = Slou.ink)
            Text("con ${k.teacher}", style = MaterialTheme.typography.bodyMedium, color = Slou.muted)
        }
        when {
            k.mine != null -> Icon(Lucide.CircleCheck, contentDescription = "Reservada", tint = Slou.ok, modifier = Modifier.size(22.dp))
            k.started -> Text("Empezó", style = MaterialTheme.typography.bodySmall, color = Slou.muted)
            else -> Text(
                if (k.free > 0) "${k.free} libres" else "Llena",
                style = MaterialTheme.typography.bodySmall.copy(fontWeight = FontWeight.SemiBold),
                color = if (k.free > 0) Slou.ok else Slou.muted,
            )
        }
    }
}

@Serializable private data class BookBody(val date: String, val time: String, val bed: Int?, val waitlist: Boolean)
@Serializable private data class WaiverBody(val accept: Boolean, val notes: String)

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun BookSheet(model: AppViewModel, k: Schedule.Klass, onClose: () -> Unit) {
    val sheet = rememberModalBottomSheetState()
    val scope = rememberCoroutineScope()
    val haptics = LocalHapticFeedback.current
    val s = model.schedule
    var bed by remember { mutableStateOf<Int?>(null) }
    var busy by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }
    var waiverNotes by remember { mutableStateOf("") }
    var askWaiver by remember { mutableStateOf(false) }

    fun dismiss() {
        scope.launch { sheet.hide() }.invokeOnCompletion { onClose() }
    }

    suspend fun book() {
        busy = true; error = null
        try {
            Api.post("/me/bookings", BookBody(k.date, k.time, if (k.free == 0) null else bed, waitlist = k.free == 0))
            model.refreshSchedule()
            haptics.performHapticFeedback(HapticFeedbackType.Confirm)
            dismiss()
        } catch (e: ApiError) {
            error = e.message
        }
        busy = false
    }

    suspend fun acceptAndBook() {
        try {
            Api.post("/me/waiver", WaiverBody(accept = true, notes = waiverNotes))
            askWaiver = false
            model.refreshSchedule()
            book()
        } catch (e: ApiError) {
            error = e.message; askWaiver = false
        }
    }

    ModalBottomSheet(onDismissRequest = onClose, sheetState = sheet, containerColor = Slou.page) {
        Column(
            Modifier.fillMaxWidth().verticalScroll(rememberScrollState()).navigationBarsPadding().padding(start = 20.dp, end = 20.dp, bottom = 20.dp),
            verticalArrangement = Arrangement.spacedBy(16.dp),
        ) {
            if (askWaiver) {
                // iOS opens this as a second sheet; here it takes the place of the bed grid.
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Text("Antes de tu primera clase", style = MaterialTheme.typography.titleLarge, color = Slou.ink, modifier = Modifier.weight(1f))
                    IconButton(onClick = { askWaiver = false }) { Icon(Lucide.X, contentDescription = "Cerrar", tint = Slou.ink) }
                }
                Text(
                    s?.waiver?.text ?: "", style = MaterialTheme.typography.bodyMedium, color = Slou.bodyText,
                    modifier = Modifier.fillMaxWidth().background(Slou.surface, Slou.tileShape).padding(16.dp),
                )
                Tag("Salud (opcional)")
                OutlinedTextField(
                    value = waiverNotes, onValueChange = { waiverNotes = it },
                    placeholder = { Text("Lesiones, embarazo, cirugías…") },
                    minLines = 2, shape = Slou.fieldShape, modifier = Modifier.fillMaxWidth(),
                    colors = OutlinedTextFieldDefaults.colors(
                        focusedBorderColor = Slou.ink, unfocusedBorderColor = Slou.ink.copy(alpha = 0.15f),
                        cursorColor = Slou.ink, focusedContainerColor = Slou.surface, unfocusedContainerColor = Slou.surface,
                    ),
                )
                PrimaryButton("Acepto y reservo", onClick = { scope.launch { acceptAndBook() } }, enabled = !busy)
            } else {
                Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                    Text(k.name, style = MaterialTheme.typography.headlineSmall.copy(fontWeight = FontWeight.Bold), color = Slou.ink)
                    Text("${Fmt.long(k.date)} · ${Fmt.time(k.time)} · con ${k.teacher}", style = MaterialTheme.typography.bodyLarge, color = Slou.bodyText)
                }
                val mine = k.mine
                if (mine != null) {
                    Text(
                        if (mine.status == "waitlist") "Estás en la lista de espera." else "Ya tienes la cama ${mine.bed?.toString() ?: "—"}.",
                        style = MaterialTheme.typography.bodyLarge, color = Slou.ok,
                    )
                } else {
                    Tag("Elige tu cama")
                    BedGrid(beds = s?.beds ?: 6, taken = k.takenBeds.toSet(), picked = bed, onPick = { bed = it })
                    model.currentPack?.let { Text("Se descuenta de ${it.name}.", style = MaterialTheme.typography.bodyMedium, color = Slou.muted) }
                    val label = when {
                        busy -> "Reservando…"
                        k.free == 0 -> "Entrar a la lista de espera"
                        else -> bed?.let { "Reservar la cama $it" } ?: "Reservar"
                    }
                    PrimaryButton(
                        label,
                        onClick = { if (s?.waiver?.accepted == false) askWaiver = true else scope.launch { book() } },
                        enabled = !(busy || k.started || s?.open == false),
                    )
                }
            }
            ErrorText(error)
        }
    }
}

/** The studio's six beds, two rows of three as they stand in the room. */
@Composable
private fun BedGrid(beds: Int, taken: Set<Int>, picked: Int?, onPick: (Int?) -> Unit) {
    Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
        (1..maxOf(beds, 1)).chunked(3).forEach { row ->
            Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                row.forEach { n ->
                    val isTaken = n in taken
                    val on = picked == n
                    Column(
                        Modifier
                            .weight(1f)
                            .heightIn(min = 64.dp)
                            .clip(Slou.fieldShape)
                            .background(if (isTaken) Slou.passMid else if (on) Slou.ink else Slou.surface)
                            .border(BorderStroke(1.dp, Slou.ink.copy(alpha = 0.12f)), Slou.fieldShape)
                            .clickable(enabled = !isTaken, role = Role.Button) { onPick(if (on) null else n) }
                            .clearAndSetSemantics {
                                contentDescription = if (isTaken) "Cama $n, ocupada" else "Cama $n"
                                role = Role.Button
                                selected = on
                            },
                        horizontalAlignment = Alignment.CenterHorizontally,
                        verticalArrangement = Arrangement.spacedBy(4.dp, Alignment.CenterVertically),
                    ) {
                        val color = if (isTaken) Slou.muted else if (on) Slou.surface else Slou.ink
                        Icon(if (isTaken) Lucide.User else Lucide.RectangleVertical, contentDescription = null, tint = color, modifier = Modifier.size(20.dp))
                        Text("$n", style = MaterialTheme.typography.titleMedium, color = color)
                    }
                }
                // Keep the last row's cells the same width as the others.
                repeat(3 - row.size) { Spacer(Modifier.weight(1f)) }
            }
        }
    }
}

// ---------- Mis clases (ios/SLOU/MyClassesView.swift) ----------

@Composable
private fun MyClasses(model: AppViewModel, onBuy: () -> Unit) {
    val s = model.schedule ?: return
    val scope = rememberCoroutineScope()
    var confirm by remember { mutableStateOf<Schedule.Booking?>(null) }
    var message by remember { mutableStateOf<String?>(null) }
    var failed by remember { mutableStateOf(false) }
    val upcoming = s.bookings.filter { it.status == "booked" || it.status == "waitlist" }.sortedWith(compareBy({ it.date }, { it.time }))

    suspend fun cancel(b: Schedule.Booking) {
        try {
            Api.post<Map<String, String>>("/me/bookings/${b.id}/cancel", null)
            message = "Clase cancelada."; failed = false
            model.refreshSchedule()
        } catch (e: ApiError) {
            message = e.message; failed = true
        }
    }

    LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(16.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
        message?.let { m ->
            item(key = "message") {
                Text(
                    m, style = MaterialTheme.typography.bodyLarge, color = if (failed) Slou.danger else Slou.ok,
                    modifier = Modifier.fillMaxWidth().background(Slou.surface, Slou.tileShape).padding(16.dp),
                )
            }
        }
        if (upcoming.isEmpty()) item(key = "empty") {
            Text(
                "No tienes clases reservadas.", style = MaterialTheme.typography.bodyLarge, color = Slou.bodyText,
                modifier = Modifier.fillMaxWidth().background(Slou.surface, Slou.tileShape).padding(16.dp),
            )
        }
        items(upcoming.size, key = { upcoming[it].id }) { i ->
            val b = upcoming[i]
            Row(
                Modifier.riseIn(i).fillMaxWidth().background(Slou.surface, Slou.tileShape).padding(start = 16.dp, top = 14.dp, bottom = 14.dp, end = 8.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                    Text(
                        s.classes.firstOrNull { it.date == b.date && it.time == b.time }?.name ?: "Clase",
                        style = MaterialTheme.typography.titleMedium, color = Slou.ink,
                    )
                    Text("${Fmt.long(b.date)} · ${Fmt.time(b.time)}", style = MaterialTheme.typography.bodyLarge, color = Slou.bodyText)
                    Text(
                        if (b.status == "waitlist") "Lista de espera" else "Cama ${b.bed?.toString() ?: "—"}",
                        style = MaterialTheme.typography.bodyMedium, color = Slou.muted,
                    )
                }
                TextButton(onClick = { confirm = b }) { Text("Cancelar", style = MaterialTheme.typography.labelLarge, color = Slou.danger) }
            }
        }
        item(key = "buy") {
            Row(
                Modifier.fillMaxWidth().clip(Slou.tileShape).background(Slou.surface).clickable(role = Role.Button, onClick = onBuy).padding(16.dp),
                verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp),
            ) {
                Icon(Lucide.ShoppingBag, contentDescription = null, tint = Slou.ink, modifier = Modifier.size(20.dp))
                Text("Comprar paquete", style = MaterialTheme.typography.bodyLarge, color = Slou.ink)
            }
        }
    }

    confirm?.let { b ->
        AlertDialog(
            onDismissRequest = { confirm = null },
            containerColor = Slou.surface,
            title = { Text("¿Cancelar esta clase?", style = MaterialTheme.typography.titleLarge, color = Slou.ink) },
            text = {
                Text(
                    "Si faltan menos de ${s.cancelHours} horas, la clase se descuenta de tu paquete.",
                    style = MaterialTheme.typography.bodyMedium, color = Slou.bodyText,
                )
            },
            confirmButton = {
                TextButton(onClick = { confirm = null; scope.launch { cancel(b) } }) {
                    Text("Cancelar clase", style = MaterialTheme.typography.labelLarge, color = Slou.danger)
                }
            },
            dismissButton = {
                TextButton(onClick = { confirm = null }) { Text("Volver", style = MaterialTheme.typography.labelLarge, color = Slou.ink) }
            },
        )
    }
}
