package mx.com.sloustudio.app.ui.staff

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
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
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.unit.dp
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LifecycleEventEffect
import com.composables.icons.lucide.Check
import com.composables.icons.lucide.ChevronRight
import com.composables.icons.lucide.Flag
import com.composables.icons.lucide.Globe
import com.composables.icons.lucide.Lucide
import com.composables.icons.lucide.MessagesSquare
import com.composables.icons.lucide.Tag
import com.composables.icons.lucide.Users
import kotlinx.coroutines.launch
import mx.com.sloustudio.app.data.ApiConfig
import mx.com.sloustudio.app.data.Money
import mx.com.sloustudio.app.platform.BiometricToggle
import mx.com.sloustudio.app.session.AppViewModel
import mx.com.sloustudio.app.ui.community.CommunityScreen
import mx.com.sloustudio.app.ui.community.ReportsScreen
import mx.com.sloustudio.app.ui.components.FormScreen
import mx.com.sloustudio.app.ui.components.MetricTile
import mx.com.sloustudio.app.ui.components.Panel
import mx.com.sloustudio.app.ui.components.PrimaryButton
import mx.com.sloustudio.app.ui.components.SectionTitle
import mx.com.sloustudio.app.ui.components.SkeletonList
import mx.com.sloustudio.app.ui.components.riseIn
import mx.com.sloustudio.app.ui.theme.Slou

@Composable
fun SummaryScreen(model: AppViewModel, onClients: () -> Unit) {
    val state = remember { SummaryState() }
    val scope = rememberCoroutineScope()
    var pane by rememberSaveable { mutableStateOf<String?>(null) }
    val tileHeight = (128 * LocalDensity.current.fontScale.coerceAtLeast(1f)).dp
    val uri = LocalUriHandler.current
    val openWeb: (String) -> Unit = { uri.openUri(ApiConfig.page(it)) }
    LaunchedEffect(pane) { if (pane == null) state.load() }
    LifecycleEventEffect(Lifecycle.Event.ON_RESUME) { if (pane == null) scope.launch { state.load() } }
    when (pane) {
        "management" -> { AdminManagementScreen(onClose = { pane = null }); return }
        "products" -> { ProductsScreen(model.sale, onClose = { pane = null }); return }
        "posts" -> { CommunityScreen(model, staff = true, onClose = { pane = null }); return }
        "reports" -> { ReportsScreen(onClose = { pane = null }); return }
        "account" -> {
            FormScreen("Cuenta", onClose = { pane = null }) {
                Panel { BiometricToggle(model.me?.user?.id) }
                PrimaryButton("Salir", onClick = model::signOut)
            }
            return
        }
    }
    PullToRefreshBox(isRefreshing = state.loading, onRefresh = { scope.launch { state.load() } }) {
        Column(
            Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(16.dp),
            verticalArrangement = Arrangement.spacedBy(14.dp),
        ) {
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
                SectionTitle("Resumen")
                TextButton(onClick = { pane = "account" }) { Text("Cuenta", color = Slou.ink) }
            }
            state.error?.let { error -> Panel {
                Text(error, color = Slou.danger)
                PrimaryButton("Reintentar", enabled = !state.loading, onClick = { scope.launch { state.load() } })
            } }
            val home = state.home
            if (home == null && state.loading) SkeletonList(rows = 3)
            if (home != null) {
                if (home.alerts.isEmpty()) Panel {
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        Icon(Lucide.Check, null, tint = Slou.ok)
                        Text("Todo al día: no hay pendientes.", color = Slou.ok)
                    }
                } else {
                    SectionTitle("Acciones urgentes · ${home.alerts.size}")
                    home.alerts.forEachIndexed { index, alert ->
                        Panel(Modifier.riseIn(index).clickable(enabled = alert.href != null) {
                            if (alert.href == "/staff") model.tab = "venta"
                            else if (alert.href?.contains("clientas") == true) onClients()
                            // Until Agenda and finance are ported, the server's link
                            // opens the working web page instead of a placeholder.
                            else alert.href?.let(openWeb)
                        }) {
                            Text(alert.text, color = if (alert.tone == "warn") Slou.warnText else Slou.ink)
                            alert.action?.let { Text(it, style = MaterialTheme.typography.labelLarge, color = Slou.ink) }
                        }
                    }
                }
                SectionTitle("Hoy")
                Row(Modifier.height(tileHeight), horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                    MetricTile("Ventas de hoy", Money.mxn(home.sales.cents), Modifier.weight(1f).fillMaxHeight(), note = if (home.sales.sales == 1) "1 ticket" else "${home.sales.sales} tickets", dark = true)
                    MetricTile("Clases registradas", "${home.classes.recorded}/${home.classes.scheduled}", Modifier.weight(1f).fillMaxHeight(), note = if (home.classes.recorded < home.classes.scheduled) "faltan ${home.classes.scheduled - home.classes.recorded}" else "todas al día")
                }
                home.finance?.let { finance ->
                    SectionTitle("El mes")
                    Column(Modifier.clickable { openWeb("/admin/finanzas") }, verticalArrangement = Arrangement.spacedBy(12.dp)) {
                        Row(Modifier.height(tileHeight), horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                            MetricTile("Resultado", Money.mxn(finance.result), Modifier.weight(1f).fillMaxHeight(), dark = true)
                            MetricTile("Ingresos", Money.mxn(finance.income), Modifier.weight(1f).fillMaxHeight())
                        }
                        Row(Modifier.height(tileHeight), horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                            MetricTile("Gastos", Money.mxn(finance.expenses), Modifier.weight(1f).fillMaxHeight())
                            if (finance.owed > 0) MetricTile("Por pagar a maestras", Money.mxn(finance.owed), Modifier.weight(1f).fillMaxHeight(), warn = true)
                        }
                    }
                }
                home.insights?.let { HomeInsights(it, onWinBack = onClients) }
            }
            SectionTitle("Atajos")
            Panel {
                SummaryRow("Clientas", Lucide.Users, onClick = onClients)
                SummaryRow("Administrar catálogos", Lucide.Tag, onClick = { pane = "management" })
                SummaryRow("Productos y precios", Lucide.Tag, onClick = { pane = "products" })
            }
            SectionTitle("Comunidad")
            Panel {
                SummaryRow("Publicaciones", Lucide.MessagesSquare, onClick = { pane = "posts" })
                SummaryRow(state.reports?.takeIf { it > 0 }?.let { "Reportes por revisar ($it)" } ?: "Reportes", Lucide.Flag, onClick = { pane = "reports" })
                state.reportError?.let { Text(it, color = Slou.danger) }
            }
            Panel { SummaryRow("Finanzas y catálogo en la web", Lucide.Globe, onClick = { openWeb("/admin") }) }
        }
    }
}

@Composable
private fun SummaryRow(text: String, icon: ImageVector, onClick: () -> Unit) {
    Row(Modifier.fillMaxWidth().clickable(onClick = onClick).padding(vertical = 12.dp), horizontalArrangement = Arrangement.spacedBy(12.dp), verticalAlignment = Alignment.CenterVertically) {
        Icon(icon, null, tint = Slou.ink, modifier = Modifier.size(22.dp))
        Text(text, Modifier.weight(1f), color = Slou.ink)
        Icon(Lucide.ChevronRight, null, tint = Slou.muted, modifier = Modifier.size(18.dp))
    }
}
