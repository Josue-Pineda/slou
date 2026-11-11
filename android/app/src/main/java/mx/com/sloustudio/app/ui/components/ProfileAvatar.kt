package mx.com.sloustudio.app.ui.components

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import coil3.compose.SubcomposeAsyncImage
import coil3.request.CachePolicy
import coil3.request.ImageRequest
import mx.com.sloustudio.app.data.User
import mx.com.sloustudio.app.platform.Photos
import mx.com.sloustudio.app.ui.theme.Slou

@Composable
fun ProfileAvatar(user: User, customPhoto: Boolean, modifier: Modifier = Modifier) {
    val initials = listOfNotNull(user.firstName, user.lastName)
        .mapNotNull { it.trim().firstOrNull()?.uppercaseChar() }.joinToString("")
        .ifEmpty { user.email.take(1).uppercase() }
    val fallback: @Composable () -> Unit = {
        Box(Modifier.fillMaxSize().background(Slou.ink), contentAlignment = Alignment.Center) {
            Text(initials, style = MaterialTheme.typography.labelLarge, color = Slou.surface)
        }
    }
    Box(modifier.clip(CircleShape)) {
        val url = user.photoUrl
        if (url.isNullOrBlank()) fallback() else {
            val context = LocalContext.current
            val request = remember(context, url, customPhoto) {
                ImageRequest.Builder(context).data(url).apply {
                    if (customPhoto) {
                        diskCachePolicy(CachePolicy.DISABLED)
                        memoryCachePolicy(CachePolicy.DISABLED)
                    }
                }.build()
            }
            SubcomposeAsyncImage(
                model = request, imageLoader = Photos.loader(context), contentDescription = "Foto de perfil",
                modifier = Modifier.fillMaxSize(), contentScale = ContentScale.Crop,
                loading = { fallback() }, error = { fallback() },
            )
        }
    }
}
