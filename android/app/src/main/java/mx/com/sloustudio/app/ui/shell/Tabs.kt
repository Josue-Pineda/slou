package mx.com.sloustudio.app.ui.shell

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.text.TextAutoSize
import androidx.compose.ui.unit.sp
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.consumeWindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.NavigationBar
import androidx.compose.material3.NavigationBarItem
import androidx.compose.material3.NavigationBarItemDefaults
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.runtime.LaunchedEffect
import mx.com.sloustudio.app.platform.Reminders
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.saveable.rememberSaveableStateHolder
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.unit.dp
import com.composables.icons.lucide.Banknote
import com.composables.icons.lucide.Calendar
import com.composables.icons.lucide.CalendarPlus
import com.composables.icons.lucide.ChartColumn
import com.composables.icons.lucide.ChartPie
import com.composables.icons.lucide.CircleUser
import com.composables.icons.lucide.House
import com.composables.icons.lucide.Lucide
import com.composables.icons.lucide.MessagesSquare
import com.composables.icons.lucide.ShoppingCart
import com.composables.icons.lucide.Users
import mx.com.sloustudio.app.platform.BiometricToggle
import mx.com.sloustudio.app.session.AppViewModel
import mx.com.sloustudio.app.ui.account.AccountScreen
import mx.com.sloustudio.app.ui.account.NotificationOffer
import mx.com.sloustudio.app.ui.book.BookScreen
import mx.com.sloustudio.app.ui.buy.BuyPackagesScreen
import mx.com.sloustudio.app.ui.community.CommunityScreen
import mx.com.sloustudio.app.ui.components.PilatesIcons
import mx.com.sloustudio.app.ui.components.Logo
import mx.com.sloustudio.app.ui.components.Panel
import mx.com.sloustudio.app.ui.components.PrimaryButton
import mx.com.sloustudio.app.ui.components.SectionTitle
import mx.com.sloustudio.app.ui.components.Tag
import mx.com.sloustudio.app.ui.components.riseIn
import mx.com.sloustudio.app.ui.home.HomeScreen
import mx.com.sloustudio.app.ui.home.VisitRankingScreen
import mx.com.sloustudio.app.ui.kiosk.KioskSetup
import mx.com.sloustudio.app.ui.theme.Slou
import mx.com.sloustudio.app.ui.staff.SummaryScreen
import mx.com.sloustudio.app.ui.staff.SaleScreen
import mx.com.sloustudio.app.ui.staff.ClientsScreen

// The signed-in app: the client's five tabs or the staff's (by role), as in
// ios/SLOU/SLOUApp.swift and StaffViews.swift. The staff screens behind each
// tab come in phase 3.

data class TabSpec(val id: String, val label: String, val icon: ImageVector)

private val clientTabs = listOf(
    TabSpec("inicio", "Inicio", PilatesIcons.Home),
    TabSpec("reservar", "Reservar", PilatesIcons.Booking),
    TabSpec("comunidad", "Comunidad", Lucide.MessagesSquare),
    TabSpec("cuenta", "Cuenta", Lucide.CircleUser),
)

// Admin: Resumen · Agenda · Nómina · Venta · Estadísticas (Clientas from Resumen).
// Reception: Agenda · Venta · Clientas.
private fun staffTabs(admin: Boolean) = buildList {
    if (admin) add(TabSpec("resumen", "Resumen", Lucide.ChartColumn))
    add(TabSpec("agenda", "Agenda", Lucide.Calendar))
    if (admin) add(TabSpec("nomina", "Nómina", Lucide.Banknote))
    add(TabSpec("venta", "Venta", Lucide.ShoppingCart))
    if (admin) add(TabSpec("estadisticas", "Estadísticas", Lucide.ChartPie)) else add(TabSpec("clientas", "Clientas", Lucide.Users))
}

@Composable
fun SignedIn(model: AppViewModel) {
    val tabs = if (model.isStaff) staffTabs(model.isAdmin) else clientTabs
    // model.tab is the source of truth, so Inicio's shortcuts and a tapped
    // notification can switch tabs, as on iOS.
    val tab = model.tab?.takeIf { t -> tabs.any { it.id == t } } ?: tabs.first().id
    var ranking by rememberSaveable { mutableStateOf(false) }
    var buying by rememberSaveable { mutableStateOf(false) }
    var clients by rememberSaveable { mutableStateOf(false) }
    val tabState = rememberSaveableStateHolder()
    LaunchedEffect(Reminders.openClasses, Reminders.openTab) {
        val target = Reminders.openTab ?: if (Reminders.openClasses) "clases" else null
        if (target != null && !model.isStaff) {
            buying = false
            ranking = false
            clients = false
            when (target) {
                "inicio" -> { model.tab = "inicio" }
                "reservar" -> { model.tab = "reservar"; model.showMine = false }
                else -> { model.tab = "reservar"; model.showMine = true }
            }
            model.refresh()
            Reminders.openClasses = false
            Reminders.openTab = null
        }
    }
    LaunchedEffect(model.accountLinkPending) {
        if (model.accountLinkPending) {
            model.accountLinkPending = false
            if (!model.isStaff) {
                buying = false
                ranking = false
                model.tab = "cuenta"
                model.refreshSchedule()
            }
        }
    }
    if (buying) {
        BackHandler { buying = false }
        BuyPackagesScreen(model, onClose = { buying = false })
        return
    }
    if (ranking) {
        BackHandler { ranking = false }
        VisitRankingScreen(onClose = { ranking = false })
        return
    }
    BackHandler(enabled = clients) { clients = false }
    BackHandler(enabled = !clients && tab != tabs.first().id) { model.tab = tabs.first().id }
    val buy = { buying = true }
    Scaffold(
        containerColor = Slou.page,
        bottomBar = {
            NavigationBar(containerColor = Slou.surface, tonalElevation = 0.dp) {
                tabs.forEach { t ->
                    NavigationBarItem(
                        selected = tab == t.id,
                        onClick = { clients = false; model.tab = t.id },
                        icon = { Icon(t.icon, contentDescription = null) },
                        label = { Text(t.label, style = MaterialTheme.typography.labelSmall, maxLines = 1, autoSize = TextAutoSize.StepBased(10.sp, 12.sp)) },
                        colors = NavigationBarItemDefaults.colors(
                            selectedIconColor = Slou.ink, selectedTextColor = Slou.ink, indicatorColor = Slou.brand,
                            unselectedIconColor = Slou.muted, unselectedTextColor = Slou.muted,
                        ),
                    )
                }
            }
        },
    ) { padding ->
        // Each screen scrolls by itself; the insets the bars take are consumed
        // so a keyboard over Comunidad does not leave a gap.
        Box(Modifier.fillMaxSize().padding(padding).consumeWindowInsets(padding)) {
            if (clients) ClientsScreen(model, onClose = { clients = false }) else when (tab) {
                "inicio" -> tabState.SaveableStateProvider("inicio") { HomeScreen(model, onBuy = buy, onRanking = { ranking = true }) }
                "reservar" -> tabState.SaveableStateProvider("reservar") { BookScreen(model, onBuy = buy) }
                "comunidad" -> tabState.SaveableStateProvider("comunidad") { CommunityScreen(model) }
                "cuenta" -> tabState.SaveableStateProvider("cuenta") { AccountScreen(model, onBuy = buy) }
                "resumen" -> SummaryScreen(model, onClients = { clients = true })
                "venta" -> SaleScreen(model.sale)
                "clientas" -> ClientsScreen(model)
                else -> Scrolling { StaffPlaceholder(tabs.first { it.id == tab }.label, model, showKiosk = tab == "agenda") }
            }
            if (!model.isStaff) NotificationOffer(model.schedule?.reminderHours)
        }
    }
}

@Composable
private fun Scrolling(content: @Composable ColumnScope.() -> Unit) {
    Column(
        Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(16.dp),
        verticalArrangement = Arrangement.spacedBy(14.dp),
        content = content,
    )
}

@Composable
private fun StaffPlaceholder(title: String, model: AppViewModel, showKiosk: Boolean) {
    SectionTitle(title)
    if (showKiosk) KioskSetup(model) else Panel(Modifier.riseIn(0)) {
        Text("Hola, ${model.me?.user?.firstName ?: model.me?.user?.name ?: ""}", style = MaterialTheme.typography.titleMedium, color = Slou.ink)
        Text("La administración completa se consulta en la web o en la app de iOS. Aquí puedes activar el kiosco desde Agenda.", style = MaterialTheme.typography.bodyMedium, color = Slou.bodyText)
    }
    Panel(Modifier.riseIn(1)) { BiometricToggle(model.me?.user?.id) }
    PrimaryButton("Salir", tint = Slou.brand, onClick = model::signOut, modifier = Modifier.riseIn(2))
}
