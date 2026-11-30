package ai.leadhood.app;

import android.annotation.SuppressLint;
import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.graphics.Typeface;
import android.net.Uri;
import android.os.Bundle;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.webkit.CookieManager;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.FrameLayout;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.ProgressBar;
import android.widget.TextView;

/**
 * Leadhood for Android: the Leadhood web app (BuildConfig.LEADHOOD_URL) in a full-screen view,
 * signed in with the same account. Links to other sites open in the browser. While the free
 * server wakes up, a waiting screen shows; when the network fails, a retry screen.
 */
public class MainActivity extends Activity {
    private WebView web;
    private View waiting;
    private View offline;
    private String home;

    @SuppressLint("SetJavaScriptEnabled")
    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        home = BuildConfig.LEADHOOD_URL.replaceAll("/+$", "");

        FrameLayout root = new FrameLayout(this);
        root.setBackgroundColor(color(R.color.leadhood_bg));

        web = new WebView(this);
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true); // the web app keeps its sign-in in localStorage
        s.setDatabaseEnabled(true);
        s.setLoadWithOverviewMode(true);
        s.setUseWideViewPort(true);
        s.setUserAgentString(s.getUserAgentString() + " LeadhoodAndroid/" + BuildConfig.VERSION_NAME);
        CookieManager.getInstance().setAcceptCookie(true);
        CookieManager.getInstance().setAcceptThirdPartyCookies(web, true);
        web.setWebChromeClient(new WebChromeClient());
        web.setWebViewClient(new Client());
        root.addView(web, match());

        waiting = buildWaiting();
        root.addView(waiting, match());
        offline = buildOffline();
        offline.setVisibility(View.GONE);
        root.addView(offline, match());

        setContentView(root);

        if (savedInstanceState != null) {
            web.restoreState(savedInstanceState);
            waiting.setVisibility(View.GONE);
        } else {
            web.loadUrl(home + "/dashboard/prospecting");
        }
    }

    @Override
    protected void onSaveInstanceState(Bundle outState) {
        super.onSaveInstanceState(outState);
        web.saveState(outState);
    }

    @Override
    public void onBackPressed() {
        if (web.canGoBack()) web.goBack();
        else super.onBackPressed();
    }

    private class Client extends WebViewClient {
        @Override
        public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
            Uri url = request.getUrl();
            Uri base = Uri.parse(home);
            if (base.getHost() != null && base.getHost().equalsIgnoreCase(url.getHost())) return false;
            // Another site (Scrapingdog, a company's website, a source page): the browser.
            try {
                startActivity(new Intent(Intent.ACTION_VIEW, url));
            } catch (ActivityNotFoundException ignored) {
                // No browser installed: stay on the page.
            }
            return true;
        }

        @Override
        public void onPageFinished(WebView view, String url) {
            waiting.setVisibility(View.GONE);
        }

        @Override
        public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
            if (request.isForMainFrame()) {
                waiting.setVisibility(View.GONE);
                offline.setVisibility(View.VISIBLE);
            }
        }
    }

    private View buildWaiting() {
        LinearLayout box = column();
        ImageView logo = new ImageView(this);
        logo.setImageResource(R.mipmap.ic_launcher_foreground);
        box.addView(logo, new LinearLayout.LayoutParams(dp(132), dp(132)));
        box.addView(text(getString(R.string.waking), 20, true, R.color.leadhood_ink));
        box.addView(text(getString(R.string.waking_detail), 14, false, R.color.leadhood_dim));
        ProgressBar bar = new ProgressBar(this);
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(dp(36), dp(36));
        lp.topMargin = dp(20);
        box.addView(bar, lp);
        return box;
    }

    private View buildOffline() {
        LinearLayout box = column();
        box.addView(text(getString(R.string.offline_title), 20, true, R.color.leadhood_ink));
        box.addView(text(getString(R.string.offline_detail), 14, false, R.color.leadhood_dim));
        Button retry = new Button(this);
        retry.setText(R.string.retry);
        retry.setAllCaps(false);
        retry.setTextColor(color(R.color.leadhood_ink));
        retry.setBackgroundColor(color(R.color.leadhood_brand));
        retry.setOnClickListener(v -> {
            offline.setVisibility(View.GONE);
            waiting.setVisibility(View.VISIBLE);
            web.reload();
        });
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        lp.topMargin = dp(20);
        box.addView(retry, lp);
        return box;
    }

    private LinearLayout column() {
        LinearLayout box = new LinearLayout(this);
        box.setOrientation(LinearLayout.VERTICAL);
        box.setGravity(Gravity.CENTER);
        box.setPadding(dp(32), dp(32), dp(32), dp(32));
        box.setBackgroundColor(color(R.color.leadhood_bg));
        box.setClickable(true); // nothing behind it reacts to taps
        return box;
    }

    private TextView text(String value, int sp, boolean bold, int colorRes) {
        TextView t = new TextView(this);
        t.setText(value);
        t.setTextSize(sp);
        t.setGravity(Gravity.CENTER);
        t.setTextColor(color(colorRes));
        if (bold) t.setTypeface(Typeface.DEFAULT_BOLD);
        t.setPadding(0, dp(6), 0, 0);
        return t;
    }

    private FrameLayout.LayoutParams match() {
        return new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT);
    }

    private int color(int res) {
        return getResources().getColor(res, getTheme());
    }

    private int dp(int v) {
        return Math.round(v * getResources().getDisplayMetrics().density);
    }
}
