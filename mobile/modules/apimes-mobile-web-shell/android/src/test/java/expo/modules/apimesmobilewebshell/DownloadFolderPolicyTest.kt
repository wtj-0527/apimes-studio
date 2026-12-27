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
    for (maker in listOf("vivo", "VIVO", "iQOO")) {
      assertEquals(listOf(FolderRoute.VIVO_FOLDER, FolderRoute.DOCUMENTS_UI), folderRoutes(maker))
    }
    for (maker in listOf("samsung", "OPPO", "Xiaomi", "HUAWEI", "Google")) {
      assertEquals(listOf(FolderRoute.DIRECTORY, FolderRoute.DOCUMENTS_UI), folderRoutes(maker))
    }

    val second = openDownloadLocation(folderRoutes("xiaomi")) {
      if (it == FolderRoute.DIRECTORY) FolderLaunch.FAILED else FolderLaunch.STARTED
    }
    assertEquals(listOf(FolderLaunch.FAILED, FolderLaunch.STARTED), second.map { it.result })

    val first = openDownloadLocation(folderRoutes("xiaomi")) { FolderLaunch.STARTED }
    assertEquals(listOf(FolderAttempt(FolderRoute.DIRECTORY, FolderLaunch.STARTED)), first)
  }

  @Test fun vivoFallsBackToTheSystemFilesScreenWhenItsManagerIsMissingOrFails() {
    for (result in listOf(FolderLaunch.NONE, FolderLaunch.FAILED)) {
      val attempts = openDownloadLocation(folderRoutes("vivo")) {
        if (it == FolderRoute.VIVO_FOLDER) result else FolderLaunch.STARTED
      }
      assertEquals(listOf(FolderAttempt(FolderRoute.VIVO_FOLDER, result),
        FolderAttempt(FolderRoute.DOCUMENTS_UI, FolderLaunch.STARTED)), attempts)
    }
    val opened = openDownloadLocation(folderRoutes("vivo")) { FolderLaunch.STARTED }
    assertEquals(listOf(FolderAttempt(FolderRoute.VIVO_FOLDER, FolderLaunch.STARTED)), opened)
  }

  @Test fun vivoIsGivenAPathOnlyOnATestedVersionAndForTheMainStorage() {
    val root = "/storage/emulated/0"
    fun path(version: Long?, id: String, authority: String = STORAGE, tested: Long? = 500) =
      vivoFolderPath(version, authority, id, root, tested)
    val saved = "primary:Download/APIMes"
    assertEquals("/storage/emulated/0/Download/APIMes", path(500, saved))
    assertEquals("/storage/emulated/0/Download/APIMes", path(501, saved))
    assertEquals("/storage/emulated/0/Documents/我的 文件", path(500, "primary:Documents/我的 文件"))

    assertEquals(null, path(499, saved))
    assertEquals(null, path(null, saved))
    assertEquals(null, path(500, saved, tested = null))
    for (id in listOf("1A2B-3C4D:Download", "home:APIMes", "primary:", "primary:../x", "primary:a//b")) {
      assertEquals(id, null, path(500, id))
    }
    assertEquals(null, path(500, saved, authority = "com.example.cloud.documents"))
  }

  @Test fun aLoggedTapKeepsTheFormatTheReportAccepts() {
    val attempts = listOf(
      FolderAttempt(FolderRoute.DIRECTORY, FolderLaunch.NONE), FolderAttempt(FolderRoute.DOCUMENTS_UI, FolderLaunch.STARTED))
    assertEquals("1798300000000 chat default sdk35 oppo1 directory:none,documents_ui:started left",
      folderLogLine(1798300000000, "chat", false, 35, "OPPO/ 1", null, attempts, "left"))
    val vivo = listOf(FolderAttempt(FolderRoute.VIVO_FOLDER, FolderLaunch.STARTED))
    assertEquals("1798300000000 files custom sdk36 vivo fm500 vivo_folder:started left",
      folderLogLine(1798300000000, "files", true, 36, "vivo", 500, vivo, "left"))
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
