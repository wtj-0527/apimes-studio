package expo.modules.apimesmobilewebshell

/** Ways to open one particular folder. A file manager's first page is not one: it shows the storage root. */
internal enum class FolderRoute { VIVO_FOLDER, DIRECTORY, DOCUMENTS_UI }

/** STARTED: another app took the folder, which is all Android reports. NONE: no app here takes it. */
internal enum class FolderLaunch { STARTED, FAILED, NONE }

internal data class FolderAttempt(val route: FolderRoute, val result: FolderLaunch)

internal fun isVivo(manufacturer: String) = manufacturer.lowercase() in listOf("vivo", "iqoo")

internal fun folderRoutes(manufacturer: String): List<FolderRoute> =
  if (isVivo(manufacturer)) listOf(FolderRoute.VIVO_FOLDER, FolderRoute.DOCUMENTS_UI)
  else listOf(FolderRoute.DIRECTORY, FolderRoute.DOCUMENTS_UI)

/**
 * The versionCode of com.android.filemanager seen opening the folder on a real phone; null keeps the route off.
 * An untested version may show the storage root instead, and Android would not tell us.
 */
internal val VIVO_FOLDER_TESTED_VERSION: Long? = null

internal const val STORAGE = "com.android.externalstorage.documents"

/** The real path to hand vivo's file manager, or null when it is too old or the folder is not in the phone's main storage. */
internal fun vivoFolderPath(
  version: Long?, authority: String?, documentId: String, root: String, tested: Long? = VIVO_FOLDER_TESTED_VERSION
): String? {
  if (version == null || tested == null || version < tested) return null
  if (authority != STORAGE || !documentId.startsWith("primary:")) return null
  val path = documentId.removePrefix("primary:").trimEnd('/')
  return if (path.split('/').any { it.isEmpty() || it == "." || it == ".." }) null else "$root/$path"
}

internal fun openDownloadLocation(
  routes: List<FolderRoute>, launch: (FolderRoute) -> FolderLaunch
): List<FolderAttempt> {
  val attempts = mutableListOf<FolderAttempt>()
  for (route in routes) {
    attempts += FolderAttempt(route, launch(route))
    if (attempts.last().result == FolderLaunch.STARTED) break
  }
  return attempts
}

/** One tap for the diagnostics report: never a file name, path or URI. */
internal fun folderLogLine(
  at: Long, source: String, custom: Boolean, sdk: Int, manufacturer: String, managerVersion: Long?,
  attempts: List<FolderAttempt>, after: String
): String {
  val maker = manufacturer.lowercase().filter { it in 'a'..'z' || it in '0'..'9' }.take(20).ifEmpty { "unknown" }
  val manager = managerVersion?.let { " fm$it" }.orEmpty()
  val tried = attempts.joinToString(",") { "${it.route.name.lowercase()}:${it.result.name.lowercase()}" }
  return "$at $source ${if (custom) "custom" else "default"} sdk$sdk $maker$manager $tried $after"
}

internal fun downloadRelativePath(path: String?): String =
  path?.trimEnd('/')?.takeIf { value ->
    value.split('/').none { it.isEmpty() || it == "." || it == ".." }
  } ?: "Download/APIMes"

/** Whether a saved copy's name is `name` as MediaStore may have changed it: "a (1).csv" for a repeat, "a.log.txt" for its type. */
internal fun isSavedCopyName(saved: String, name: String): Boolean {
  if (saved == name) return true
  val base = saved.replace(Regex(""" \(\d+\)(?=(\.[^.]*)?$)"""), "")
  return base == name || base.startsWith("$name.")
}

internal class PendingFolderLaunch {
  private var resumed = false
  private var pending: (() -> Unit)? = null

  fun resume() {
    resumed = true
    val launch = pending
    pending = null
    launch?.invoke()
  }

  fun pause() { resumed = false }

  fun ready(launch: () -> Unit) {
    if (resumed) launch() else pending = launch
  }
}
