package io.github.pazz.councilreport;

import android.net.Network;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/** The Techalogic DC-1's HTTP commands (docs/dc1-protocol.md), sent over the camera's own Wi-Fi network. */
final class Dc1 {
    static final String HOST = "http://192.168.1.254";
    private final Network network;

    Dc1(Network network) {
        this.network = network;
    }

    String cmd(int cmd, String extra) throws IOException {
        String reply = new String(read(HOST + "/?custom=1&cmd=" + cmd + extra), StandardCharsets.UTF_8);
        Matcher status = Pattern.compile("<Status>(-?\\d+)</Status>").matcher(reply);
        if (status.find() && status.group(1).startsWith("-")) throw new IOException("Camera refused command " + cmd + " (" + status.group(1) + ")");
        return reply;
    }

    String cmd(int cmd) throws IOException {
        return cmd(cmd, "");
    }

    /** The text of a command's String element, e.g. the MAC address from 9091. */
    String string(int cmd) throws IOException {
        Matcher m = Pattern.compile("<String>([^<]*)</String>").matcher(cmd(cmd));
        return m.find() ? m.group(1).trim() : "";
    }

    /** Live view links, in the order the camera lists them. */
    List<String> liveLinks() throws IOException {
        // The DC-1 lists a movie and a photo link, both the same stream; the camera serves it once.
        return new ArrayList<>(new java.util.LinkedHashSet<>(all(cmd(2019), "(rtsp://[^<\\s]+)")));
    }

    /** Photo names on the card, from FPATH entries under MotorDV/Photo. */
    List<String> photos() throws IOException {
        return all(cmd(3015), "MotorDV\\\\Photo\\\\([^<]+\\.JPG)");
    }

    /**
     * The address to give Media3 for a live view link. The camera's LIVE555 server names a new
     * stream on every DESCRIBE (Content-Base rtsp://192.168.1.254/00000086/, then .../00000087/,
     * counting in hex) and refuses PLAY on any other address with 404. Media3 sends PLAY to the
     * address it was given, not to the Content-Base (Viidure uses the Content-Base). So: DESCRIBE
     * once to learn the count, and give Media3 the next name; its own DESCRIBE then gets that one.
     */
    String playable(String link) throws IOException {
        java.net.URI u = java.net.URI.create(link);
        try (java.net.Socket s = network.getSocketFactory().createSocket()) {
            s.connect(new java.net.InetSocketAddress(u.getHost(), u.getPort() > 0 ? u.getPort() : 554), 3000);
            s.setSoTimeout(5000);
            s.getOutputStream().write(("DESCRIBE " + link + " RTSP/1.0\r\nCSeq: 1\r\nAccept: application/sdp\r\n\r\n")
                .getBytes(StandardCharsets.US_ASCII));
            java.io.BufferedReader in = new java.io.BufferedReader(new java.io.InputStreamReader(s.getInputStream(), StandardCharsets.US_ASCII));
            for (String line; (line = in.readLine()) != null && !line.isEmpty(); ) {
                java.util.regex.Matcher m = Pattern.compile("(?i)^Content-Base:\\s*(rtsp://[^/]+/)([0-9A-F]{8})/").matcher(line);
                if (m.find()) return m.group(1) + String.format(Locale.ROOT, "%08X", Long.parseLong(m.group(2), 16) + 1) + "/";
            }
        }
        return link;
    }

    /** Photo names on the card, from the folder page: 1 s, against 2.5 s for 3015, which lists the videos too. */
    List<String> photoFolder() throws IOException {
        try {
            return all(new String(read(HOST + "/MotorDV/Photo/"), java.nio.charset.StandardCharsets.UTF_8), "<b>([^<]+\\.JPG)</b>");
        } catch (java.io.FileNotFoundException e) {
            return new java.util.ArrayList<>(); // no photo taken yet: the camera makes the folder with the first
        }
    }

    void download(String name, File to) throws IOException {
        try (OutputStream out = new FileOutputStream(to)) {
            out.write(read(HOST + "/MotorDV/Photo/" + name));
        }
    }

    private byte[] read(String url) throws IOException {
        HttpURLConnection c = (HttpURLConnection) network.openConnection(new URL(url));
        c.setConnectTimeout(3000);
        c.setReadTimeout(8000);
        try (InputStream in = c.getInputStream()) {
            java.io.ByteArrayOutputStream buf = new java.io.ByteArrayOutputStream();
            byte[] chunk = new byte[16384];
            for (int n; (n = in.read(chunk)) > 0; ) buf.write(chunk, 0, n);
            return buf.toByteArray();
        } finally {
            c.disconnect();
        }
    }

    private static List<String> all(String text, String regex) {
        List<String> out = new ArrayList<>();
        Matcher m = Pattern.compile(regex).matcher(text);
        while (m.find()) out.add(m.group(1));
        return out;
    }
}
