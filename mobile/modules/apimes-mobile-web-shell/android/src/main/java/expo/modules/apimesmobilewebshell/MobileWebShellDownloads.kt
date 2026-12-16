package expo.modules.apimesmobilewebshell

import android.app.Activity
import android.content.ContentValues
import android.content.Context
import android.content.Intent
import android.media.MediaScannerConnection
import android.net.Uri
import android.os.Build
import android.os.Environment
import android.provider.MediaStore
import android.webkit.MimeTypeMap
import expo.modules.kotlin.exception.CodedException
import java.io.File
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit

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
        output.use { from.copyTo(it) }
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
    input.use { from -> target.outputStream().use { from.copyTo(it) } }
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
