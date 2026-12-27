package expo.modules.apimesmobilewebshell

import android.app.Activity
import android.app.ActivityManager
import android.content.Context
import android.content.Intent
import android.content.pm.ApplicationInfo
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Environment
import android.os.Handler
import android.os.Looper
import android.provider.DocumentsContract
import android.provider.MediaStore
import com.facebook.react.bridge.Arguments
import expo.modules.kotlin.exception.CodedException

private data class Folder(val uri: Uri, val label: String, val grant: Boolean)

private fun Context.savedFolder(file: Uri, tree: Uri?, labels: Map<String, String>): Folder {
  val resolver = contentResolver
  if (tree != null && tree.authority == file.authority && DocumentsContract.isTreeUri(tree)) {
    val root = DocumentsContract.getTreeDocumentId(tree)
    val parent = if (Build.VERSION.SDK_INT >= 26) runCatching {
      val ids = DocumentsContract.findDocumentPath(resolver, file)?.path
      ids?.takeIf { it.firstOrNull() == root && it.lastOrNull() == DocumentsContract.getDocumentId(file) }
        ?.dropLast(1)?.lastOrNull()
    }.getOrNull() ?: root else root
    val folder = DocumentsContract.buildDocumentUriUsingTree(tree, parent)
    val path = if (tree.authority == STORAGE) parent.substringAfter(':', "") else ""
    val name = path.ifEmpty {
      runCatching {
        resolver.query(folder, arrayOf(DocumentsContract.Document.COLUMN_DISPLAY_NAME), null, null, null)?.use {
          if (it.moveToFirst()) it.getString(0) else null
        }
      }.getOrNull() ?: labels.getValue("selected")
    }
    return Folder(folder, name, true)
  }
  val relative = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) runCatching {
    resolver.query(file, arrayOf(MediaStore.MediaColumns.RELATIVE_PATH), null, null, null)?.use {
      if (it.moveToFirst()) it.getString(0) else null
    }
  }.getOrNull() else null
  val path = downloadRelativePath(relative)
  val uri = DocumentsContract.buildDocumentUri(STORAGE, "primary:$path")
  return Folder(uri, if (path == "Download/APIMes") labels.getValue("default") else path, false)
}

private val fileManagers = listOf(
  "com.android.filemanager",
  "com.android.fileexplorer",
  "com.mi.android.globalFileexplorer",
  "com.android.globalFileexplorer",
  "com.coloros.filemanager",
  "com.oneplus.filemanager",
  "com.huawei.hidisk",
  "com.huawei.filemanager",
  "com.hihonor.filemanager",
  "com.sec.android.app.myfiles",
)

private val documentsUi = listOf("com.android.documentsui", "com.google.android.documentsui")

private fun Activity.tryLaunch(intent: Intent): Boolean = try {
  startActivity(intent)
  true
} catch (_: RuntimeException) {
  false
}

@Suppress("DEPRECATION")
private fun Context.systemHandlers(intent: Intent): List<Intent> {
  val flags = PackageManager.MATCH_DEFAULT_ONLY or
    PackageManager.MATCH_SYSTEM_ONLY or PackageManager.GET_RESOLVED_FILTER
  return try {
    packageManager.queryIntentActivities(intent, flags).mapNotNull { target ->
      val info = target.activityInfo
      if (!info.exported || (info.applicationInfo.flags and ApplicationInfo.FLAG_SYSTEM) == 0) return@mapNotNull null
      // Wildcard viewers can accept a directory and show an empty document.
      if (intent.type != null && target.filter?.typesIterator()?.asSequence()?.contains(intent.type) != true) {
        return@mapNotNull null
      }
      Intent(intent).setClassName(info.packageName, info.name)
    }
  } catch (_: RuntimeException) {
    emptyList()
  }
}

private const val VIVO_FILE_MANAGER = "com.android.filemanager"

@Suppress("DEPRECATION")
private fun Context.vivoFileManagerVersion(): Long? = if (!isVivo(Build.MANUFACTURER)) null else runCatching {
  val info = packageManager.getPackageInfo(VIVO_FILE_MANAGER, 0)
  if (Build.VERSION.SDK_INT >= 28) info.longVersionCode else info.versionCode.toLong()
}.getOrNull()

/** Proven on a phone exactly as written: given a file's path instead, it shows the storage root. */
@Suppress("DEPRECATION")
private fun Context.vivoFolderIntent(folder: Uri): Intent? {
  val path = vivoFolderPath(vivoFileManagerVersion(), folder.authority, DocumentsContract.getDocumentId(folder),
    Environment.getExternalStorageDirectory().absolutePath) ?: return null
  return Intent("com.android.filemanager.FILE_OPEN").setPackage(VIVO_FILE_MANAGER)
    .putExtra("FilePathToBeOpenAfterScan", path)
    .putExtra("com.iqoo.secure", true)
    .setFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TASK)
    .takeIf { systemHandlers(it).isNotEmpty() }
}

/** Intents that name the folder itself. `readable`: a file manager can be handed, or already has, access to it. */
private fun Context.folderIntents(route: FolderRoute, folder: Uri, readable: (String) -> Boolean): List<Intent> {
  if (route == FolderRoute.VIVO_FOLDER) return listOfNotNull(vivoFolderIntent(folder))
  val view = Intent(Intent.ACTION_VIEW).setDataAndType(folder, DocumentsContract.Document.MIME_TYPE_DIR)
  return systemHandlers(view).filter {
    val pkg = it.component?.packageName.orEmpty()
    if (route == FolderRoute.DIRECTORY) pkg in fileManagers && readable(pkg) else pkg in documentsUi
  }
}

/** False only when nothing on this phone takes a folder, whichever folder it is. */
internal fun canOpenFolders(context: Context): Boolean {
  val folder = DocumentsContract.buildDocumentUri(STORAGE, "primary:Download")
  return folderRoutes(Build.MANUFACTURER).any { route -> context.folderIntents(route, folder) { true }.isNotEmpty() }
}

private fun Activity.launchFolder(folder: Folder): List<FolderAttempt> =
  openDownloadLocation(folderRoutes(Build.MANUFACTURER)) { route ->
    val intents = when (route) {
      FolderRoute.VIVO_FOLDER -> folderIntents(route, folder.uri) { true }
      FolderRoute.DIRECTORY -> folderIntents(route, folder.uri) { pkg ->
        // MediaStore ownership gives us no grant to forward for an external-storage document.
        folder.grant || packageManager.checkPermission(
          "android.permission.MANAGE_DOCUMENTS", pkg) == PackageManager.PERMISSION_GRANTED
      }.onEach { if (folder.grant) it.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION) }
      FolderRoute.DOCUMENTS_UI -> {
        // DocumentsUI needs a full path from the provider root, not a tree-relative stack.
        val document = DocumentsContract.buildDocumentUri(folder.uri.authority!!, DocumentsContract.getDocumentId(folder.uri))
        // It keeps one task per folder and would otherwise return to wherever that task was left.
        folderIntents(route, document) { true }
          .onEach { it.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TASK) }
      }
    }
    when {
      intents.isEmpty() -> FolderLaunch.NONE
      intents.any { tryLaunch(it) } -> FolderLaunch.STARTED
      else -> FolderLaunch.FAILED
    }
  }

private fun Context.fileManagerHome(): List<Intent> = fileManagers.flatMap { pkg ->
  runCatching { packageManager.getLaunchIntentForPackage(pkg) }.getOrNull()?.let { systemHandlers(it) }.orEmpty()
}

/** The file manager's own first page: it is told nothing about the file. */
internal fun openFileManager(activity: Activity): Boolean = activity.fileManagerHome().any { activity.tryLaunch(it) }

private const val FOLDER_LOG = "apimes-folder-opens"
private fun Context.folderLog() = getSharedPreferences(FOLDER_LOG, Context.MODE_PRIVATE)

internal fun folderOpenLog(context: Context): List<String> =
  context.folderLog().getString("log", null)?.split('\n').orEmpty()

private fun Context.recordFolderOpen(source: String, custom: Boolean, attempts: List<FolderAttempt>) {
  val app = applicationContext
  val at = System.currentTimeMillis()
  val manager = vivoFileManagerVersion()
  fun line(after: String) =
    folderLogLine(at, source, custom, Build.VERSION.SDK_INT, Build.MANUFACTURER, manager, attempts, after)
  fun save(edit: (List<String>) -> List<String>) = synchronized(FOLDER_LOG) {
    app.folderLog().edit().putString("log", edit(folderOpenLog(app)).joinToString("\n")).apply()
  }
  val first = line("unknown")
  save { (listOf(first) + it).filter(String::isNotEmpty).take(12) }
  // Android never says where the other app ended up; whether ours left the screen is all there is to see.
  Handler(Looper.getMainLooper()).postDelayed({
    val state = ActivityManager.RunningAppProcessInfo().also { ActivityManager.getMyMemoryState(it) }
    val left = state.importance > ActivityManager.RunningAppProcessInfo.IMPORTANCE_FOREGROUND
    save { lines -> lines.map { if (it == first) line(if (left) "left" else "stayed") else it } }
  }, 2500)
}

private fun Activity.hint(text: String) {
  runOnUiThread { android.widget.Toast.makeText(this, text, android.widget.Toast.LENGTH_LONG).show() }
}

private fun Activity.prepareFolder(file: Uri, tree: Uri?, labels: Map<String, String>, source: String): () -> Map<String, Any> {
  val folder = savedFolder(file, tree, labels)
  return {
    val attempts = launchFolder(folder)
    recordFolderOpen(source, folder.grant, attempts)
    mapOf(
      "opened" to attempts.any { it.result == FolderLaunch.STARTED },
      "location" to folder.label,
      "canSaveTo" to systemHandlers(Intent(Intent.ACTION_OPEN_DOCUMENT_TREE)).isNotEmpty(),
      "hasManager" to fileManagerHome().isNotEmpty()
    )
  }
}

/** Opens the folder a saved file is in. When nothing here can, `opened` is false and the app says where the file is. */
internal fun openSavedFolder(
  activity: Activity, file: Uri, tree: Uri?, labels: Map<String, String>, source: String
): Map<String, Any> = activity.prepareFolder(file, tree, labels, source).invoke()

// A notification's folder that did not open, waiting for the app to come up and show where the file is.
@Volatile private var unopened: Map<String, Any>? = null

internal fun takeUnopenedFolder(): Map<String, Any>? = unopened.also { unopened = null }

private fun Activity.showUnopened(file: Map<String, Any>) {
  unopened = file
  packageManager.getLaunchIntentForPackage(packageName)?.let {
    startActivity(it.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP))
  }
  host()?.currentReactContext?.emitDeviceEvent("ApimesUnopenedFolder", Arguments.createMap())
}

internal const val SHOW_SAVED_FOLDER = "expo.modules.apimesmobilewebshell.SHOW_SAVED_FOLDER"
internal const val OPEN_SAVED_FILE = "expo.modules.apimesmobilewebshell.OPEN_SAVED_FILE"

private fun Context.displayName(file: Uri): String = runCatching {
  contentResolver.query(file, arrayOf(MediaStore.MediaColumns.DISPLAY_NAME), null, null, null)?.use {
    if (it.moveToFirst()) it.getString(0) else null
  }
}.getOrNull().orEmpty()

/** What a finished download's notification opens: the saved file, or the folder it is in. */
class DownloadFolderActivity : Activity() {
  private val pending = PendingFolderLaunch()

  override fun onPostResume() {
    super.onPostResume()
    pending.resume()
  }

  override fun onPause() {
    pending.pause()
    super.onPause()
  }

  override fun onCreate(state: Bundle?) {
    super.onCreate(state)
    val file = intent.getStringExtra("savedUri")?.let { Uri.parse(it) }
    val labels = intent.getBundleExtra("folderLabels")
    // Notifications posted before 503 carry just the saved URI.
    val messages = mapOf("default" to "Download/APIMes", "selected" to "APIMes",
      "folderFailed" to "Unable to open folder", "openFailed" to "Unable to open file") +
      labels?.keySet()?.associateWith { labels.getString(it).orEmpty() }.orEmpty()
    val opensFile = intent.action == OPEN_SAVED_FILE
    val failed = messages.getValue(if (opensFile) "openFailed" else "folderFailed")
    val tree = intent.getStringExtra("folderUri")?.let { Uri.parse(it) }
      ?: file?.takeIf { labels == null && DocumentsContract.isTreeUri(it) }
    Thread {
      val status = file?.let { savedFileStatus(this, it) } ?: "unavailable"
      val launch: (() -> Any)? = if (file != null && status == "readable") runCatching {
        if (opensFile) {
          val mime = contentResolver.getType(file).orEmpty();
          { openSavedFile(this, file, intent.getStringExtra("savedName").orEmpty(), mime) }
        } else {
          val name = intent.getStringExtra("savedName")?.ifEmpty { null } ?: displayName(file)
          val mime = viewerMime(name, contentResolver.getType(file).orEmpty())
          val open = prepareFolder(file, tree, messages, "notification");
          {
            val result = open()
            if (result["opened"] != true) {
              showUnopened(result + mapOf("uri" to file.toString(), "name" to name, "mime" to mime))
            }
          }
        }
      }.getOrNull() else null
      runOnUiThread {
        if (isFinishing || isDestroyed) return@runOnUiThread
        pending.ready {
          try {
            if (launch != null) launch() else hint(messages[status] ?: failed)
          } catch (error: CodedException) {
            hint(messages["noApp"]?.takeIf { error.code == "native_open_no_app" } ?: failed)
          } catch (_: RuntimeException) {
            hint(failed)
          } finally {
            finish()
          }
        }
      }
    }.start()
  }
}
