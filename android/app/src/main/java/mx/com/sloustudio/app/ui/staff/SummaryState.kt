package mx.com.sloustudio.app.ui.staff

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import mx.com.sloustudio.app.data.Api
import mx.com.sloustudio.app.data.ApiError
import mx.com.sloustudio.app.data.ReportList
import mx.com.sloustudio.app.data.StaffHome
import java.util.Locale
import kotlin.math.abs
import kotlin.math.roundToInt

class SummaryState(
    private val fetchHome: suspend () -> StaffHome = { Api.get<StaffHome>("/staff/home") },
    private val fetchReports: suspend () -> Int = { Api.get<ReportList>("/staff/community/reports").reports.size },
) {
    var home by mutableStateOf<StaffHome?>(null); private set
    var reports by mutableStateOf<Int?>(null); private set
    var loading by mutableStateOf(false); private set
    var error by mutableStateOf<String?>(null); private set
    var reportError by mutableStateOf<String?>(null); private set

    suspend fun load() {
        if (loading) return
        loading = true
        try {
            try { home = fetchHome(); error = null } catch (e: ApiError) { error = e.message }
            // A failed request must not turn an unknown count into zero reports.
            try { reports = fetchReports(); reportError = null } catch (e: ApiError) { reportError = e.message }
        } finally { loading = false }
    }
}

data class ChartSlice(val label: String, val value: Double)

// Same order and six-part limit as DonutCard in iOS; the server decides the mix.
fun shownSlices(slices: List<ChartSlice>): List<ChartSlice> {
    val positive = slices.filter { it.value > 0 }
    return if (positive.size <= 6) positive else positive.take(5) + ChartSlice("Otros", positive.drop(5).sumOf { it.value })
}

object Compact {
    fun mxn(cents: Double): String {
        val pesos = cents / 100
        return when {
            abs(pesos) >= 1_000_000 -> "$" + String.format(Locale.US, "%.1fM", pesos / 1_000_000)
            abs(pesos) >= 1000 -> "$" + String.format(Locale.US, if (abs(pesos) >= 100_000) "%.0fk" else "%.1fk", pesos / 1000)
            else -> "$${pesos.roundToInt()}"
        }
    }
}
