package expo.modules.apimesmobilewebshell

import org.junit.Assert.assertEquals
import org.junit.Test

class DownloadFolderPolicyTest {
  @Test fun aNotificationResolvedBeforeResumeOrDuringPauseLaunchesOnceWhenResumed() {
    val pending = PendingFolderLaunch()
    var launches = 0
    pending.ready { launches++ }
    assertEquals(0, launches)
    pending.resume()
    pending.pause()
    pending.resume()
    assertEquals(1, launches)
    pending.pause()
    pending.ready { launches++ }
    assertEquals(1, launches)
    pending.resume()
    assertEquals(2, launches)
  }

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

class SavedCopyNameTest {
  @Test fun renamedCopiesMatchAndOtherFilesDoNot() {
    for (saved in listOf("报告.csv", "报告 (1).csv", "报告.csv.txt", "报告.csv (12).txt")) {
      assertEquals(saved, true, isSavedCopyName(saved, "报告.csv"))
    }
    assertEquals(true, isSavedCopyName("a (1) (2).pdf", "a (1).pdf"))
    assertEquals(true, isSavedCopyName("LICENSE (1)", "LICENSE"))
    for (saved in listOf("报告2.csv", "报告.csv2", "新报告.csv", "报告 (a).csv", "")) {
      assertEquals(saved, false, isSavedCopyName(saved, "报告.csv"))
    }
  }
}

class PrimaryDownloadPathTest {
  @Test fun onlyPrimaryDocumentsAndSingleFileNamesCanLocateADownload() {
    val root = "/storage/emulated/10"
    assertEquals("$root/Download/APIMes/图片.png", primaryDownloadPath(root, "primary:Download/APIMes", "图片.png"))
    assertEquals("$root/我的目录", primaryDownloadPath(root, "primary:我的目录", null))
    assertEquals(null, primaryDownloadPath(root, "0123:Download", null))
    assertEquals(null, primaryDownloadPath(root, "primary:Download/../private", null))
    assertEquals(null, primaryDownloadPath(root, "primary:Download", "../file"))
  }
}
