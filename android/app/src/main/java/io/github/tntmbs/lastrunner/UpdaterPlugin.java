package io.github.tntmbs.lastrunner;

import android.content.Intent;
import android.net.Uri;
import androidx.core.content.FileProvider;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.security.MessageDigest;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/** Downloads a newer version from this project's GitHub releases and hands it to Android, which asks the player before installing. */
@CapacitorPlugin(name = "Updater")
public class UpdaterPlugin extends Plugin {

    private static final String SOURCE = "https://github.com/tntmbs/last-runner/releases/download/";
    private final ExecutorService worker = Executors.newSingleThreadExecutor();

    @PluginMethod
    public void version(PluginCall call) {
        JSObject result = new JSObject();
        result.put("code", BuildConfig.VERSION_CODE);
        result.put("name", BuildConfig.VERSION_NAME);
        call.resolve(result);
    }

    @PluginMethod
    public void install(PluginCall call) {
        String url = call.getString("url", "");
        String sha256 = call.getString("sha256", "");
        if (!url.startsWith(SOURCE) || url.contains("..") || sha256.length() != 64) {
            call.reject("Not a Last Runner update");
            return;
        }
        worker.execute(() -> {
            File folder = new File(getContext().getCacheDir(), "updates");
            File file = new File(folder, "last-runner.apk");
            try {
                folder.mkdirs();
                if (!download(url, file).equalsIgnoreCase(sha256)) throw new Exception("The download is damaged");
                Uri uri = FileProvider.getUriForFile(getContext(), getContext().getPackageName() + ".fileprovider", file);
                Intent intent = new Intent(Intent.ACTION_VIEW)
                    .setDataAndType(uri, "application/vnd.android.package-archive")
                    .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
                getContext().startActivity(intent);
                call.resolve();
            } catch (Exception e) {
                file.delete();
                call.reject("Update failed", e);
            }
        });
    }

    /** Saves the file and returns its SHA-256. */
    private String download(String url, File file) throws Exception {
        HttpURLConnection connection = (HttpURLConnection) new URL(url).openConnection();
        connection.setConnectTimeout(15000);
        connection.setReadTimeout(30000);
        try {
            if (connection.getResponseCode() != 200) throw new Exception("HTTP " + connection.getResponseCode());
            long total = connection.getContentLength();
            long done = 0;
            int shown = -1;
            MessageDigest digest = MessageDigest.getInstance("SHA-256");
            try (InputStream in = connection.getInputStream(); FileOutputStream out = new FileOutputStream(file)) {
                byte[] buffer = new byte[16384];
                int n;
                while ((n = in.read(buffer)) > 0) {
                    out.write(buffer, 0, n);
                    digest.update(buffer, 0, n);
                    done += n;
                    int percent = total > 0 ? (int) ((done * 100) / total) : 0;
                    if (percent != shown) {
                        shown = percent;
                        JSObject progress = new JSObject();
                        progress.put("percent", percent);
                        notifyListeners("progress", progress);
                    }
                }
            }
            StringBuilder hex = new StringBuilder();
            for (byte b : digest.digest()) hex.append(String.format("%02x", b));
            return hex.toString();
        } finally {
            connection.disconnect();
        }
    }
}
