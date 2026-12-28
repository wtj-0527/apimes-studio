package expo.modules.apimesmobilewebshell

import expo.modules.kotlin.exception.Exceptions
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

/** PDFs shown inside the app; "Open with…" stays with ApimesMobileWebShell's presentPdf. */
class PdfViewerModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("ApimesPdfViewer")

    // Off the queue every module shares: a large file takes a while to parse.
    AsyncFunction("inspectPdf") { uri: String ->
      inspectPdf(appContext.reactContext ?: throw Exceptions.ReactContextLost(), uri)
    }.runOnQueue(appContext.backgroundCoroutineScope)

    View(PdfPagesView::class) {
      Events("onPageChange", "onRenderFailure")
      Prop("uri") { view: PdfPagesView, value: String -> view.setUri(value) }
      Prop("failedLabel") { view: PdfPagesView, value: String -> view.setFailedLabel(value) }
      Prop("bottomInset") { view: PdfPagesView, value: Double -> view.setBottomInset(value) }
      OnViewDestroys { view: PdfPagesView -> view.close() }
    }
  }
}
