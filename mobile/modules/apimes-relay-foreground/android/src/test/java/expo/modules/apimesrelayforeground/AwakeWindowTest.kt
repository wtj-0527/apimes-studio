package expo.modules.apimesrelayforeground

import org.junit.Assert.assertEquals
import org.junit.Test

class AwakeWindowTest {
  private class FakeSystem : AwakeSystem {
    var time = 0L
    var locked = false
    var opened = 0
    val tasks = mutableSetOf<Int>()
    private val due = mutableMapOf<Runnable, Long>()

    override fun now() = time
    override fun runAt(time: Long, action: Runnable) {
      due[action] = time
    }
    override fun cancel(action: Runnable) {
      due.remove(action)
    }
    override fun lock(ms: Long) {
      locked = true
    }
    override fun unlock() {
      locked = false
    }
    override fun openTask(): Int {
      opened += 1
      return opened.also(tasks::add)
    }
    override fun closeTask(id: Int) {
      tasks.remove(id)
    }

    fun passTo(next: Long) {
      time = next
      due.filterValues { it <= next }.keys.toList().forEach {
        due.remove(it)
        it.run()
      }
    }
  }

  private val system = FakeSystem()
  private val window = AwakeWindow(system)

  @Test fun `a longer window keeps the one task and moves its end`() {
    window.set(12_000)
    system.passTo(10_000)
    window.set(30_000)
    assertEquals(setOf(1), system.tasks)
    system.passTo(12_000)
    assertEquals(setOf(1), system.tasks)
    assertEquals(true, system.locked)
    system.passTo(40_000)
    assertEquals(emptySet<Int>(), system.tasks)
    assertEquals(false, system.locked)
  }

  @Test fun `ending lets go at once and leaves nothing to end the next window early`() {
    window.set(30_000)
    system.passTo(1_000)
    window.set(0)
    assertEquals(emptySet<Int>(), system.tasks)
    assertEquals(false, system.locked)
    system.passTo(20_000)
    window.set(30_000)
    system.passTo(30_000)
    assertEquals(setOf(2), system.tasks)
    assertEquals(true, system.locked)
  }

  @Test fun `the alarm's hand-over never shortens a window`() {
    window.set(30_000)
    window.atLeast(3_000)
    system.passTo(3_000)
    assertEquals(setOf(1), system.tasks)
    assertEquals(true, system.locked)
  }
}
