package expo.modules.apimesmobilewebshell

import org.junit.Assert.assertEquals
import org.junit.Test

class DownloadFolderPolicyTest {
  @Test fun directoryRoutesPrecedeHomesAndOnlyDirectSuccessSuppressesTheHint() {
    val order = listOf(FolderRoute.DIRECTORY, FolderRoute.DOCUMENTS_UI, FolderRoute.MANAGER_HOME, FolderRoute.DOWNLOADS)
    for (success in order + null) {
      val attempts = mutableListOf<FolderRoute>()
      val direct = openDownloadLocation { attempts.add(it); it == success }
      assertEquals(if (success == null) order else order.take(order.indexOf(success) + 1), attempts)
      assertEquals(success == FolderRoute.DIRECTORY || success == FolderRoute.DOCUMENTS_UI, direct)
    }
  }

  @Test fun mediaStoreMovesFollowTheCurrentParentAndMissingMetadataUsesTheSavedFolder() {
    assertEquals("Download/测试目录", downloadRelativePath("Download/测试目录/"))
    assertEquals("Download/APIMes", downloadRelativePath(null))
    assertEquals("Download/APIMes", downloadRelativePath("../other/"))
  }
}
