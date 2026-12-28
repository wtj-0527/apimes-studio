import CFNetwork
import ExpoModulesCore
import Foundation

public class ApimesVpnStateModule: Module {
  public func definition() -> ModuleDefinition {
    Name("ApimesVpnState")

    // iOS names no VPN to apps, but lists the proxy settings of each interface in use.
    Function("isVpnOn") { () -> Bool in
      guard
        let settings = CFNetworkCopySystemProxySettings()?.takeRetainedValue() as? [String: Any],
        let interfaces = (settings["__SCOPED__"] as? [String: Any])?.keys
      else {
        return true
      }
      return interfaces.contains { name in
        ["utun", "ipsec", "ppp", "tap", "tun"].contains { name.hasPrefix($0) }
      }
    }
  }
}
