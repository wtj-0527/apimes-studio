package expo.modules.apimesrelayforeground

import android.app.AlarmManager

internal interface TickAlarms {
  fun set(delayMs: Long, listener: AlarmManager.OnAlarmListener)
  fun cancel(listener: AlarmManager.OnAlarmListener)
}

/** The one tick there is, on the main thread. One already on its way when it was replaced still arrives, and counts for nothing. */
internal class RoundTick(private val alarms: TickAlarms, private val onTick: (Double) -> Unit) {
  private var current: AlarmManager.OnAlarmListener? = null

  fun schedule(round: Double, delayMs: Long) {
    cancel()
    // Its own listener, so an alarm keeps the round it was set for.
    val listener = object : AlarmManager.OnAlarmListener {
      override fun onAlarm() {
        if (current === this) {
          current = null
          onTick(round)
        }
      }
    }
    current = listener
    alarms.set(delayMs, listener)
  }

  fun cancel() {
    current?.let(alarms::cancel)
    current = null
  }
}
