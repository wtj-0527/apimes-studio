# Room 2.6.1 keeps the class only. AGP 9 requires an explicit reflective constructor.
-keep class androidx.work.impl.WorkDatabase_Impl { public <init>(); }

-keep class * extends androidx.work.ListenableWorker {
    public <init>(android.content.Context, androidx.work.WorkerParameters);
}
-keep class * extends androidx.work.InputMerger { public <init>(); }
