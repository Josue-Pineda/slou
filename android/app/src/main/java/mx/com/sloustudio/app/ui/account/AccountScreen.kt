package mx.com.sloustudio.app.ui.account

import androidx.compose.material3.HorizontalDivider
import com.composables.icons.lucide.ChevronRight
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalUriHandler
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.unit.dp
import com.composables.icons.lucide.ExternalLink
import com.composables.icons.lucide.Lucide
import mx.com.sloustudio.app.data.ApiConfig
import mx.com.sloustudio.app.session.AppViewModel
import mx.com.sloustudio.app.ui.components.Panel
import mx.com.sloustudio.app.ui.components.Tag
import mx.com.sloustudio.app.ui.components.riseIn
import mx.com.sloustudio.app.ui.theme.Slou

// Cuenta: who she is, buying packages, and signing out (AccountView in
// ios/SLOU/MyClassesView.swift). `extraSettings` sits where the iPhone has the
// Face ID toggle, so the fingerprint/face sign-in toggle can go there.

@Composable
fun AccountScreen(model: AppViewModel, onBuy: () -> Unit, extraSettings: @Composable ColumnScope.() -> Unit = {}) {
    val uri = LocalUriHandler.current
    var showPackages by rememberSaveable { mutableStateOf(false) }
    Column(
        Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(horizontal = 16.dp).padding(top = 8.dp, bottom = 16.dp),
        verticalArrangement = Arrangement.spacedBy(14.dp),
    ) {
        Text("Cuenta", style = MaterialTheme.typography.headlineMedium, color = Slou.ink)

        Panel(Modifier.riseIn(0)) { ProfilePhoto(model) }

        Tag("Paquetes", Modifier.padding(top = 4.dp))
        Panel(Modifier.riseIn(1)) {
            LinkRow("Mis paquetes", trailing = Lucide.ChevronRight) { showPackages = true }
            RowDivider()
            LinkRow("Comprar paquete", trailing = Lucide.ChevronRight, onClick = onBuy)
            RowDivider()
            LinkRow("Horario de la semana", trailing = Lucide.ExternalLink) { uri.openUri(ApiConfig.page("sitio/horario")) }
        }

        NotificationSettings()

        Panel(Modifier.riseIn(2)) {
            extraSettings()
            LinkRow("Aviso de privacidad", trailing = Lucide.ExternalLink) { uri.openUri(ApiConfig.page("privacidad")) }
            RowDivider()
            LinkRow("Solicitar eliminación de cuenta", color = Slou.danger, trailing = Lucide.ExternalLink) { uri.openUri(ApiConfig.page("privacidad#eliminar-cuenta")) }
            RowDivider()
            LinkRow("Cerrar sesión", color = Slou.danger, onClick = model::signOut)
        }
    }
    if (showPackages) PackageHistory { showPackages = false }
}

@Composable
private fun RowDivider() = HorizontalDivider(color = Slou.ink.copy(alpha = 0.08f))

/** A tappable line in a card, like a Button or Link row in an iOS List. */
@Composable
private fun LinkRow(text: String, color: Color = Slou.ink, trailing: ImageVector? = null, onClick: () -> Unit) {
    Row(
        Modifier
            .fillMaxWidth()
            .heightIn(min = 48.dp)
            .clip(Slou.fieldShape)
            .clickable(role = Role.Button, onClick = onClick),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text(text, style = MaterialTheme.typography.bodyLarge, color = color, modifier = Modifier.weight(1f))
        if (trailing != null) Icon(trailing, contentDescription = null, tint = Slou.muted, modifier = Modifier.size(18.dp))
    }
}
