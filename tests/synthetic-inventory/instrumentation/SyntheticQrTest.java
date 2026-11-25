package com.onenie.control.synthetic.qrtest;

import android.app.Activity;
import android.app.Instrumentation;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.os.Bundle;
import java.io.InputStream;
import java.util.List;
import java.util.concurrent.TimeUnit;

/** Reads the synthetic PNG using ML Kit from the target APK. */
public final class SyntheticQrTest extends Instrumentation {
    @Override public void onCreate(Bundle arguments) {
        super.onCreate(arguments);
        start();
    }

    @Override public void onStart() {
        Bundle report = new Bundle();
        try {
            if (!"com.onenie.control.synthetic".equals(getTargetContext().getPackageName())) {
                throw new IllegalStateException("Unexpected target");
            }
            try (InputStream source = getContext().getAssets().open("vin-001.png")) {
                Bitmap bitmap = BitmapFactory.decodeStream(source);
                if (bitmap == null) throw new IllegalStateException("Invalid fixture");
                try {
                    checkBarcode(bitmap);
                } finally {
                    bitmap.recycle();
                }
            }
            report.putString("result", "PASS: one QR decoded as SYNTH000000000001");
            finish(Activity.RESULT_OK, report);
        } catch (Throwable error) {
            while (error.getCause() != null) error = error.getCause();
            report.putString("result", "FAIL: " + error);
            finish(Activity.RESULT_CANCELED, report);
        }
    }

    private void checkBarcode(Bitmap bitmap) throws Exception {
        ClassLoader loader = getTargetContext().getClassLoader();
        Class<?> input = loader.loadClass("com.google.mlkit.vision.common.InputImage");
        Class<?> scanning = loader.loadClass("com.google.mlkit.vision.barcode.BarcodeScanning");
        Class<?> scannerApi = loader.loadClass("com.google.mlkit.vision.barcode.BarcodeScanner");
        Class<?> barcodeApi = loader.loadClass("com.google.mlkit.vision.barcode.common.Barcode");
        Class<?> task = loader.loadClass("com.google.android.gms.tasks.Task");
        Class<?> tasks = loader.loadClass("com.google.android.gms.tasks.Tasks");

        Object image = input.getMethod("fromBitmap", Bitmap.class, int.class).invoke(null, bitmap, 0);
        Object scanner = scanning.getMethod("getClient").invoke(null);
        try {
            Object detection = scannerApi.getMethod("process", input).invoke(scanner, image);
            List<?> barcodes = (List<?>) tasks.getMethod("await", task, long.class, TimeUnit.class)
                    .invoke(null, detection, 30L, TimeUnit.SECONDS);
            if (barcodes.size() != 1) throw new AssertionError("Expected one barcode, found " + barcodes.size());
            Object barcode = barcodes.get(0);
            Object format = barcodeApi.getMethod("getFormat").invoke(barcode);
            Object value = barcodeApi.getMethod("getRawValue").invoke(barcode);
            if (!barcodeApi.getField("FORMAT_QR_CODE").get(null).equals(format)
                    || !"SYNTH000000000001".equals(value)) {
                throw new AssertionError("Unexpected barcode format or VIN");
            }
        } finally {
            scannerApi.getMethod("close").invoke(scanner);
        }
    }
}
