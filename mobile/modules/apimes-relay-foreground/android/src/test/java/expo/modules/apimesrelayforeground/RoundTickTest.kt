package expo.modules.apimesrelayforeground

import android.app.AlarmManager.OnAlarmListener
import org.junit.Assert.assertEquals
import org.junit.Test

class RoundTickTest {
  private val set = mutableListOf<OnAlarmListener>()
  private val pending = mutableSetOf<OnAlarmListener>()
  private val ticks = mutableListOf<Double>()
  private val tick = RoundTick(object : TickAlarms {
    override fun set(delayMs: Long, listener: OnAlarmListener) {
      set += listener
      pending += listener
    }
    override fun cancel(listener: OnAlarmListener) {
      pending -= listener
    }
  }, ticks::add)

  @Test fun `an alarm of the last round that arrives late is not taken for the next one's`() {
    tick.schedule(1.0, 1_000)
    tick.cancel()
    tick.schedule(2.0, 1_000)
    set[0].onAlarm()
    assertEquals(emptyList<Double>(), ticks)
    assertEquals(setOf(set[1]), pending)
    set[1].onAlarm()
    assertEquals(listOf(2.0), ticks)
  }

  @Test fun `a cancelled tick leaves no alarm and never fires`() {
    tick.schedule(1.0, 1_000)
    tick.schedule(1.0, 500)
    tick.cancel()
    assertEquals(emptySet<OnAlarmListener>(), pending)
    set.forEach(OnAlarmListener::onAlarm)
    assertEquals(emptyList<Double>(), ticks)
  }
}
