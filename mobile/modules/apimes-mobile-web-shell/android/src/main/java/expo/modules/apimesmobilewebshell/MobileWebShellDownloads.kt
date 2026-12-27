package expo.modules.apimesmobilewebshell

import android.app.Activity
import android.app.DownloadManager
import android.content.ContentUris
import android.content.ContentValues
import android.content.Context
import android.content.Intent
import android.content.pm.ApplicationInfo
import android.content.pm.PackageManager
import android.database.Cursor
import android.media.MediaScannerConnection
import android.net.Uri
import android.os.Build
import android.os.Environment
import android.provider.DocumentsContract
import android.provider.MediaStore
import android.util.Base64
import android.webkit.MimeTypeMap
import expo.modules.kotlin.exception.CodedException
import java.io.File
import java.io.FileInputStream
import java.io.InputStream
import java.io.OutputStream
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit

private fun InputStream.copyDownload(target: OutputStream, source: Uri) {
  val file = source.path?.takeIf { source.scheme == "file" }?.let { File(it) }
  val expected = file?.length()
  val bytes = ByteArray(256 * 1024)
  var written = 0L
  while (true) {
    if (file != null && !file.exists()) throw IllegalStateException("Download cancelled")
    val count = read(bytes)
    if (count < 0) break
    target.write(bytes, 0, count)
    written += count
  }
  if (expected != null && written != expected) throw IllegalStateException("Incomplete download")
}

private const val DOWNLOAD_SUBFOLDER = "APIMes"
private const val UNKNOWN_MIME = "application/octet-stream"

/** Copies a downloaded file into Download/APIMes and returns its content:// URI. Android 10+ writes through
 *  MediaStore with no permission; older versions need WRITE_EXTERNAL_STORAGE, which the caller asks for first. */
internal fun saveFileToDownloads(context: Context, source: Uri, name: String, mime: String): String {
  val type = mime.ifBlank { UNKNOWN_MIME }
  val resolver = context.contentResolver
  if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
    val pending = ContentValues().apply {
      put(MediaStore.MediaColumns.DISPLAY_NAME, name)
      put(MediaStore.MediaColumns.MIME_TYPE, type)
      put(MediaStore.MediaColumns.RELATIVE_PATH, "${Environment.DIRECTORY_DOWNLOADS}/$DOWNLOAD_SUBFOLDER")
      put(MediaStore.MediaColumns.IS_PENDING, 1)
    }
    val target = resolver.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, pending)
      ?: throw CodedException("native_verb_failed", "Downloads refused the file", null)
    try {
      val input = resolver.openInputStream(source) ?: throw IllegalStateException("the downloaded file is gone")
      input.use { from ->
        val output = resolver.openOutputStream(target) ?: throw IllegalStateException("the Downloads entry is not writable")
        output.use { from.copyDownload(it, source) }
      }
      check(resolver.update(target, ContentValues().apply { put(MediaStore.MediaColumns.IS_PENDING, 0) }, null, null) == 1)
    } catch (error: Exception) {
      resolver.delete(target, null, null)
      throw CodedException("native_verb_failed", "Could not save the file to Downloads", error)
    }
    return target.toString()
  }
  @Suppress("DEPRECATION")
  val folder = File(Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS), DOWNLOAD_SUBFOLDER)
  if (!folder.isDirectory && !folder.mkdirs()) {
    throw CodedException("native_verb_failed", "Could not create Download/$DOWNLOAD_SUBFOLDER", null)
  }
  val target = uniqueFile(folder, name)
  try {
    val input = resolver.openInputStream(source) ?: throw IllegalStateException("the downloaded file is gone")
    input.use { from -> target.outputStream().use { from.copyDownload(it, source) } }
  } catch (error: Exception) {
    target.delete()
    throw CodedException("native_verb_failed", "Could not save the file to Downloads", error)
  }
  // The scan registers the file with MediaStore and hands back a content:// URI a viewer can be granted.
  val scanned = CountDownLatch(1)
  var mediaUri: Uri? = null
  MediaScannerConnection.scanFile(context, arrayOf(target.absolutePath), arrayOf(type)) { _, uri ->
    mediaUri = uri
    scanned.countDown()
  }
  scanned.await(10, TimeUnit.SECONDS)
  return (mediaUri ?: Uri.fromFile(target)).toString()
}

// "report.csv", then "report (1).csv", as the Q+ MediaStore names a repeat.
private fun uniqueFile(folder: File, name: String): File {
  val dot = name.lastIndexOf('.').takeIf { it > 0 } ?: name.length
  val stem = name.substring(0, dot)
  val extension = name.substring(dot)
  var candidate = File(folder, name)
  var index = 1
  while (candidate.exists()) {
    candidate = File(folder, "$stem ($index)$extension")
    index++
  }
  return candidate
}

/** The type a viewer matches on: the saved type, or the extension's when that says nothing. */
internal fun viewerMime(name: String, mime: String): String {
  if (mime.isNotBlank() && mime != UNKNOWN_MIME) return mime
  val extension = name.substringAfterLast('.', "").lowercase()
  return MimeTypeMap.getSingleton().getMimeTypeFromExtension(extension) ?: UNKNOWN_MIME
}

/** The system "Open with" chooser for a saved file; refuses with native_open_no_app when nothing installed opens its type. */
internal fun openSavedFile(activity: Activity, uri: Uri, name: String, mime: String) {
  val view = Intent(Intent.ACTION_VIEW).apply {
    setDataAndType(uri, viewerMime(name, mime))
    addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
  }
  if (view.resolveActivity(activity.packageManager) == null) {
    throw CodedException("native_open_no_app", "No installed app opens ${view.type}", null)
  }
  activity.startActivity(Intent.createChooser(view, null))
}

/** `size` is what was saved, or negative for a record that predates sizes; a shorter file no longer has it all. */
internal fun savedFileStatus(context: Context, file: Uri, size: Long = -1): String {
  val resolver = context.contentResolver
  return try {
    resolver.openFileDescriptor(file, "r")?.use {
      if (it.statSize in 0 until size) "missing" else "readable"
    } ?: "unavailable"
  } catch (_: java.io.FileNotFoundException) {
    // Some providers also report FileNotFoundException when storage is temporarily inaccessible.
    try {
      when {
        file.scheme == "file" -> if (File(requireNotNull(file.path)).exists()) "unavailable" else "missing"
        resolver.query(file, null, null, null, null)?.use { it.moveToFirst() } == false -> "missing"
        else -> "unavailable"
      }
    } catch (_: java.io.FileNotFoundException) {
      "missing"
    } catch (_: SecurityException) {
      "denied"
    } catch (_: Exception) {
      "unavailable"
    }
  } catch (_: SecurityException) {
    "denied"
  } catch (_: Exception) {
    "unavailable"
  }
}

private fun Cursor.savedCopies(name: String, uri: (Cursor) -> Uri): List<Map<String, Any>> {
  val found = mutableListOf<Map<String, Any>>()
  while (moveToNext() && found.size < 8) {
    if (!isSavedCopyName(getString(1).orEmpty(), name) || isNull(2)) continue
    found += mapOf("uri" to uri(this).toString(), "size" to getLong(2).toDouble(), "mime" to (getString(3) ?: UNKNOWN_MIME))
  }
  return found
}

/** Copies this app saved under `name`, newest first: in the folder the user picked, else in Downloads.
 *  Android 10+ lists only what this installation wrote, so nothing comes back after a reinstall. */
internal fun findSavedCopies(context: Context, name: String, tree: Uri?): List<Map<String, Any>> {
  val resolver = context.contentResolver
  val picked = tree?.let {
    runCatching {
      val children = DocumentsContract.buildChildDocumentsUriUsingTree(it, DocumentsContract.getTreeDocumentId(it))
      val columns = arrayOf(DocumentsContract.Document.COLUMN_DOCUMENT_ID, DocumentsContract.Document.COLUMN_DISPLAY_NAME,
        DocumentsContract.Document.COLUMN_SIZE, DocumentsContract.Document.COLUMN_MIME_TYPE)
      resolver.query(children, columns, null, null, null)?.use { rows ->
        rows.savedCopies(name) { row -> DocumentsContract.buildDocumentUriUsingTree(it, row.getString(0)) }
      }
    }.getOrNull()
  }.orEmpty().map { it + ("folderUri" to tree.toString()) }
  if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) return picked
  val columns = arrayOf(MediaStore.MediaColumns._ID, MediaStore.MediaColumns.DISPLAY_NAME,
    MediaStore.MediaColumns.SIZE, MediaStore.MediaColumns.MIME_TYPE)
  val downloads = MediaStore.Downloads.EXTERNAL_CONTENT_URI
  return picked + resolver.query(downloads, columns, "${MediaStore.MediaColumns.OWNER_PACKAGE_NAME} = ?",
    arrayOf(context.packageName), "${MediaStore.MediaColumns.DATE_ADDED} DESC")?.use { rows ->
    rows.savedCopies(name) { ContentUris.withAppendedId(downloads, it.getLong(0)) }
  }.orEmpty()
}

/** Whether the file holds exactly these bytes at `offset`. */
internal fun savedFileHasBytes(context: Context, file: Uri, offset: Long, base64: String): Boolean {
  val expected = Base64.decode(base64, Base64.DEFAULT)
  return context.contentResolver.openFileDescriptor(file, "r")?.use { descriptor ->
    FileInputStream(descriptor.fileDescriptor).use { input ->
      input.channel.position(offset)
      val actual = ByteArray(expected.size)
      var read = 0
      while (read < actual.size) {
        val count = input.read(actual, read, actual.size - read)
        if (count < 0) return false
        read += count
      }
      actual.contentEquals(expected)
    }
  } ?: false
}

private const val STORAGE = "com.android.externalstorage.documents"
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

private fun Activity.tryLaunch(intent: Intent): Boolean = try {
  startActivity(intent)
  true
} catch (_: RuntimeException) {
  false
}

@Suppress("DEPRECATION")
private fun Activity.systemHandlers(intent: Intent): List<Intent> {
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

private fun Activity.launchFolder(folder: Folder): Boolean {
  val view = Intent(Intent.ACTION_VIEW).apply {
    setDataAndType(folder.uri, DocumentsContract.Document.MIME_TYPE_DIR)
    if (folder.grant) addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
  }
  val (documents, managers) = systemHandlers(view).partition {
    it.component?.packageName in listOf("com.android.documentsui", "com.google.android.documentsui")
  }
  return openDownloadLocation { route ->
    when (route) {
      FolderRoute.DIRECTORY -> managers.any { intent ->
        val pkg = intent.component?.packageName ?: return@any false
        // MediaStore ownership gives us no grant to forward for an external-storage document.
        pkg in fileManagers && (folder.grant || packageManager.checkPermission(
          "android.permission.MANAGE_DOCUMENTS", pkg
        ) == PackageManager.PERMISSION_GRANTED) && tryLaunch(intent)
      }
      FolderRoute.DOCUMENTS_UI -> documents.any {
        // DocumentsUI needs a full path from the provider root, not a tree-relative stack.
        val document = DocumentsContract.buildDocumentUri(folder.uri.authority!!, DocumentsContract.getDocumentId(folder.uri))
        tryLaunch(Intent(Intent.ACTION_VIEW).setComponent(it.component)
          .setDataAndType(document, DocumentsContract.Document.MIME_TYPE_DIR))
      }
      FolderRoute.MANAGER_HOME -> fileManagers.any { pkg ->
        val home = runCatching { packageManager.getLaunchIntentForPackage(pkg) }.getOrNull()
        home != null && systemHandlers(home).any { tryLaunch(it) }
      }
      FolderRoute.DOWNLOADS -> systemHandlers(Intent(DownloadManager.ACTION_VIEW_DOWNLOADS)).any { tryLaunch(it) }
    }
  }
}

private fun Activity.hint(text: String) {
  runOnUiThread { android.widget.Toast.makeText(this, text, android.widget.Toast.LENGTH_LONG).show() }
}

@Suppress("DEPRECATION")
private fun Activity.vivoFolderIntent(folder: Folder, file: Uri): Intent? {
  if (!Build.MANUFACTURER.equals("vivo", true) || folder.uri.authority != STORAGE) return null
  val name = contentResolver.query(file, arrayOf(MediaStore.MediaColumns.DISPLAY_NAME), null, null, null)?.use {
    if (it.moveToFirst()) it.getString(0) else null
  }
  val path = primaryDownloadPath(Environment.getExternalStorageDirectory().absolutePath,
    DocumentsContract.getDocumentId(folder.uri), name) ?: return null
  return Intent("com.android.filemanager.FILE_OPEN").apply {
    setPackage("com.android.filemanager")
    putExtra("FilePathToBeOpenAfterScan", path)
    putExtra("OpenParentAndLocationDestFile", name != null)
  }
}

private fun Activity.prepareFolder(file: Uri, tree: Uri?, labels: Map<String, String>): () -> Boolean {
  val folder = savedFolder(file, tree, labels)
  val vivo = runCatching { vivoFolderIntent(folder, file) }.getOrNull()
  return {
    val direct = (vivo != null && systemHandlers(vivo).any { tryLaunch(it) }) || launchFolder(folder)
    if (!direct) {
      val location = labels.getValue("location").replace("%s", folder.label)
      hint(listOfNotNull(labels["folderFailed"], location).joinToString("\n"))
    }
    direct
  }
}

internal fun openSavedFolder(activity: Activity, file: Uri, tree: Uri?, labels: Map<String, String>): Boolean =
  activity.prepareFolder(file, tree, labels).invoke()

internal const val SHOW_SAVED_FOLDER = "expo.modules.apimesmobilewebshell.SHOW_SAVED_FOLDER"
internal const val OPEN_SAVED_FILE = "expo.modules.apimesmobilewebshell.OPEN_SAVED_FILE"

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

  override fun onCreate(state: android.os.Bundle?) {
    super.onCreate(state)
    val file = intent.getStringExtra("savedUri")?.let { Uri.parse(it) }
    val labels = intent.getBundleExtra("folderLabels")
    // Notifications posted before 503 carry just the saved URI.
    val messages = mapOf("default" to "Download/APIMes", "location" to "%s", "selected" to "APIMes",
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
        } else prepareFolder(file, tree, messages)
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
