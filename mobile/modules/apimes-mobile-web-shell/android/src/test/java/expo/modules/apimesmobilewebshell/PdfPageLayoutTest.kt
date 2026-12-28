package expo.modules.apimesmobilewebshell

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class PdfPageLayoutTest {
  // Portrait A4, landscape A4, a poster, a receipt strip.
  private val aspects = doubleArrayOf(842.0 / 595, 595.0 / 842, 14400.0 / 200, 100.0 / 14400)

  private fun mixed(width: Double) = PdfPageLayout(5, aspects[0], 20.0).apply {
    resize(width)
    measure(1, aspects)
  }

  @Test
  fun keepsPlaceWhenPagesAreMeasuredAndTheScreenTurns() {
    val layout = PdfPageLayout(5, aspects[0], 20.0).apply { resize(1080.0) }
    val reading = layout.anchor(layout.top(3) + layout.height(3) / 4)
    layout.measure(1, aspects)
    layout.resize(2400.0)
    val kept = layout.anchor(layout.position(reading))
    assertEquals(3, kept.page)
    assertEquals(0.25, kept.fraction, 1e-6)
  }

  @Test
  fun findsPagesOfEveryShape() {
    val layout = mixed(1080.0)
    for (page in 0 until layout.count) {
      assertEquals(page, layout.pageAt(layout.top(page)))
      assertEquals(page, layout.pageAt(layout.top(page) + layout.height(page) - 0.01))
    }
    assertEquals(0, layout.pageAt(-50.0))
    assertEquals(4, layout.pageAt(1e9))
  }

  @Test
  fun neverAllocatesPastTheMemoryAndTextureLimits() {
    for (width in doubleArrayOf(320.0, 1080.0, 3200.0)) {
      for (aspect in aspects + 1e6 + 1e-6) {
        val (w, h) = pageBitmapSize(width, width * aspect)
        assertTrue("$w x $h", w in 1..4096 && h in 1..4096 && w.toLong() * h <= 3_010_000)
      }
    }
  }
}
