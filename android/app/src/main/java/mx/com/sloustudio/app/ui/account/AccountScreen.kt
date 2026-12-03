package mx.com.sloustudio.app.ui.account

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
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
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
import com.composables.icons.lucide.ChevronRight
import com.composables.icons.lucide.ExternalLink
import com.composables.icons.lucide.Lucide
import com.composables.icons.lucide.ShieldCheck
import mx.com.sloustudio.app.BuildConfig
import mx.com.sloustudio.app.data.ApiConfig
import mx.com.sloustudio.app.session.AppViewModel
import mx.com.sloustudio.app.ui.components.Panel
import mx.com.sloustudio.app.ui.components.Tag
import mx.com.sloustudio.app.ui.components.riseIn
import mx.com.sloustudio.app.ui.theme.Slou

// Cuenta: who she is, packages, notifications, security & sessions, and sign-out.

@Composable
fun AccountScreen(model: AppViewModel, onBuy: () -> Unit, extraSettings: @Composable ColumnScope.() -> Unit = {}) {
    val uri = LocalUriHandler.current
    var showPackages by rememberSaveable { mutableStateOf(false) }
    var showSecurity by rememberSaveable { mutableStateOf(false) }
    var confirmSignOut by rememberSaveable { mutableStateOf(false) }

    if (showSecurity) {
        SecurityScreen(model, onClose = { showSecurity = false })
        return
    }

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

        NotificationSettings(
            reminderHours = model.schedule?.reminderHours,
            notifyNudges = model.schedule?.notifyNudges ?: model.myStats?.notifyNudges ?: true,
            onToggleNudges = { on -> model.updatePreferences(notifyNudges = on) },
        )

        Tag("Seguridad y privacidad", Modifier.padding(top = 4.dp))
        Panel(Modifier.riseIn(2)) {
            LinkRow("Seguridad y sesiones", leading = Lucide.ShieldCheck, trailing = Lucide.ChevronRight) { showSecurity = true }
            RowDivider()
            extraSettings()
            LinkRow("Aviso de privacidad", trailing = Lucide.ExternalLink) { uri.openUri(ApiConfig.page("privacidad")) }
            RowDivider()
            LinkRow("Solicitar eliminación de cuenta", color = Slou.danger, trailing = Lucide.ExternalLink) { uri.openUri(ApiConfig.page("privacidad#eliminar-cuenta")) }
            RowDivider()
            LinkRow("Cerrar sesión", color = Slou.danger) { confirmSignOut = true }
        }

        Text(
            "SLOU v${BuildConfig.VERSION_NAME} (${BuildConfig.VERSION_CODE})",
            style = MaterialTheme.typography.bodySmall,
            color = Slou.muted,
            modifier = Modifier.padding(top = 4.dp),
        )
    }

    if (showPackages) PackageHistory(
        onBuyAgain = { showPackages = false; onBuy() },
        onClose = { showPackages = false },
    )

    if (confirmSignOut) {
        AlertDialog(
            onDismissRequest = { confirmSignOut = false },
            containerColor = Slou.surface,
            title = { Text("¿Cerrar sesión?", style = MaterialTheme.typography.titleLarge, color = Slou.ink) },
            text = {
                Text(
                    "Podrás volver a entrar cuando quieras con tu correo, Passkey, Google o huella.",
                    style = MaterialTheme.typography.bodyMedium, color = Slou.bodyText,
                )
            },
            confirmButton = {
                TextButton(onClick = { confirmSignOut = false; model.signOut() }) {
                    Text("Cerrar sesión", style = MaterialTheme.typography.labelLarge, color = Slou.danger)
                }
            },
            dismissButton = {
                TextButton(onClick = { confirmSignOut = false }) {
                    Text("Cancelar", style = MaterialTheme.typography.labelLarge, color = Slou.ink)
                }
            },
        )
    }
}

@Composable
private fun RowDivider() = HorizontalDivider(color = Slou.ink.copy(alpha = 0.08f))

/** A tappable line in a card, like a Button or Link row in an iOS List. */
@Composable
private fun LinkRow(
    text: String,
    color: Color = Slou.ink,
    leading: ImageVector? = null,
    trailing: ImageVector? = null,
    onClick: () -> Unit,
) {
    Row(
        Modifier
            .fillMaxWidth()
            .heightIn(min = 48.dp)
            .clip(Slou.fieldShape)
            .clickable(role = Role.Button, onClick = onClick),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        if (leading != null) Icon(leading, contentDescription = null, tint = color, modifier = Modifier.size(18.dp))
        Text(text, style = MaterialTheme.typography.bodyLarge, color = color, modifier = Modifier.weight(1f))
        if (trailing != null) Icon(trailing, contentDescription = null, tint = Slou.muted, modifier = Modifier.size(18.dp))
    }
}
