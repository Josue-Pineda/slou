package mx.com.sloustudio.app.ui.account

import com.composables.icons.lucide.Camera
import com.composables.icons.lucide.Lucide
import com.composables.icons.lucide.Trash2
import mx.com.sloustudio.app.ui.components.LinkButton
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.size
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
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.launch
import mx.com.sloustudio.app.data.Api
import mx.com.sloustudio.app.data.ApiError
import mx.com.sloustudio.app.platform.Photos
import mx.com.sloustudio.app.session.AppViewModel
import mx.com.sloustudio.app.ui.components.ErrorText
import mx.com.sloustudio.app.ui.components.ProfileAvatar
import mx.com.sloustudio.app.ui.theme.Slou

@Composable
fun ProfilePhoto(model: AppViewModel) {
    val profile = model.me ?: return
    val user = profile.user
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    var busy by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }

    fun update(action: suspend () -> Unit) {
        if (busy) return
        busy = true
        error = null
        scope.launch {
            try {
                action()
                model.refreshProfile()
            } catch (e: CancellationException) {
                throw e
            } catch (e: ApiError) {
                error = e.message
            } catch (_: Exception) {
                error = "No se pudo leer la foto. Elige otra imagen."
            } finally {
                busy = false
            }
        }
    }

    val picker = rememberLauncherForActivityResult(ActivityResultContracts.PickVisualMedia()) { uri ->
        if (uri != null) update {
            val bitmap = Photos.shrunk(context, uri, side = 512) ?: throw ApiError(0, "invalid_image")
            val jpeg = try { Photos.jpeg(bitmap) } finally { bitmap.recycle() }
            Api.upload<Map<String, Boolean>>("/me/profile-photo", jpeg, "image/jpeg")
        }
    }

    Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
        ProfileAvatar(user, profile.customPhoto, Modifier.size(56.dp))
        Column(Modifier.weight(1f)) {
            Text(user.name ?: "", style = MaterialTheme.typography.titleMedium, color = Slou.ink)
            Text(user.email, style = MaterialTheme.typography.bodyMedium, color = Slou.muted)
        }
    }
    LinkButton(
        if (busy) "Guardando…" else if (user.photoUrl == null) "Agregar foto" else "Cambiar foto",
        onClick = { picker.launch(PickVisualMediaRequest(ActivityResultContracts.PickVisualMedia.ImageOnly)) },
        enabled = !busy, icon = Lucide.Camera,
    )
    if (profile.customPhoto) LinkButton("Quitar foto elegida", onClick = { update { Api.delete("/me/profile-photo") } }, enabled = !busy, icon = Lucide.Trash2)
    ErrorText(error)
}
