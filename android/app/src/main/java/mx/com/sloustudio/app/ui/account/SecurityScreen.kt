package mx.com.sloustudio.app.ui.account

import android.net.Uri
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import com.composables.icons.lucide.KeyRound
import com.composables.icons.lucide.Lucide
import com.composables.icons.lucide.Smartphone
import com.composables.icons.lucide.Trash2
import kotlinx.coroutines.launch
import mx.com.sloustudio.app.data.Api
import mx.com.sloustudio.app.data.ApiError
import mx.com.sloustudio.app.data.AuthSession
import mx.com.sloustudio.app.data.AuthSessionsResponse
import mx.com.sloustudio.app.data.Fmt
import mx.com.sloustudio.app.data.PasskeyInfo
import mx.com.sloustudio.app.data.PasskeyListResponse
import mx.com.sloustudio.app.platform.Biometric
import mx.com.sloustudio.app.platform.BiometricToggle
import mx.com.sloustudio.app.platform.Passkeys
import mx.com.sloustudio.app.session.AppViewModel
import mx.com.sloustudio.app.ui.components.ErrorText
import mx.com.sloustudio.app.ui.components.FormScreen
import mx.com.sloustudio.app.ui.components.LinkButton
import mx.com.sloustudio.app.ui.components.Panel
import mx.com.sloustudio.app.ui.components.PrimaryButton
import mx.com.sloustudio.app.ui.components.SecondaryButton
import mx.com.sloustudio.app.ui.components.SkeletonList
import mx.com.sloustudio.app.ui.components.Tag
import mx.com.sloustudio.app.ui.theme.Slou

// Cuenta → Seguridad y sesiones: Passkeys, biometric toggle, and active sessions.
@Composable
fun SecurityScreen(model: AppViewModel, onClose: () -> Unit) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    var passkeys by remember { mutableStateOf<List<PasskeyInfo>?>(null) }
    var sessions by remember { mutableStateOf<List<AuthSession>?>(null) }
    var busy by remember { mutableStateOf(false) }
    var notice by remember { mutableStateOf<String?>(null) }
    var error by remember { mutableStateOf<String?>(null) }

    suspend fun reload() {
        try {
            val pk = Api.get<PasskeyListResponse>("/auth/passkeys")
            val ss = Api.get<AuthSessionsResponse>("/auth/sessions")
            passkeys = pk.passkeys
            sessions = ss.sessions
            error = null
        } catch (e: ApiError) {
            error = e.message
        }
    }

    LaunchedEffect(Unit) { reload() }

    fun runAction(okMessage: String, block: suspend () -> Boolean) = scope.launch {
        if (busy) return@launch
        busy = true; error = null; notice = null
        try {
            if (block()) {
                notice = okMessage
                reload()
            }
        } catch (e: ApiError) {
            error = e.message
        } finally {
            busy = false
        }
    }

    FormScreen("Seguridad y sesiones", onClose = onClose) {
        if (passkeys == null && sessions == null && error == null) {
            SkeletonList(rows = 4)
        } else {
            Panel {
                Tag("Passkeys (sincronizadas con tu cuenta)")
                Text(
                    "Entra en un toque desde Android o la web con tu huella o rostro sin esperar código por correo.",
                    style = MaterialTheme.typography.bodyMedium, color = Slou.bodyText,
                )
                PrimaryButton(
                    if (busy) "Guardando…" else "Agregar Passkey",
                    enabled = !busy,
                    onClick = { runAction("Passkey agregada.") { Passkeys.register(context) } },
                )
                val list = passkeys.orEmpty()
                if (list.isEmpty()) {
                    Text("Todavía no tienes Passkeys registradas.", style = MaterialTheme.typography.bodyMedium, color = Slou.muted)
                } else {
                    list.forEach { pk ->
                        Row(
                            Modifier.fillMaxWidth().background(Slou.surface, Slou.tileShape).padding(12.dp),
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(12.dp),
                        ) {
                            Box(Modifier.size(38.dp).background(Slou.passMid, CircleShape), contentAlignment = Alignment.Center) {
                                Icon(Lucide.KeyRound, contentDescription = null, tint = Slou.ink, modifier = Modifier.size(18.dp))
                            }
                            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                                Text(pk.name, style = MaterialTheme.typography.titleSmall, color = Slou.ink)
                                val kind = if (pk.backedUp) "Sincronizada" else "Solo este dispositivo"
                                Text("$kind · agregada ${shortIso(pk.createdAt)}", style = MaterialTheme.typography.bodySmall, color = Slou.muted)
                            }
                            IconButton(
                                enabled = !busy,
                                onClick = { runAction("Passkey eliminada.") { Api.delete("/auth/passkeys/${Uri.encode(pk.id)}"); true } },
                            ) {
                                Icon(Lucide.Trash2, contentDescription = "Eliminar Passkey", tint = Slou.danger, modifier = Modifier.size(18.dp))
                            }
                        }
                    }
                }
            }

            if (Biometric.available) {
                Panel {
                    Tag("Acceso rápido en este teléfono")
                    BiometricToggle(model.me?.user?.id)
                }
            }

            Panel {
                val active = sessions.orEmpty()
                val othersCount = active.count { !it.current }
                Tag("Sesiones activas")
                Text(
                    "Dispositivos con sesión abierta en tu cuenta.",
                    style = MaterialTheme.typography.bodyMedium, color = Slou.bodyText,
                )
                if (othersCount > 0) {
                    SecondaryButton(
                        if (busy) "Cerrando…" else "Cerrar otras sesiones ($othersCount)",
                        enabled = !busy,
                        onClick = { runAction("Se cerraron las otras sesiones.") { Api.post("/auth/sessions/revoke-others", emptyMap<String, String>()); true } },
                    )
                }
                active.forEach { s ->
                    Row(
                        Modifier.fillMaxWidth().background(Slou.surface, Slou.tileShape).padding(12.dp),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(12.dp),
                    ) {
                        Box(Modifier.size(38.dp).background(Slou.passMid, CircleShape), contentAlignment = Alignment.Center) {
                            Icon(Lucide.Smartphone, contentDescription = null, tint = Slou.ink, modifier = Modifier.size(18.dp))
                        }
                        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                                Text(s.device, style = MaterialTheme.typography.titleSmall, color = Slou.ink)
                                if (s.current) {
                                    Text(
                                        "Este dispositivo",
                                        style = MaterialTheme.typography.labelSmall,
                                        color = Slou.ok,
                                        modifier = Modifier.background(Slou.passMid, CircleShape).padding(horizontal = 8.dp, vertical = 2.dp),
                                    )
                                }
                            }
                            val seen = s.lastUsedAt?.let { "Última actividad ${shortIso(it)}" } ?: "Inició ${shortIso(s.createdAt)}"
                            Text(seen, style = MaterialTheme.typography.bodySmall, color = Slou.muted)
                        }
                        if (!s.current) {
                            LinkButton(
                                "Cerrar",
                                onClick = { runAction("Sesión cerrada.") { Api.delete("/auth/sessions/${Uri.encode(s.id)}"); true } },
                                color = Slou.danger,
                                enabled = !busy,
                                chevron = false,
                            )
                        }
                    }
                }
            }
        }
        if (notice != null) Text(notice!!, style = MaterialTheme.typography.bodyMedium, color = Slou.ok)
        ErrorText(error)
    }
}

private fun shortIso(iso: String): String =
    runCatching { Fmt.long(iso.take(10)) }.getOrElse { iso.take(10) }
