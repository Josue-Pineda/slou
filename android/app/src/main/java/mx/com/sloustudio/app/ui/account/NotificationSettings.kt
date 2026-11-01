package mx.com.sloustudio.app.ui.account

import android.Manifest
import android.content.Intent
import android.os.Build
import android.provider.Settings
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LifecycleEventEffect
import androidx.compose.ui.platform.LocalContext
import kotlinx.coroutines.launch
import mx.com.sloustudio.app.platform.Reminders
import mx.com.sloustudio.app.ui.components.Panel
import mx.com.sloustudio.app.ui.components.Tag
import mx.com.sloustudio.app.ui.components.ToggleRow
import mx.com.sloustudio.app.ui.theme.Slou

@Composable
fun NotificationSettings() {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    var denied by remember { mutableStateOf(false) }
    var allowed by remember { mutableStateOf(Reminders.permitted()) }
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
        }, if (Reminders.busy) "Actualizando…" else "Recordatorios de clase")
        Text("Te avisamos antes de cada clase. El tiempo del recordatorio lo define el estudio.", color = Slou.muted)
        if (Reminders.enabled && allowed) {
            TextButton(onClick = { scope.launch { Reminders.test() } }, enabled = !Reminders.busy) { Text("Probar notificación") }
            TextButton(onClick = { Reminders.localTest() }) { Text("Probar aviso en este teléfono") }
        }
        Reminders.status?.let { Text(it, color = Slou.bodyText) }
        if (denied || !allowed) TextButton(onClick = {
            context.startActivity(Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).putExtra(Settings.EXTRA_APP_PACKAGE, context.packageName))
        }) { Text("Abrir ajustes de notificaciones") }
    }
}
