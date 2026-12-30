package expo.modules.apimesrelayforeground

import android.app.AlarmManager
import android.content.Context
import android.os.Handler
import android.os.Looper
import android.os.PowerManager
import android.os.SystemClock
import com.facebook.react.ReactApplication
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.ReactContext
import com.facebook.react.jstasks.HeadlessJsTaskConfig
import com.facebook.react.jstasks.HeadlessJsTaskContext
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

class ApimesRelayForegroundModule : Module() {
  // Every call from JS goes through it in order, so a stop always comes after what was asked before it.
  private val main = Handler(Looper.getMainLooper())
  private val context: Context
    get() = requireNotNull(appContext.reactContext).applicationContext
  private val alarms: AlarmManager
    get() = context.getSystemService(AlarmManager::class.java)
  private val awake = AwakeWindow(object : AwakeSystem {
    private var taskContext: ReactContext? = null
    private val lock by lazy {
      context.getSystemService(PowerManager::class.java)
        .newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "apimes:relay-keep-alive")
        .apply { setReferenceCounted(false) }
    }

    override fun now() = SystemClock.uptimeMillis()
    override fun runAt(time: Long, action: Runnable) {
      main.postAtTime(action, time)
    }
    override fun cancel(action: Runnable) = main.removeCallbacks(action)
    override fun lock(ms: Long) = lock.acquire(ms)
    override fun unlock() {
      if (lock.isHeld) {
        lock.release()
      }
    }

    // React Native freezes JS timers while no activity is resumed, except during a headless task.
    override fun openTask(): Int? {
      val react = (context as? ReactApplication)?.reactHost?.currentReactContext ?: return null
      taskContext = react
      return runCatching {
        HeadlessJsTaskContext.getInstance(react)
          .startTask(HeadlessJsTaskConfig(TIMER_TASK, Arguments.createMap(), 0L, true))
      }.getOrNull()
    }

    override fun closeTask(id: Int) {
      taskContext?.let { HeadlessJsTaskContext.getInstance(it).finishTask(id) }
      taskContext = null
    }
  })
  private val tick = RoundTick(object : TickAlarms {
    // Inexact on purpose: exact alarms need a permission and wake the phone out of step with others.
    override fun set(delayMs: Long, listener: AlarmManager.OnAlarmListener) = alarms.set(
      AlarmManager.ELAPSED_REALTIME_WAKEUP,
      SystemClock.elapsedRealtime() + delayMs,
      "apimes-relay-tick",
      listener,
      main
    )
    override fun cancel(listener: AlarmManager.OnAlarmListener) = alarms.cancel(listener)
  }) { round ->
    // The alarm's own wakelock ends with this call, before JS has run.
    awake.atLeast(TICK_HANDOFF_MS)
    sendEvent("onTick", mapOf("round" to round))
  }

  override fun definition() = ModuleDefinition {
    Name("ApimesRelayForeground")
    Events("onTick", "onStopped")

    OnCreate {
      ApimesRelayForegroundService.onStopped = { sendEvent("onStopped", mapOf("round" to it)) }
    }

    OnDestroy {
      ApimesRelayForegroundService.onStopped = null
      ApimesRelayForegroundService.stop()
      main.post {
        runCatching { tick.cancel() }
        runCatching { awake.end() }
      }
    }

    Function("start") { round: Double, channelName: String, text: String ->
      ApimesRelayForegroundService.start(context, round, channelName, text)
    }

    Function("stop") {
      ApimesRelayForegroundService.stop()
      main.post { tick.cancel() }
      Unit
    }

    Function("scheduleTick") { round: Double, delayMs: Double ->
      main.post { tick.schedule(round, delayMs.toLong()) }
      Unit
    }

    Function("setAwake") { durationMs: Double ->
      main.post { awake.set(durationMs.toLong()) }
      Unit
    }
  }

  private companion object {
    const val TIMER_TASK = "ApimesRelayTimers"
    const val TICK_HANDOFF_MS = 3_000L
  }
}
