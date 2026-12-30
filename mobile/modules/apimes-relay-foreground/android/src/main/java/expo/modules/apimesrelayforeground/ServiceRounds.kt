package expo.modules.apimesrelayforeground

/**
 * Which round of keeping connections a service is for. JS asks from its own thread, and Android creates and
 * destroys services later on the main one, so what an earlier round's service does may come during the next.
 */
internal class ServiceRounds {
  private var wanted: Double? = null

  /** False when that round already has its service. */
  @Synchronized fun request(round: Double): Boolean {
    val isNew = wanted != round
    wanted = round
    return isNew
  }

  @Synchronized fun cancel() {
    wanted = null
  }

  @Synchronized fun isWanted(round: Double?) = round != null && wanted == round

  /** True when it was still wanted. Never touches another round's request. */
  @Synchronized fun withdraw(round: Double?): Boolean {
    val was = isWanted(round)
    if (was) {
      wanted = null
    }
    return was
  }

  @Synchronized private fun current() = wanted

  /** One service as Android creates it. */
  inner class Instance {
    // Until its first start arrives: Android made it for what was last asked.
    private var round = current()
    private var lastStart: Int? = null

    /** The start to end, or null to stay. Ending by start leaves a newer one, still on its way, alone. */
    fun started(startRound: Double?, startId: Int): Int? {
      lastStart = startId
      if (!isWanted(round)) {
        round = startRound
      }
      return startToEnd()
    }

    fun startToEnd(): Int? = if (isWanted(round)) null else lastStart

    /** The round that lost its service without asking for that; null when none did. */
    fun destroyed(): Double? = round.takeIf(::withdraw)
  }
}
