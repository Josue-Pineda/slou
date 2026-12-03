package mx.com.sloustudio.app.ui.kiosk

import android.net.Uri
import android.view.WindowManager
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.unit.dp
import com.composables.icons.lucide.CircleCheck
import com.composables.icons.lucide.Lucide
import mx.com.sloustudio.app.platform.fragmentActivity
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.compose.LocalLifecycleOwner
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import mx.com.sloustudio.app.data.Api
import mx.com.sloustudio.app.data.ApiError
import mx.com.sloustudio.app.data.Fmt
import mx.com.sloustudio.app.data.KioskInfo
import mx.com.sloustudio.app.data.KioskResults
import mx.com.sloustudio.app.session.AppViewModel
import mx.com.sloustudio.app.ui.components.ErrorText
import mx.com.sloustudio.app.ui.components.Field
import mx.com.sloustudio.app.ui.components.LinkButton
import mx.com.sloustudio.app.ui.components.Logo
import mx.com.sloustudio.app.ui.components.Panel
import mx.com.sloustudio.app.ui.components.PrimaryButton
import mx.com.sloustudio.app.ui.components.SecondaryButton
import mx.com.sloustudio.app.ui.components.SectionTitle
import mx.com.sloustudio.app.ui.components.Tag
import mx.com.sloustudio.app.ui.theme.Slou

@Composable
fun KioskSetup(model: AppViewModel) {
    Panel {
        SectionTitle("Kiosco de check-in")
        Text("Las clientas buscan su nombre y confirman su reserva de hoy. No se muestran teléfonos, saldos ni datos de salud.", color = Slou.bodyText)
        Text("Al activarlo se cierra tu sesión en este dispositivo y se quita el acceso con huella o rostro guardado. El kiosco dura hasta 12 horas.", color = Slou.bodyText)
        PrimaryButton(if (model.kioskBusy) "Abriendo…" else "Activar kiosco", model::activateKiosk, enabled = !model.kioskBusy)
        ErrorText(model.kioskError)
    }
}

@Composable
fun KioskScreen(model: AppViewModel) {
    val lifecycle = LocalLifecycleOwner.current.lifecycle
    val activity = LocalContext.current.fragmentActivity()
    var showingRoster by remember { mutableStateOf(false) }
    // Keep the studio tablet awake while the kiosk check-in screen is open.
    DisposableEffect(activity) {
        activity?.window?.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
        onDispose { activity?.window?.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON) }
    }
    DisposableEffect(lifecycle) {
        val observer = LifecycleEventObserver { _, event -> if (event == Lifecycle.Event.ON_STOP) showingRoster = false }
        lifecycle.addObserver(observer)
        onDispose { lifecycle.removeObserver(observer) }
    }
    BackHandler(enabled = showingRoster) { showingRoster = false }
    if (showingRoster) KioskRosterScreen(onExit = { showingRoster = false })
    else StudentCheckIn(model, onRoster = { showingRoster = true })
}

@Composable
private fun StudentCheckIn(model: AppViewModel, onRoster: () -> Unit) {
    val scope = rememberCoroutineScope()
    val focus = LocalFocusManager.current
    val haptics = LocalHapticFeedback.current
    var info by remember { mutableStateOf<KioskInfo?>(null) }
    var query by remember { mutableStateOf("") }
    var results by remember { mutableStateOf<List<KioskResults.Booking>?>(null) }
    var selected by remember { mutableStateOf<KioskResults.Booking?>(null) }
    var done by remember { mutableStateOf(false) }
    var busy by remember { mutableStateOf(false) }
    var expired by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }
    var revision by remember { mutableStateOf(0) }

    fun reset() { revision++; query = ""; results = null; selected = null; done = false; error = null }
    fun failed(e: ApiError) {
        if (e.status == 401) { reset(); expired = true }
        else error = e.message
    }
    suspend fun load() {
        error = null
        try { info = Api.get("/kiosk") } catch (e: ApiError) { failed(e) }
    }
    fun submit(clearIme: Boolean = true, action: suspend (Int) -> Unit) {
        if (busy) return
        val request = ++revision
        busy = true; error = null
        if (clearIme) focus.clearFocus()
        scope.launch {
            try { action(request) }
            catch (e: ApiError) { if (request == revision) failed(e) }
            finally { busy = false }
        }
    }
    fun search(clearIme: Boolean = true) {
        val term = query.trim()
        if (term.length < 2) return
        submit(clearIme = clearIme) { request ->
            results = null
            val answer = Api.get<KioskResults>("/kiosk/search?q=${Uri.encode(term)}")
            if (request == revision) results = answer.bookings
        }
    }

    LaunchedEffect(Unit) { load() }
    // Debounced live search on the tablet so clients see matches as soon as they type 2+ letters.
    LaunchedEffect(query, info, expired, selected, done) {
        val term = query.trim()
        if (info == null || expired || selected != null || done || term.length < 2) return@LaunchedEffect
        delay(300)
        if (!busy && query.trim() == term) search(clearIme = false)
    }
    LaunchedEffect(query, selected?.id, done) {
        if (query.isNotEmpty() || selected != null || done) {
            delay(if (done) 8_000 else 60_000)
            reset()
        }
    }
    val lifecycle = LocalLifecycleOwner.current.lifecycle
    DisposableEffect(lifecycle) {
        val observer = LifecycleEventObserver { _, event ->
            if (event == Lifecycle.Event.ON_STOP) reset()
        }
        lifecycle.addObserver(observer)
        onDispose { lifecycle.removeObserver(observer) }
    }

    KioskLayout {
        Logo(height = 34.dp)
        Tag("Bienvenida al estudio")
        Column(Modifier.fillMaxWidth().background(Slou.surface, Slou.cardShape).padding(24.dp), verticalArrangement = Arrangement.spacedBy(14.dp)) {
            val booking = selected
            when {
                expired -> {
                    SectionTitle("Abre el kiosco con recepción")
                    Text("La sesión terminó. El equipo puede volver a activarlo desde Agenda.", color = Slou.bodyText)
                }
                info == null -> {
                    Text(if (error == null) "Preparando el kiosco…" else "No pudimos abrir el kiosco.", color = Slou.bodyText)
                    if (error != null) SecondaryButton("Reintentar", onClick = { scope.launch { load() } })
                }
                done -> {
                    Box(Modifier.size(56.dp).background(Slou.practice, CircleShape), contentAlignment = Alignment.Center) {
                        Icon(Lucide.CircleCheck, contentDescription = null, tint = Slou.ok, modifier = Modifier.size(30.dp))
                    }
                    SectionTitle("¡Ya registramos tu llegada!")
                    Text("Disfruta tu clase.", color = Slou.bodyText)
                    PrimaryButton("Siguiente clienta", ::reset)
                }
                booking != null -> {
                    Tag("Confirma tu clase")
                    SectionTitle(booking.name)
                    Text("${booking.className} · ${Fmt.time(booking.time)}", style = MaterialTheme.typography.titleMedium, color = Slou.ink)
                    Text("Con ${booking.teacher}", color = Slou.bodyText)
                    if (booking.status == "attended") Text("Tu llegada ya está registrada.", color = Slou.ok)
                    else PrimaryButton(if (busy) "Registrando…" else "Sí, soy yo. Registrar llegada", onClick = {
                        submit { request ->
                            Api.post("/kiosk/bookings/${Uri.encode(booking.id)}/checkin", emptyMap<String, String>())
                            if (request == revision) {
                                haptics.performHapticFeedback(HapticFeedbackType.Confirm)
                                reset()
                                done = true
                            }
                        }
                    }, enabled = !busy)
                    LinkButton(if (booking.status == "attended") "Siguiente clienta" else "Buscar otro nombre", ::reset, enabled = !busy)
                }
                else -> {
                    SectionTitle("Tu clase empieza aquí")
                    Text("Busca tu nombre y confirma tu clase de hoy.", color = Slou.bodyText)
                    Field(query, { value -> query = value.take(80); revision++; results = null; error = null }, "Nombre y apellido", onSearch = { search() })
                    PrimaryButton(if (busy) "Buscando…" else "Buscar", { search() }, enabled = !busy && query.trim().length >= 2)
                    if (results?.isEmpty() == true) Text("No encontramos una reserva de hoy con ese nombre. Acércate a recepción para ayudarte.", color = Slou.bodyText)
                    results?.forEach { result ->
                        Column(
                            Modifier.fillMaxWidth().clip(Slou.tileShape).background(Slou.passMid)
                                .clickable(role = Role.Button) { selected = result; query = ""; results = null }.padding(16.dp),
                            verticalArrangement = Arrangement.spacedBy(4.dp),
                        ) {
                            Text(result.name, style = MaterialTheme.typography.titleMedium, color = Slou.ink)
                            Text("${result.className} · ${Fmt.time(result.time)} · ${result.teacher}", color = Slou.bodyText)
                            if (result.status == "attended") Tag("Llegada registrada", color = Slou.ok)
                        }
                    }
                }
            }
            ErrorText(error)
        }
        Text("¿No tienes reserva o estás en lista de espera? Te ayudamos en recepción.", color = Slou.muted)
        SecondaryButton("Pasar lista", onRoster, enabled = info != null && !expired && !busy && !model.kioskBusy)
        LinkButton("Cerrar kiosco · equipo", model::closeKiosk, enabled = !busy && !model.kioskBusy)
        ErrorText(model.kioskError)
    }
}

@Composable
internal fun KioskLayout(content: @Composable ColumnScope.() -> Unit) {
    Box(Modifier.fillMaxSize().background(Slou.page).safeDrawingPadding().imePadding(), contentAlignment = Alignment.TopCenter) {
        Column(
            Modifier.widthIn(max = 760.dp).fillMaxWidth().verticalScroll(rememberScrollState()).padding(24.dp),
            verticalArrangement = Arrangement.spacedBy(16.dp),
            content = content,
        )
    }
}
