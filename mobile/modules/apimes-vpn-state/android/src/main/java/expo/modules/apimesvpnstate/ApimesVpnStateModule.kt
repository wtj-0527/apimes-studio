package expo.modules.apimesvpnstate

import android.content.Context
import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

class ApimesVpnStateModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("ApimesVpnState")

    // Every network, not only the active one: a VPN that leaves this app out still has an address.
    Function("isVpnOn") {
      val manager =
        appContext.reactContext?.getSystemService(Context.CONNECTIVITY_SERVICE) as? ConnectivityManager
          ?: return@Function true
      try {
        @Suppress("DEPRECATION")
        manager.allNetworks.any {
          manager.getNetworkCapabilities(it)?.hasTransport(NetworkCapabilities.TRANSPORT_VPN) == true
        }
      } catch (_: RuntimeException) {
        true
      }
    }
  }
}
