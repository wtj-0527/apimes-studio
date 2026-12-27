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

  @Test fun aFolderOpensOnlyInAnAppThatWasGivenIt() {
    // vivo's file manager accepts the request, then shows the storage root.
    for (maker in listOf("vivo", "VIVO")) assertEquals(listOf(FolderRoute.DOCUMENTS_UI), folderRoutes(maker))
    assertEquals(listOf(FolderRoute.DIRECTORY, FolderRoute.DOCUMENTS_UI), folderRoutes("samsung"))

    val absent = openDownloadLocation(folderRoutes("vivo")) { FolderLaunch.NONE }
    assertEquals(listOf(FolderAttempt(FolderRoute.DOCUMENTS_UI, FolderLaunch.NONE)), absent)

    val second = openDownloadLocation(folderRoutes("xiaomi")) {
      if (it == FolderRoute.DIRECTORY) FolderLaunch.FAILED else FolderLaunch.STARTED
    }
    assertEquals(listOf(FolderLaunch.FAILED, FolderLaunch.STARTED), second.map { it.result })

    val first = openDownloadLocation(folderRoutes("xiaomi")) { FolderLaunch.STARTED }
    assertEquals(listOf(FolderAttempt(FolderRoute.DIRECTORY, FolderLaunch.STARTED)), first)
  }

  @Test fun aLoggedTapKeepsTheFormatTheReportAccepts() {
    val attempts = listOf(
      FolderAttempt(FolderRoute.DIRECTORY, FolderLaunch.NONE), FolderAttempt(FolderRoute.DOCUMENTS_UI, FolderLaunch.STARTED))
    assertEquals("1798300000000 chat default sdk35 oppo1 directory:none,documents_ui:started left",
      folderLogLine(1798300000000, "chat", false, 35, "OPPO/ 1", attempts, "left"))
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
