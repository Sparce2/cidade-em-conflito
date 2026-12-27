package com.adao.cidadeemconflito;

import android.app.Activity;
import android.hardware.Sensor;
import android.hardware.SensorEvent;
import android.hardware.SensorEventListener;
import android.hardware.SensorManager;
import android.os.Bundle;
import android.view.GestureDetector;
import android.view.KeyEvent;
import android.view.MotionEvent;
import android.view.View;
import android.widget.Toast;
import android.view.WindowManager;
import android.webkit.WebChromeClient;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;

import java.util.Locale;

/**
 * Cidade em Conflito em APK: o jogo HTML roda numa WebView em tela cheia
 * e o giroscópio nativo do celular é injetado na página como eventos
 * deviceorientation, para a câmera VR girar com a cabeça no VR One Plus.
 */
public class MainActivity extends Activity implements SensorEventListener {
    private WebView web;
    private SensorManager sensors;
    private Sensor rotation;
    private long lastSent = 0;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        hideSystemUi();

        web = new WebView(this);
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setMediaPlaybackRequiresUserGesture(false);
        s.setAllowFileAccess(true);
        web.setWebViewClient(new WebViewClient());
        web.setWebChromeClient(new WebChromeClient());
        setContentView(web);
        web.loadUrl("file:///android_asset/game/index.html");

        // Toque duplo na tela centraliza a visão do VR.
        final GestureDetector gestures = new GestureDetector(this,
                new GestureDetector.SimpleOnGestureListener() {
                    @Override
                    public boolean onDoubleTap(MotionEvent e) {
                        recenterVr();
                        return true;
                    }
                });
        web.setOnTouchListener((v, e) -> {
            gestures.onTouchEvent(e);
            return false; // não bloqueia os toques do jogo
        });

        sensors = (SensorManager) getSystemService(SENSOR_SERVICE);
        if (sensors != null) {
            rotation = sensors.getDefaultSensor(Sensor.TYPE_ROTATION_VECTOR);
            if (rotation == null) {
                rotation = sensors.getDefaultSensor(Sensor.TYPE_GAME_ROTATION_VECTOR);
            }
        }
    }

    private void hideSystemUi() {
        getWindow().getDecorView().setSystemUiVisibility(
                View.SYSTEM_UI_FLAG_FULLSCREEN
                        | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION
                        | View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY
                        | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN
                        | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION
                        | View.SYSTEM_UI_FLAG_LAYOUT_STABLE);
    }

    @Override
    protected void onResume() {
        super.onResume();
        hideSystemUi();
        if (sensors != null && rotation != null) {
            sensors.registerListener(this, rotation, SensorManager.SENSOR_DELAY_GAME);
        }
    }

    @Override
    protected void onPause() {
        super.onPause();
        if (sensors != null) sensors.unregisterListener(this);
    }

    @Override
    public void onSensorChanged(SensorEvent event) {
        long now = System.currentTimeMillis();
        if (now - lastSent < 16) return; // ~60 envios por segundo
        lastSent = now;

        float[] matrix = new float[9];
        SensorManager.getRotationMatrixFromVector(matrix, event.values);
        float[] orientation = new float[3];
        SensorManager.getOrientation(matrix, orientation);

        double azimuth = Math.toDegrees(orientation[0]);
        double pitch = Math.toDegrees(orientation[1]);
        double roll = Math.toDegrees(orientation[2]);

        // Converte para o padrão deviceorientation do navegador.
        // Atenção aos sinais: no Android o pitch é o contrário do beta
        // do navegador (celular em pé: pitch -90, beta +90) e o roll
        // tem o mesmo sinal do gamma. Com os sinais trocados a imagem
        // do VR ficava de cabeça para baixo.
        double alpha = (360.0 - azimuth) % 360.0;
        double beta = -pitch;
        double gamma = roll;

        String js = String.format(Locale.US,
                "(function(a,b,g){"
                        + "['deviceorientationabsolute','deviceorientation'].forEach(function(t){"
                        + "var e=new Event(t);e.alpha=a;e.beta=b;e.gamma=g;e.absolute=true;"
                        + "window.dispatchEvent(e);});"
                        + "})(%.2f,%.2f,%.2f);",
                alpha, beta, gamma);
        web.evaluateJavascript(js, null);
    }

    @Override
    public void onAccuracyChanged(Sensor sensor, int accuracy) {
    }

    /** Centraliza a visão: a direção atual da cabeça vira a frente. */
    private void recenterVr() {
        web.evaluateJavascript(
                "window.VR&&VR.recenter&&VR.recenter();", null);
        Toast.makeText(this, "Visão centralizada", Toast.LENGTH_SHORT).show();
    }

    @Override
    public boolean onKeyDown(int keyCode, KeyEvent event) {
        // Botão de volume para cima também centraliza (útil com o
        // celular já encaixado no VR One Plus).
        if (keyCode == KeyEvent.KEYCODE_VOLUME_UP) {
            recenterVr();
            return true;
        }
        return super.onKeyDown(keyCode, event);
    }

    @Override
    public void onBackPressed() {
        if (web != null && web.canGoBack()) web.goBack();
        else super.onBackPressed();
    }
}
