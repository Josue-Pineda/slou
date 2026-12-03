package mx.com.sloustudio.app.ui.home

import android.content.Context
import android.content.Intent
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Paint
import android.graphics.RectF
import android.graphics.Typeface
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.toArgb
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.core.content.FileProvider
import com.composables.icons.lucide.Lucide
import com.composables.icons.lucide.Share2
import mx.com.sloustudio.app.ui.components.LinkButton
import mx.com.sloustudio.app.ui.components.PrimaryButton
import mx.com.sloustudio.app.ui.theme.Slou
import java.io.File
import java.io.FileOutputStream

/**
 * Generates and shares a clean 9:16 vertical milestone card matching SLOU's cream & ink aesthetic
 * for Instagram Stories and WhatsApp.
 */
object ShareableMilestone {
    fun share(context: Context, milestone: Int, clientName: String) {
        val bitmap = renderBitmap(milestone, clientName)
        val dir = File(context.cacheDir, "shared").apply { mkdirs() }
        val file = File(dir, "slou-milestone-$milestone.png")
        FileOutputStream(file).use { out -> bitmap.compress(Bitmap.CompressFormat.PNG, 96, out) }
        bitmap.recycle()
        val uri = FileProvider.getUriForFile(context, "${context.packageName}.fileprovider", file)
        val send = Intent(Intent.ACTION_SEND).apply {
            type = "image/png"
            putExtra(Intent.EXTRA_STREAM, uri)
            putExtra(Intent.EXTRA_TEXT, if (milestone == 1) "¡Mi primera clase en SLOU Studio!" else "¡Cumplí $milestone clases en SLOU Studio!")
            addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
        }
        context.startActivity(Intent.createChooser(send, "Compartir logro"))
    }

    private fun renderBitmap(milestone: Int, clientName: String): Bitmap {
        val w = 1080
        val h = 1920
        val bmp = Bitmap.createBitmap(w, h, Bitmap.Config.ARGB_8888)
        val canvas = Canvas(bmp)
        val paint = Paint(Paint.ANTI_ALIAS_FLAG)

        // Warm cream background
        paint.color = Slou.page.toArgb()
        canvas.drawRect(0f, 0f, w.toFloat(), h.toFloat(), paint)

        // Main card
        val pad = 88f
        val cardRect = RectF(pad, 220f, w - pad, h - 220f)
        paint.color = Slou.surface.toArgb()
        canvas.drawRoundRect(cardRect, 56f, 56f, paint)

        // Top brand bar
        paint.color = Slou.brand.toArgb()
        canvas.drawRoundRect(RectF(w / 2f - 64f, 326f, w / 2f + 64f, 334f), 4f, 4f, paint)

        // Studio header
        paint.color = Slou.muted.toArgb()
        paint.textAlign = Paint.Align.CENTER
        paint.textSize = 34f
        paint.typeface = Typeface.create(Typeface.SANS_SERIF, Typeface.BOLD)
        canvas.drawText("SLOU STUDIO · REFORMER PILATES", w / 2f, 420f, paint)

        // Big milestone number
        paint.color = Slou.ink.toArgb()
        paint.textSize = 290f
        paint.typeface = Typeface.create(Typeface.SANS_SERIF, Typeface.BOLD)
        canvas.drawText("$milestone", w / 2f, 840f, paint)

        // Subtitle
        paint.textSize = 56f
        canvas.drawText(if (milestone == 1) "PRIMERA CLASE" else "CLASES EN SLOU", w / 2f, 940f, paint)

        // Sage pill
        val pill = RectF(w / 2f - 250f, 1020f, w / 2f + 250f, 1106f)
        paint.color = Slou.practice.toArgb()
        canvas.drawRoundRect(pill, 43f, 43f, paint)
        paint.color = Slou.ink.toArgb()
        paint.textSize = 34f
        canvas.drawText("Constancia en el Reformer", w / 2f, 1074f, paint)

        // Client name
        if (clientName.isNotBlank()) {
            paint.color = Slou.muted.toArgb()
            paint.textSize = 42f
            paint.typeface = Typeface.create(Typeface.SANS_SERIF, Typeface.NORMAL)
            canvas.drawText(clientName.trim(), w / 2f, 1270f, paint)
        }

        // Footer
        paint.color = Slou.muted.toArgb()
        paint.textSize = 30f
        canvas.drawText("sloustudio.com.mx", w / 2f, cardRect.bottom - 90f, paint)
        return bmp
    }
}

@Composable
internal fun MilestoneCelebrationDialog(milestone: Int, clientName: String, onDismiss: () -> Unit) {
    val context = LocalContext.current
    AlertDialog(
        onDismissRequest = onDismiss,
        containerColor = Slou.page,
        title = {
            Text(
                if (milestone == 1) "¡Tu primera clase en SLOU!" else "¡$milestone clases en SLOU!",
                style = MaterialTheme.typography.titleLarge.copy(fontWeight = FontWeight.Bold),
                color = Slou.ink,
            )
        },
        text = {
            Column(
                Modifier.fillMaxWidth(),
                horizontalAlignment = Alignment.CenterHorizontally,
                verticalArrangement = Arrangement.spacedBy(14.dp),
            ) {
                Box(
                    Modifier
                        .fillMaxWidth(0.72f)
                        .aspectRatio(9f / 14f)
                        .clip(RoundedCornerShape(22.dp))
                        .background(Slou.surface)
                        .padding(18.dp),
                    contentAlignment = Alignment.Center,
                ) {
                    Column(horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(8.dp)) {
                        Box(Modifier.width(42.dp).height(4.dp).clip(CircleShape).background(Slou.brand))
                        Text("SLOU STUDIO", style = MaterialTheme.typography.labelSmall, color = Slou.muted)
                        Text(
                            "$milestone",
                            style = MaterialTheme.typography.displaySmall.copy(fontSize = 54.sp, lineHeight = 58.sp, fontWeight = FontWeight.Bold),
                            color = Slou.ink,
                        )
                        Text(
                            if (milestone == 1) "Primera clase" else "Clases completadas",
                            style = MaterialTheme.typography.titleSmall,
                            color = Slou.ink,
                            textAlign = TextAlign.Center,
                        )
                        Text(
                            "Constancia en el Reformer",
                            style = MaterialTheme.typography.labelMedium,
                            color = Slou.ink,
                            modifier = Modifier.background(Slou.practice, CircleShape).padding(horizontal = 12.dp, vertical = 5.dp),
                        )
                    }
                }
                Text(
                    "Guarda o comparte tu tarjeta en Instagram Stories o WhatsApp.",
                    style = MaterialTheme.typography.bodyMedium,
                    color = Slou.bodyText,
                    textAlign = TextAlign.Center,
                )
                PrimaryButton("Compartir logro", onClick = { ShareableMilestone.share(context, milestone, clientName) })
                LinkButton("Cerrar", onDismiss, chevron = false)
            }
        },
        confirmButton = {},
    )
}
