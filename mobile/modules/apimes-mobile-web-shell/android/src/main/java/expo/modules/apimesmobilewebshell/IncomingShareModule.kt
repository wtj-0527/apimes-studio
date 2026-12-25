package expo.modules.apimesmobilewebshell

import android.app.Activity
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Bundle
import android.provider.OpenableColumns
import android.util.AtomicFile
import android.util.Base64
import android.webkit.MimeTypeMap
import android.widget.ProgressBar
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.io.File
import java.io.RandomAccessFile
import java.util.UUID
import java.util.concurrent.Executors
import org.json.JSONArray
import org.json.JSONObject

private val incomingWorker = Executors.newSingleThreadExecutor()
private fun Context.inbox() = File(noBackupFilesDir, "incoming").apply { mkdirs() }
private fun save(file: File, value: String) {
  val writer = AtomicFile(file)
  val stream = writer.startWrite()
  try {
    stream.write(value.toByteArray())
    writer.finishWrite(stream)
  } catch (e: Exception) {
    writer.failWrite(stream)
    throw e
  }
}

class IncomingShareModule : Module() {
  private val root get() = requireNotNull(appContext.reactContext).inbox()
  override fun definition() = ModuleDefinition {
    Name("IncomingShare")
    AsyncFunction("list") {
      root.listFiles()?.filter { it.isDirectory }?.mapNotNull {
        if (!File(it, "batch.json").exists() && System.currentTimeMillis() - it.lastModified() > 604800000L) {
          it.deleteRecursively()
          null
        } else it.name
      } ?: emptyList<String>()
    }
    AsyncFunction("discard") { id: String, key: String -> File(root, "$id/$key").delete() }
    AsyncFunction("read") { id: String ->
      val file = File(root, if (id == "index") "index.json" else "$id/batch.json")
      if (file.exists()) AtomicFile(file).readFully().toString(Charsets.UTF_8) else null
    }
    AsyncFunction("write") { id: String, value: String ->
      save(File(root, if (id == "index") "index.json" else "$id/batch.json"), value)
    }
    AsyncFunction("remove") { id: String -> File(root, id).deleteRecursively() }
    AsyncFunction("adopt") { id: String, key: String, source: String, expected: Int ->
      val dir = File(root, id).apply { mkdirs() }
      val file = File(dir, key)
      val uri = Uri.parse(source)
      require(uri.scheme == "content")
      check(dir.usableSpace >= expected + 65536L)
      try {
        requireNotNull(appContext.reactContext?.contentResolver?.openInputStream(uri)).use { input ->
          file.outputStream().use { output ->
            val buffer = ByteArray(65536)
            var written = 0L
            while (true) {
              val n = input.read(buffer)
              if (n < 0) break
              written += n
              check(written <= expected)
              output.write(buffer, 0, n)
            }
            check(written == expected.toLong())
          }
        }
      } catch (error: Exception) {
        file.delete()
        throw error
      }
    }
    AsyncFunction("uri") { id: String, key: String -> Uri.fromFile(File(root, "$id/$key")).toString() }
    AsyncFunction("chunk") { id: String, key: String, offset: Int, size: Int ->
      RandomAccessFile(File(root, "$id/$key"), "r").use {
        val bytes = ByteArray(size)
        it.seek(offset.toLong())
        it.readFully(bytes)
        Base64.encodeToString(bytes, Base64.NO_WRAP)
      }
    }
  }
}

class ReceiveShareActivity : Activity() {
  override fun onCreate(state: Bundle?) {
    super.onCreate(state)
    if (intent.action !in listOf(Intent.ACTION_SEND, Intent.ACTION_SEND_MULTIPLE)) {
      finish()
      return
    }
    if (state != null) {
      finish()
      return
    }
    setContentView(ProgressBar(this))
    val source = intent
    incomingWorker.execute {
      runCatching { stage(source) }
      runOnUiThread {
        packageManager.getLaunchIntentForPackage(packageName)?.let {
          it.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP)
          startActivity(it)
        }
        finish()
      }
    }
  }

  @Suppress("DEPRECATION")
  private fun stage(source: Intent) {
    val id = UUID.randomUUID().toString()
    val dir = File(inbox(), id)
    check(dir.mkdir())
    val limits = assets.open("chat-upload-limits.json").bufferedReader().use { JSONObject(it.readText()) }
    var remaining = limits.getLong("batchBytes")
    val items = JSONArray()
    val uris = linkedSetOf<Uri>()
    val texts = linkedSetOf<String>()
    source.getCharSequenceExtra(Intent.EXTRA_TEXT)?.toString()?.let { texts.add(it) }
    if (source.action == Intent.ACTION_SEND_MULTIPLE) {
      source.getParcelableArrayListExtra<Uri>(Intent.EXTRA_STREAM)?.let { uris.addAll(it) }
    } else source.getParcelableExtra<Uri>(Intent.EXTRA_STREAM)?.let { uris.add(it) }
    source.clipData?.let { clip ->
      repeat(clip.itemCount) { n ->
        val entry = clip.getItemAt(n)
        entry.uri?.let { uris.add(it) } ?: entry.text?.toString()?.let { texts.add(it) }
      }
    }
    for (text in texts.filter { it.isNotBlank() }) {
      items.put(JSONObject().put("text", text))
    }
    for (uri in uris) {
      val item = JSONObject().put("name", "File")
      try {
        require(uri.scheme == "content" && uri.authority != null)
        require(packageManager.resolveContentProvider(uri.authority!!, 0)?.applicationInfo?.uid != applicationInfo.uid)
        require(checkUriPermission(uri, android.os.Binder.getCallingPid(), applicationInfo.uid,
          Intent.FLAG_GRANT_READ_URI_PERMISSION) == android.content.pm.PackageManager.PERMISSION_GRANTED)
        val mime = contentResolver.getType(uri) ?: "application/octet-stream"
        val fallback = "File." + (MimeTypeMap.getSingleton().getExtensionFromMimeType(mime) ?: "bin")
        var expected = 0L
        val displayName = contentResolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE), null, null, null)?.use {
          if (!it.moveToFirst()) null else {
            if (it.columnCount > 1 && !it.isNull(1)) expected = it.getLong(1)
            it.getString(0)
          }
        } ?: fallback
        val name = displayName.substringAfterLast('/').substringAfterLast('\\')
        item.put("name", name.take(255)).put("mime", mime)
        val image = mime.startsWith("image/") || name.substringAfterLast('.').lowercase() in setOf("jpg","jpeg","png","webp","gif","heic","heif","bmp","tif","tiff")
        val limit = limits.getLong(if (image) "imageBytes" else "fileBytes")
        if (items.length() >= limits.getInt("items")) {
          item.put("error", "count")
        } else if (name.isBlank() || name == "." || name == ".." || name.contains('\u0000')) {
          item.put("error", "type")
        } else if (expected > limit) {
          item.put("error", if (image) "images" else "size")
        } else if (expected > remaining) {
          item.put("error", "total")
        } else if (dir.usableSpace < expected + 65536) {
          item.put("error", "space")
        } else if (mime == "vnd.android.document/directory") {
          item.put("error", "type")
        } else {
          val key = UUID.randomUUID().toString()
          val file = File(dir, key)
          contentResolver.openInputStream(uri)!!.use { input ->
            file.outputStream().use { output ->
              val buffer = ByteArray(65536)
              while (true) {
                val n = input.read(buffer)
                if (n < 0) break
                if (file.length() + n > minOf(remaining,limit) || dir.usableSpace < n + 65536) {
                  item.put("error", when {
                    dir.usableSpace < n + 65536 -> "space"
                    file.length()+n > limit -> if (image) "images" else "size"
                    else -> "total"
                  })
                  break
                }
                output.write(buffer, 0, n)
              }
            }
          }
          if (expected > 0 && file.length() != expected && !item.has("error")) item.put("error", "read")
          if (!item.has("error")) remaining -= file.length()
          if (item.has("error")) file.delete()
          else item.put("key", key).put("size", file.length())
        }
      } catch (_: Exception) {
        item.put("error", "read")
      }
      items.put(item)
    }
    val kept = (0 until items.length()).map { items.getJSONObject(it).optString("key") }.toSet()
    dir.listFiles()?.filter { it.name !in kept }?.forEach { it.delete() }
    if (items.length() == 0) items.put(JSONObject().put("error", "read"))
    save(File(dir, "batch.json"), JSONObject().put("id", id).put("created", System.currentTimeMillis())
      .put("presentation", "new").put("items", items).toString())
  }
}
