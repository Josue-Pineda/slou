package mx.com.sloustudio.app

import mx.com.sloustudio.app.data.ApiConfig
import mx.com.sloustudio.app.data.SessionCookies
import okhttp3.Cookie
import okhttp3.HttpUrl.Companion.toHttpUrl
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class KioskSessionTest {
    private val home = ApiConfig.base.toHttpUrl()

    @Test
    fun activationKeepsOnlyKioskAccessEvenAfterExpiryOrALateResponse() {
        val tablet = SessionCookies.inMemory()
        val staff = Cookie.parse(home, "slou_session=staff-token; Path=/")!!
        val kiosk = Cookie.parse(home, "slou_kiosk=kiosk-token; Path=/; Max-Age=120")!!
        tablet.saveFromResponse(home, listOf(staff))
        tablet.saveFromResponse(home, listOf(kiosk))
        tablet.saveFromResponse(home, listOf(staff))
        assertTrue(tablet.kioskActive)
        assertEquals(listOf(kiosk), tablet.loadForRequest(home))

        val expired = Cookie.parse(home, "slou_kiosk=; Path=/; Max-Age=0")!!
        tablet.saveFromResponse(home, listOf(expired))
        assertTrue(tablet.kioskActive)
        assertTrue(tablet.loadForRequest(home).isEmpty())
        tablet.clear()
        assertFalse(tablet.kioskActive)
    }

}
