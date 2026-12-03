package mx.com.sloustudio.app.ui.account

import android.Manifest
import android.content.Intent
import android.os.Build
import android.provider.Settings
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LifecycleEventEffect
import com.composables.icons.lucide.Bell
import com.composables.icons.lucide.BellRing
import com.composables.icons.lucide.Lucide
import kotlinx.coroutines.launch
import mx.com.sloustudio.app.BuildConfig
import mx.com.sloustudio.app.platform.Reminders
import mx.com.sloustudio.app.ui.components.LinkButton
import mx.com.sloustudio.app.ui.components.Panel
import mx.com.sloustudio.app.ui.components.PrimaryButton
import mx.com.sloustudio.app.ui.components.Tag
import mx.com.sloustudio.app.ui.components.ToggleRow
import mx.com.sloustudio.app.ui.theme.Slou

@Composable
fun NotificationSettings(
    reminderHours: Int? = null,
    notifyNudges: Boolean = true,
    onToggleNudges: (suspend (Boolean) -> Unit)? = null,
) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    var denied by remember { mutableStateOf(false) }
    var allowed by remember { mutableStateOf(Reminders.permitted()) }
    var nudgesBusy by remember { mutableStateOf(false) }
    var nudgesError by remember { mutableStateOf<String?>(null) }
    LifecycleEventEffect(Lifecycle.Event.ON_RESUME) { allowed = Reminders.permitted() }
    val permission = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { granted ->
        allowed = granted && Reminders.permitted()
        denied = !granted
        if (granted) scope.launch { Reminders.enable() }
    }
    Tag("Notificaciones")
    Panel {
        ToggleRow(Reminders.enabled && allowed, { on ->
            if (!Reminders.busy) {
                if (!on) scope.launch { Reminders.disable() }
                else if (Build.VERSION.SDK_INT >= 33 && !Reminders.permitted()) permission.launch(Manifest.permission.POST_NOTIFICATIONS)
                else scope.launch { Reminders.enable() }
            }
        }, if (Reminders.busy) "Actualizando…" else "Recordatorios de clase y lista de espera")
        Text(
            if (reminderHours != null && reminderHours > 0) {
                "Te avisamos $reminderHours ${if (reminderHours == 1) "hora" else "horas"} antes de cada clase y cuando se libere un lugar en lista de espera."
            } else {
                "Te avisamos antes de cada clase y cuando se libere un lugar en lista de espera."
            },
            style = MaterialTheme.typography.bodyMedium, color = Slou.muted,
        )
        if (onToggleNudges != null) {
            ToggleRow(notifyNudges, { on ->
                if (!nudgesBusy) {
                    scope.launch {
                        nudgesBusy = true; nudgesError = null
                        runCatching { onToggleNudges(on) }.onFailure { nudgesError = "No se pudo guardar tu preferencia." }
                        nudgesBusy = false
                    }
                }
            }, if (nudgesBusy) "Guardando…" else "Avisos de paquetes e hitos")
            Text(
                "Aviso si tu paquete vence pronto, felicitación al cumplir un hito y recordatorio suave si llevas dos semanas sin venir.",
                style = MaterialTheme.typography.bodyMedium, color = Slou.muted,
            )
            nudgesError?.let { Text(it, color = Slou.danger, style = MaterialTheme.typography.bodySmall) }
        }
        if (BuildConfig.DEBUG && Reminders.enabled && allowed) {
            LinkButton("Probar notificación", { scope.launch { Reminders.test() } }, enabled = !Reminders.busy, icon = Lucide.Bell)
            LinkButton("Probar aviso en este teléfono", { Reminders.localTest() }, icon = Lucide.BellRing)
        }
        Reminders.status?.let { Text(it, color = Slou.bodyText) }
        if (denied || !allowed) LinkButton("Abrir ajustes de notificaciones", {
            context.startActivity(Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).putExtra(Settings.EXTRA_APP_PACKAGE, context.packageName))
        })
    }
}

/**
 * Contextual opt-in shown once right after the client's first booking, when the value
 * of class reminders and waitlist alerts is immediately clear.
 */
@Composable
fun NotificationOffer(reminderHours: Int? = null) {
    val scope = rememberCoroutineScope()
    val permission = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { granted ->
        Reminders.markBookingPrompted()
        if (granted) scope.launch { Reminders.enable() }
    }
    if (!Reminders.offerAfterBooking) return
    val lead = if (reminderHours != null && reminderHours > 0) {
        "$reminderHours ${if (reminderHours == 1) "hora" else "horas"} antes de tu clase"
    } else {
        "antes de tus clases"
    }
    AlertDialog(
        onDismissRequest = { Reminders.markBookingPrompted() },
        containerColor = Slou.surface,
        title = { Text("¿Te avisamos antes de tus clases?", style = MaterialTheme.typography.titleMedium, color = Slou.ink) },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
                Text(
                    "Recibe un recordatorio $lead y un aviso inmediato si se libera un lugar en lista de espera.",
                    color = Slou.bodyText,
                )
                PrimaryButton("Sí, activar avisos", onClick = {
                    if (Build.VERSION.SDK_INT >= 33 && !Reminders.permitted()) {
                        permission.launch(Manifest.permission.POST_NOTIFICATIONS)
                    } else {
                        Reminders.markBookingPrompted()
                        scope.launch { Reminders.enable() }
                    }
                })
                LinkButton("Ahora no", { Reminders.markBookingPrompted() }, Modifier.align(Alignment.CenterHorizontally), chevron = false)
            }
        },
        confirmButton = {},
    )
}
