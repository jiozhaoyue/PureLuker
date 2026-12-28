#!/usr/bin/env node
/**
 * Patch Tauri v2 generated Android project (`src-tauri/gen/android`) with:
 * 1. Foreground Service + PARTIAL_WAKE_LOCK permissions in AndroidManifest.xml
 * 2. KeepAliveService.kt (low-priority notification + PARTIAL_WAKE_LOCK)
 * 3. MainActivity.kt JS bridge `window.PureLukerAndroid.setKeepAlive(enabled)`
 */
import fs from 'node:fs';
import path from 'node:path';

const REQUIRED_PERMISSIONS = [
  'android.permission.WAKE_LOCK',
  'android.permission.FOREGROUND_SERVICE',
  'android.permission.FOREGROUND_SERVICE_DATA_SYNC',
  'android.permission.POST_NOTIFICATIONS',
];

function findFirstFile(rootDir, filename) {
  if (!fs.existsSync(rootDir)) return null;
  const entries = fs.readdirSync(rootDir, { withFileTypes: true });
  for (const entry of entries) {
    const full = path.join(rootDir, entry.name);
    if (entry.isFile() && entry.name === filename) return full;
    if (entry.isDirectory()) {
      const hit = findFirstFile(full, filename);
      if (hit) return hit;
    }
  }
  return null;
}

export function patchAndroidKeepAlive(androidRoot) {
  const manifestPath = path.join(androidRoot, 'app', 'src', 'main', 'AndroidManifest.xml');
  if (!fs.existsSync(manifestPath)) {
    throw new Error(`AndroidManifest.xml not found at ${manifestPath}`);
  }

  const mainActivityPath = findFirstFile(path.join(androidRoot, 'app', 'src', 'main', 'java'), 'MainActivity.kt');
  if (!mainActivityPath) {
    throw new Error(`MainActivity.kt not found under ${androidRoot}`);
  }

  const mainActivitySrc = fs.readFileSync(mainActivityPath, 'utf8');
  const pkgMatch = mainActivitySrc.match(/^\s*package\s+([A-Za-z0-9_.]+)/m);
  if (!pkgMatch) {
    throw new Error(`Could not detect Kotlin package in ${mainActivityPath}`);
  }
  const pkgName = pkgMatch[1];
  const pkgDir = path.dirname(mainActivityPath);

  // 1. Patch AndroidManifest.xml
  let manifest = fs.readFileSync(manifestPath, 'utf8');
  for (const perm of REQUIRED_PERMISSIONS) {
    if (!manifest.includes(perm)) {
      manifest = manifest.replace(
        '<application',
        `    <uses-permission android:name="${perm}" />\n    <application`,
      );
    }
  }
  if (!manifest.includes('.KeepAliveService')) {
    const serviceXml = `        <service\n            android:name=".KeepAliveService"\n            android:enabled="true"\n            android:exported="false"\n            android:foregroundServiceType="dataSync" />\n`;
    manifest = manifest.replace('</application>', `${serviceXml}    </application>`);
  }
  fs.writeFileSync(manifestPath, manifest, 'utf8');

  // 2. Write KeepAliveService.kt
  const serviceKtPath = path.join(pkgDir, 'KeepAliveService.kt');
  const serviceKt = `package ${pkgName}

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.Service
import android.content.Context
import android.content.Intent
import android.os.Build
import android.os.IBinder
import android.os.PowerManager

class KeepAliveService : Service() {
    private var wakeLock: PowerManager.WakeLock? = null

    override fun onCreate() {
        super.onCreate()
        createNotificationChannel()
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (intent?.action == ACTION_STOP) {
            releaseWakeLock()
            stopForeground(STOP_FOREGROUND_REMOVE)
            stopSelf()
            return START_NOT_STICKY
        }
        acquireWakeLock()
        val notification = buildNotification()
        startForeground(NOTIFICATION_ID, notification)
        return START_STICKY
    }

    override fun onDestroy() {
        releaseWakeLock()
        super.onDestroy()
    }

    override fun onBind(intent: Intent?): IBinder? = null

    private fun acquireWakeLock() {
        if (wakeLock?.isHeld == true) return
        val pm = getSystemService(Context.POWER_SERVICE) as? PowerManager ?: return
        wakeLock = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "${pkgName}:KeepAliveWakeLock").apply {
            setReferenceCounted(false)
            acquire()
        }
    }

    private fun releaseWakeLock() {
        try {
            if (wakeLock?.isHeld == true) {
                wakeLock?.release()
            }
        } catch (_: Throwable) {
        }
        wakeLock = null
    }

    private fun createNotificationChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val channel = NotificationChannel(
                CHANNEL_ID,
                "Background Server Keep-Alive",
                NotificationManager.IMPORTANCE_LOW
            )
            val nm = getSystemService(NotificationManager::class.java)
            nm?.createNotificationChannel(channel)
        }
    }

    private fun buildNotification(): Notification {
        val builder = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            Notification.Builder(this, CHANNEL_ID)
        } else {
            @Suppress("DEPRECATION")
            Notification.Builder(this)
        }
        return builder
            .setContentTitle("PureLuker Server Active")
            .setContentText("Keeping local HTTP/HTTPS server alive in background")
            .setSmallIcon(android.R.drawable.stat_notify_sync)
            .setOngoing(true)
            .build()
    }

    companion object {
        const val CHANNEL_ID = "pureluker_keepalive"
        const val NOTIFICATION_ID = 41021
        const val ACTION_START = "${pkgName}.KEEPALIVE_START"
        const val ACTION_STOP = "${pkgName}.KEEPALIVE_STOP"
    }
}
`;
  fs.writeFileSync(serviceKtPath, serviceKt, 'utf8');

  // 3. Patch MainActivity.kt with PureLukerAndroid JS interface
  const patchedMainActivity = `package ${pkgName}

import android.content.Intent
import android.os.Build
import android.webkit.JavascriptInterface
import android.webkit.WebView

class MainActivity : TauriActivity() {
    override fun onWebViewCreate(webView: WebView) {
        super.onWebViewCreate(webView)
        webView.addJavascriptInterface(PureLukerAndroidBridge(), "PureLukerAndroid")
    }

    inner class PureLukerAndroidBridge {
        @JavascriptInterface
        fun setKeepAlive(enabled: Boolean): Boolean {
            return try {
                val intent = Intent(this@MainActivity, KeepAliveService::class.java).apply {
                    action = if (enabled) KeepAliveService.ACTION_START else KeepAliveService.ACTION_STOP
                }
                if (enabled) {
                    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                        startForegroundService(intent)
                    } else {
                        startService(intent)
                    }
                } else {
                    stopService(intent)
                }
                true
            } catch (_: Throwable) {
                false
            }
        }
    }
}
`;
  fs.writeFileSync(mainActivityPath, patchedMainActivity, 'utf8');

  return { manifestPath, serviceKtPath, mainActivityPath, pkgName };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const targetDir = process.argv[2] || path.resolve('src-tauri/gen/android');
  const res = patchAndroidKeepAlive(targetDir);
  console.log(`[patch-android-keepalive] Patched ${res.pkgName} in ${targetDir}`);
}
