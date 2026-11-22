package com.sweet.app;

import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.ColorFilter;
import android.graphics.Paint;
import android.graphics.PixelFormat;
import android.graphics.Rect;
import android.graphics.drawable.Drawable;

import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/**
 * Paints the strips behind the phone's status bar and navigation bar with
 * Sweet's theme colours (the web version does the same with the
 * theme-color meta tag, which app WebViews ignore).
 *
 * Capacitor's SystemBars ("native" insets) pads the window's decor view so
 * the page sits between the bars; the decor view's own background shows
 * through that padding. We give it a drawable whose top half is the status
 * bar colour and bottom half the navigation bar colour. The page covers the
 * middle, so only the two strips are ever visible.
 *
 * Called from src/lib/native/systemBars.ts.
 */
@CapacitorPlugin(name = "SweetChrome")
public class SweetChromePlugin extends Plugin {

    @PluginMethod
    public void setBarColors(PluginCall call) {
        final int top;
        final int bottom;
        try {
            top = Color.parseColor(call.getString("top", "#FFF0F5"));
            bottom = Color.parseColor(call.getString("bottom", "#FFF0F5"));
        } catch (IllegalArgumentException e) {
            call.reject("Not a colour");
            return;
        }
        getBridge().executeOnMainThread(() -> {
            getActivity().getWindow().getDecorView().setBackground(new SplitColorDrawable(top, bottom));
            call.resolve();
        });
    }

    private static final class SplitColorDrawable extends Drawable {
        private final Paint paint = new Paint();
        private final int top;
        private final int bottom;

        SplitColorDrawable(int top, int bottom) {
            this.top = top;
            this.bottom = bottom;
        }

        @Override
        public void draw(Canvas canvas) {
            Rect b = getBounds();
            int middle = b.top + b.height() / 2;
            paint.setColor(top);
            canvas.drawRect(b.left, b.top, b.right, middle, paint);
            paint.setColor(bottom);
            canvas.drawRect(b.left, middle, b.right, b.bottom, paint);
        }

        @Override
        public void setAlpha(int alpha) {}

        @Override
        public void setColorFilter(ColorFilter colorFilter) {}

        @Override
        @SuppressWarnings("deprecation")
        public int getOpacity() {
            return PixelFormat.OPAQUE;
        }
    }
}
