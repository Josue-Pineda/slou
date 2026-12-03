package mx.com.sloustudio.app.ui.book

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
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
import androidx.compose.foundation.layout.sizeIn
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.OutlinedTextFieldDefaults
import androidx.compose.material3.Switch
import androidx.compose.material3.SwitchDefaults
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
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
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import coil3.compose.AsyncImage
import com.composables.icons.lucide.CalendarPlus
import com.composables.icons.lucide.CalendarX
import com.composables.icons.lucide.ChevronDown
import com.composables.icons.lucide.ChevronRight
import com.composables.icons.lucide.CircleCheck
import com.composables.icons.lucide.Clock
import com.composables.icons.lucide.Lucide
import com.composables.icons.lucide.RefreshCw
import com.composables.icons.lucide.ShoppingBag
import com.composables.icons.lucide.SlidersHorizontal
import com.composables.icons.lucide.X
import kotlinx.coroutines.launch
import kotlinx.serialization.Serializable
import mx.com.sloustudio.app.data.Api
import mx.com.sloustudio.app.data.ApiError
import mx.com.sloustudio.app.data.CheckoutLink
import mx.com.sloustudio.app.data.Fmt
import mx.com.sloustudio.app.data.Money
import mx.com.sloustudio.app.data.Schedule
import mx.com.sloustudio.app.platform.Reminders
import mx.com.sloustudio.app.platform.StudioLinks
import mx.com.sloustudio.app.session.AppViewModel
import mx.com.sloustudio.app.ui.buy.CheckoutBody
import mx.com.sloustudio.app.ui.buy.openCheckoutTab
import mx.com.sloustudio.app.ui.components.EmptyState
import mx.com.sloustudio.app.ui.components.ErrorText
import mx.com.sloustudio.app.ui.components.LinkButton
import mx.com.sloustudio.app.ui.components.PillSwitch
import mx.com.sloustudio.app.ui.components.PrimaryButton
import mx.com.sloustudio.app.ui.components.SecondaryButton
import mx.com.sloustudio.app.ui.components.SkeletonList
import mx.com.sloustudio.app.ui.components.Tag
import mx.com.sloustudio.app.ui.components.riseIn
import mx.com.sloustudio.app.ui.theme.Slou
import java.time.LocalDate

// Reservar: pick a day and reserve a place (ios/SLOU/BookView.swift), and Mis
// clases with cancel (ios/SLOU/MyClassesView.swift). The rules (credits, caps,
// waitlist, cancellation window) live on the server; the app only shows what
// it allows.

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun BookScreen(model: AppViewModel, onBuy: () -> Unit) {
    var refreshing by remember { mutableStateOf(false) }
    val scope = rememberCoroutineScope()
    Column(Modifier.fillMaxSize()) {
        Column(
            Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 8.dp),
            verticalArrangement = Arrangement.spacedBy(10.dp),
        ) {
            Text(
                if (model.showMine) "Mis reservas" else "Reservar",
                style = MaterialTheme.typography.headlineMedium, color = Slou.ink,
            )
            PillSwitch(model.showMine, listOf(false to "Explorar", true to "Mis reservas"), onSelect = { model.showMine = it })
        }
        model.error?.let { message ->
            Column(Modifier.padding(horizontal = 16.dp)) {
                ErrorText(message)
                LinkButton("Reintentar", { scope.launch {
                    refreshing = true
                    model.refreshSchedule()
                    refreshing = false
                } }, enabled = !refreshing, icon = Lucide.RefreshCw)
            }
        }
        PullToRefreshBox(
            isRefreshing = refreshing,
            onRefresh = { scope.launch { refreshing = true; model.refreshSchedule(); refreshing = false } },
            modifier = Modifier.fillMaxSize(),
        ) {
            when {
                model.schedule == null -> if (model.error == null) SkeletonList(rows = 4)
                model.showMine -> MyClasses(model, onBuy)
                else -> Classes(model, onBuy)
            }
        }
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun Classes(model: AppViewModel, onBuy: () -> Unit) {
    val s = model.schedule ?: return
    val days = remember(s.classes) {
        val dates = s.classes.map { it.date }.distinct().sorted()
        if (dates.isEmpty()) emptyList() else generateSequence(LocalDate.parse(dates.first())) { it.plusDays(1) }
            .takeWhile { it <= LocalDate.parse(dates.last()) }.map { it.toString() }.toList()
    }
    var teacher by rememberSaveable { mutableStateOf("") }
    var classType by rememberSaveable { mutableStateOf("") }
    var period by rememberSaveable { mutableStateOf("") }
    var available by rememberSaveable { mutableStateOf(false) }
    var day by rememberSaveable { mutableStateOf<String?>(null) }
    val firstActiveDay = remember(s.classes, days) {
        days.firstOrNull { d -> s.classes.any { it.date == d && (!it.started || it.mine != null) } } ?: days.firstOrNull()
    }
    val selected = day?.takeIf { it in days } ?: firstActiveDay
    val bookedDays = remember(s.bookings) { s.bookings.filter { it.status == "booked" || it.status == "waitlist" }.map { it.date }.toSet() }
    val openDays = remember(s.classes) { s.classes.filter { !it.started && it.free > 0 }.map { it.date }.toSet() }
    val haptics = LocalHapticFeedback.current
    var picked by remember { mutableStateOf<Schedule.Klass?>(null) }
    var showFilters by remember { mutableStateOf(false) }
    val activeFilters = listOf(teacher.isNotEmpty(), classType.isNotEmpty(), period.isNotEmpty(), available).count { it }
    val clearFilters = { teacher = ""; classType = ""; period = ""; available = false }

    // Open a class picked from Home's routine suggestion card.
    LaunchedEffect(model.pendingClassToBook) {
        model.pendingClassToBook?.let { k ->
            day = k.date
            picked = k
            model.pendingClassToBook = null
        }
    }

    val routine = s.routineSuggestion
    val routineClass = routine?.let { r -> s.classes.firstOrNull { it.date == r.date && it.time == r.time } }

    LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(vertical = 4.dp), verticalArrangement = Arrangement.spacedBy(14.dp)) {
        if (!s.open) item {
            Text(
                "Muy pronto vas a reservar aquí. Por ahora, reserva en recepción.",
                style = MaterialTheme.typography.bodyMedium, color = Slou.bodyText,
                modifier = Modifier.padding(horizontal = 16.dp).fillMaxWidth().background(Slou.passMid, Slou.tileShape).padding(16.dp),
            )
        }
        if (s.open && routine != null && routineClass != null) item(key = "routine") {
            Row(
                Modifier
                    .padding(horizontal = 16.dp)
                    .fillMaxWidth()
                    .background(Slou.surface, Slou.tileShape)
                    .padding(16.dp),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(12.dp),
            ) {
                Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                    Tag(routine.reason, color = Slou.ink)
                    Text("${routine.name} · ${Fmt.time(routine.time)}", style = MaterialTheme.typography.titleMedium, color = Slou.ink)
                    Text("${Fmt.long(routine.date)} · con ${routine.teacher}", style = MaterialTheme.typography.bodySmall, color = Slou.muted)
                }
                LinkButton("Reservar", { day = routineClass.date; picked = routineClass })
            }
        }
        item {
            Row(
                Modifier.fillMaxWidth().padding(horizontal = 16.dp),
                horizontalArrangement = Arrangement.spacedBy(8.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Text(selected?.let { Fmt.long(it) } ?: "Próximas clases", style = MaterialTheme.typography.titleMedium, color = Slou.ink, modifier = Modifier.weight(1f))
                OutlinedButton(onClick = { showFilters = true }, border = BorderStroke(1.dp, Slou.brand)) {
                    Icon(Lucide.SlidersHorizontal, contentDescription = null, modifier = Modifier.size(16.dp), tint = Slou.ink)
                    Spacer(Modifier.width(6.dp))
                    Text(if (activeFilters == 0) "Filtros" else "Filtros ($activeFilters)", color = Slou.ink)
                }
            }
            LazyRow(contentPadding = PaddingValues(horizontal = 16.dp, vertical = 8.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                items(days, key = { it }) { d ->
                    DayChip(d, on = d == selected, hasBooking = d in bookedDays, hasOpen = d in openDays) {
                        if (day != d) haptics.performHapticFeedback(HapticFeedbackType.SegmentTick)
                        day = d
                    }
                }
            }
            // Quick 1-tap filter chips right above the list.
            LazyRow(contentPadding = PaddingValues(horizontal = 16.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                item("morning") {
                    QuickFilterChip("Mañana", period == "morning") { period = if (period == "morning") "" else "morning" }
                }
                item("afternoon") {
                    QuickFilterChip("Tarde", period == "afternoon") { period = if (period == "afternoon") "" else "afternoon" }
                }
                item("open") {
                    QuickFilterChip("Con lugares", available) { available = !available }
                }
                if (activeFilters > 0) item("clear") {
                    LinkButton("Limpiar", clearFilters, chevron = false)
                }
            }
        }
        val classes = s.classes.filter { it.date == selected && (!it.started || it.mine != null) && (teacher.isEmpty() || (it.teacherId ?: it.teacher) == teacher) && (classType.isEmpty() || (it.classTypeId ?: it.name) == classType) && (period.isEmpty() || if (period == "morning") it.time < "12:00" else it.time >= "12:00") && (!available || (!it.started && it.free > 0)) }
        if (s.open && classes.isEmpty()) item {
            EmptyState(Lucide.CalendarX, if (days.isEmpty()) "No hay clases publicadas por ahora." else "No hay clases disponibles para este día.")
        }
        if (classes.isNotEmpty()) item(key = selected) {
            Column(Modifier.padding(horizontal = 16.dp).riseIn(0).fillMaxWidth().background(Slou.surface, Slou.tileShape)) {
                classes.forEachIndexed { i, k ->
                    if (i > 0) HorizontalDivider(Modifier.padding(start = 16.dp), color = Slou.ink.copy(alpha = 0.08f))
                    ClassRow(k, s.open) { picked = k }
                }
            }
        }
    }

    if (showFilters) ModalBottomSheet(onDismissRequest = { showFilters = false }, containerColor = Slou.page) {
        Column(
            Modifier.fillMaxWidth().verticalScroll(rememberScrollState()).navigationBarsPadding().padding(20.dp),
            verticalArrangement = Arrangement.spacedBy(10.dp),
        ) {
            Text("Filtros", style = MaterialTheme.typography.titleLarge, color = Slou.ink)
            FilterMenu("Maestra", teacher, s.classes.distinctBy { it.teacherId ?: it.teacher }.map { (it.teacherId ?: it.teacher) to it.teacher }) { teacher = it }
            FilterMenu("Tipo de clase", classType, s.classes.distinctBy { it.classTypeId ?: it.name }.map { (it.classTypeId ?: it.name) to it.name }) { classType = it }
            FilterMenu("Horario", period, listOf("morning" to "Mañana", "afternoon" to "Tarde")) { period = it }
            Row(Modifier.fillMaxWidth().heightIn(min = 56.dp).background(Slou.surface, Slou.fieldShape).padding(horizontal = 16.dp), verticalAlignment = Alignment.CenterVertically) {
                Text("Solo con lugares", Modifier.weight(1f), style = MaterialTheme.typography.bodyLarge, color = Slou.ink)
                Switch(
                    checked = available, onCheckedChange = { available = it }, modifier = Modifier.semantics { contentDescription = "Solo con lugares" },
                    colors = SwitchDefaults.colors(
                        checkedThumbColor = Slou.surface, checkedTrackColor = Slou.ink,
                        uncheckedThumbColor = Slou.muted, uncheckedTrackColor = Slou.passMid, uncheckedBorderColor = Slou.ink.copy(alpha = 0.15f),
                    ),
                )
            }
            PrimaryButton("Ver clases", onClick = { showFilters = false })
            if (activeFilters > 0) LinkButton("Limpiar filtros", clearFilters, Modifier.align(Alignment.CenterHorizontally), icon = Lucide.X)
        }
    }
    picked?.let { k -> BookSheet(model, k, onClose = { picked = null }, onBuy = onBuy) }
}

@Composable
private fun QuickFilterChip(label: String, on: Boolean, onClick: () -> Unit) {
    Box(
        Modifier
            .heightIn(min = 38.dp)
            .clip(CircleShape)
            .background(if (on) Slou.ink else Slou.surface)
            .semantics { selected = on }
            .clickable(role = Role.Checkbox, onClick = onClick)
            .padding(horizontal = 14.dp, vertical = 8.dp),
        contentAlignment = Alignment.Center,
    ) {
        Text(label, style = MaterialTheme.typography.labelMedium, color = if (on) Slou.surface else Slou.ink)
    }
}

@Composable
private fun FilterMenu(label: String, selected: String, options: List<Pair<String, String>>, onSelect: (String) -> Unit) {
    var expanded by remember { mutableStateOf(false) }
    Box {
        Row(
            Modifier.fillMaxWidth().heightIn(min = 56.dp).clip(Slou.fieldShape).background(Slou.surface)
                .clickable(role = Role.DropdownList, onClick = { expanded = true }).padding(horizontal = 16.dp, vertical = 8.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Column(Modifier.weight(1f)) {
                Tag(label)
                Text(options.find { it.first == selected }?.second ?: "Todos", style = MaterialTheme.typography.bodyLarge, color = Slou.ink)
            }
            Icon(Lucide.ChevronDown, contentDescription = null, tint = Slou.muted, modifier = Modifier.size(20.dp))
        }
        DropdownMenu(expanded = expanded, onDismissRequest = { expanded = false }) {
            DropdownMenuItem(text = { Text("Todos") }, onClick = { onSelect(""); expanded = false })
            options.forEach { (id, name) -> DropdownMenuItem(text = { Text(name) }, onClick = { onSelect(id); expanded = false }) }
        }
    }
}

@Composable
private fun DayChip(iso: String, on: Boolean, hasBooking: Boolean = false, hasOpen: Boolean = false, onClick: () -> Unit) {
    Column(
        Modifier
            .sizeIn(minWidth = 56.dp, minHeight = 66.dp)
            .clip(RoundedCornerShape(16.dp))
            .background(if (on) Slou.ink else Slou.surface)
            .semantics { selected = on }
            .clickable(role = Role.Tab, onClick = onClick)
            .padding(horizontal = 10.dp, vertical = 6.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(2.dp, Alignment.CenterVertically),
    ) {
        val color = if (on) Slou.surface else Slou.ink
        Text(Fmt.weekday(iso), style = MaterialTheme.typography.labelMedium, color = color)
        Text(Fmt.dayNumber(iso), style = MaterialTheme.typography.titleLarge, color = color)
        val dotColor = when {
            hasBooking -> if (on) Slou.brand else Slou.ok
            hasOpen -> if (on) Slou.surface.copy(alpha = 0.45f) else Slou.brand
            else -> androidx.compose.ui.graphics.Color.Transparent
        }
        Box(Modifier.size(5.dp).background(dotColor, CircleShape))
    }
}

@Composable
private fun ClassRow(k: Schedule.Klass, bookingOpen: Boolean, onClick: () -> Unit) {
    val waitCount = k.waitlistCount ?: k.waitlist
    Row(
        Modifier.fillMaxWidth().padding(start = 16.dp, top = 16.dp, end = 16.dp, bottom = 4.dp),
        verticalAlignment = Alignment.Top,
        horizontalArrangement = Arrangement.spacedBy(14.dp),
    ) {
        Box(Modifier.width(82.dp * maxOf(1f, LocalDensity.current.fontScale)).heightIn(min = 48.dp).background(Slou.passMid, RoundedCornerShape(10.dp)).padding(8.dp), contentAlignment = Alignment.Center) {
            Text(Fmt.time(k.time), style = MaterialTheme.typography.titleSmall, color = Slou.ink, maxLines = 1, softWrap = false)
        }
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(7.dp)) {
            Text(k.name, style = MaterialTheme.typography.titleMedium, color = Slou.ink)
            Text("con ${k.teacher}", style = MaterialTheme.typography.bodyMedium, color = Slou.muted)
            Text(when {
                k.mine != null -> if (k.mine.status == "waitlist") "En espera" else "Lugar reservado"
                k.started -> "Empezó"
                k.free > 0 -> "${k.free} ${if (k.free == 1) "lugar disponible" else "lugares disponibles"}"
                waitCount > 0 -> "Llena · $waitCount en espera"
                else -> "Lista de espera"
            }, style = MaterialTheme.typography.labelMedium, color = if (k.free > 0 || k.mine != null) Slou.ok else Slou.muted)
            LinkButton(
                when {
                    k.mine != null || k.started || !bookingOpen -> "Ver clase"
                    k.free == 0 -> "Entrar a lista de espera"
                    else -> "Reservar"
                },
                onClick,
            )
        }
    }
}

@Serializable private data class BookBody(val date: String, val time: String, val waitlist: Boolean)
@Serializable private data class WaiverBody(val accept: Boolean, val notes: String)

private fun formatCancelDeadline(localStamp: String?): String? {
    if (localStamp == null || localStamp.length < 16) return null
    val date = localStamp.substring(0, 10)
    val time = localStamp.substring(11, 16)
    return "${Fmt.long(date).lowercase()} a las ${Fmt.time(time)}"
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun BookSheet(model: AppViewModel, k: Schedule.Klass, onClose: () -> Unit, onBuy: () -> Unit) {
    val context = LocalContext.current
    val sheet = rememberModalBottomSheetState(skipPartiallyExpanded = true)
    val scope = rememberCoroutineScope()
    val haptics = LocalHapticFeedback.current
    val s = model.schedule
    var busy by remember { mutableStateOf(false) }
    var renewBusy by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }
    var waiverNotes by remember { mutableStateOf("") }
    var askWaiver by remember { mutableStateOf(false) }
    var noCredits by remember { mutableStateOf(false) }
    var confirmedWaitlist by remember { mutableStateOf<Boolean?>(null) }

    val recommendedPack = model.forSale?.takeIf { it.enabled }?.let { fs ->
        fs.recommendedId?.let { id -> fs.packages.firstOrNull { it.id == id } }
    }

    fun dismiss() {
        scope.launch { sheet.hide() }.invokeOnCompletion { onClose() }
    }

    suspend fun book() {
        busy = true; error = null
        val isWaitlist = k.free == 0
        try {
            Api.post("/me/bookings", BookBody(k.date, k.time, waitlist = isWaitlist))
            model.refreshSchedule()
            haptics.performHapticFeedback(HapticFeedbackType.Confirm)
            if (Reminders.shouldOfferAfterBooking) Reminders.offerAfterBooking = true
            confirmedWaitlist = isWaitlist
        } catch (e: ApiError) {
            if (e.code == "no_credits") noCredits = true else error = e.message
        }
        busy = false
    }

    suspend fun acceptAndBook() {
        busy = true
        try {
            Api.post("/me/waiver", WaiverBody(accept = true, notes = waiverNotes))
            askWaiver = false
            model.refreshSchedule()
            book()
        } catch (e: ApiError) {
            error = e.message; askWaiver = false
        } finally {
            busy = false
        }
    }

    ModalBottomSheet(onDismissRequest = onClose, sheetState = sheet, containerColor = Slou.page) {
        Column(
            Modifier.fillMaxWidth().verticalScroll(rememberScrollState()).navigationBarsPadding().padding(start = 20.dp, end = 20.dp, bottom = 20.dp),
            verticalArrangement = Arrangement.spacedBy(16.dp),
        ) {
            if (confirmedWaitlist != null) {
                val waiting = confirmedWaitlist == true
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                    Icon(Lucide.CircleCheck, contentDescription = null, tint = Slou.ok, modifier = Modifier.size(34.dp))
                    Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
                        Text(
                            if (waiting) "Quedaste en lista de espera" else "¡Lugar reservado!",
                            style = MaterialTheme.typography.headlineSmall.copy(fontWeight = FontWeight.Bold),
                            color = Slou.ink,
                        )
                        Text("${k.name} · ${Fmt.time(k.time)}", style = MaterialTheme.typography.bodyLarge, color = Slou.bodyText)
                    }
                }
                Text(
                    if (waiting) "Te avisaremos en cuanto se libere un lugar."
                    else "${Fmt.long(k.date)} · con ${k.teacher}.\nTrae calcetines antiderrapantes y llega 10 minutos antes.",
                    style = MaterialTheme.typography.bodyMedium,
                    color = Slou.bodyText,
                )
                if (!waiting) {
                    SecondaryButton("Agregar al calendario", onClick = {
                        StudioLinks.addClassToCalendar(context, k.name, k.teacher, k.date, k.time)
                    })
                }
                PrimaryButton("Reservar otra clase", onClick = ::dismiss)
            } else if (noCredits) {
                Text("No tienes clases disponibles", style = MaterialTheme.typography.headlineSmall, color = Slou.ink)
                Text("Para reservar ${k.name} el ${Fmt.long(k.date)}, necesitas una clase disponible para ese día.", color = Slou.bodyText)
                if (recommendedPack != null) {
                    PrimaryButton(
                        if (renewBusy) "Abriendo pago…" else "Renovar ${recommendedPack.name} (${Money.mxn(recommendedPack.priceCents)})",
                        enabled = !renewBusy,
                        onClick = {
                            scope.launch {
                                renewBusy = true; error = null
                                try {
                                    val url = Api.postFor<CheckoutLink, CheckoutBody>("/me/checkout", CheckoutBody(recommendedPack.id)).url
                                    if (!openCheckoutTab(context, url)) error = "No se pudo abrir la página de compra."
                                } catch (e: ApiError) { error = e.message }
                                renewBusy = false
                            }
                        },
                    )
                    SecondaryButton("Ver todos los paquetes", onClick = {
                        scope.launch { sheet.hide(); onClose(); onBuy() }
                    })
                } else {
                    PrimaryButton("Comprar clases", onClick = {
                        scope.launch { sheet.hide(); onClose(); onBuy() }
                    })
                }
                LinkButton("Volver a horarios", ::dismiss, Modifier.align(Alignment.CenterHorizontally), chevron = false)
            } else if (askWaiver) {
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
                k.details?.imageUrl?.let { AsyncImage(model = it, contentDescription = k.name, modifier = Modifier.fillMaxWidth().heightIn(max = 240.dp)) }
                k.details?.description?.takeIf { it.isNotBlank() }?.let { Text(it, color = Slou.bodyText) }
                val meta = listOfNotNull(k.details?.durationMinutes?.let { "$it min" }, k.details?.level?.takeIf { it.isNotBlank() }).joinToString(" · ")
                if (meta.isNotEmpty()) Text(meta, color = Slou.muted)
                k.mine?.position?.let { Text("Posición $it en espera", fontWeight = FontWeight.SemiBold) }
                val mine = k.mine
                if (mine != null) {
                    Text(
                        if (mine.status == "waitlist") "Estás en la lista de espera." else "Tu lugar está reservado.",
                        style = MaterialTheme.typography.bodyLarge, color = Slou.ok,
                    )
                } else {
                    val waitCount = k.waitlistCount ?: k.waitlist
                    Tag("Tu lugar en clase")
                    Text(
                        when {
                            k.free > 0 -> "${k.free} ${if (k.free == 1) "lugar disponible" else "lugares disponibles"}"
                            waitCount > 0 -> "$waitCount ${if (waitCount == 1) "persona" else "personas"} en lista de espera — te avisamos si se libera un lugar."
                            else -> "La clase está llena — te avisamos si se libera un lugar."
                        },
                        color = Slou.bodyText,
                    )
                    formatCancelDeadline(k.freeCancelLocal)?.let { deadline ->
                        Row(
                            Modifier.fillMaxWidth().background(Slou.surface, Slou.fieldShape).padding(12.dp),
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(8.dp),
                        ) {
                            Icon(Lucide.Clock, contentDescription = null, tint = Slou.muted, modifier = Modifier.size(16.dp))
                            Text("Cancelación sin costo hasta $deadline.", style = MaterialTheme.typography.bodySmall, color = Slou.bodyText)
                        }
                    }
                    Text(
                        "Trae calcetines antiderrapantes · llega 10 min antes.",
                        style = MaterialTheme.typography.bodySmall,
                        color = Slou.muted,
                    )
                    val label = when {
                        busy -> "Reservando…"
                        k.free == 0 -> "Entrar a la lista de espera"
                        else -> "Reservar lugar"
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

// ---------- Mis clases (ios/SLOU/MyClassesView.swift) ----------

@Composable
private fun MyClasses(model: AppViewModel, onBuy: () -> Unit) {
    val s = model.schedule ?: return
    val context = LocalContext.current
    val haptics = LocalHapticFeedback.current
    val scope = rememberCoroutineScope()
    var confirm by remember { mutableStateOf<Schedule.Booking?>(null) }
    var detail by remember { mutableStateOf<Schedule.Klass?>(null) }
    var message by remember { mutableStateOf<String?>(null) }
    var failed by remember { mutableStateOf(false) }
    val upcoming = s.bookings.filter { it.status == "booked" || it.status == "waitlist" }.sortedWith(compareBy({ it.date }, { it.time }))

    detail?.let { k -> BookSheet(model, k, onClose = { detail = null }, onBuy = onBuy) }

    suspend fun cancel(b: Schedule.Booking) {
        try {
            Api.post<Map<String, String>>("/me/bookings/${b.id}/cancel", null)
            haptics.performHapticFeedback(HapticFeedbackType.Confirm)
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
            EmptyState(Lucide.CalendarX, "No tienes clases reservadas.")
        }
        items(upcoming.size, key = { upcoming[it].id }) { i ->
            val b = upcoming[i]
            val klass = s.classes.firstOrNull { it.date == b.date && it.time == b.time }
            Column(Modifier.riseIn(i).fillMaxWidth().background(Slou.surface, Slou.tileShape).padding(start = 16.dp, top = 16.dp, end = 16.dp, bottom = 4.dp)) {
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                    Text(Fmt.time(b.time), style = MaterialTheme.typography.headlineSmall.copy(fontWeight = FontWeight.Bold), color = Slou.ink, modifier = Modifier.weight(1f))
                    val waiting = b.status == "waitlist"
                    Text(
                        if (waiting) "Lista de espera${b.position?.let { " · posición $it" } ?: ""}" else "Lugar reservado",
                        style = MaterialTheme.typography.labelMedium, color = if (waiting) Slou.warnText else Slou.ok,
                        modifier = Modifier.background(if (waiting) Slou.warnBg else Slou.practice, CircleShape).padding(horizontal = 10.dp, vertical = 5.dp),
                    )
                }
                Text(Fmt.long(b.date), style = MaterialTheme.typography.titleMedium, color = Slou.ink, modifier = Modifier.padding(top = 2.dp))
                Text(
                    listOfNotNull(klass?.name ?: "Clase", klass?.teacher?.let { "con $it" }).joinToString(" · "),
                    style = MaterialTheme.typography.bodyLarge, color = Slou.bodyText, modifier = Modifier.padding(top = 4.dp),
                )
                HorizontalDivider(Modifier.padding(top = 12.dp), color = Slou.ink.copy(alpha = 0.08f))
                Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    if (klass != null) LinkButton("Ver clase", { detail = klass })
                    if (b.status == "booked") {
                        LinkButton(
                            "Calendario",
                            { StudioLinks.addClassToCalendar(context, klass?.name ?: "Pilates", klass?.teacher, b.date, b.time) },
                            icon = Lucide.CalendarPlus,
                        )
                    }
                    Spacer(Modifier.weight(1f))
                    LinkButton("Cancelar", { confirm = b }, color = Slou.danger, chevron = false)
                }
            }
        }
        item(key = "buy") {
            Row(
                Modifier.fillMaxWidth().clip(Slou.tileShape).background(Slou.surface).clickable(role = Role.Button, onClick = onBuy).padding(16.dp),
                verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp),
            ) {
                Icon(Lucide.ShoppingBag, contentDescription = null, tint = Slou.ink, modifier = Modifier.size(20.dp))
                Text("Comprar paquete", style = MaterialTheme.typography.bodyLarge, color = Slou.ink, modifier = Modifier.weight(1f))
                Icon(Lucide.ChevronRight, contentDescription = null, tint = Slou.muted, modifier = Modifier.size(20.dp))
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
                    if (b.status == "waitlist") "Salir de la lista de espera no consume una clase." else (s.cancellationPolicy ?: "Si cancelas fuera de tiempo, se descuenta la clase del paquete."),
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
