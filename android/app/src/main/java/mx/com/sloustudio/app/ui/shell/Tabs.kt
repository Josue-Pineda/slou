package mx.com.sloustudio.app.ui.shell

import androidx.compose.foundation.text.TextAutoSize
import androidx.compose.ui.unit.sp
import androidx.compose.foundation.Image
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
import androidx.compose.runtime.produceState
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.FilterQuality
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.vector.path
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.asImageBitmap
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
import com.composables.icons.lucide.QrCode
import com.composables.icons.lucide.ShoppingCart
import com.composables.icons.lucide.Users
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import mx.com.sloustudio.app.platform.BiometricToggle
import mx.com.sloustudio.app.platform.QrImage
import mx.com.sloustudio.app.session.AppViewModel
import mx.com.sloustudio.app.ui.account.AccountScreen
import mx.com.sloustudio.app.ui.book.BookScreen
import mx.com.sloustudio.app.ui.buy.BuyPackagesScreen
import mx.com.sloustudio.app.ui.community.CommunityScreen
import mx.com.sloustudio.app.ui.components.Logo
import mx.com.sloustudio.app.ui.components.Panel
import mx.com.sloustudio.app.ui.components.PrimaryButton
import mx.com.sloustudio.app.ui.components.SectionTitle
import mx.com.sloustudio.app.ui.components.Tag
import mx.com.sloustudio.app.ui.components.riseIn
import mx.com.sloustudio.app.ui.home.HomeScreen
import mx.com.sloustudio.app.ui.theme.Slou
import mx.com.sloustudio.app.ui.staff.SummaryScreen
import mx.com.sloustudio.app.ui.staff.SaleScreen
import mx.com.sloustudio.app.ui.staff.ClientsScreen

// The signed-in app: the client's five tabs or the staff's (by role), as in
// ios/SLOU/SLOUApp.swift and StaffViews.swift. The staff screens behind each
// tab come in phase 3.

data class TabSpec(val id: String, val label: String, val icon: ImageVector)

private val ReformerIcon = ImageVector.Builder("Reformer", 28.dp, 24.dp, 28f, 24f).apply {
    path(fill = null, stroke = SolidColor(Color.Black), strokeLineWidth = 1.8f,
        strokeLineCap = StrokeCap.Round, strokeLineJoin = StrokeJoin.Round) {
        moveTo(3f, 10f); lineTo(24f, 10f); lineTo(24f, 15f); lineTo(3f, 15f); close()
        moveTo(8f, 7f); lineTo(18f, 7f); lineTo(18f, 10f); lineTo(8f, 10f); close()
        moveTo(5f, 15f); lineTo(4f, 20f)
        moveTo(22f, 15f); lineTo(23f, 20f)
        moveTo(24f, 10f); lineTo(25f, 4f); lineTo(22f, 4f)
        moveTo(3f, 10f); lineTo(2f, 7f)
    }
}.build()

private val clientTabs = listOf(
    TabSpec("inicio", "Inicio", ReformerIcon),
    TabSpec("reservar", "Reservar", Lucide.CalendarPlus),
    TabSpec("comunidad", "Comunidad", Lucide.MessagesSquare),
    TabSpec("tarjeta", "Mi código", Lucide.QrCode),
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
    LaunchedEffect(Reminders.openClasses) {
        if (Reminders.openClasses && !model.isStaff) {
            model.tab = "reservar"; model.showMine = true
            model.refreshSchedule()
            Reminders.openClasses = false
        }
    }
    val tabs = if (model.isStaff) staffTabs(model.isAdmin) else clientTabs
    // model.tab is the source of truth, so Inicio's shortcuts and a tapped
    // notification can switch tabs, as on iOS.
    val tab = model.tab?.takeIf { t -> tabs.any { it.id == t } } ?: tabs.first().id
    var buying by rememberSaveable { mutableStateOf(false) }
    var clients by rememberSaveable { mutableStateOf(false) }
    if (buying) {
        BuyPackagesScreen(model, onClose = { buying = false })
        return
    }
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
                        label = { Text(t.label, style = MaterialTheme.typography.labelSmall, maxLines = 1, autoSize = TextAutoSize.StepBased(8.sp, 11.sp)) },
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
                "inicio" -> HomeScreen(model, onBuy = buy)
                "reservar" -> BookScreen(model, onBuy = buy)
                "comunidad" -> CommunityScreen(model)
                "tarjeta" -> Scrolling { MyCode(model) }
                "cuenta" -> AccountScreen(model, onBuy = buy, extraSettings = { BiometricToggle() })
                "resumen" -> SummaryScreen(model, onClients = { clients = true })
                "venta" -> SaleScreen(model.sale)
                "clientas" -> ClientsScreen(model)
                else -> Scrolling { StaffPlaceholder(tabs.first { it.id == tab }.label, model) }
            }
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
private fun StaffPlaceholder(title: String, model: AppViewModel) {
    SectionTitle(title)
    Panel(Modifier.riseIn(0)) {
        Text("Hola, ${model.me?.user?.firstName ?: model.me?.user?.name ?: ""}", style = MaterialTheme.typography.titleMedium, color = Slou.ink)
        Text("Esta sección llega en la fase 3 de la app Android.", style = MaterialTheme.typography.bodyMedium, color = Slou.bodyText)
    }
    Panel(Modifier.riseIn(1)) { BiometricToggle() }
    PrimaryButton("Salir", tint = Slou.brand, onClick = model::signOut, modifier = Modifier.riseIn(2))
}

/** Mi código: the QR reception scans to find her and check her in ("SLOU:<publicId>"). */
@Composable
private fun MyCode(model: AppViewModel) {
    val publicId = model.me?.user?.publicId ?: return
    // Drawn off the main thread: the first QR of a launch loads ZXing.
    val qr by produceState<ImageBitmap?>(null, publicId) {
        value = withContext(Dispatchers.Default) { QrImage.bitmap("SLOU:$publicId").asImageBitmap() }
    }
    SectionTitle("Mi código")
    Panel(Modifier.riseIn(0)) {
        Box(Modifier.fillMaxWidth(), contentAlignment = Alignment.Center) {
            Column(horizontalAlignment = Alignment.CenterHorizontally) {
                Logo(height = 24.dp)
                val image = qr
                if (image != null) Image(
                    image, contentDescription = "Tu código QR", filterQuality = FilterQuality.None,
                    modifier = Modifier.padding(top = 14.dp).size(220.dp).background(Slou.surface),
                ) else Box(Modifier.padding(top = 14.dp).size(220.dp).background(Slou.passMid, Slou.fieldShape))
                Tag("Muéstralo en recepción", modifier = Modifier.padding(top = 8.dp))
            }
        }
    }
}
