package jp.photlas.recording.core

import java.io.File
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull
import kotlinx.coroutines.test.StandardTestDispatcher
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.runTest
import org.junit.jupiter.api.io.TempDir

/** Spec#164（3.1・3.3）: 要る許可を求めてから、記録を始めるまでのテスト */
class RecordingStarterTest {
    @TempDir
    lateinit var root: File
    private val device = FakeDevice()
    private val prompted = mutableListOf<StartPrompt>()

    /** OS の画面で、利用者が選ぶこと。何もしなければ、断ったことになる */
    private val answers = mutableMapOf<StartPrompt, () -> Unit>()

    private suspend fun TestScope.start(): RecordingRefusal? {
        val store = TrackStore(File(root, "records"), FakeParentKeyVault(), ::JdbcRecordDatabase).apply { markExplained() }
        val notices = NoticeBoard(File(root, "notices.json"))
        val dependencies = Recorder.Dependencies(store, notices, FakeTracking(), device, FakeLogin(), FakeAnnouncer())
        val recorder = Recorder(RecordingLimits(), dependencies)
        return RecordingStarter(recorder, StandardTestDispatcher(testScheduler)).start { prompt ->
            prompted += prompt
            answers[prompt]?.invoke()
        }
    }

    @Test
    fun start_everythingAllowed_beginsWithoutPrompts() = runTest {
        assertNull(start())
        assertEquals(emptyList(), prompted.toList())
    }

    @Test
    fun start_nothingAllowedYet_promptsInOrderAndBegins() = runTest {
        // Given
        device.locationAccess = LocationAccess.DENIED
        device.canShowNotifications = false
        answers[StartPrompt.LOCATION_PERMISSION] = { device.locationAccess = LocationAccess.TURNED_OFF }
        answers[StartPrompt.LOCATION_SWITCH] = { device.locationAccess = LocationAccess.PRECISE }
        answers[StartPrompt.NOTIFICATION_PERMISSION] = { device.canShowNotifications = true }

        // When / Then
        assertNull(start())
        assertEquals(
            listOf(StartPrompt.LOCATION_PERMISSION, StartPrompt.LOCATION_SWITCH, StartPrompt.NOTIFICATION_PERMISSION),
            prompted.toList(),
        )
    }

    @Test
    fun start_locationDeclined_refusesWithoutAskingNotifications() = runTest {
        // Given
        device.locationAccess = LocationAccess.DENIED
        device.canShowNotifications = false

        // When / Then
        assertEquals(RecordingRefusal.LOCATION_DENIED, start())
        assertEquals(listOf(StartPrompt.LOCATION_PERMISSION), prompted.toList())
    }

    @Test
    fun start_onlyApproximateChosen_refuses() = runTest {
        // Given
        device.locationAccess = LocationAccess.DENIED
        answers[StartPrompt.LOCATION_PERMISSION] = { device.locationAccess = LocationAccess.APPROXIMATE }

        // When / Then
        assertEquals(RecordingRefusal.PRECISE_LOCATION_OFF, start())
    }

    @Test
    fun start_locationSwitchDeclined_refuses() = runTest {
        device.locationAccess = LocationAccess.TURNED_OFF

        assertEquals(RecordingRefusal.LOCATION_OFF, start())
        assertEquals(listOf(StartPrompt.LOCATION_SWITCH), prompted.toList())
    }

    @Test
    fun start_notificationsDeclined_refuses() = runTest {
        device.canShowNotifications = false

        assertEquals(RecordingRefusal.NOTIFICATIONS_OFF, start())
        assertEquals(listOf(StartPrompt.NOTIFICATION_PERMISSION), prompted.toList())
    }
}
