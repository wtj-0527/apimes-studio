package expo.modules.apimesmobilewebshell

import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt
import kotlin.math.sqrt

// 12 MB as ARGB_8888; a page needing more is drawn softer and sharpened where it is on screen.
private const val MAX_PAGE_PIXELS = 3_000_000.0
// The smallest texture limit among supported GPUs.
private const val MAX_BITMAP_SIDE = 4096.0

/** Pages stacked top to bottom, each as wide as the view, in view pixels at zoom 1. */
internal class PdfPageLayout(val count: Int, firstAspect: Double, private val gap: Double) {
  class Anchor(val page: Int, val fraction: Double)

  // Height over width; pages not measured yet borrow the first page's.
  private val aspects = DoubleArray(count) { firstAspect }
  private val tops = DoubleArray(count + 1)
  var width = 0.0
    private set

  val contentHeight get() = max(0.0, tops[count] - gap)

  fun resize(width: Double) {
    this.width = width
    place(0)
  }

  fun measure(from: Int, measured: DoubleArray) {
    measured.copyInto(aspects, from)
    place(from)
  }

  private fun place(from: Int) {
    for (page in from until count) tops[page + 1] = tops[page] + height(page) + gap
  }

  fun top(page: Int) = tops[page]

  fun height(page: Int) = width * aspects[page]

  fun pageAt(y: Double): Int {
    var low = 0
    var high = count - 1
    while (low < high) {
      val middle = (low + high + 1) / 2
      if (tops[middle] <= y) low = middle else high = middle - 1
    }
    return low
  }

  /** Survives a new width or a newly measured page above it. */
  fun anchor(y: Double): Anchor {
    val page = pageAt(y)
    return Anchor(page, (y - tops[page]) / max(1.0, height(page)))
  }

  fun position(anchor: Anchor) = tops[anchor.page] + anchor.fraction * height(anchor.page)
}

internal fun pageAspect(width: Int, height: Int) = max(1, height).toDouble() / max(1, width)

/** The bitmap for a whole page drawn at this size, shrunk to what memory and the GPU take. */
internal fun pageBitmapSize(width: Double, height: Double): Pair<Int, Int> {
  val scale = min(
    min(1.0, sqrt(MAX_PAGE_PIXELS / max(1.0, width * height))),
    MAX_BITMAP_SIDE / max(1.0, max(width, height))
  )
  return max(1, (width * scale).roundToInt()) to max(1, (height * scale).roundToInt())
}
