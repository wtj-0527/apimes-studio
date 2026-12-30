package expo.modules.apimesrelayforeground

import android.app.AlarmManager
import android.content.Context
import android.os.Handler
import android.os.Looper
import android.os.PowerManager
import android.os.SystemClock
import com.facebook.react.ReactApplication
import com.facebook.react.bridge.Arguments
import com.facebook.react.jstasks.HeadlessJsTaskConfig
import com.facebook.react.jstasks.HeadlessJsTaskContext
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

class ApimesRelayForegroundModule : Module() {
  private val main = Handler(Looper.getMainLooper())
  private var awakeUntil = 0L
  private var timersUntil = 0L
  private var wakeLock: PowerManager.WakeLock? = null
  private val context: Context
    get() = requireNotNull(appContext.reactContext).applicationContext
  private val alarms: AlarmManager
    get() = context.getSystemService(AlarmManager::class.java)
  private val tick = AlarmManager.OnAlarmListener {
    // The alarm's own wakelock ends with this call, before JS has run.
    stayAwake(TICK_HANDOFF_MS)
    sendEvent("onTick")
  }

  override fun definition() = ModuleDefinition {
    Name("ApimesRelayForeground")
    Events("onTick", "onStopped")

    OnCreate {
      ApimesRelayForegroundService.onStopped = { sendEvent("onStopped") }
    }

    OnDestroy {
      ApimesRelayForegroundService.onStopped = null
      runCatching { alarms.cancel(tick) }
      ApimesRelayForegroundService.stop()
    }

    Function("start") { channelName: String, text: String ->
      ApimesRelayForegroundService.start(context, channelName, text)
    }

    Function("stop") {
      alarms.cancel(tick)
      ApimesRelayForegroundService.stop()
    }

    // Inexact on purpose: exact alarms need a permission and wake the phone out of step with others.
    Function("scheduleTick") { delayMs: Double ->
      alarms.set(
        AlarmManager.ELAPSED_REALTIME_WAKEUP,
        SystemClock.elapsedRealtime() + delayMs.toLong(),
        "apimes-relay-tick",
        tick,
        main
      )
    }

    Function("runTimers") { durationMs: Double ->
      main.post { runTimers(durationMs.toLong()) }
      Unit
    }
  }

  // React Native freezes JS timers while no activity is resumed, except during a headless task.
  private fun runTimers(durationMs: Long) {
    val until = SystemClock.elapsedRealtime() + durationMs
    if (until <= timersUntil) {
      return
    }
    val react = (context as? ReactApplication)?.reactHost?.currentReactContext ?: return
    stayAwake(durationMs)
    timersUntil = until
    runCatching {
      HeadlessJsTaskContext.getInstance(react)
        .startTask(HeadlessJsTaskConfig(TIMER_TASK, Arguments.createMap(), durationMs, true))
    }.onFailure { timersUntil = 0L }
  }

  private fun stayAwake(durationMs: Long) {
    val until = SystemClock.elapsedRealtime() + durationMs
    if (until <= awakeUntil) {
      return
    }
    awakeUntil = until
    val lock = wakeLock ?: context.getSystemService(PowerManager::class.java)
      .newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "apimes:relay-keep-alive")
      .apply { setReferenceCounted(false) }
      .also { wakeLock = it }
    lock.acquire(durationMs)
  }

  private companion object {
    const val TIMER_TASK = "ApimesRelayTimers"
    const val TICK_HANDOFF_MS = 3_000L
  }
}
