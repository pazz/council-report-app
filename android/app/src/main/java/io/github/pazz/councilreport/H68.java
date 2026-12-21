package io.github.pazz.councilreport;

import android.net.Network;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.DatagramPacket;
import java.net.DatagramSocket;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.Socket;
import java.nio.charset.StandardCharsets;
import java.text.SimpleDateFormat;
import java.util.ArrayList;
import java.util.Calendar;
import java.util.Date;
import java.util.List;
import java.util.Locale;
import java.util.concurrent.BlockingQueue;
import java.util.concurrent.LinkedBlockingQueue;
import java.util.concurrent.TimeUnit;

/**
 * The bayehngs H68A helmet camera (GeneralPlus chip, "Sports Camera" app), as found in
 * docs/h68-protocol.md. Commands go over UDP: "FDWN" messages to the camera's port 20001, which
 * answers to the phone's port 20001, and 7-byte "JHCMD" messages to its port 20000. The live view
 * (H68Live) is TCP 8080 and downloads are TCP 30000.
 *
 * The phone's ports are fixed, so there is one client per process, shared by the live view and the
 * web app (the camera plugin). Its methods are synchronized: a file list or download switches the
 * camera to playback mode and back, and nothing else may come in between.
 *
 * Only these commands are sent. The camera also knows delete, format and reset: never send them.
 */
final class H68 {
    static final String HOST = "192.168.34.1";
    static final int LIVE_PORT = 8080, FILE_PORT = 30000;

    /** What the camera says about itself (command 0). */
    static final class Status {
        int mode; // 0 camera, 1 playback
        int photos, videos;
    }

    /** A file on the card, from the file list (command 2). */
    static final class Entry {
        String folder, name; // C:\PHOTO\ and PICT0004.jpg
        long size;
        Date time; // by the camera's clock, which the app sets to the phone's

        /** The name the app keeps it under: h68:20261221120218_PICT0004.jpg (the camera reuses names). */
        String ref() {
            return "h68:" + new SimpleDateFormat("yyyyMMddHHmmss", Locale.UK).format(time) + "_" + name;
        }
    }

    private static H68 shared;

    /** The client for the camera on this network (a new one when the network changed). */
    static synchronized H68 on(Network network) throws IOException {
        if (shared != null && shared.network.equals(network)) return shared;
        if (shared != null) shared.close();
        shared = new H68(network);
        return shared;
    }

    private final Network network;
    private final InetAddress camera;
    private final DatagramSocket fdwn, jhcmd;
    private final BlockingQueue<byte[]> answers = new LinkedBlockingQueue<>(64);
    private volatile boolean closed;

    private H68(Network network) throws IOException {
        this.network = network;
        camera = InetAddress.getByName(HOST);
        fdwn = socket(20001);
        try {
            jhcmd = socket(20000);
        } catch (IOException e) {
            fdwn.close();
            throw e;
        }
        Thread rx = new Thread(this::receive, "H68 answers");
        rx.setDaemon(true);
        rx.start();
        Thread drain = new Thread(() -> {
            // The camera's JHCMD answers are not needed; read them so they don't pile up.
            byte[] b = new byte[2048];
            while (!closed) {
                try {
                    jhcmd.receive(new DatagramPacket(b, b.length));
                } catch (IOException e) {
                    if (closed) return;
                }
            }
        }, "H68 20000");
        drain.setDaemon(true);
        drain.start();
    }

    private DatagramSocket socket(int port) throws IOException {
        DatagramSocket s = new DatagramSocket(null);
        s.setReuseAddress(true);
        s.bind(new InetSocketAddress(port));
        network.bindSocket(s);
        return s;
    }

    private void close() {
        closed = true;
        fdwn.close();
        jhcmd.close();
    }

    private void receive() {
        byte[] b = new byte[4096];
        while (!closed) {
            try {
                DatagramPacket p = new DatagramPacket(b, b.length);
                fdwn.receive(p);
                if (p.getLength() < 10 || b[0] != 'F' || b[1] != 'D' || b[2] != 'W' || b[3] != 'N') continue;
                byte[] a = java.util.Arrays.copyOf(b, p.getLength());
                if (!answers.offer(a)) {
                    answers.poll();
                    answers.offer(a);
                }
            } catch (IOException e) {
                if (closed) return;
            }
        }
    }

    // ---- messages

    private static byte[] fdwnMessage(int cmd, int sub, int length, byte[] data) {
        byte[] m = new byte[10 + data.length];
        m[0] = 'F';
        m[1] = 'D';
        m[2] = 'W';
        m[3] = 'N';
        m[4] = (byte) cmd;
        m[5] = (byte) (cmd >> 8);
        m[6] = (byte) sub;
        m[7] = (byte) (sub >> 8);
        m[8] = (byte) length;
        m[9] = (byte) (length >> 8);
        System.arraycopy(data, 0, m, 10, data.length);
        return m;
    }

    private void send(byte[] m) throws IOException {
        fdwn.send(new DatagramPacket(m, m.length, camera, 20001));
    }

    private void jh(int a, int b) throws IOException {
        byte[] m = { 'J', 'H', 'C', 'M', 'D', (byte) a, (byte) b };
        jhcmd.send(new DatagramPacket(m, m.length, camera, 20000));
    }

    private static int cmdOf(byte[] a) {
        return (a[4] & 0xff) | (a[5] & 0xff) << 8;
    }

    private static int u16(byte[] a, int at) {
        return (a[at] & 0xff) | (a[at + 1] & 0xff) << 8;
    }

    private static long u32(byte[] a, int at) {
        return (u16(a, at) | (long) u16(a, at + 2) << 16) & 0xffffffffL;
    }

    /** Sends a message and waits for the camera's answer with the same command number (sent twice if need be). */
    private byte[] ask(byte[] message, long ms) throws IOException {
        int cmd = cmdOf(message);
        answers.clear();
        long until = System.currentTimeMillis() + ms;
        boolean again = true;
        send(message);
        try {
            while (true) {
                long left = until - System.currentTimeMillis();
                if (left <= 0) throw new IOException("The camera did not answer.");
                byte[] a = answers.poll(Math.min(left, ms / 2), TimeUnit.MILLISECONDS);
                if (a != null && cmdOf(a) == cmd) return a;
                if (a == null && again) {
                    again = false;
                    send(message);
                }
            }
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            throw new IOException("Interrupted.");
        }
    }

    // ---- commands

    synchronized Status status() throws IOException {
        byte[] a = ask(fdwnMessage(0, 1, 0, new byte[0]), 1500);
        if (a.length < 24) throw new IOException("The camera sent a short status.");
        Status s = new Status();
        s.mode = a[10] & 0xff;
        s.videos = (int) u32(a, 12);
        s.photos = (int) u32(a, 20);
        return s;
    }

    private long modeChangedAt; // when the camera last switched modes
    private int playbackDepth; // nested playback() calls

    /** Camera mode (0) or playback mode (1), waiting until the camera reports it. */
    synchronized void setMode(int mode) throws IOException {
        for (int i = 0; i < 10; i++) {
            send(fdwnMessage(1, 1, 1, new byte[] { (byte) mode }));
            sleep(100);
            if (status().mode == mode) {
                modeChangedAt = System.currentTimeMillis();
                return;
            }
            sleep(150);
        }
        throw new IOException("The camera did not switch to " + (mode == 1 ? "playback" : "camera") + " mode.");
    }

    /** Sets the camera's clock to the phone's, as Sports Camera does when its live view opens. */
    synchronized void setClock(Date now) throws IOException {
        Calendar c = Calendar.getInstance();
        c.setTime(now);
        byte[] t = {
            (byte) (c.get(Calendar.YEAR) - 2000), (byte) (c.get(Calendar.MONTH) + 1), (byte) c.get(Calendar.DAY_OF_MONTH),
            (byte) c.get(Calendar.HOUR_OF_DAY), (byte) c.get(Calendar.MINUTE), (byte) c.get(Calendar.SECOND),
        };
        byte[] d = new byte[16];
        System.arraycopy(t, 0, d, 0, 6);
        d[8] = 0x52;
        d[9] = (byte) 0x91;
        System.arraycopy(t, 0, d, 10, 6);
        send(fdwnMessage(0x20, 1, 16, d));
    }

    /** The messages Sports Camera sends before it opens TCP 8080 (docs/h68-protocol.md, "Live view"). */
    synchronized void startLive() throws IOException {
        send(fdwnMessage(0x20, 0x2c, 8, new byte[] { 1, 0, 0, 0 }));
        if (status().mode != 0) setMode(0);
        // A stream connection opened while the camera is still switching modes gets nothing.
        long wait = modeChangedAt + 1500 - System.currentTimeMillis();
        if (wait > 0) sleep(wait);
        setClock(new Date());
        jh(0x10, 0);
        sleep(25);
        jh(0x20, 0);
        keepLive();
    }

    /** Keeps the live stream coming; sent every few seconds while it runs. */
    void keepLive() throws IOException {
        jh(0xd0, 0x01);
    }

    /** Takes a full-size photo on the card (the camera keeps recording). */
    void takePhoto() throws IOException {
        jh(0x00, 0x01);
    }

    interface Job<T> {
        T run() throws IOException;
    }

    /**
     * Runs {@code job} in playback mode (needed for the file list and downloads: in camera mode
     * the list comes back empty and downloads send nothing), then back to camera mode. Nested
     * calls switch only once.
     */
    synchronized <T> T playback(Job<T> job) throws IOException {
        if (playbackDepth++ == 0) {
            try {
                setMode(1);
            } catch (IOException e) {
                playbackDepth = 0;
                throw e;
            }
        }
        try {
            return job.run();
        } finally {
            if (--playbackDepth == 0) setMode(0);
        }
    }

    /** The photos numbered from {@code first} (1 is the oldest) to the last. */
    synchronized List<Entry> photos(int first) throws IOException {
        return playback(() -> {
            int count = status().photos;
            List<Entry> out = new ArrayList<>();
            // Pages of 10, as Sports Camera asks (from the oldest; the last page ends at the newest).
            for (int to = count; to >= Math.max(1, first); to -= 10) {
                int from = Math.max(1, to - 9);
                List<Entry> page = page(from, to);
                for (int i = 0; i < page.size(); i++) if (from + i >= first) out.add(page.get(i));
                if (from <= first) break;
            }
            out.sort((x, y) -> x.time.compareTo(y.time));
            return out;
        });
    }

    // Photos from..to of the list (the request names the first and the last, not a count);
    // an answer without entries is asked again.
    private List<Entry> page(int from, int to) throws IOException {
        byte[] q = { (byte) from, (byte) (from >> 8), (byte) to, (byte) (to >> 8) };
        for (int attempt = 0; ; attempt++) {
            byte[] a = ask(fdwnMessage(2, 3, 4, q), 2000); // 3: photos
            List<Entry> out = new ArrayList<>();
            if (a.length >= 14) {
                int lo = u16(a, 10), hi = u16(a, 12);
                for (int i = 0; i <= hi - lo; i++) {
                    int at = 14 + i * 68;
                    if (at + 68 > a.length) break;
                    Entry e = new Entry();
                    e.folder = text(a, at, 24);
                    Calendar c = Calendar.getInstance();
                    c.clear();
                    c.set(u16(a, at + 24), (a[at + 26] & 0xff) - 1, a[at + 27] & 0xff, a[at + 28] & 0xff, a[at + 29] & 0xff, a[at + 30] & 0xff);
                    e.time = c.getTime();
                    e.size = u32(a, at + 32);
                    e.name = text(a, at + 36, 32);
                    if (!e.name.isEmpty() && e.size > 0) out.add(e);
                }
            }
            if (!out.isEmpty()) return out;
            android.util.Log.w("H68", "photo list " + from + "-" + to + ": " + hex(a));
            if (attempt >= 4) throw new IOException("The camera sent no photo list.");
            sleep(500);
        }
    }

    private static String hex(byte[] a) {
        StringBuilder b = new StringBuilder();
        for (int i = 0; i < Math.min(a.length, 40); i++) b.append(String.format(Locale.ROOT, "%02x ", a[i]));
        return b.toString().trim();
    }

    /** Copies a file from the card. */
    synchronized void download(Entry e, File to) throws IOException {
        playback(() -> {
            fetch(e, to);
            return null;
        });
    }

    private void fetch(Entry e, File to) throws IOException {
        try (Socket s = network.getSocketFactory().createSocket()) {
            s.connect(new InetSocketAddress(HOST, FILE_PORT), 3000);
            s.setSoTimeout(8000);
            byte[] d = new byte[64];
            byte[] folder = e.folder.getBytes(StandardCharsets.US_ASCII), name = e.name.getBytes(StandardCharsets.US_ASCII);
            System.arraycopy(folder, 0, d, 0, Math.min(31, folder.length));
            System.arraycopy(name, 0, d, 32, Math.min(31, name.length));
            send(fdwnMessage(0x0a, 1, 0x40, d));
            InputStream in = s.getInputStream();
            long left = e.size;
            byte[] buf = new byte[64 * 1024];
            try (OutputStream out = new FileOutputStream(to)) {
                while (left > 0) {
                    int r = in.read(buf, 0, (int) Math.min(buf.length, left));
                    if (r < 0) throw new IOException("The camera stopped sending " + e.name + ".");
                    out.write(buf, 0, r);
                    left -= r;
                }
            }
        } catch (IOException x) {
            //noinspection ResultOfMethodCallIgnored
            to.delete();
            throw x;
        }
    }

    private static String text(byte[] a, int at, int max) {
        int n = 0;
        while (n < max && a[at + n] != 0) n++;
        return new String(a, at, n, StandardCharsets.US_ASCII);
    }

    private static void sleep(long ms) throws IOException {
        try {
            Thread.sleep(ms);
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            throw new IOException("Interrupted.");
        }
    }
}
