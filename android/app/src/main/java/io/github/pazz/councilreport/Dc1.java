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

    /** Live view links, in the order the camera lists them. */
    List<String> liveLinks() throws IOException {
        return all(cmd(2019), "(rtsp://[^<\\s]+)");
    }

    /** Photo names on the card, from FPATH entries under MotorDV/Photo. */
    List<String> photos() throws IOException {
        return all(cmd(3015), "MotorDV\\\\Photo\\\\([^<]+\\.JPG)");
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
