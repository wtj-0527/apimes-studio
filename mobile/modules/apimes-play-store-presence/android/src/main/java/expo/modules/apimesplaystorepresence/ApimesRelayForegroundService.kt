package expo.modules.apimesplaystorepresence

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.Service
import android.content.Intent
import android.os.Build
import android.os.IBinder

class ApimesRelayForegroundService : Service() {
  override fun onCreate() {
    super.onCreate()
    val manager = getSystemService(NotificationManager::class.java)
    if (Build.VERSION.SDK_INT >= 26) manager.createNotificationChannel(
      NotificationChannel(CHANNEL, "Relay connection", NotificationManager.IMPORTANCE_LOW)
    )
    val notification = if (Build.VERSION.SDK_INT >= 26)
      Notification.Builder(this, CHANNEL).setContentTitle("APIMes Studio").setContentText("正在保持与电脑的连接").setSmallIcon(android.R.drawable.stat_notify_sync).setOngoing(true).build()
    else Notification.Builder(this).setContentTitle("APIMes Studio").setContentText("正在保持与电脑的连接").setOngoing(true).build()
    startForeground(FOREGROUND_ID, notification)
  }
  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int) = START_STICKY
  override fun onBind(intent: Intent?): IBinder? = null
  companion object { const val CHANNEL = "relay-connection"; const val FOREGROUND_ID = 7401 }
}
