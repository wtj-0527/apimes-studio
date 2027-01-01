package expo.modules.apimesmobilewebshell

import android.app.*
import android.app.job.*
import android.content.*
import android.os.*
import android.util.TypedValue
import android.view.View
import android.view.ViewGroup
import android.widget.FrameLayout
import android.widget.ProgressBar
import android.widget.RemoteViews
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
import java.util.concurrent.atomic.AtomicReference

private const val CHANNEL = "apimes-desktop-silent"
private const val KEY = "downloadId"
private const val SOURCE = "downloadSource"
// Larger text than this would push the last line out of a collapsed notification's 48dp.
private const val MAX_COLLAPSED_FONT_SCALE = 1.15f
private val main = Handler(Looper.getMainLooper())
private val running = ConcurrentHashMap<String, Lease>()
private fun number(id: String) = (id.hashCode() and 0x3fffffff) or 0x40000000
private fun Context.prefs() = getSharedPreferences("apimes-download-jobs", Context.MODE_PRIVATE)
internal fun Context.host() = (applicationContext as ReactApplication).reactHost
private fun Context.notifications() = getSystemService(NotificationManager::class.java)
private fun Context.label(id: String) = prefs().getString(id, null)?.substringAfterLast('/')?.substringAfterLast('\\')
private fun sourceKey(id: String) = "$id:source"
private fun Context.forget(id: String, keepNotification: Boolean = false) {
  val prefs = prefs()
  val edit = prefs.edit().remove(id)
  // A failed download still has a tappable notification after its job is gone.
  if (keepNotification && prefs.contains(sourceKey(id))) {
    val recent = listOf(id) + prefs.getString("recent", "").orEmpty().split(',').filter { it.isNotEmpty() && it != id }
    for (old in recent.drop(12)) if (!prefs.contains(old)) edit.remove(sourceKey(old))
    edit.putString("recent", recent.take(12).joinToString(","))
  } else {
    edit.remove(sourceKey(id))
  }
  edit.apply()
}

// Where the last tapped download came from, until JS takes it; Android may start the app for the tap.
private val opened = AtomicReference<String?>()

internal fun Context.acceptDownloadTap(intent: Intent?) {
  val id = intent?.getStringExtra(SOURCE) ?: return
  if (!id.matches(Regex("[0-9a-f-]{36}"))) return
  intent.removeExtra(SOURCE)
  if (intent.flags and Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY != 0) return
  // The launcher is exported. Only route with data from our own scheduled jobs.
  opened.set(prefs().getString(sourceKey(id), null) ?: "null")
  if (!prefs().contains(id)) forget(id)
  host()?.currentReactContext?.emitDeviceEvent("ApimesDownloadOpened", null)
}

private fun View.hasProgress(): Boolean = visibility == View.VISIBLE &&
  (this is ProgressBar || (this is ViewGroup && (0 until childCount).any { getChildAt(it).hasProgress() }))

// Probe the framework's decorated template once, before enabling any fallback bar.
@Volatile private var templateProgress: Boolean? = null
private fun Context.hasTemplateProgress(notification: Notification): Boolean {
  if (Build.VERSION.SDK_INT < 24) return false
  return templateProgress ?: runCatching {
    val builder = Notification.Builder.recoverBuilder(this, notification)
    builder.createContentView().apply(this, FrameLayout(this)).hasProgress() &&
      builder.createBigContentView()?.apply(this, FrameLayout(this))?.hasProgress() == true
  }.getOrDefault(false).also { templateProgress = it }
}

/** The system hides a notification's buttons while it is collapsed, so Cancel is drawn beside the progress. */
private fun Context.progressView(name: String, percent: Int, text: String, cancelLabel: String, cancel: PendingIntent, expanded: Boolean, fallback: Boolean) =
  RemoteViews(packageName, R.layout.download_notification).apply {
    setTextViewText(R.id.download_name, name)
    setTextViewText(R.id.download_text, text)
    setTextViewText(R.id.download_cancel, cancelLabel)
    if (fallback) {
      setViewVisibility(R.id.download_bar, View.VISIBLE)
      setProgressBar(R.id.download_bar, 100, percent.coerceAtLeast(0), percent < 0)
    }
    setOnClickPendingIntent(R.id.download_cancel, cancel)
    if (expanded) {
      setInt(R.id.download_name, "setMaxLines", 3)
      setInt(R.id.download_text, "setMaxLines", 2)
    } else {
      val scale = resources.configuration.fontScale.coerceAtMost(MAX_COLLAPSED_FONT_SCALE)
      setTextViewTextSize(R.id.download_name, TypedValue.COMPLEX_UNIT_DIP, 16 * scale)
      setTextViewTextSize(R.id.download_text, TypedValue.COMPLEX_UNIT_DIP, 12 * scale)
      setTextViewTextSize(R.id.download_cancel, TypedValue.COMPLEX_UNIT_DIP, 12 * scale)
    }
  }

/** A `percent` below 0 is a download of unknown size. */
private fun Context.notification(id: String, percent: Int, message: String? = null, uri: String? = null, folder: String? = null, labels: Map<String, String>? = null, progressText: String? = null): Notification {
  val name = label(id).orEmpty()
  if (Build.VERSION.SDK_INT >= 26 && notifications().getNotificationChannel(CHANNEL) == null) {
    notifications().createNotificationChannel(NotificationChannel(CHANNEL, "APIMes Studio", NotificationManager.IMPORTANCE_LOW))
  }
  val flags = PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
  // The action also keeps the two pending intents apart: extras alone do not.
  fun saved(action: String) = if (uri != null && labels != null) Intent(this, DownloadFolderActivity::class.java).apply {
    this.action = action
    putExtra("savedUri", uri)
    putExtra("savedName", name)
    putExtra("folderUri", folder)
    putExtra("folderLabels", Bundle().apply { labels.forEach { (key, value) -> putString(key, value) } })
  } else null
  val downloads = saved(SHOW_SAVED_FOLDER)
  val target = downloads ?: packageManager.getLaunchIntentForPackage(packageName)
    ?.addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP)
    ?.putExtra(SOURCE, id)
  // Phones hide the buttons until a notification is expanded, so its text says what a tap does.
  val folderLabel = if (downloads == null) null
    else labels?.get("viewLocation")?.takeUnless { canOpenFolders(this) } ?: labels?.get("openFolder")
  val text = listOfNotNull(message ?: progressText ?: "$percent%", folderLabel)
  val builder = NotificationCompat.Builder(this, CHANNEL)
    .setSmallIcon(if (message == null) android.R.drawable.stat_sys_download else android.R.drawable.stat_sys_download_done)
    .setOnlyAlertOnce(true).setSilent(true).setShowWhen(false)
    .setContentTitle(name).setContentText(text.joinToString(" · "))
    .setOngoing(message == null).setAutoCancel(message != null)
  if (target != null) {
    val tap = PendingIntent.getActivity(this, number(id), target, flags)
    builder.setContentIntent(tap)
    labels?.get("open")?.let { label ->
      saved(OPEN_SAVED_FILE)?.let { builder.addAction(0, label, PendingIntent.getActivity(this, number(id), it, flags)) }
    }
    folderLabel?.let { builder.addAction(0, it, tap) }
  }
  if (message == null) {
    val cancel = Intent(this, CancelDownload::class.java).putExtra(KEY, id)
    val stop = PendingIntent.getBroadcast(this, number(id), cancel, flags)
    val label = prefs().getString("cancel", null) ?: "Cancel"
    fun views(fallback: Boolean): Notification {
      fun view(expanded: Boolean) = progressView(name, percent, text.joinToString(" · "), label, stop, expanded, fallback)
      return builder.setStyle(NotificationCompat.DecoratedCustomViewStyle())
        .setCustomContentView(view(false)).setCustomBigContentView(view(true)).build()
    }
    if (templateProgress != false) {
      builder.setProgress(100, percent.coerceAtLeast(0), percent < 0)
      val system = views(false)
      if (templateProgress == true || hasTemplateProgress(system)) return system
      builder.setProgress(0, 0, false)
    }
    return views(true)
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
    context.forget(id)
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
    Function("schedule") { id: String, name: String, cancel: String, paused: String, waiting: String, source: String? ->
      val activity = appContext.currentActivity ?: return@Function false
      if (!activity.hasWindowFocus()) return@Function false
      activity.prefs().edit().putString(id, name).putString("cancel", cancel).putString("paused", paused).putString("waiting", waiting)
        .putString(sourceKey(id), source).apply()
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
    Function("opened") { take: Boolean -> if (take) opened.getAndSet(null) else opened.get() }
    Function("attach") { id: String ->
      running[id]?.let { it.attached = true; it.token }
    }
    Function("progress") { id: String, percent: Int, text: String? ->
      running[id]?.app?.let { it.post(id, it.notification(id, percent.coerceIn(-1, 99), progressText = text)) }
      running.containsKey(id)
    }
    Function("finish") { id: String, message: String?, uri: String?, folder: String?, labels: Map<String, String>? ->
      val app = appContext.reactContext?.applicationContext ?: return@Function
      main.post {
        running[id]?.stop("done")
        if (message != null && app.label(id) != null) app.post(id, app.notification(id, 0, message, uri, folder, labels))
        else app.notifications().cancel(number(id))
        if (message == null || message != app.prefs().getString("paused", null)) {
          app.forget(id, keepNotification = message != null && uri == null)
        }
        if (Build.VERSION.SDK_INT >= 34) app.getSystemService(JobScheduler::class.java).cancel(number(id))
        else WorkManager.getInstance(app).cancelUniqueWork(id)
      }
      Unit
    }
  }
}
