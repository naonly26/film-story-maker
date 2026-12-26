package com.naonly26.filmstorymaker;

import android.content.ActivityNotFoundException;
import android.content.ClipData;
import android.content.Intent;
import android.net.Uri;
import androidx.core.content.FileProvider;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.File;

@CapacitorPlugin(name = "StoryShare")
public class StorySharePlugin extends Plugin {

    private static final String INSTAGRAM_PACKAGE = "com.instagram.android";

    @PluginMethod
    public void shareStory(PluginCall call) {
        String uriStr = call.getString("uri");
        if (uriStr == null || uriStr.isEmpty()) {
            call.reject("Missing image uri");
            return;
        }
        try {
            Uri uri = Uri.parse(uriStr);
            if (!"content".equals(uri.getScheme())) {
                File f = new File(uri.getPath() == null ? uriStr : uri.getPath());
                if (!f.exists()) {
                    call.reject("Image file not found");
                    return;
                }
                uri = FileProvider.getUriForFile(getContext(), getContext().getPackageName() + ".fileprovider", f);
            }
            Intent intent = new Intent("com.instagram.share.ADD_TO_STORY");
            intent.setPackage(INSTAGRAM_PACKAGE);
            intent.setDataAndType(uri, "image/*");
            intent.putExtra(Intent.EXTRA_STREAM, uri);
            intent.putExtra("source_application", getContext().getPackageName());
            intent.setClipData(ClipData.newRawUri("", uri));
            intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
            try {
                getContext().grantUriPermission(INSTAGRAM_PACKAGE, uri, Intent.FLAG_GRANT_READ_URI_PERMISSION);
            } catch (Exception ignored) {}
            try {
                if (getActivity() != null) {
                    getActivity().startActivity(intent);
                } else {
                    intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                    getContext().startActivity(intent);
                }
            } catch (ActivityNotFoundException e) {
                JSObject r = new JSObject();
                r.put("ok", false);
                r.put("error", "not_installed");
                call.resolve(r);
                return;
            }
            JSObject r = new JSObject();
            r.put("ok", true);
            call.resolve(r);
        } catch (Exception e) {
            call.reject("Story share failed: " + e.getMessage());
        }
    }
}
