import QuickLook
import UIKit

extension QLPreviewController {
  /// Call after `present`. Quick Look resets its own `overrideUserInterfaceStyle`, so the presentation carries the style.
  func useLightInterfaceForPresentation() {
    guard let presentationController else {
      return
    }
    if #available(iOS 17.0, *) {
      presentationController.traitOverrides.userInterfaceStyle = .light
    } else {
      presentationController.overrideTraitCollection = UITraitCollection(userInterfaceStyle: .light)
    }
  }
}
