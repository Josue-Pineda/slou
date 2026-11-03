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
    val Home = symbol("Reformer", filled = true) {
        moveTo(3f, 13f)
        lineTo(17.8f, 13f)
        curveTo(17.1f, 14.6f, 18.4f, 16f, 19.8f, 15.4f)
        curveTo(20.5f, 15.1f, 20.8f, 14f, 21.3f, 13f)
        lineTo(21.6f, 13f)
        curveTo(22.4f, 13f, 22.8f, 13.5f, 22.8f, 14.3f)
        lineTo(22.8f, 17.6f)
        curveTo(22.8f, 18.2f, 22.5f, 18.5f, 21.9f, 18.5f)
        lineTo(21.1f, 18.5f)
        curveTo(20.5f, 18.5f, 20.2f, 18.2f, 20.2f, 17.6f)
        lineTo(20.2f, 17.3f)
        curveTo(20.2f, 16.8f, 19.9f, 16.5f, 19.4f, 16.5f)
        lineTo(5f, 16.5f)
        curveTo(4.5f, 16.5f, 4.2f, 16.8f, 4.2f, 17.3f)
        lineTo(4.2f, 17.6f)
        curveTo(4.2f, 18.2f, 3.9f, 18.5f, 3.3f, 18.5f)
        lineTo(2.5f, 18.5f)
        curveTo(1.9f, 18.5f, 1.6f, 18.2f, 1.6f, 17.6f)
        lineTo(1.6f, 14.4f)
        curveTo(1.6f, 13.5f, 2.1f, 13f, 3f, 13f)
        close()
        moveTo(8.3f, 11.1f)
        lineTo(8.3f, 10f)
        curveTo(8.3f, 9.2f, 9.5f, 9.2f, 9.5f, 10f)
        lineTo(9.5f, 11.1f)
        lineTo(10.1f, 11.1f)
        lineTo(10.1f, 8.6f)
        curveTo(10.1f, 7.2f, 11.9f, 7.2f, 11.9f, 8.6f)
        lineTo(11.9f, 11.1f)
        lineTo(17.7f, 11.1f)
        curveTo(18.4f, 11.1f, 18.7f, 11.5f, 18.7f, 12.2f)
        lineTo(7.5f, 12.2f)
        curveTo(5.9f, 12.2f, 4.3f, 10.9f, 3.1f, 9.8f)
        lineTo(3.1f, 12.2f)
        lineTo(2f, 12.2f)
        lineTo(2f, 7.5f)
        curveTo(2f, 6.7f, 3.1f, 6.7f, 3.1f, 7.5f)
        lineTo(3.1f, 8.3f)
        curveTo(4.6f, 9.8f, 6.4f, 11.1f, 8.3f, 11.1f)
        close()
        moveTo(18.2f, 13.4f)
        lineTo(20.9f, 7.9f)
        curveTo(21.5f, 6.7f, 23f, 7.5f, 22.4f, 8.7f)
        lineTo(19.7f, 14.2f)
        curveTo(19.1f, 15.4f, 17.6f, 14.6f, 18.2f, 13.4f)
        close()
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

    private fun symbol(name: String, filled: Boolean = false, draw: PathBuilder.() -> Unit) = ImageVector.Builder(name, 24.dp, 24.dp, 24f, 24f).apply {
        path(fill = if (filled) SolidColor(Color.Black) else null, stroke = if (filled) null else SolidColor(Color.Black), strokeLineWidth = 1.8f,
            strokeLineCap = StrokeCap.Round, strokeLineJoin = StrokeJoin.Round, pathBuilder = draw)
    }.build()
}
