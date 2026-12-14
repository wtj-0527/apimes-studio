package expo.modules.apimesplaystorepresence

import android.content.Intent
import androidx.core.content.ContextCompat
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

class ApimesRelayForegroundModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("ApimesRelayForeground")
    Function("start") { ContextCompat.startForegroundService(requireNotNull(appContext.reactContext), Intent(appContext.reactContext, ApimesRelayForegroundService::class.java)) }
    Function("stop") { appContext.reactContext?.stopService(Intent(appContext.reactContext, ApimesRelayForegroundService::class.java)) }
  }
}
