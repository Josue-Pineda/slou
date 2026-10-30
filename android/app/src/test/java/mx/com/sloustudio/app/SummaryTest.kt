package mx.com.sloustudio.app

import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.Json
import mx.com.sloustudio.app.data.Api
import mx.com.sloustudio.app.data.ApiError
import mx.com.sloustudio.app.data.Money
import mx.com.sloustudio.app.data.Product
import mx.com.sloustudio.app.data.StaffHome
import mx.com.sloustudio.app.ui.staff.CatalogState
import mx.com.sloustudio.app.ui.staff.ChartSlice
import mx.com.sloustudio.app.ui.staff.Compact
import mx.com.sloustudio.app.ui.staff.ProductChange
import mx.com.sloustudio.app.ui.staff.SummaryState
import mx.com.sloustudio.app.ui.staff.priceCents
import mx.com.sloustudio.app.ui.staff.shownSlices
import org.junit.Assert.*
import org.junit.Test

class SummaryTest {
    private val home = Json { ignoreUnknownKeys = true }.decodeFromString<StaffHome>(javaClass.classLoader!!.getResource("staff-home.json")!!.readText())
    private val product = Product("socks", "Calcetines", "merch", priceCents = 15000, earnsStamp = false, trackStock = true, active = true)

    @Test fun homeFailureDoesNotHideReportsAndRetryRecovers() = runBlocking {
        var fail = true
        val state = SummaryState({ if (fail) throw ApiError(0, "offline"); home }, { 2 })
        state.load()
        assertNull(state.home)
        assertEquals(2, state.reports)
        assertNotNull(state.error)
        assertFalse(state.loading)
        fail = false; state.load()
        assertEquals(home, state.home)
        assertNull(state.error)
    }

    @Test fun failedRefreshKeepsDataAndDoesNotReportZeroPending() = runBlocking {
        var fail = false
        val state = SummaryState({ if (fail) throw ApiError(0, "offline"); home }, { if (fail) throw ApiError(0, "offline"); 3 })
        state.load(); fail = true; state.load()
        assertEquals(home, state.home)
        assertEquals(3, state.reports)
        assertNotNull(state.error)
        assertNotNull(state.reportError)
        val firstFailure = SummaryState({ home }, { throw ApiError(0, "offline") })
        firstFailure.load()
        assertNull(firstFailure.reports)
        assertEquals(home, firstFailure.home)
    }

    @Test fun ringsPreserveOrderAndTotalWhenGroupingAfterSix() {
        val slices = (1..7).map { ChartSlice("Parte $it", it.toDouble()) }
        assertEquals(slices.take(6), shownSlices(slices.take(6)))
        val grouped = shownSlices(listOf(ChartSlice("Sin valor", 0.0)) + slices)
        assertEquals(6, grouped.size)
        assertEquals(slices.take(5), grouped.take(5))
        assertEquals(ChartSlice("Otros", 13.0), grouped.last())
        assertEquals(slices.sumOf { it.value }, grouped.sumOf { it.value }, 0.0)
        assertTrue(shownSlices(listOf(ChartSlice("Vacío", 0.0), ChartSlice("Negativo", -1.0))).isEmpty())
    }

    @Test fun compactAmountsMatchIOSAndLargeLegendDoesNotOverflow() {
        assertEquals("$999", Compact.mxn(99900.0))
        assertEquals("$1.0k", Compact.mxn(100000.0))
        assertEquals("$100k", Compact.mxn(10000000.0))
        assertEquals("$1.0M", Compact.mxn(100000000.0))
        assertEquals("$-1.0M", Compact.mxn(-100000000.0))
        assertEquals("$30,000,000", Money.mxn(3_000_000_000L))
    }

    @Test fun catalogFiltersHiddenLegacySmoothiesAndRefreshesSaleAfterSave() = runBlocking {
        var calls = 0
        var request: ProductChange? = null
        var current = product
        val state = CatalogState({ listOf(current, product.copy(id = "legacy", category = "smoothie", active = false)) }, { id, change ->
            assertEquals("socks", id); request = change
            current = current.copy(priceCents = change.priceCents ?: current.priceCents, active = change.active ?: current.active)
        }, { calls++ })
        state.load()
        assertEquals(listOf(product), state.products)
        assertTrue(state.save(product, ProductChange(priceCents = 12345)))
        assertEquals(12345, state.products.single().priceCents)
        assertEquals(1, calls)
        val encoded = Api.json.encodeToString(request!!)
        assertEquals("{\"priceCents\":12345}", encoded)
        assertTrue(state.save(state.products.single(), ProductChange(active = false)))
        assertFalse(state.products.single().active)
        assertEquals(2, calls)
    }

    @Test fun rejectedCatalogEditKeepsPriceAndDoesNotRefreshSale() = runBlocking {
        var calls = 0
        val state = CatalogState({ listOf(product) }, { _, _ -> throw ApiError(400, "invalid_price") }, { calls++ })
        state.load()
        assertFalse(state.save(product, ProductChange(priceCents = -1)))
        assertEquals(15000, state.products.single().priceCents)
        assertNotNull(state.error)
        assertFalse(state.busy)
        assertEquals(0, calls)
    }

    @Test fun priceParsingKeepsCentsAndRejectsMalformedOrOverflowInput() {
        assertEquals(123456, priceCents(" $1,234.56 "))
        assertEquals(101, priceCents("1.005"))
        assertEquals(0, priceCents("0"))
        assertNull(priceCents("hola"))
        assertNull(priceCents(""))
        assertNull(priceCents("9999999999999999"))
    }
}
