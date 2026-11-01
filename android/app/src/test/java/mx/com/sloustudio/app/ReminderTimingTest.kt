package mx.com.sloustudio.app

import org.junit.Assert.assertEquals
import org.junit.Test
import mx.com.sloustudio.app.platform.reminderAt
import java.time.Instant

class ReminderTimingTest {
    @Test fun usesStudioTimeInsteadOfPhoneTimezone() {
        assertEquals(Instant.parse("2026-10-31T11:00:00Z").toEpochMilli(), reminderAt("2026-10-31", "07:00", 2))
    }
    @Test fun crossesMidnightUsingServerReminderHours() {
        assertEquals(Instant.parse("2026-11-01T04:30:00Z").toEpochMilli(), reminderAt("2026-11-01", "00:30", 2))
    }
    @Test fun supportsTheFullServerWindowWithoutOverflow() {
        assertEquals(Instant.parse("2026-12-31T13:00:00Z").toEpochMilli(), reminderAt("2027-01-01", "07:00", 24))
    }
}
