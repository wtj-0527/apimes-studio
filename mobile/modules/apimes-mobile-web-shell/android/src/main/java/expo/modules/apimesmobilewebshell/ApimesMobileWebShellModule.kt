package expo.modules.apimesmobilewebshell

import android.content.ComponentCallbacks2
import android.content.Context
import android.content.pm.PackageManager
import android.content.res.Configuration
import android.net.Uri
import android.os.Handler
import android.os.Looper
import androidx.webkit.WebViewCompat
import expo.modules.kotlin.exception.CodedException
import expo.modules.kotlin.exception.Exceptions
import expo.modules.kotlin.functions.Queues
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.io.File

class ApimesMobileWebShellModule : Module() {
  private val main = Handler(Looper.getMainLooper())
  // Kept so teardown unregisters from the same context after React has let go of it.
  private var callbacksContext: Context? = null

  // A spare is the first thing to give back: nothing is shown by it. UI_HIDDEN, above RUNNING_LOW, is
  // the app leaving the foreground; an activity pause is not, since a notification tap or deep link
  // pauses it on the way to the screen that would claim the spare.
  private val memoryCallbacks = object : ComponentCallbacks2 {
    override fun onTrimMemory(level: Int) {
      if (level >= ComponentCallbacks2.TRIM_MEMORY_RUNNING_LOW) discardSpare()
    }

    override fun onConfigurationChanged(newConfig: Configuration) = Unit

    @Deprecated("Deprecated in Java")
    override fun onLowMemory() = discardSpare()
  }

  private fun presentInViewer(
    uri: String,
    mime: String,
    folder: String,
    allowedMimeByExtension: Map<String, String>,
    noViewerCode: String
  ) {
    val activity = appContext.currentActivity ?: throw Exceptions.MissingActivity()
    val (parsedUri, canonicalMime) = validateDocumentViewerTarget(
      uriString = uri,
      mime = mime,
      packageName = activity.packageName,
      cacheDir = activity.cacheDir,
      folder = folder,
      allowedMimeByExtension = allowedMimeByExtension
    )
    startViewer(activity, buildDocumentViewerIntent(parsedUri, canonicalMime), noViewerCode)
  }

  // Callbacks and OnDestroy can run off the main thread, and the pool's WebViews must not.
  private fun discardSpare() {
    main.post { MobileWebShellSparePool.discardAll() }
  }

  override fun definition() = ModuleDefinition {
    Name("ApimesMobileWebShell")

    OnCreate {
      callbacksContext = appContext.reactContext?.applicationContext?.also {
        it.registerComponentCallbacks(memoryCallbacks)
      }
    }

    OnDestroy {
      callbacksContext?.unregisterComponentCallbacks(memoryCallbacks)
      callbacksContext = null
      discardSpare()
    }

    OnActivityDestroys {
      discardSpare()
    }

    // Page builds live in filesDir: "Clear cache", cleaner apps and low storage empty cacheDir, which cost a full
    // download on the next open. allowBackup false and the device-transfer rules keep them on this phone.
    Function("generationStoreDirectory") { name: String ->
      val filesDir = appContext.reactContext?.filesDir ?: throw Exceptions.ReactContextLost()
      val directory = File(filesDir, name)
      // A full disk can refuse the folder; the caller then keeps the old root.
      if (!directory.mkdirs() && !directory.isDirectory) throw UnableToCreateGenerationStoreException()
      Uri.fromFile(directory).toString()
    }

    // Lets isolation-unavailable name the WebView to update.
    Function("currentWebViewProvider") {
      val context = appContext.reactContext ?: return@Function null
      val info = WebViewCompat.getCurrentWebViewPackage(context) ?: return@Function null
      val version = info.versionName ?: return@Function null
      val name = info.applicationInfo?.loadLabel(context.packageManager)?.toString() ?: info.packageName
      val hasShellFeatures = mobileWebShellNetworkFence(context) != MobileWebShellNetworkFence.UNAVAILABLE
      mapOf("name" to name, "version" to version, "hasShellFeatures" to hasShellFeatures)
    }

    AsyncFunction("prepareSpareDocument") { directory: String, sessionId: String, pathname: String? ->
      val activity = appContext.currentActivity ?: return@AsyncFunction false
      MobileWebShellSparePool.prepare(activity, directory, sessionId, pathname)
    }.runOnQueue(Queues.MAIN)

    AsyncFunction("claimSpareDocument") { directory: String, pathname: String? ->
      MobileWebShellSparePool.claim(directory, pathname)
    }.runOnQueue(Queues.MAIN)

    AsyncFunction("discardSpareDocument") {
      MobileWebShellSparePool.discardAll()
    }.runOnQueue(Queues.MAIN)

    AsyncFunction("liftLaunchCover") {
      MobileWebShellLaunchCover.lift()
    }.runOnQueue(Queues.MAIN)

    Function("launchCoverIsPicture") { MobileWebShellLaunchCover.isPicture }

    Function("keepLaunchPicture") {
      appContext.currentActivity?.let { activity ->
        main.post { MobileWebShellLaunchPicture.keep(activity) }
      }
      Unit
    }

    Function("rememberLaunchPage") { note: String? ->
      val context = appContext.reactContext ?: throw Exceptions.ReactContextLost()
      MobileWebShellLaunchPage.remember(context, note)
    }

    // Takes a FileProvider content:// URI; the grant lets the chosen viewer read Orca's cache file.
    AsyncFunction("presentPdf") { uri: String ->
      presentInViewer(
        uri = uri,
        mime = PDF_DOCUMENT_MIME,
        folder = "apimes-studio-pdf",
        allowedMimeByExtension = PDF_MIME_BY_EXTENSION,
        noViewerCode = "native_pdf_no_viewer"
      )
    }.runOnQueue(Queues.MAIN)

    AsyncFunction("presentDocument") { uri: String, mime: String ->
      presentInViewer(
        uri = uri,
        mime = mime,
        folder = "apimes-studio-document",
        allowedMimeByExtension = OFFICE_MIME_BY_EXTENSION,
        noViewerCode = "native_document_no_viewer"
      )
    }.runOnQueue(Queues.MAIN)

    // Check before transferring up to 256 MB over mobile/relay when no installed app handles the type.
    AsyncFunction("canPresentDocument") { mime: String ->
      val activity = appContext.currentActivity ?: throw Exceptions.MissingActivity()
      val (probeUri, canonicalMime) = buildDocumentProbeTarget(activity.packageName, mime)
      val intent = buildDocumentViewerIntent(probeUri, canonicalMime)
      activity.packageManager.queryIntentActivities(intent, PackageManager.MATCH_DEFAULT_ONLY).isNotEmpty()
    }

    AsyncFunction("shareImage") { uri: String, mime: String ->
      val activity = appContext.currentActivity ?: throw Exceptions.MissingActivity()
      presentImageShareSheet(activity, Uri.parse(uri), mime)
    }

    // Off the queue every module shares: a video can be 256 MB.
    AsyncFunction("saveImageToPhotos") { uri: String, mime: String ->
      val context = appContext.reactContext ?: throw Exceptions.ReactContextLost()
      saveImageToGallery(context, Uri.parse(uri), mime)
    }.runOnQueue(appContext.backgroundCoroutineScope)

    AsyncFunction("saveToDownloads") { uri: String, name: String, mime: String ->
      val context = appContext.reactContext ?: throw Exceptions.ReactContextLost()
      saveFileToDownloads(context, Uri.parse(uri), name, mime)
    }

    AsyncFunction("savedFileStatus") { uri: String, size: Double ->
      savedFileStatus(appContext.reactContext ?: throw Exceptions.ReactContextLost(), Uri.parse(uri), size.toLong())
    }

    AsyncFunction("findSavedCopies") { name: String, folder: String? ->
      findSavedCopies(appContext.reactContext ?: throw Exceptions.ReactContextLost(), name, folder?.let { Uri.parse(it) })
    }

    AsyncFunction("savedFileHasBytes") { uri: String, offset: Double, base64: String ->
      savedFileHasBytes(appContext.reactContext ?: throw Exceptions.ReactContextLost(), Uri.parse(uri), offset.toLong(), base64)
    }

    AsyncFunction("openSavedFolder") { uri: String, folder: String?, labels: Map<String, String>, source: String ->
      val activity = appContext.currentActivity ?: throw Exceptions.MissingActivity()
      openSavedFolder(activity, Uri.parse(uri), folder?.let { Uri.parse(it) }, labels, source)
    }

    AsyncFunction("canOpenFolders") {
      canOpenFolders(appContext.reactContext ?: throw Exceptions.ReactContextLost())
    }

    AsyncFunction("takeUnopenedFolder") { takeUnopenedFolder() }

    AsyncFunction("openFileManager") {
      openFileManager(appContext.currentActivity ?: throw Exceptions.MissingActivity())
    }

    AsyncFunction("copySavedFile") { from: String, to: String ->
      copySavedFile(appContext.reactContext ?: throw Exceptions.ReactContextLost(), Uri.parse(from), Uri.parse(to))
    }

    AsyncFunction("folderOpenLog") {
      folderOpenLog(appContext.reactContext ?: throw Exceptions.ReactContextLost())
    }

    AsyncFunction("openSavedFile") { uri: String, name: String, mime: String ->
      val activity = appContext.currentActivity ?: throw Exceptions.MissingActivity()
      openSavedFile(activity, Uri.parse(uri), name, mime)
    }.runOnQueue(Queues.MAIN)

    View(ApimesMobileWebShellView::class) {
      Events("onLoadState", "onBridgeMessage", "onExternalNavigation")

      Prop("generationDirectory") { view: ApimesMobileWebShellView, value: String ->
        view.setGenerationDirectory(value)
      }

      Prop("sessionId") { view: ApimesMobileWebShellView, value: String ->
        view.setSessionId(value)
      }

      Prop("bridgeEnabled") { view: ApimesMobileWebShellView, value: Boolean ->
        view.setBridgeEnabled(value)
      }

      Prop("appPage") { view: ApimesMobileWebShellView, value: Boolean ->
        view.setAppPage(value)
      }

      AsyncFunction("postBridgeMessage") { view: ApimesMobileWebShellView, json: String ->
        view.postBridgeMessage(json)
      }

      OnViewDidUpdateProps { view: ApimesMobileWebShellView ->
        view.propsDidUpdate()
      }

      OnViewDestroys { view: ApimesMobileWebShellView ->
        view.destroyWebView()
      }
    }
  }
}

private class UnableToCreateGenerationStoreException :
  CodedException("The page build folder could not be created")
