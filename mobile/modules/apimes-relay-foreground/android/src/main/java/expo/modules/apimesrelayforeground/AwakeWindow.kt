package expo.modules.apimesrelayforeground

/** What a window needs of Android. All of it, and the window itself, belongs to the main thread. */
internal interface AwakeSystem {
  fun now(): Long
  fun runAt(time: Long, action: Runnable)
  fun cancel(action: Runnable)
  /** Holds the processor awake; Android lets go by itself after `ms`. */
  fun lock(ms: Long)
  fun unlock()
  /** Opens the one task that lets JS timers run. Null when there is no JS to run it. */
  fun openTask(): Int?
  fun closeTask(id: Int)
}

/** The single stretch of background time JS has: one lock, one headless task, one deadline. */
internal class AwakeWindow(private val system: AwakeSystem) {
  private var until = 0L
  private var task: Int? = null
  private val expire = Runnable { end() }

  /** Replaces the deadline, sooner or later; 0 ends the window. */
  fun set(ms: Long) {
    if (ms <= 0) {
      end()
      return
    }
    val length = minOf(ms, MAX_MS)
    system.cancel(expire)
    until = system.now() + length
    system.lock(length)
    task = task ?: system.openTask()
    system.runAt(until, expire)
  }

  fun atLeast(ms: Long) {
    if (system.now() + ms > until) {
      set(ms)
    }
  }

  fun end() {
    system.cancel(expire)
    until = 0L
    task?.let(system::closeTask)
    task = null
    system.unlock()
  }

  private companion object {
    // The longest any caller asks for; a wrong number from JS must not hold the phone awake.
    const val MAX_MS = 90_000L
  }
}
