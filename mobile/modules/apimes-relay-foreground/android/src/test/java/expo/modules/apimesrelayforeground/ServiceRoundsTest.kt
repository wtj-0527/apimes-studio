package expo.modules.apimesrelayforeground

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class ServiceRoundsTest {
  private val rounds = ServiceRounds()

  /** A round's service, running. */
  private fun running(round: Double, startId: Int): ServiceRounds.Instance {
    rounds.request(round)
    return rounds.Instance().also { assertNull(it.started(round, startId)) }
  }

  @Test fun `a service destroyed late leaves the next round's request alone`() {
    val first = running(1.0, startId = 1)
    rounds.cancel()
    assertEquals(1, first.startToEnd())
    rounds.request(2.0)
    assertNull(first.destroyed())
    assertTrue(rounds.isWanted(2.0))
    assertNull(rounds.Instance().started(2.0, 1))
  }

  @Test fun `a service that gets the next round's start before it ended stays for it`() {
    val service = running(1.0, startId = 1)
    rounds.cancel()
    rounds.request(2.0)
    // Only its own start: Android then goes on with the newer one.
    assertEquals(1, service.startToEnd())
    assertNull(service.started(2.0, 2))
    assertNull(service.startToEnd())
    assertEquals(2.0, service.destroyed())
  }

  @Test fun `a start that arrives after its round ended does not end the next one`() {
    rounds.request(1.0)
    rounds.cancel()
    rounds.request(2.0)
    val service = rounds.Instance()
    assertNull(service.started(1.0, 1))
    assertNull(service.started(2.0, 2))
  }

  @Test fun `a stop ends the service, also when its start is still on its way`() {
    val service = running(1.0, startId = 3)
    rounds.cancel()
    assertEquals(3, service.startToEnd())
    assertNull(service.destroyed())

    rounds.request(2.0)
    rounds.cancel()
    assertEquals(1, rounds.Instance().started(2.0, 1))
  }

  @Test fun `an end nobody asked for names its round once`() {
    val service = running(1.0, startId = 1)
    assertEquals(1.0, service.destroyed())
    assertNull(service.destroyed())
    assertTrue(rounds.request(1.0))
  }

  @Test fun `a refused start does not withdraw another round`() {
    rounds.request(1.0)
    rounds.request(2.0)
    rounds.withdraw(1.0)
    assertTrue(rounds.isWanted(2.0))
  }
}
