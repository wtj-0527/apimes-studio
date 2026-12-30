package expo.modules.apimesrelayforeground

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper

class ApimesRelayForegroundService : Service() {
  private val state = rounds.Instance()

  override fun onCreate() {
    super.onCreate()
    instance = this
  }

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    val startToEnd = state.started(intent?.getDoubleExtra(EXTRA_ROUND, Double.NaN), startId)
    try {
      // Even when no longer wanted: a service that stops before this call crashes the app.
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
        startForeground(NOTIFICATION_ID, buildNotification(), ServiceInfo.FOREGROUND_SERVICE_TYPE_REMOTE_MESSAGING)
      } else {
        startForeground(NOTIFICATION_ID, buildNotification())
      }
    } catch (error: RuntimeException) {
      // Android refused it (background start, permission); JS hears onStopped and falls back to push.
      stopSelf(startId)
      return START_NOT_STICKY
    }
    startToEnd?.let(::stopSelf)
    // Not sticky: a restarted service without the JS runtime would show a connection that no longer exists.
    return START_NOT_STICKY
  }

  override fun onDestroy() {
    if (instance === this) {
      instance = null
    }
    state.destroyed()?.let { onStopped?.invoke(it) }
    super.onDestroy()
  }

  override fun onBind(intent: Intent?): IBinder? = null

  private fun buildNotification(): Notification {
    val builder = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
      getSystemService(NotificationManager::class.java).createNotificationChannel(
        NotificationChannel(CHANNEL_ID, channelName, NotificationManager.IMPORTANCE_LOW).apply {
          setShowBadge(false)
        }
      )
      Notification.Builder(this, CHANNEL_ID)
    } else {
      @Suppress("DEPRECATION")
      Notification.Builder(this).setPriority(Notification.PRIORITY_LOW)
    }
    val launch = packageManager.getLaunchIntentForPackage(packageName)
    if (launch != null) {
      builder.setContentIntent(
        PendingIntent.getActivity(
          this,
          0,
          launch,
          PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )
      )
    }
    return builder
      .setContentTitle(applicationInfo.loadLabel(packageManager))
      .setContentText(text)
      .setSmallIcon(android.R.drawable.stat_notify_sync)
      .setOngoing(true)
      .build()
  }

  companion object {
    private const val CHANNEL_ID = "apimes-relay-connection"
    private const val NOTIFICATION_ID = 7401
    private const val EXTRA_ROUND = "round"
    private val main = Handler(Looper.getMainLooper())

    private val rounds = ServiceRounds()
    @Volatile private var channelName = ""
    @Volatile private var text = ""
    private var instance: ApimesRelayForegroundService? = null
    @Volatile internal var onStopped: ((Double) -> Unit)? = null

    fun start(context: Context, round: Double, channelName: String, text: String): Boolean {
      if (!rounds.request(round)) {
        return true
      }
      this.channelName = channelName
      this.text = text
      val intent = Intent(context, ApimesRelayForegroundService::class.java).putExtra(EXTRA_ROUND, round)
      try {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
          context.startForegroundService(intent)
        } else {
          context.startService(intent)
        }
      } catch (error: IllegalStateException) {
        // Android 12+ refuses background starts outside the moment the app leaves the screen.
        rounds.withdraw(round)
        return false
      } catch (error: SecurityException) {
        rounds.withdraw(round)
        return false
      }
      return true
    }

    // A start still on its way has no instance yet; onStartCommand then sees it is not wanted.
    fun stop() {
      rounds.cancel()
      main.post {
        instance?.run { state.startToEnd()?.let(::stopSelf) }
      }
    }
  }
}
