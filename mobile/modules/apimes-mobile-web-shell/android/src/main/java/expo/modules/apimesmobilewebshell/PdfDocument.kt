package expo.modules.apimesmobilewebshell

import android.content.Context
import android.graphics.Bitmap
import android.graphics.Color
import android.graphics.Matrix
import android.graphics.RectF
import android.graphics.pdf.PdfRenderer
import expo.modules.kotlin.exception.CodedException
import java.io.IOException

/** Opens a PDF from the viewer's cache folder. The system renderer runs no scripts and follows no links. */
internal fun openPdf(context: Context, uri: String): PdfRenderer {
  val (target) = validateDocumentViewerTarget(
    uriString = uri,
    mime = PDF_DOCUMENT_MIME,
    packageName = context.packageName,
    cacheDir = context.cacheDir,
    folder = "apimes-studio-pdf",
    allowedMimeByExtension = PDF_MIME_BY_EXTENSION
  )
  val file = context.contentResolver.openFileDescriptor(target, "r")
    ?: throw CodedException("native_viewer_failed", "The PDF could not be read", null)
  try {
    val renderer = PdfRenderer(file)
    if (renderer.pageCount > 0) return renderer
    renderer.close()
    throw CodedException("native_pdf_damaged", "The PDF has no pages", null)
  } catch (error: SecurityException) {
    file.close()
    throw CodedException("native_pdf_encrypted", "The PDF needs a password", error)
  } catch (error: IOException) {
    file.close()
    throw CodedException("native_pdf_damaged", "The PDF could not be parsed", error)
  }
}

/** Refuses a PDF the viewer could not show, before it covers the screen. */
internal fun inspectPdf(context: Context, uri: String) {
  openPdf(context, uri).use { renderer ->
    try {
      renderer.openPage(0).close()
    } catch (error: RuntimeException) {
      throw CodedException("native_pdf_damaged", "The first page could not be opened", error)
    }
  }
}

/** Draws `area` of a page (0..1 on each axis) into a bitmap of this size, on white paper. */
internal fun PdfRenderer.drawPage(page: Int, area: RectF, width: Int, height: Int): Bitmap =
  openPage(page).use {
    val bitmap = Bitmap.createBitmap(width, height, Bitmap.Config.ARGB_8888)
    bitmap.eraseColor(Color.WHITE)
    val matrix = Matrix()
    matrix.setTranslate(-area.left * it.width, -area.top * it.height)
    matrix.postScale(width / (area.width() * it.width), height / (area.height() * it.height))
    it.render(bitmap, null, matrix, PdfRenderer.Page.RENDER_MODE_FOR_DISPLAY)
    bitmap
  }
