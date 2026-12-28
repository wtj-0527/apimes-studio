package expo.modules.apimesmobilewebshell

import android.app.Activity
import android.content.ContentUris
import android.content.ContentValues
import android.content.Context
import android.content.Intent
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
  startViewer(activity, view, "native_open_no_app")
}

/** Every open goes through the "Open with" chooser: launching the default app directly can be refused by the phone. */
internal fun startViewer(activity: Activity, view: Intent, noAppCode: String) {
  if (view.resolveActivity(activity.packageManager) == null) {
    throw CodedException(noAppCode, "No installed app opens ${view.type}", null)
  }
  try {
    activity.startActivity(Intent.createChooser(view, null))
  } catch (error: RuntimeException) {
    // launchFailureType reads the class name back; the platform's own text can name files and apps, so it stays out.
    throw CodedException("native_viewer_failed", "Viewer launch failed (${error.javaClass.simpleName})", error)
  }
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

/** Copies a saved file into a document the user picked. */
internal fun copySavedFile(context: Context, from: Uri, to: Uri) {
  val resolver = context.contentResolver
  val input = resolver.openInputStream(from) ?: throw IllegalStateException("the saved file is gone")
  input.use { source ->
    val output = resolver.openOutputStream(to) ?: throw IllegalStateException("the copy is not writable")
    output.use { source.copyDownload(it, from) }
  }
}
