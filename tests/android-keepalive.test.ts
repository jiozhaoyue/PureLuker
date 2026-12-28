import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
// @ts-expect-error plain ESM script without .d.ts
import { patchAndroidKeepAlive } from '../scripts/patch-android-keepalive.mjs';

describe('patch-android-keepalive', () => {
  it('injects permissions, KeepAliveService.kt, and MainActivity JS bridge idempotently', () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pl-android-test-'));
    try {
      const mainDir = path.join(tmp, 'app', 'src', 'main');
      const pkgDir = path.join(mainDir, 'java', 'io', 'github', 'jiozhaoyue', 'pureluker');
      fs.mkdirSync(pkgDir, { recursive: true });
      fs.writeFileSync(
        path.join(mainDir, 'AndroidManifest.xml'),
        `<manifest xmlns:android="http://schemas.android.com/apk/res/android">
    <application android:label="PureLuker">
        <activity android:name=".MainActivity" />
    </application>
</manifest>
`,
        'utf8',
      );
      fs.writeFileSync(
        path.join(pkgDir, 'MainActivity.kt'),
        `package io.github.jiozhaoyue.pureluker

class MainActivity : TauriActivity()
`,
        'utf8',
      );

      const res1 = patchAndroidKeepAlive(tmp);
      expect(res1.pkgName).toBe('io.github.jiozhaoyue.pureluker');
      const manifest1 = fs.readFileSync(res1.manifestPath, 'utf8');
      expect(manifest1).toContain('android.permission.WAKE_LOCK');
      expect(manifest1).toContain('android.permission.FOREGROUND_SERVICE_DATA_SYNC');
      expect(manifest1).toContain('android:name=".KeepAliveService"');

      const serviceKt = fs.readFileSync(res1.serviceKtPath, 'utf8');
      expect(serviceKt).toContain('PowerManager.PARTIAL_WAKE_LOCK');
      expect(serviceKt).toContain('startForeground(NOTIFICATION_ID');

      const mainKt = fs.readFileSync(res1.mainActivityPath, 'utf8');
      expect(mainKt).toContain('addJavascriptInterface(PureLukerAndroidBridge(), "PureLukerAndroid")');

      // Idempotent second run
      patchAndroidKeepAlive(tmp);
      const manifest2 = fs.readFileSync(res1.manifestPath, 'utf8');
      expect(manifest2.match(/android\.permission\.WAKE_LOCK/g)?.length).toBe(1);
      expect(manifest2.match(/\.KeepAliveService/g)?.length).toBe(1);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });
});
