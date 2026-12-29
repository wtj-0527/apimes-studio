package expo.modules.apimesdevicename

import android.annotation.SuppressLint
import android.provider.Settings
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

// Android has no public name for this; each maker keeps its own.
private val MARKET_NAME_PROPERTIES =
  listOf(
    "ro.vivo.market.name",
    "ro.vendor.vivo.market.name",
    "ro.product.marketname",
    "ro.vendor.oplus.market.name",
    "ro.config.marketing_name"
  )

class ApimesDeviceNameModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("ApimesDeviceName")

    Function("names") { listOf(settingsName(), marketName()) }
  }

  private fun settingsName(): String =
    try {
      appContext.reactContext?.contentResolver?.let {
        Settings.Global.getString(it, Settings.Global.DEVICE_NAME)
      } ?: ""
    } catch (_: RuntimeException) {
      ""
    }

  @SuppressLint("PrivateApi")
  private fun marketName(): String =
    try {
      val get = Class.forName("android.os.SystemProperties").getMethod("get", String::class.java)
      MARKET_NAME_PROPERTIES.firstNotNullOfOrNull { key ->
        (get.invoke(null, key) as? String)?.takeIf { it.isNotBlank() }
      } ?: ""
    } catch (_: ReflectiveOperationException) {
      ""
    }
}
