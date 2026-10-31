package mx.com.sloustudio.app.ui.staff

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.TextAutoSize
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.composables.icons.lucide.Lightbulb
import com.composables.icons.lucide.Lucide
import mx.com.sloustudio.app.data.Fmt
import mx.com.sloustudio.app.data.Money
import mx.com.sloustudio.app.data.StaffHome
import mx.com.sloustudio.app.ui.components.Panel
import mx.com.sloustudio.app.ui.components.SectionTitle
import mx.com.sloustudio.app.ui.components.riseIn
import mx.com.sloustudio.app.ui.theme.Slou
import java.util.Locale
import kotlin.math.roundToInt

// Shared with iOS ChartPalette and the web's Charts.tsx.
internal val chartPalette = listOf(Slou.ink, Color(0xFF9A6B55), Color(0xFF8FA77A), Color(0xFFC9B49D), Color(0xFF6B5A4B), Color(0xFFCDB8A5), Color(0xFF6E4A3A))

@Composable
internal fun HomeInsights(insights: StaffHome.Insights, onWinBack: () -> Unit) {
    if (insights.highlights.isNotEmpty()) {
        SectionTitle("Lo que dicen los números")
        Panel(Modifier.riseIn(1)) {
            insights.highlights.forEach { text -> Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                Icon(Lucide.Lightbulb, null, tint = chartPalette[1], modifier = Modifier.size(20.dp))
                Text(text, Modifier.weight(1f), style = MaterialTheme.typography.bodyMedium, color = Slou.ink)
            } }
        }
    }
    SectionTitle("Visitas por día")
    Panel {
        val max = maxOf(1, insights.week.maxOfOrNull { it.visits } ?: 0)
        Row(horizontalArrangement = Arrangement.spacedBy(4.dp), verticalAlignment = Alignment.Bottom) {
            insights.week.forEachIndexed { index, day ->
                Column(
                    Modifier.weight(1f).clearAndSetSemantics { contentDescription = "${Fmt.long(day.date)}: ${day.visits} visitas" },
                    horizontalAlignment = Alignment.CenterHorizontally,
                ) {
                    Text("${day.visits}", style = MaterialTheme.typography.labelSmall, color = Slou.muted, maxLines = 1, autoSize = TextAutoSize.StepBased(8.sp, 11.sp))
                    Box(Modifier.height(120.dp).fillMaxWidth(), contentAlignment = Alignment.BottomCenter) {
                        Box(Modifier.fillMaxWidth().height((day.visits.toFloat() / max * 120).coerceAtLeast(1f).dp).background(if (index < 7) chartPalette[3] else Slou.ink, RoundedCornerShape(topStart = 4.dp, topEnd = 4.dp)))
                    }
                    Text(Fmt.dayNumber(day.date), style = MaterialTheme.typography.labelSmall, color = Slou.muted, maxLines = 1, autoSize = TextAutoSize.StepBased(8.sp, 11.sp))
                }
            }
        }
        // Stacked legends also fit at large accessibility font sizes.
        Legend(Slou.ink, "Últimos 7 días · ${insights.thisWeek}")
        Legend(chartPalette[3], "Anteriores · ${insights.lastWeek}")
    }
    if (insights.occupancy.isNotEmpty()) {
        SectionTitle("Ocupación por horario")
        Panel {
            insights.occupancy.forEach { hour ->
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    Text(hour.label, Modifier.width(62.dp), style = MaterialTheme.typography.bodySmall, color = Slou.muted)
                    Box(Modifier.weight(1f).height(14.dp).background(Slou.passMid, Slou.fieldShape)) {
                        val ratio = (hour.avg / maxOf(1, insights.beds)).toFloat().coerceIn(0f, 1f)
                        Box(Modifier.fillMaxWidth(ratio).height(14.dp).background(if (hour.avg >= insights.beds * 0.66) Slou.ink else chartPalette[1], Slou.fieldShape))
                    }
                    Text(String.format(Locale.US, "%.1f", hour.avg), style = MaterialTheme.typography.bodySmall, color = Slou.muted)
                }
            }
            Text("Lugares reservados en promedio de ${insights.beds}, últimos 30 días.", style = MaterialTheme.typography.bodySmall, color = Slou.muted)
        }
    }
    val income = insights.incomeMix.map { ChartSlice(it.label, it.cents.toDouble()) }
    val expenses = insights.expenseMix.map { ChartSlice(it.label, it.cents.toDouble()) }
    val visits = insights.visitsMix.map { ChartSlice(it.label, it.visits.toDouble()) }
    DonutCard("Ingresos del mes", income, { Money.mxn(it.toLong()) }, Compact.mxn(income.sumOf { it.value }), "Todavía no hay ingresos registrados este mes.")
    DonutCard("Gastos del mes", expenses, { Money.mxn(it.toLong()) }, Compact.mxn(expenses.sumOf { it.value }), "Todavía no hay gastos registrados este mes.")
    DonutCard("Visitas del mes por plataforma", visits, { "${it.toInt()}" }, "${visits.sumOf { it.value }.toInt()}", "Sin visitas este mes.")
    if (insights.winBack.count > 0) Panel(Modifier.clickable(onClick = onWinBack)) {
        val back = insights.winBack
        Text("Por regresar · ${back.count}", style = MaterialTheme.typography.titleMedium, color = Slou.ink)
        Text("Vinieron hace 30 a 60 días y no han vuelto: ${back.names.joinToString(", ")}${if (back.count > back.names.size) " y ${back.count - back.names.size} más" else ""}.", color = Slou.muted)
    }
}

@Composable
private fun Legend(color: Color, text: String) {
    Row(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalAlignment = Alignment.CenterVertically) {
        Box(Modifier.size(10.dp).background(color, RoundedCornerShape(3.dp)))
        Text(text, style = MaterialTheme.typography.bodySmall, color = Slou.muted)
    }
}

@Composable
internal fun DonutCard(title: String, slices: List<ChartSlice>, format: (Double) -> String, center: String, empty: String) {
    val shown = shownSlices(slices)
    val total = shown.sumOf { it.value }
    Panel {
        Text(title, style = MaterialTheme.typography.titleMedium, color = Slou.ink)
        if (total <= 0) Text(empty, color = Slou.muted)
        else {
            Box(Modifier.size(112.dp).align(Alignment.CenterHorizontally), contentAlignment = Alignment.Center) {
                Canvas(Modifier.size(112.dp).clearAndSetSemantics {}) {
                    val stroke = size.width * 0.19f
                    val inset = stroke / 2
                    var start = -90f
                    shown.forEachIndexed { index, slice ->
                        val sweep = (slice.value / total * 360).toFloat()
                        drawArc(chartPalette[index % chartPalette.size], start + 0.6f, (sweep - 1.2f).coerceAtLeast(0f), false, Offset(inset, inset), Size(size.width - stroke, size.height - stroke), style = Stroke(stroke))
                        start += sweep
                    }
                }
                Text(center, modifier = Modifier.padding(22.dp), color = Slou.ink, fontWeight = FontWeight.Bold, maxLines = 1, autoSize = TextAutoSize.StepBased(10.sp, 16.sp))
            }
            shown.forEachIndexed { index, slice ->
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    Box(Modifier.padding(top = 5.dp).size(10.dp).background(chartPalette[index % chartPalette.size], RoundedCornerShape(3.dp)))
                    Column(Modifier.weight(1f)) {
                        Text(slice.label, color = Slou.ink, style = MaterialTheme.typography.bodyMedium)
                        Text("${format(slice.value)} · ${(slice.value / total * 100).roundToInt()} %", style = MaterialTheme.typography.bodyMedium, fontWeight = FontWeight.SemiBold, color = Slou.bodyText)
                    }
                }
            }
        }
    }
}
