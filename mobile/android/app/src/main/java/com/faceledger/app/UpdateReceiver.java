package com.faceledger.app;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageInstaller;

/**
 * The result of a streaming self-update (see FLDevicePlugin.installUpdate):
 *  - the system asks the user to confirm the install (PENDING_USER_ACTION): show Android's screen;
 *  - success: the old app was replaced, so reopen into the new version;
 *  - cancelled / failed: tell the page so it can reset the Update dialog.
 */
public class UpdateReceiver extends BroadcastReceiver {
    @Override
    public void onReceive(Context ctx, Intent intent) {
        int status = intent.getIntExtra(PackageInstaller.EXTRA_STATUS, PackageInstaller.STATUS_FAILURE);
        if (status == PackageInstaller.STATUS_PENDING_USER_ACTION) {
            Intent confirm = intent.getParcelableExtra(Intent.EXTRA_INTENT);
            if (confirm != null) {
                confirm.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP);
                try { ctx.startActivity(confirm); } catch (Exception e) { /* ignore */ }
            }
            FLDevicePlugin.onInstallResult("confirm", null);
            return;
        }
        if (status == PackageInstaller.STATUS_SUCCESS) {
            FLDevicePlugin.onInstallResult("done", null);
            // the process that started the update was replaced during install: reopen the new version
            Intent launch = ctx.getPackageManager().getLaunchIntentForPackage(ctx.getPackageName());
            if (launch != null) {
                launch.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP);
                try { ctx.startActivity(launch); } catch (Exception e) { /* ignore */ }
            }
            return;
        }
        String msg = intent.getStringExtra(PackageInstaller.EXTRA_STATUS_MESSAGE);
        FLDevicePlugin.onInstallResult(status == PackageInstaller.STATUS_FAILURE_ABORTED ? "cancelled" : "failed", msg);
    }
}
