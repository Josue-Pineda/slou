package mx.com.sloustudio.app.ui.staff

import androidx.compose.material3.Text
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.TextButton
import androidx.compose.runtime.*
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.text.input.KeyboardType
import kotlinx.coroutines.launch
import kotlinx.serialization.Serializable
import mx.com.sloustudio.app.data.Api
import mx.com.sloustudio.app.data.ApiError
import mx.com.sloustudio.app.data.Money
import mx.com.sloustudio.app.ui.components.*
import mx.com.sloustudio.app.ui.theme.Slou

@Serializable data class AdminTeacher(val id: String, val name: String, val scheme: String, val rateCents: Int? = null, val active: Int)
@Serializable data class AdminTeachers(val teachers: List<AdminTeacher>)
@Serializable data class AdminCatalogEntry(val id: String, val name: String, val uses: Int, val cents: Int)
@Serializable data class AdminCatalogs(val categories: List<AdminCatalogEntry>, val accounts: List<AdminCatalogEntry>)
@Serializable private data class TeacherChange(val name: String, val scheme: String, val rateCents: Int?, val active: Boolean)
@Serializable private data class CatalogName(val name: String)
private data class AdminEdit(val kind: String, val teacher: AdminTeacher? = null, val entry: AdminCatalogEntry? = null)

@Composable
fun AdminManagementScreen(onClose: () -> Unit) {
    val scope = rememberCoroutineScope()
    var teachers by remember { mutableStateOf<List<AdminTeacher>>(emptyList()) }
    var catalogs by remember { mutableStateOf<AdminCatalogs?>(null) }
    var error by remember { mutableStateOf<String?>(null) }
    var loaded by remember { mutableStateOf(false) }
    var editing by remember { mutableStateOf<AdminEdit?>(null) }
    var search by rememberSaveable { mutableStateOf("") }
    suspend fun load() {
        try {
            teachers = Api.get<AdminTeachers>("/admin/finance/teachers").teachers
            catalogs = Api.get<AdminCatalogs>("/admin/finance/catalogs")
            error = null; loaded = true
        } catch (e: ApiError) { error = e.message }
    }
    LaunchedEffect(Unit) { load() }
    val edit = editing
    if (edit != null) {
        key(edit) { AdminEditScreen(edit, onClose = { editing = null }, onSaved = { editing = null; scope.launch { load() } }) }
        return
    }
    FormScreen("Administrar catálogos", onClose) {
        Field(search, { search = it }, "Buscar por nombre")
        error?.let { Text(it, color = Slou.danger); PrimaryButton("Reintentar", onClick = { scope.launch { load() } }) }
        if (!loaded && error == null) SkeletonList()
        SectionTitle("Maestras")
        PrimaryButton("Agregar maestra", onClick = { editing = AdminEdit("teachers") })
        teachers.filter { it.name.contains(search, ignoreCase = true) }.forEach { t ->
            Panel {
                Text(t.name, color = Slou.ink)
                Text(if (t.active == 1) "Activa" else "Inactiva", color = Slou.muted)
                TextButton(onClick = { editing = AdminEdit("teachers", teacher = t) }) { Text("Editar a ${t.name}") }
            }
        }
        listOf("categories" to "Categorías de gastos", "accounts" to "Cuentas de dinero").forEach { (kind, title) ->
            SectionTitle(title)
            PrimaryButton(if (kind == "categories") "Agregar categoría" else "Agregar cuenta", onClick = { editing = AdminEdit(kind) })
            val rows = if (kind == "categories") catalogs?.categories else catalogs?.accounts
            rows.orEmpty().filter { it.name.contains(search, ignoreCase = true) }.forEach { row ->
                Panel {
                    Text(row.name, color = Slou.ink)
                    Text("${row.uses} movimientos · ${Money.mxn(row.cents)}", color = Slou.muted)
                    TextButton(onClick = { editing = AdminEdit(kind, entry = row) }) { Text("Editar ${row.name}") }
                }
            }
        }
    }
}

@Composable
private fun AdminEditScreen(edit: AdminEdit, onClose: () -> Unit, onSaved: () -> Unit) {
    val scope = rememberCoroutineScope()
    var name by rememberSaveable { mutableStateOf(edit.teacher?.name ?: edit.entry?.name ?: "") }
    var scheme by rememberSaveable { mutableStateOf(edit.teacher?.scheme ?: "per_class_tiered") }
    var rate by rememberSaveable { mutableStateOf(edit.teacher?.rateCents?.let { java.math.BigDecimal(it).movePointLeft(2).toPlainString() } ?: "") }
    var active by rememberSaveable { mutableStateOf(edit.teacher?.active != 0) }
    var busy by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }
    var confirmDelete by remember { mutableStateOf(false) }
    val isTeacher = edit.kind == "teachers"
    val existing = edit.teacher?.id ?: edit.entry?.id
    val noun = if (isTeacher) "maestra" else if (edit.kind == "categories") "categoría" else "cuenta"
    if (confirmDelete) AlertDialog(
        onDismissRequest = { confirmDelete = false },
        title = { Text("¿Eliminar a ${edit.teacher?.name}?") },
        text = { Text("Esta acción no se puede deshacer.") },
        dismissButton = { TextButton(onClick = { confirmDelete = false }) { Text("Cancelar") } },
        confirmButton = { TextButton(onClick = {
            confirmDelete = false; busy = true; error = null
            scope.launch {
                try { Api.delete("/admin/finance/teachers/$existing"); onSaved() }
                catch (e: ApiError) { error = e.message }
                finally { busy = false }
            }
        }) { Text("Eliminar") } }
    )
    FormScreen("${if (existing == null) "Agregar" else "Editar"} $noun", onClose = { if (!busy) onClose() }) {
        Field(name, { name = it; error = null }, "Nombre")
        if (isTeacher) {
            SectionTitle("Forma de pago")
            listOf("per_class_tiered" to "Según asistencia", "per_class_flat" to "Por clase", "weekly_fixed" to "Por semana").forEach { (value, title) ->
                ToggleRow(scheme == value, { if (!busy) scheme = value }, title)
            }
            if (scheme != "per_class_tiered") Field(rate, { rate = it }, if (scheme == "weekly_fixed") "Sueldo por semana" else "Pago por clase", keyboard = KeyboardType.Decimal)
            Text("Un cambio de tarifa aplica a las clases que se registren de aquí en adelante; las ya registradas conservan su pago.", color = Slou.muted)
            if (scheme == "per_class_flat") Text("Una tarifa de $0 registra clases sin cobrar.", color = Slou.muted)
            if (existing != null) {
                ToggleRow(active, { if (!busy) active = it }, "Activa")
                Text("Desactivar conserva el historial y retira el acceso de maestra.", color = Slou.muted)
            }
        } else Text("El cambio de nombre también se refleja en los movimientos anteriores. Los montos se conservan.", color = Slou.muted)
        if (isTeacher && existing != null) {
            Text("Solo se puede eliminar si no tiene clases, pagos, horarios ni accesos vinculados. Si tiene historial, desactívala.", color = Slou.muted)
            TextButton(enabled = !busy, onClick = { confirmDelete = true }) { Text("Eliminar maestra", color = Slou.danger) }
        }
        error?.let { Text(it, color = Slou.danger) }
        PrimaryButton(if (busy) "Guardando…" else "Guardar cambios", enabled = !busy, onClick = save@{
            if (busy) return@save
            if (name.isBlank() || name.length > 40) { error = "Escribe un nombre de hasta 40 caracteres."; return@save }
            val cents = if (scheme == "per_class_tiered") null else priceCents(rate)
            if (isTeacher && scheme != "per_class_tiered" && (cents == null || cents < if (scheme == "weekly_fixed") 1 else 0)) { error = "Escribe una tarifa válida."; return@save }
            busy = true; error = null
            scope.launch {
                try {
                    val path = "/admin/finance/${edit.kind}" + (existing?.let { "/$it" } ?: "")
                    if (isTeacher) {
                        val body = TeacherChange(name, scheme, cents, active)
                        if (existing == null) Api.post(path, body) else Api.patch(path, body)
                    } else {
                        val body = CatalogName(name)
                        if (existing == null) Api.post(path, body) else Api.patch(path, body)
                    }
                    onSaved()
                } catch (e: ApiError) { error = e.message }
                finally { busy = false }
            }
        })
    }
}
