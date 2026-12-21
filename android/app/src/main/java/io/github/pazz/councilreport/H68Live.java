package io.github.pazz.councilreport;

import android.media.MediaCodec;
import android.media.MediaFormat;
import android.net.Network;
import android.util.Log;
import android.view.Surface;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.InetSocketAddress;
import java.net.Socket;
import java.nio.ByteBuffer;

/**
 * The H68's live view: TCP 8080 carries a raw H.264 Annex B stream (1088×624, about 18 frames a
 * second) with no framing, decoded here with MediaCodec straight onto a surface. The stream may
 * start between key frames: nothing is decoded before an SPS, a PPS and then a key frame.
 */
final class H68Live {
    interface Listener {
        /** On the decoder's thread, for each picture shown. */
        void onFrame(int width, int height);
    }

    private final Network network;
    private final Listener listener;
    private volatile Surface surface;
    private volatile boolean running = true;
    private volatile Socket socket;
    private final Thread thread;

    H68Live(Network network, Surface surface, Listener listener) {
        this.network = network;
        this.surface = surface;
        this.listener = listener;
        thread = new Thread(this::run, "H68 live");
        thread.start();
    }

    /** A new surface (the screen was rebuilt): the decoder starts again on it at the next key frame. */
    void setSurface(Surface s) {
        surface = s;
    }

    void stop() {
        running = false;
        Socket s = socket;
        if (s != null) {
            try {
                s.close();
            } catch (IOException ignored) {
                // closing anyway
            }
        }
        thread.interrupt();
    }

    // ---- the decoder thread

    private MediaCodec codec;
    private Surface codecSurface;
    private byte[] sps, pps;
    private boolean keyFrameSeen;
    private long pts;
    private final MediaCodec.BufferInfo info = new MediaCodec.BufferInfo();
    private final ByteArrayOutputStream unit = new ByteArrayOutputStream(); // the access unit being gathered
    private boolean unitHasPicture, unitIsKey;
    private int width = 1088, height = 624;

    private void run() {
        try {
            // A connection that brings nothing within 1.5 s is tried again, after a short pause: one
            // refused at once (the camera in playback mode, the link gone) would otherwise spin.
            while (running && !stream()) {
                Log.i("H68Live", "no data, connecting again");
                try {
                    Thread.sleep(300);
                } catch (InterruptedException e) {
                    return; // stopped
                }
            }
        } finally {
            release();
        }
    }

    /** One connection; false if it brought no data at all. */
    private boolean stream() {
        boolean any = false;
        try (Socket s = network.getSocketFactory().createSocket()) {
            socket = s;
            s.setReceiveBufferSize(1 << 20);
            s.connect(new InetSocketAddress(H68.HOST, H68.LIVE_PORT), 3000);
            s.setSoTimeout(1500);
            // Never shut the output down: the camera stops sending to a half-closed connection.
            InputStream in = s.getInputStream();
            Log.i("H68Live", "connected");
            byte[] buf = new byte[1 << 20];
            int len = 0, nalStart = -1;
            while (running) {
                if (len == buf.length) {
                    // One NAL unit larger than the buffer: drop what there is and look for the next.
                    len = 0;
                    nalStart = -1;
                }
                int r = in.read(buf, len, buf.length - len);
                if (r < 0) break;
                if (!any) {
                    any = true;
                    s.setSoTimeout(4000);
                }
                int from = Math.max(0, len - 3);
                len += r;
                // Split at start codes (00 00 01; a 4-byte one leaves a zero, trimmed below).
                for (int i = from; i + 2 < len; i++) {
                    if (buf[i] != 0 || buf[i + 1] != 0 || buf[i + 2] != 1) continue;
                    if (nalStart >= 0) {
                        int end = i;
                        while (end > nalStart && buf[end - 1] == 0) end--;
                        if (end > nalStart) nal(buf, nalStart, end - nalStart);
                    }
                    nalStart = i + 3;
                    i += 2;
                }
                // Keep only the unfinished NAL unit (before the first start code: the last 3 bytes).
                int keep = nalStart >= 0 ? nalStart : Math.max(0, len - 3);
                System.arraycopy(buf, keep, buf, 0, len - keep);
                len -= keep;
                if (nalStart >= 0) nalStart = 0;
            }
        } catch (IOException e) {
            if (running && any) Log.w("H68Live", "stream: " + e.getMessage());
        }
        return any || !running;
    }

    private void nal(byte[] b, int at, int n) {
        int type = b[at] & 0x1f;
        if (type == 7) sps = startCoded(b, at, n);
        else if (type == 8) pps = startCoded(b, at, n);
        // A new access unit starts with an AUD, SPS, PPS or SEI, or with a slice whose first macroblock is 0.
        boolean picture = type >= 1 && type <= 5;
        boolean starts = type == 9 || type == 7 || type == 8 || type == 6 || (picture && n > 1 && (b[at + 1] & 0x80) != 0);
        if (starts && unitHasPicture) flush();
        unit.write(0);
        unit.write(0);
        unit.write(0);
        unit.write(1);
        unit.write(b, at, n);
        if (picture) unitHasPicture = true;
        if (type == 5) unitIsKey = true;
    }

    private static byte[] startCoded(byte[] b, int at, int n) {
        byte[] out = new byte[n + 4];
        out[3] = 1;
        System.arraycopy(b, at, out, 4, n);
        return out;
    }

    private void flush() {
        byte[] au = unit.toByteArray();
        boolean key = unitIsKey;
        unit.reset();
        unitHasPicture = false;
        unitIsKey = false;
        try {
            decode(au, key);
        } catch (IllegalStateException | IllegalArgumentException e) {
            Log.w("H68Live", "decoder: " + e);
            release(); // started again at the next key frame
        }
    }

    private void decode(byte[] au, boolean key) {
        Surface s = surface;
        if (s == null || !s.isValid()) {
            if (codec != null || pts == 0) Log.i("H68Live", "no surface to show it on");
            release();
            pts = 1;
            return;
        }
        if (codec != null && s != codecSurface) {
            codec.setOutputSurface(s);
            codecSurface = s;
        }
        if (codec == null) {
            if (!key || sps == null || pps == null) return;
            try {
                MediaFormat f = MediaFormat.createVideoFormat(MediaFormat.MIMETYPE_VIDEO_AVC, width, height);
                f.setByteBuffer("csd-0", ByteBuffer.wrap(sps));
                f.setByteBuffer("csd-1", ByteBuffer.wrap(pps));
                if (android.os.Build.VERSION.SDK_INT >= 30) f.setInteger(MediaFormat.KEY_LOW_LATENCY, 1);
                codec = MediaCodec.createDecoderByType(MediaFormat.MIMETYPE_VIDEO_AVC);
                codec.configure(f, s, null, 0);
                codec.start();
                Log.i("H68Live", "decoding with " + codec.getName());
                codecSurface = s;
                keyFrameSeen = false;
            } catch (IOException e) {
                Log.w("H68Live", "no H.264 decoder: " + e.getMessage());
                codec = null;
                return;
            }
        }
        if (!keyFrameSeen && !key) return;
        keyFrameSeen = true;
        int in = codec.dequeueInputBuffer(20_000);
        if (in >= 0) {
            ByteBuffer b = codec.getInputBuffer(in);
            if (b != null && b.capacity() >= au.length) {
                b.clear();
                b.put(au);
                codec.queueInputBuffer(in, 0, au.length, pts, 0);
            } else {
                codec.queueInputBuffer(in, 0, 0, pts, 0);
            }
            pts += 55_555;
        }
        for (int out; (out = codec.dequeueOutputBuffer(info, 0)) != MediaCodec.INFO_TRY_AGAIN_LATER; ) {
            if (out == MediaCodec.INFO_OUTPUT_FORMAT_CHANGED) {
                MediaFormat f = codec.getOutputFormat();
                if (f.containsKey("crop-right")) {
                    width = f.getInteger("crop-right") - f.getInteger("crop-left") + 1;
                    height = f.getInteger("crop-bottom") - f.getInteger("crop-top") + 1;
                } else {
                    width = f.getInteger(MediaFormat.KEY_WIDTH);
                    height = f.getInteger(MediaFormat.KEY_HEIGHT);
                }
            } else if (out >= 0) {
                codec.releaseOutputBuffer(out, true);
                listener.onFrame(width, height);
            }
        }
    }

    private void release() {
        if (codec == null) return;
        try {
            codec.stop();
        } catch (IllegalStateException ignored) {
            // released anyway
        }
        codec.release();
        codec = null;
        codecSurface = null;
    }
}
