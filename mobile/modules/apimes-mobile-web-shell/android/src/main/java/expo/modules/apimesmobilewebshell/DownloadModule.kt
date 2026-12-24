package expo.modules.apimesmobilewebshell

import android.app.*
import android.app.job.*
import android.content.*
import android.net.Uri
import android.os.*
import androidx.core.app.NotificationCompat
import androidx.work.*
import com.facebook.react.ReactApplication
import com.facebook.react.ReactInstanceEventListener
import com.facebook.react.bridge.Arguments
import com.facebook.react.bridge.ReactContext
import com.facebook.react.jstasks.HeadlessJsTaskConfig
import com.facebook.react.jstasks.HeadlessJsTaskContext
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.CountDownLatch

private const val CHANNEL = "apimes-desktop-silent"
private const val KEY = "downloadId"
private val main = Handler(Looper.getMainLooper())
private val running = ConcurrentHashMap<String, Lease>()
private fun number(id: String) = (id.hashCode() and 0x3fffffff) or 0x40000000
private fun Context.prefs() = getSharedPreferences("apimes-download-jobs", Context.MODE_PRIVATE)
private fun Context.host() = (applicationContext as ReactApplication).reactHost
private fun Context.notifications() = getSystemService(NotificationManager::class.java)
private fun Context.label(id: String) = prefs().getString(id, null)?.substringAfterLast('/')?.substringAfterLast('\\')

private fun Context.notification(id: String, percent: Int, message: String? = null, uri: String? = null, mime: String? = null): Notification {
  val name = label(id).orEmpty()
  if (Build.VERSION.SDK_INT >= 26 && notifications().getNotificationChannel(CHANNEL) == null) {
    notifications().createNotificationChannel(NotificationChannel(CHANNEL, "APIMes Studio", NotificationManager.IMPORTANCE_LOW))
  }
  val flags = PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
  val open = if (uri != null && uri.startsWith("content://") && !name.endsWith(".apk", true) &&
      !mime.equals("application/vnd.android.package-archive", true)) {
    Intent(Intent.ACTION_VIEW).apply {
      setDataAndType(Uri.parse(uri), viewerMime(name, mime.orEmpty()))
      addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
    }.takeIf { it.resolveActivity(packageManager) != null }
  } else null
  val downloads = if (uri != null) Intent(DownloadManager.ACTION_VIEW_DOWNLOADS).takeIf {
    it.resolveActivity(packageManager) != null
  } else null
  val target = open ?: downloads ?: packageManager.getLaunchIntentForPackage(packageName)
  val builder = NotificationCompat.Builder(this, CHANNEL)
    .setSmallIcon(if (message == null) android.R.drawable.stat_sys_download else android.R.drawable.stat_sys_download_done)
    .setOnlyAlertOnce(true).setSilent(true).setShowWhen(false)
    .setContentTitle(name).setContentText(message ?: "$percent%")
    .setOngoing(message == null).setAutoCancel(message != null)
  if (target != null) builder.setContentIntent(PendingIntent.getActivity(this, number(id), target, flags))
  if (message == null) {
    val cancel = Intent(this, CancelDownload::class.java).putExtra(KEY, id)
    builder.setProgress(100, percent, false)
      .addAction(0, prefs().getString("cancel", "Cancel"), PendingIntent.getBroadcast(this, number(id), cancel, flags))
  }
  return builder.build()
}

private fun Context.post(id: String, notification: Notification) {
  try {
    if (notifications().areNotificationsEnabled()) notifications().notify(number(id), notification)
  } catch (_: SecurityException) {
    // Notification permission can be revoked mid-transfer.
  }
}

private class Lease(val app: Context, val id: String, val finish: () -> Unit) {
  val token = java.util.UUID.randomUUID().toString()
  @Volatile var attached = false
  private var listener: ReactInstanceEventListener? = null

  fun start() {
    if (!app.prefs().getBoolean("enabled", true) || app.label(id) == null || running.putIfAbsent(id, this) != null) return finish()
    main.postDelayed({ if (!attached) stop("paused") }, 25000)
    val host = app.host() ?: return stop("paused")
    fun launch(context: ReactContext) {
      if (running[id] !== this) return
      val data = Arguments.createMap().apply { putString(KEY, id) }
      runCatching {
        HeadlessJsTaskContext.getInstance(context).startTask(HeadlessJsTaskConfig("ApimesDownload", data, 0L, true))
      }.onFailure { stop("paused") }
    }
    val existing = host.currentReactContext
    if (existing != null) return launch(existing)
    val callback = object : ReactInstanceEventListener {
      override fun onReactContextInitialized(context: ReactContext) {
        host.removeReactInstanceEventListener(this)
        launch(context)
      }
    }
    listener = callback
    host.addReactInstanceEventListener(callback)
    runCatching { host.start() }.onFailure { stop("paused") }
  }

  fun stop(reason: String, complete: Boolean = true) {
    if (!running.remove(id, this)) return
    listener?.let { app.host()?.removeReactInstanceEventListener(it) }
    if (reason != "done") {
      app.host()?.currentReactContext?.emitDeviceEvent("ApimesDownloadStop", Arguments.createMap().apply {
        putString(KEY, id)
        putString("reason", reason)
        putString("lease", token)
      })
      if (reason == "network" && app.label(id) != null) {
        app.post(id, app.notification(id, 0, app.prefs().getString("waiting", "Waiting for connection")))
      } else if (reason == "paused" && app.label(id) != null) {
        app.post(id, app.notification(id, 0, app.prefs().getString("paused", "Resume in the app")))
      } else app.notifications().cancel(number(id))
    }
    if (complete) finish()
  }
}

class DownloadJob : JobService() {
  override fun onStartJob(params: JobParameters): Boolean {
    val id = params.extras.getString(KEY) ?: return false
    if (Build.VERSION.SDK_INT < 34 || label(id) == null || !prefs().getBoolean("enabled", true)) return false
    setNotification(params, number(id), notification(id, 0), JOB_END_NOTIFICATION_POLICY_DETACH)
    Lease(applicationContext, id) { jobFinished(params, false) }.start()
    return true
  }

  override fun onStopJob(params: JobParameters): Boolean {
    val id = params.extras.getString(KEY) ?: return false
    val user = Build.VERSION.SDK_INT >= 31 && params.stopReason == JobParameters.STOP_REASON_USER
    val retry = !user && label(id) != null && prefs().getBoolean("enabled", true) &&
      (Build.VERSION.SDK_INT < 31 || params.stopReason != JobParameters.STOP_REASON_CANCELLED_BY_APP)
    running[id]?.stop(if (retry) "network" else if (user) "user" else "paused", false)
    return retry
  }
}

class DownloadWorker(context: Context, params: WorkerParameters) : Worker(context, params) {
  private val latch = CountDownLatch(1)
  override fun doWork(): Result {
    val id = inputData.getString(KEY) ?: return Result.failure()
    main.post {
      if (!isStopped && applicationContext.label(id) != null) {
        applicationContext.post(id, applicationContext.notification(id, 0))
        Lease(applicationContext, id) { latch.countDown() }.start()
      } else latch.countDown()
    }
    latch.await()
    return Result.success()
  }
  override fun onStopped() {
    val id = inputData.getString(KEY) ?: return
    main.post { running[id]?.stop("paused") }
    latch.countDown()
  }
}

class CancelDownload : BroadcastReceiver() {
  override fun onReceive(context: Context, intent: Intent) {
    val id = intent.getStringExtra(KEY) ?: return
    if (!id.matches(Regex("[0-9a-f-]{36}"))) return
    context.prefs().edit().remove(id).apply()
    running[id]?.stop("cancel")
    context.notifications().cancel(number(id))
    java.io.File(context.cacheDir, "apimes-downloads/$id").deleteRecursively()
  }
}

class DownloadModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("ApimesDownload")
    Function("enabled") { appContext.reactContext?.prefs()?.getBoolean("enabled", true) == true }
    Function("configure") { value: Boolean ->
      appContext.reactContext?.prefs()?.edit()?.putBoolean("enabled", value)?.apply()
      if (!value) main.post { running.values.toList().forEach { it.stop("paused") } }
      Unit
    }
    Function("schedule") { id: String, name: String, cancel: String, paused: String, waiting: String ->
      val activity = appContext.currentActivity ?: return@Function false
      if (!activity.hasWindowFocus()) return@Function false
      activity.prefs().edit().putString(id, name).putString("cancel", cancel).putString("paused", paused).putString("waiting", waiting).apply()
      if (Build.VERSION.SDK_INT >= 34) {
        val job = JobInfo.Builder(number(id), ComponentName(activity, DownloadJob::class.java))
          .setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY).setUserInitiated(true)
          .setExtras(PersistableBundle().apply { putString(KEY, id) }).build()
        activity.getSystemService(JobScheduler::class.java).schedule(job) == JobScheduler.RESULT_SUCCESS
      } else {
        val request = OneTimeWorkRequestBuilder<DownloadWorker>()
          .setConstraints(Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build())
          .setInputData(workDataOf(KEY to id)).build()
        WorkManager.getInstance(activity).enqueueUniqueWork(id, ExistingWorkPolicy.KEEP, request)
        true
      }
    }
    Function("attach") { id: String ->
      running[id]?.let { it.attached = true; it.token }
    }
    Function("progress") { id: String, percent: Int ->
      running[id]?.app?.let { it.post(id, it.notification(id, percent.coerceIn(0, 99))) }
      running.containsKey(id)
    }
    Function("finish") { id: String, message: String?, uri: String?, mime: String? ->
      val app = appContext.reactContext?.applicationContext ?: return@Function
      main.post {
        running[id]?.stop("done")
        if (message != null && app.label(id) != null) app.post(id, app.notification(id, 0, message, uri, mime))
        else app.notifications().cancel(number(id))
        if (message != app.prefs().getString("paused", null) || message == null) app.prefs().edit().remove(id).apply()
        if (Build.VERSION.SDK_INT >= 34) app.getSystemService(JobScheduler::class.java).cancel(number(id))
        else WorkManager.getInstance(app).cancelUniqueWork(id)
      }
      Unit
    }
  }
}
