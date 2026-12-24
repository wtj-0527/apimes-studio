package expo.modules.apimesmobilewebshell

import android.app.Activity
import android.app.DownloadManager
import android.content.ContentValues
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.media.MediaScannerConnection
import android.net.Uri
import android.os.Build
import android.os.Environment
import android.provider.DocumentsContract
import android.provider.MediaStore
import android.webkit.MimeTypeMap
import expo.modules.kotlin.exception.CodedException
import java.io.File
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
      resolver.update(target, ContentValues().apply { put(MediaStore.MediaColumns.IS_PENDING, 0) }, null, null)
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

private fun savedFolder(context: Context, file: Uri, tree: Uri?): Uri? {
  val resolver = context.contentResolver
  resolver.openFileDescriptor(file, "r")?.use { } ?: return null
  if (tree != null) {
    val parent = DocumentsContract.getTreeDocumentId(tree)
    val id = DocumentsContract.getDocumentId(file)
    val children = DocumentsContract.buildChildDocumentsUriUsingTree(tree, parent)
    val found = resolver.query(children, arrayOf(DocumentsContract.Document.COLUMN_DOCUMENT_ID), null, null, null)?.use {
      while (it.moveToNext()) if (it.getString(0) == id) return@use true
      false
    }
    if (found != true || file.authority != tree.authority) return null
    return DocumentsContract.buildDocumentUriUsingTree(tree, parent)
  }
  val path = "${Environment.DIRECTORY_DOWNLOADS}/$DOWNLOAD_SUBFOLDER"
  if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
    val actual = resolver.query(file, arrayOf(MediaStore.MediaColumns.RELATIVE_PATH), null, null, null)?.use {
      if (it.moveToFirst()) it.getString(0) else null
    }
    if (actual?.trimEnd('/') != path) return null
  }
  return DocumentsContract.buildDocumentUri("com.android.externalstorage.documents", "primary:$path")
}

// A wildcard viewer may accept a directory intent and then display an empty document.
@Suppress("DEPRECATION")
private fun launchSystemFiles(activity: Activity, intent: Intent): Boolean {
  val flags = PackageManager.MATCH_DEFAULT_ONLY or
    PackageManager.MATCH_SYSTEM_ONLY or PackageManager.GET_RESOLVED_FILTER
  val targets = try {
    activity.packageManager.queryIntentActivities(intent, flags)
  } catch (_: RuntimeException) {
    return false
  }
  for (target in targets) {
    if (!target.activityInfo.exported) continue
    if (intent.type != null &&
      target.filter?.typesIterator()?.asSequence()?.contains(intent.type) != true
    ) continue
    try {
      activity.startActivity(Intent(intent).setClassName(target.activityInfo.packageName, target.activityInfo.name))
      return true
    } catch (_: RuntimeException) {
      // Some system file managers advertise a private activity.
    }
  }
  return false
}

internal fun openSavedFolder(activity: Activity, file: Uri, tree: Uri?): Boolean {
  val folder = try {
    savedFolder(activity, file, tree)
  } catch (_: Exception) {
    null
  } ?: throw CodedException("native_file_not_saved", "Saved file is no longer available", null)
  val view = Intent(Intent.ACTION_VIEW).apply {
    setDataAndType(folder, DocumentsContract.Document.MIME_TYPE_DIR)
    if (tree != null) addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
  }
  return launchSystemFiles(activity, view) ||
    launchSystemFiles(activity, Intent(DownloadManager.ACTION_VIEW_DOWNLOADS))
}
