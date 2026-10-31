package mx.com.sloustudio.app.ui.components

import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.graphics.vector.PathBuilder
import androidx.compose.ui.graphics.vector.path
import androidx.compose.ui.unit.dp

// Equipment, calendar and passes stay distinct at the same native icon size.
object PilatesIcons {
    val Home = symbol("Reformer") {
        moveTo(3f, 11f); lineTo(21f, 11f); lineTo(21f, 15f); lineTo(3f, 15f); close()
        moveTo(7f, 8f); lineTo(15f, 8f); lineTo(15f, 11f); lineTo(7f, 11f); close()
        moveTo(5f, 15f); lineTo(4f, 20f)
        moveTo(19f, 15f); lineTo(20f, 20f)
        moveTo(21f, 11f); lineTo(22f, 5f); lineTo(19f, 5f)
        moveTo(3f, 11f); lineTo(2f, 8f)
    }
    val Booking = symbol("PilatesCalendar") {
        moveTo(6f, 5f); lineTo(18f, 5f); curveTo(19.66f, 5f, 21f, 6.34f, 21f, 8f)
        lineTo(21f, 19f); curveTo(21f, 20.66f, 19.66f, 22f, 18f, 22f)
        lineTo(6f, 22f); curveTo(4.34f, 22f, 3f, 20.66f, 3f, 19f)
        lineTo(3f, 8f); curveTo(3f, 6.34f, 4.34f, 5f, 6f, 5f); close()
        moveTo(7f, 3f); lineTo(7f, 7f); moveTo(17f, 3f); lineTo(17f, 7f)
        moveTo(3f, 10f); lineTo(21f, 10f)
        moveTo(6f, 15f); lineTo(18f, 15f)
        moveTo(7f, 15f); lineTo(7f, 18f); moveTo(17f, 15f); lineTo(17f, 18f)
        moveTo(18f, 15f); lineTo(19f, 12f); moveTo(9f, 13f); lineTo(14f, 13f)
    }
    val Packages = symbol("ClassPasses") {
        moveTo(6f, 18f); lineTo(5f, 18f); curveTo(3.9f, 18f, 3f, 17.1f, 3f, 16f)
        lineTo(3f, 5f); curveTo(3f, 3.9f, 3.9f, 3f, 5f, 3f)
        lineTo(16f, 3f); curveTo(17.1f, 3f, 18f, 3.9f, 18f, 5f)
        moveTo(9.5f, 7f); lineTo(18.5f, 7f); curveTo(19.88f, 7f, 21f, 8.12f, 21f, 9.5f)
        lineTo(21f, 19.5f); curveTo(21f, 20.88f, 19.88f, 22f, 18.5f, 22f)
        lineTo(9.5f, 22f); curveTo(8.12f, 22f, 7f, 20.88f, 7f, 19.5f)
        lineTo(7f, 9.5f); curveTo(7f, 8.12f, 8.12f, 7f, 9.5f, 7f); close()
        moveTo(11f, 12f); lineTo(17f, 12f); moveTo(11f, 15f); lineTo(17f, 15f)
        moveTo(11f, 19f); lineTo(12f, 19f); moveTo(16f, 19f); lineTo(17f, 19f)
    }

    private fun symbol(name: String, draw: PathBuilder.() -> Unit) = ImageVector.Builder(name, 24.dp, 24.dp, 24f, 24f).apply {
        path(fill = null, stroke = SolidColor(Color.Black), strokeLineWidth = 1.8f,
            strokeLineCap = StrokeCap.Round, strokeLineJoin = StrokeJoin.Round, pathBuilder = draw)
    }.build()
}
