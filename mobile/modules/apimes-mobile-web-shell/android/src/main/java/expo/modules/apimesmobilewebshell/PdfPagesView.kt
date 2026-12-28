package expo.modules.apimesmobilewebshell

import android.animation.ValueAnimator
import android.content.Context
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.RectF
import android.graphics.pdf.PdfRenderer
import android.os.Bundle
import android.os.Handler
import android.os.HandlerThread
import android.os.Looper
import android.util.TypedValue
import android.view.GestureDetector
import android.view.MotionEvent
import android.view.ScaleGestureDetector
import android.view.accessibility.AccessibilityNodeInfo
import android.widget.OverScroller
import expo.modules.kotlin.AppContext
import expo.modules.kotlin.exception.CodedException
import expo.modules.kotlin.viewevent.EventDispatcher
import expo.modules.kotlin.views.ExpoView
import kotlin.math.ceil
import kotlin.math.max
import kotlin.math.min

private const val DOUBLE_TAP_ZOOM = 2.5f
private const val MAX_ZOOM = 5f
private const val GAP_DP = 8
private const val SHARPEN_DELAY_MS = 120L
private const val MEASURE_BATCH = 40
private val WHOLE_PAGE = RectF(0f, 0f, 1f, 1f)

/** Part of a page already drawn; `area` is 0..1 of the page on each axis, `scale` its pixels per view pixel at zoom 1. */
private class Tile(val page: Int, val area: RectF, val bitmap: Bitmap, val layoutWidth: Double, val scale: Double)

/**
 * A PDF's pages in one column, with pan, fling, pinch and double-tap zoom. Bitmaps exist only for the pages on
 * screen and their neighbours, plus one screenful redrawn sharp after a zoom settles.
 */
class PdfPagesView(context: Context, appContext: AppContext) : ExpoView(context, appContext) {
  private val onPageChange by EventDispatcher()
  private val onRenderFailure by EventDispatcher()

  private val density = resources.displayMetrics.density
  private val main = Handler(Looper.getMainLooper())
  private val thread = HandlerThread("apimes-pdf").apply { start() }
  private val worker = Handler(thread.looper)

  // Only the worker thread touches the renderer: it opens one page at a time.
  private var renderer: PdfRenderer? = null
  // Pages worth drawing now, read by the worker to skip those scrolled past.
  @Volatile private var wanted = IntRange.EMPTY
  @Volatile private var sharpenRun = 0
  @Volatile private var closed = false

  private var uri: String? = null
  private var layout: PdfPageLayout? = null
  private var zoom = 1f
  private var offsetX = 0.0
  private var offsetY = 0.0
  private var bottomInset = 0
  private var failedLabel = ""
  private var reportedPage = -1
  private var reportedFailure = false
  private var drewPage = false
  private val pages = HashMap<Int, Tile>()
  private var sharp = emptyList<Tile>()
  private val drawing = HashSet<Int>()
  private val failed = HashSet<Int>()

  private val paper = Paint().apply { color = Color.WHITE }
  private val ink = Paint(Paint.FILTER_BITMAP_FLAG)
  private val label = Paint(Paint.ANTI_ALIAS_FLAG).apply {
    color = Color.DKGRAY
    textAlign = Paint.Align.CENTER
    textSize = TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_SP, 14f, resources.displayMetrics)
  }
  private val target = RectF()

  private val scroller = OverScroller(context)
  private var zooming: ValueAnimator? = null
  private val sharpen = Runnable { requestSharp() }

  private val pinch = ScaleGestureDetector(context, object : ScaleGestureDetector.SimpleOnScaleGestureListener() {
    override fun onScale(detector: ScaleGestureDetector): Boolean {
      zoomTo(zoom * detector.scaleFactor, detector.focusX, detector.focusY)
      return true
    }
  }).apply { isQuickScaleEnabled = false }

  private val gestures = GestureDetector(context, object : GestureDetector.SimpleOnGestureListener() {
    override fun onDown(event: MotionEvent): Boolean {
      scroller.forceFinished(true)
      zooming?.cancel()
      return true
    }

    override fun onScroll(start: MotionEvent?, event: MotionEvent, dx: Float, dy: Float): Boolean {
      moveTo(offsetX + dx, offsetY + dy)
      return true
    }

    override fun onFling(start: MotionEvent?, event: MotionEvent, vx: Float, vy: Float): Boolean {
      if (pinch.isInProgress) return false
      scroller.fling(
        offsetX.toInt(), offsetY.toInt(), -vx.toInt(), -vy.toInt(),
        0, maxX().toInt(), min(0.0, maxY()).toInt(), max(0.0, maxY()).toInt()
      )
      postInvalidateOnAnimation()
      return true
    }

    override fun onDoubleTap(event: MotionEvent): Boolean {
      animateZoom(if (zoom > 1.05f) 1f else DOUBLE_TAP_ZOOM, event.x, event.y)
      return true
    }
  })

  init {
    setWillNotDraw(false)
    isFocusable = true
  }

  fun setUri(value: String) {
    if (uri != null) return
    uri = value
    worker.post { open(value) }
  }

  fun setFailedLabel(value: String) {
    failedLabel = value
    invalidate()
  }

  fun setBottomInset(value: Double) {
    bottomInset = (value * density).toInt()
    moveTo(offsetX, offsetY)
  }

  fun close() {
    if (closed) return
    closed = true
    main.removeCallbacksAndMessages(null)
    removeCallbacks(sharpen)
    zooming?.cancel()
    drop()
    worker.removeCallbacksAndMessages(null)
    // After any page being drawn: closing under it would crash.
    worker.post {
      runCatching { renderer?.close() }
      renderer = null
    }
    thread.quitSafely()
  }

  // Worker thread from here to report().

  private fun open(uri: String) {
    try {
      val opened = openPdf(context, uri)
      renderer = opened
      val aspect = opened.openPage(0).use { pageAspect(it.width, it.height) }
      val count = opened.pageCount
      onMain {
        layout = PdfPageLayout(count, aspect, (GAP_DP * density).toDouble()).also { it.resize(width.toDouble()) }
        moveTo(0.0, 0.0)
      }
      measure(opened, 1)
    } catch (error: RuntimeException) {
      report(error, true)
    } catch (error: CodedException) {
      report(error, true)
    } catch (error: OutOfMemoryError) {
      report(error, true)
    }
  }

  // In batches, so pages on screen are drawn in between.
  private fun measure(renderer: PdfRenderer, from: Int) {
    val end = min(renderer.pageCount, from + MEASURE_BATCH)
    if (from >= end || closed) return
    var last = 1.0
    val aspects = DoubleArray(end - from) {
      // A page that will not open is reported when it is drawn.
      runCatching { renderer.openPage(from + it).use { page -> pageAspect(page.width, page.height) } }
        .getOrDefault(last).also { aspect -> last = aspect }
    }
    onMain {
      layout?.let { layout ->
        val anchor = layout.anchor(offsetY / zoom)
        layout.measure(from, aspects)
        moveTo(offsetX, if (offsetY <= 0) offsetY else layout.position(anchor) * zoom)
      }
    }
    worker.post { measure(renderer, end) }
  }

  private fun draw(page: Int, area: RectF, width: Int, height: Int): Bitmap? {
    val renderer = renderer ?: return null
    return try {
      try {
        renderer.drawPage(page, area, width, height)
      } catch (_: OutOfMemoryError) {
        renderer.drawPage(page, area, max(1, width / 2), max(1, height / 2))
      }
    } catch (error: Exception) {
      report(error, false)
      null
    } catch (error: OutOfMemoryError) {
      report(error, false)
      null
    }
  }

  private fun report(error: Throwable, fatal: Boolean) = onMain {
    if (reportedFailure && !fatal) return@onMain
    // A document whose first drawn page fails has nothing to show; later on only that page is missing.
    onRenderFailure(mapOf("type" to error.javaClass.simpleName, "fatal" to (fatal || !drewPage)))
    reportedFailure = true
  }

  private fun onMain(work: () -> Unit) {
    main.post { if (!closed) work() }
  }

  // Main thread from here on.

  private fun drop() {
    wanted = IntRange.EMPTY
    sharpenRun++
    pages.clear()
    sharp = emptyList()
    drawing.clear()
  }

  private fun maxX() = width * (zoom - 1.0)

  /** Negative when the document is shorter than the view, which centres it. */
  private fun maxY(): Double {
    val content = (layout?.contentHeight ?: 0.0) * zoom
    val room = height - bottomInset
    return if (content < room) (content - room) / 2 else content - room
  }

  private fun moveTo(x: Double, y: Double) {
    offsetX = x.coerceIn(0.0, max(0.0, maxX()))
    val bottom = maxY()
    offsetY = if (bottom < 0) bottom else y.coerceIn(0.0, bottom)
    refresh()
  }

  private fun zoomTo(value: Float, focusX: Float, focusY: Float) {
    val next = value.coerceIn(1f, MAX_ZOOM)
    val ratio = next / zoom.toDouble()
    zoom = next
    moveTo((offsetX + focusX) * ratio - focusX, (offsetY + focusY) * ratio - focusY)
  }

  private fun animateZoom(to: Float, focusX: Float, focusY: Float) {
    zooming = ValueAnimator.ofFloat(zoom, to).apply {
      duration = 200
      addUpdateListener { zoomTo(it.animatedValue as Float, focusX, focusY) }
      start()
    }
  }

  private fun onScreen(layout: PdfPageLayout): IntRange =
    layout.pageAt(offsetY / zoom)..layout.pageAt((offsetY + height) / zoom)

  private fun refresh() {
    val layout = layout ?: return
    if (width == 0 || height == 0 || closed || windowVisibility != VISIBLE) return
    val shown = onScreen(layout)
    val near = max(0, shown.first - 1)..min(layout.count - 1, shown.last + 1)
    wanted = near
    pages.keys.retainAll { it in near }
    // The page being read first, then its neighbours.
    for (page in shown + (near - shown)) request(layout, page)
    // Kept while moving, since it still sharpens where it was; replaced once movement stops.
    sharpenRun++
    removeCallbacks(sharpen)
    postDelayed(sharpen, SHARPEN_DELAY_MS)
    val current = if (offsetY >= maxY()) shown.last else layout.pageAt((offsetY + height / 2.0) / zoom)
    if (current != reportedPage) {
      reportedPage = current
      onPageChange(mapOf("page" to current + 1, "count" to layout.count))
    }
    invalidate()
  }

  private fun request(layout: PdfPageLayout, page: Int) {
    val layoutWidth = layout.width
    val height = layout.height(page)
    val drawn = pages[page]
    val (bitmapWidth, bitmapHeight) = pageBitmapSize(layoutWidth, height)
    if (page in failed || (drawn != null && drawn.layoutWidth == layoutWidth) || !drawing.add(page)) return
    worker.post {
      val skipped = page !in wanted
      val bitmap = if (skipped) null else draw(page, WHOLE_PAGE, bitmapWidth, bitmapHeight)
      onMain {
        drawing.remove(page)
        if (bitmap != null) {
          drewPage = true
          if (page in wanted) pages[page] = Tile(page, WHOLE_PAGE, bitmap, layoutWidth, bitmap.width / layoutWidth)
        } else if (!skipped) {
          failed.add(page)
        }
        // The view may have turned, or come back to this page, while it was being drawn.
        if (bitmap == null || layoutWidth != layout.width) refresh() else invalidate()
      }
    }
  }

  private fun requestSharp() {
    val layout = layout ?: return
    if (closed || windowVisibility != VISIBLE) return
    val run = sharpenRun
    class Piece(val page: Int, val area: RectF, val width: Int, val height: Int)
    val pieces = onScreen(layout).mapNotNull { page ->
      val whole = pages[page]
      if (page in failed || (whole != null && whole.layoutWidth == layout.width && whole.scale >= zoom * 0.95)) return@mapNotNull null
      val pageWidth = layout.width * zoom
      val pageHeight = layout.height(page) * zoom
      val top = layout.top(page) * zoom - offsetY
      val visibleTop = max(0.0, -top)
      val visibleBottom = min(pageHeight, height - top)
      val visibleRight = min(pageWidth, offsetX + width)
      if (visibleBottom - visibleTop < 1 || visibleRight - offsetX < 1) return@mapNotNull null
      Piece(
        page,
        RectF(
          (offsetX / pageWidth).toFloat(), (visibleTop / pageHeight).toFloat(),
          (visibleRight / pageWidth).toFloat(), (visibleBottom / pageHeight).toFloat()
        ),
        ceil(visibleRight - offsetX).toInt(), ceil(visibleBottom - visibleTop).toInt()
      )
    }
    if (pieces.isEmpty()) {
      sharp = emptyList()
      return
    }
    val layoutWidth = layout.width
    val scale = zoom.toDouble()
    worker.post {
      val drawn = pieces.mapNotNull { piece ->
        if (run != sharpenRun) null
        else draw(piece.page, piece.area, piece.width, piece.height)
          ?.let { Tile(piece.page, piece.area, it, layoutWidth, scale) }
      }
      onMain {
        if (run == sharpenRun) {
          sharp = drawn
          invalidate()
        }
      }
    }
  }

  override fun onDraw(canvas: Canvas) {
    super.onDraw(canvas)
    val layout = layout ?: return
    val shown = onScreen(layout)
    for (page in shown) {
      place(layout, page, WHOLE_PAGE)
      canvas.drawRect(target, paper)
      val tile = pages[page]
      if (tile != null) canvas.drawBitmap(tile.bitmap, null, target, ink)
      else if (page in failed) canvas.drawText(failedLabel, target.centerX(), target.centerY(), label)
    }
    for (tile in sharp) {
      if (tile.page !in shown) continue
      place(layout, tile.page, tile.area)
      canvas.drawBitmap(tile.bitmap, null, target, ink)
    }
  }

  private fun place(layout: PdfPageLayout, page: Int, area: RectF) {
    val pageWidth = layout.width * zoom
    val pageHeight = layout.height(page) * zoom
    val top = layout.top(page) * zoom - offsetY
    target.set(
      (area.left * pageWidth - offsetX).toFloat(), (top + area.top * pageHeight).toFloat(),
      (area.right * pageWidth - offsetX).toFloat(), (top + area.bottom * pageHeight).toFloat()
    )
  }

  override fun computeScroll() {
    if (scroller.computeScrollOffset()) {
      moveTo(scroller.currX.toDouble(), scroller.currY.toDouble())
      postInvalidateOnAnimation()
    }
  }

  @android.annotation.SuppressLint("ClickableViewAccessibility")
  override fun onTouchEvent(event: MotionEvent): Boolean {
    parent?.requestDisallowInterceptTouchEvent(true)
    pinch.onTouchEvent(event)
    gestures.onTouchEvent(event)
    return true
  }

  override fun onSizeChanged(width: Int, height: Int, oldWidth: Int, oldHeight: Int) {
    super.onSizeChanged(width, height, oldWidth, oldHeight)
    val layout = layout ?: return
    scroller.forceFinished(true)
    val anchor = layout.anchor(max(0.0, offsetY) / zoom)
    val left = if (oldWidth > 0) offsetX / oldWidth else 0.0
    sharp = emptyList()
    layout.resize(width.toDouble())
    moveTo(left * width, layout.position(anchor) * zoom)
  }

  // Behind other apps the bitmaps go, and the place stays.
  override fun onWindowVisibilityChanged(visibility: Int) {
    super.onWindowVisibilityChanged(visibility)
    if (visibility == VISIBLE) refresh() else drop()
  }

  override fun canScrollVertically(direction: Int) = if (direction < 0) offsetY > 0 else offsetY < maxY()

  override fun onInitializeAccessibilityNodeInfo(info: AccessibilityNodeInfo) {
    super.onInitializeAccessibilityNodeInfo(info)
    info.isScrollable = canScrollVertically(1) || canScrollVertically(-1)
    if (canScrollVertically(1)) info.addAction(AccessibilityNodeInfo.AccessibilityAction.ACTION_SCROLL_FORWARD)
    if (canScrollVertically(-1)) info.addAction(AccessibilityNodeInfo.AccessibilityAction.ACTION_SCROLL_BACKWARD)
  }

  override fun performAccessibilityAction(action: Int, arguments: Bundle?): Boolean {
    val direction = when (action) {
      AccessibilityNodeInfo.ACTION_SCROLL_FORWARD -> 1
      AccessibilityNodeInfo.ACTION_SCROLL_BACKWARD -> -1
      else -> return super.performAccessibilityAction(action, arguments)
    }
    if (!canScrollVertically(direction)) return false
    moveTo(offsetX, offsetY + direction * height * 0.9)
    return true
  }
}
