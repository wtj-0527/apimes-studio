import ExpoModulesCore
import UIKit

/// Asks iOS for the short time it gives an app that has left the screen to finish what it started.
public final class BackgroundTimeModule: Module {
  // Main queue only.
  private var tasks: [Int: UIBackgroundTaskIdentifier] = [:]

  public func definition() -> ModuleDefinition {
    Name("ApimesBackgroundTime")
    AsyncFunction("begin") { (key: Int) in
      self.tasks[key] = UIApplication.shared.beginBackgroundTask(withName: "finish-request") {
        // iOS closes an app that keeps a task past its time.
        self.end(key)
      }
    }.runOnQueue(.main)
    AsyncFunction("end") { (key: Int) in
      self.end(key)
    }.runOnQueue(.main)
  }

  private func end(_ key: Int) {
    if let task = tasks.removeValue(forKey: key) {
      UIApplication.shared.endBackgroundTask(task)
    }
  }
}
