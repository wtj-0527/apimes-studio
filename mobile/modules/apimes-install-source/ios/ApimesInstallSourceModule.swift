import ExpoModulesCore
import Foundation

public class ApimesInstallSourceModule: Module {
  public func definition() -> ModuleDefinition {
    Name("ApimesInstallSource")

    Function("isTestFlight") { () -> Bool in
      #if DEBUG || targetEnvironment(simulator)
      return false
      #else
      // Development and ad hoc installs can also use sandbox receipts.
      let bundle = Bundle.main
      return bundle.url(forResource: "embedded", withExtension: "mobileprovision") == nil
        && bundle.appStoreReceiptURL?.lastPathComponent == "sandboxReceipt"
      #endif
    }
  }
}
