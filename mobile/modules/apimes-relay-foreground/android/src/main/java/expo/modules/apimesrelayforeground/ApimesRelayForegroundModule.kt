package expo.modules.apimesrelayforeground

import android.content.Context
import android.content.Intent
import android.os.Build
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

class ApimesRelayForegroundModule : Module() {
  private val context: Context
    get() = requireNotNull(appContext.reactContext).applicationContext

  override fun definition() = ModuleDefinition {
    Name("ApimesRelayForeground")

    Function("start") {
      val intent = Intent(context, ApimesRelayForegroundService::class.java)
      try {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
          context.startForegroundService(intent)
        } else {
          context.startService(intent)
        }
        true
      } catch (error: IllegalStateException) {
        // Android 12+ refuses background starts outside the exemption window; JS retries on the next transition.
        false
      } catch (error: SecurityException) {
        false
      }
    }

    Function("stop") {
      context.stopService(Intent(context, ApimesRelayForegroundService::class.java))
    }
  }
}
