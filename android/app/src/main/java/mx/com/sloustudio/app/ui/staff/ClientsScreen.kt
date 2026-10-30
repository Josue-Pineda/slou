package mx.com.sloustudio.app.ui.staff

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.Image
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.FilterQuality
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import mx.com.sloustudio.app.data.Fmt
import mx.com.sloustudio.app.data.Member
import mx.com.sloustudio.app.data.Money
import mx.com.sloustudio.app.data.Profile
import mx.com.sloustudio.app.data.Recovery
import mx.com.sloustudio.app.platform.QrImage
import mx.com.sloustudio.app.session.AppViewModel
import mx.com.sloustudio.app.ui.components.Field
import mx.com.sloustudio.app.ui.components.FormScreen
import mx.com.sloustudio.app.ui.components.Panel
import mx.com.sloustudio.app.ui.components.PrimaryButton
import mx.com.sloustudio.app.ui.components.SectionTitle
import mx.com.sloustudio.app.ui.components.SkeletonList
import mx.com.sloustudio.app.ui.components.ToggleRow
import mx.com.sloustudio.app.ui.theme.Slou

@Composable
fun ClientsScreen(model: AppViewModel, onClose: (() -> Unit)? = null) {
    var query by rememberSaveable { mutableStateOf("") }
    var selected by remember { mutableStateOf<Member?>(null) }
    var revision by remember { mutableStateOf(0) }
    val member = selected
    if (member != null) {
        ClientDetail(member, model, onClose = { selected = null; revision++ }, onSell = {
            model.sale.pick(it); model.tab = "venta"; selected = null; onClose?.invoke()
        })
        return
    }
    val content: @Composable () -> Unit = {
        ClientSearch(query, { query = it }, revision, onPick = { selected = it })
    }
    if (onClose != null) FormScreen("Clientas", onClose) { content() }
    else Column(
        Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(16.dp),
        verticalArrangement = Arrangement.spacedBy(14.dp),
    ) { SectionTitle("Clientas"); content() }
}

@Composable
private fun ClientDetail(member: Member, model: AppViewModel, onClose: () -> Unit, onSell: (Member) -> Unit) {
    val state = remember(member.id) { ClientState(member) }
    val scope = rememberCoroutineScope()
    var editing by rememberSaveable(member.id) { mutableStateOf(false) }
    LaunchedEffect(member.id) { state.load() }
    if (editing) {
        state.profile?.let { profile ->
            ClientEdit(state, profile, onClose = { editing = false }, onSaved = {
                if (model.sale.member?.id == state.member.id) model.sale.pick(state.member)
                editing = false
            })
        }
        return
    }
    state.recovery?.let { recovery -> RecoveryScreen(recovery, state.member.displayName, state::dismissRecovery); return }
    FormScreen("Clienta", onClose) {
        Panel {
            Text(state.member.displayName, style = MaterialTheme.typography.titleLarge, color = Slou.ink)
            Text(listOfNotNull(state.member.email, state.member.phoneLast4?.let { "Tel. ···$it" }).joinToString(" · "), color = Slou.muted)
            PrimaryButton("Nueva venta", enabled = !state.recovering, onClick = {
                onSell(state.member)
            })
            if (state.profile?.phone != null) TextButton(onClick = { state.beginEdit(); editing = true }) { Text("Editar sus datos", color = Slou.ink) }
            TextButton(onClick = { scope.launch { state.recover() } }, enabled = !state.recovering) {
                Text("Código para entrar en un celular nuevo", color = Slou.ink)
            }
        }
        if (state.loading && state.profile == null) SkeletonList()
        state.error?.let { error -> Panel {
            Text(error, color = Slou.danger)
            PrimaryButton("Reintentar", enabled = !state.loading, onClick = { scope.launch { state.load() } })
        } }
        state.profile?.let { p ->
            SectionTitle("Paquetes")
            Panel {
                val active = p.packages.filter { it.state == "active" }
                if (active.isEmpty()) Text("Sin paquete vigente.", color = Slou.muted)
                active.forEach { pack -> DetailRow(pack.name, pack.left?.let { "$it de ${pack.credits ?: it}" } ?: "Ilimitado") }
            }
            SectionTitle("Clases")
            Panel {
                DetailRow("Asistencias", "${p.totals.attended}")
                DetailRow("Últimos 30 días", "${p.totals.last30}")
                DetailRow("No llegó", "${p.totals.noShow}")
                p.bookings.orEmpty().filter { it.status == "booked" }.forEach { booking ->
                    Text("Reservada: ${Fmt.long(booking.date)} · ${Fmt.time(booking.time)}${booking.bed?.let { " · cama $it" } ?: ""}", color = Slou.bodyText)
                }
            }
            p.healthNotes?.takeIf { it.isNotEmpty() }?.let { notes -> SectionTitle("Salud"); Panel { Text(notes, color = Slou.bodyText) } }
            SectionTitle("Compras (${Money.mxn(p.totals.spentCents)} en total)")
            Panel {
                if (p.sales.isEmpty()) Text("Sin compras.", color = Slou.muted)
                p.sales.take(8).forEach { sale ->
                    DetailRow(sale.items, Money.mxn(sale.totalCents))
                    Text(sale.createdAt.take(10), style = MaterialTheme.typography.bodySmall, color = Slou.muted)
                }
            }
        }
    }
}

@Composable
private fun DetailRow(label: String, value: String) {
    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(14.dp), verticalAlignment = Alignment.CenterVertically) {
        Text(label, Modifier.weight(1f), color = Slou.bodyText)
        Text(value, color = Slou.ink)
    }
}

@Composable
private fun ClientEdit(state: ClientState, profile: Profile, onClose: () -> Unit, onSaved: () -> Unit) {
    var firstName by rememberSaveable { mutableStateOf(profile.firstName.orEmpty()) }
    var lastName by rememberSaveable { mutableStateOf(profile.lastName.orEmpty()) }
    var phone by rememberSaveable { mutableStateOf(profile.phone.orEmpty()) }
    var email by rememberSaveable { mutableStateOf(profile.email.orEmpty()) }
    var optIn by rememberSaveable { mutableStateOf(profile.marketingOptIn == 1) }
    val scope = rememberCoroutineScope()
    // Keep the form alive while the server saves the change.
    val close = { if (!state.saving) onClose() }
    BackHandler(enabled = state.saving) {}
    FormScreen("Editar clienta", close) {
        SectionTitle("Nombre")
        Panel {
            Field(firstName, { firstName = it }, "Nombre")
            Field(lastName, { lastName = it }, "Apellido")
        }
        SectionTitle("Contacto")
        Panel {
            Field(phone, { phone = it }, "Celular (10 dígitos)", keyboard = KeyboardType.Phone)
            Field(email, { email = it }, "Correo", keyboard = KeyboardType.Email, capitalize = false)
            ToggleRow(optIn, { optIn = it }, "Acepta promociones")
        }
        state.editError?.let { Text(it, color = Slou.danger) }
        PrimaryButton(if (state.saving) "Guardando…" else "Guardar", enabled = !state.saving && listOf(firstName, lastName, phone, email).all { it.trim().isNotEmpty() }, onClick = {
            scope.launch { if (state.save(ClientEditBody(firstName, lastName, phone, email, optIn))) onSaved() }
        })
        TextButton(onClick = close, enabled = !state.saving) { Text("Cancelar", color = Slou.ink) }
    }
}

@Composable
private fun RecoveryScreen(recovery: Recovery, name: String, onClose: () -> Unit) {
    val qr by produceState<ImageBitmap?>(null, recovery.url) {
        value = withContext(Dispatchers.Default) { QrImage.bitmap(recovery.url).asImageBitmap() }
    }
    FormScreen("Código para entrar en un celular nuevo", onClose) {
        Panel {
            Text("Que ${name.split(' ').firstOrNull()?.ifEmpty { "ella" } ?: "ella"} lo escanee", style = MaterialTheme.typography.titleMedium, color = Slou.ink)
            val image = qr
            if (image != null) Image(image, "Código para entrar", filterQuality = FilterQuality.None, modifier = Modifier.size(220.dp).align(Alignment.CenterHorizontally))
            else SkeletonList(rows = 3)
            Text("En la app: Ya soy clienta → entrar con mi código. Sirve una vez.", color = Slou.muted)
        }
    }
}
