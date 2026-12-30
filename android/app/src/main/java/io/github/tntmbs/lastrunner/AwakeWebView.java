package io.github.tntmbs.lastrunner;

import android.content.Context;
import android.util.AttributeSet;
import android.view.View;
import com.getcapacitor.CapacitorWebView;

/**
 * WebView pauses a page that has been hidden for a minute, which would stop a player's location with the phone in a pocket.
 * So the page is never told that it is hidden. MainActivity sends "appaway" and "appback" instead.
 */
public class AwakeWebView extends CapacitorWebView {

    public AwakeWebView(Context context, AttributeSet attrs) {
        super(context, attrs);
    }

    @Override
    protected void onWindowVisibilityChanged(int visibility) {
        super.onWindowVisibilityChanged(View.VISIBLE);
    }
}
