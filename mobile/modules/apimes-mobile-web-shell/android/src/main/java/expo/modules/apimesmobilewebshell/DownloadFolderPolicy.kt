package expo.modules.apimesmobilewebshell

internal enum class FolderRoute { DIRECTORY, DOCUMENTS_UI, MANAGER_HOME, DOWNLOADS }

internal fun openDownloadLocation(launch: (FolderRoute) -> Boolean): Boolean {
  if (launch(FolderRoute.DIRECTORY) || launch(FolderRoute.DOCUMENTS_UI)) return true
  if (!launch(FolderRoute.MANAGER_HOME)) launch(FolderRoute.DOWNLOADS)
  return false
}

internal fun downloadRelativePath(path: String?): String =
  path?.trimEnd('/')?.takeIf { value ->
    value.split('/').none { it.isEmpty() || it == "." || it == ".." }
  } ?: "Download/APIMes"

internal fun primaryDownloadPath(root: String, documentId: String, name: String?): String? {
  if (!documentId.startsWith("primary:")) return null
  val parts = documentId.removePrefix("primary:").split('/') + listOfNotNull(name)
  if (parts.any { it.isBlank() || it == "." || it == ".." || '/' in it || '\u0000' in it }) return null
  return root.trimEnd('/') + "/" + parts.joinToString("/")
}
