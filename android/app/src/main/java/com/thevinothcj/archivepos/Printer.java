package com.thevinothcj.archivepos;

import android.content.Context;
import android.net.ConnectivityManager;
import android.net.LinkAddress;
import android.net.LinkProperties;
import android.net.Network;
import android.net.NetworkCapabilities;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.Inet4Address;
import java.net.InetSocketAddress;
import java.net.Socket;
import java.net.SocketTimeoutException;
import java.util.List;
import java.util.TreeMap;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;

/** Carries bytes to a receipt printer on the shop's own network, and finds printers there. It never talks to anything on the internet. */
final class Printer {
    static final class Unreachable extends IOException { }
    private static final int PORT = 9100;

    /** Only addresses that exist inside a home or shop network */
    static boolean isLocal(String host) {
        if (!host.matches("\\d{1,3}(\\.\\d{1,3}){3}")) return false;
        String[] s = host.split("\\.");
        int[] p = new int[4];
        for (int i = 0; i < 4; i++) if ((p[i] = Integer.parseInt(s[i])) > 255) return false;
        return p[0] == 10 || (p[0] == 172 && p[1] >= 16 && p[1] <= 31) || (p[0] == 192 && p[1] == 168) || (p[0] == 169 && p[1] == 254);
    }

    /** The shop's Wi-Fi or cable. Without this Android may send the bill over mobile data when the Wi-Fi has no internet. */
    private static Network shop(Context c) {
        ConnectivityManager m = c.getSystemService(ConnectivityManager.class);
        for (Network n : m.getAllNetworks()) {
            NetworkCapabilities k = m.getNetworkCapabilities(n);
            if (k != null && !k.hasTransport(NetworkCapabilities.TRANSPORT_VPN) && (k.hasTransport(NetworkCapabilities.TRANSPORT_WIFI) || k.hasTransport(NetworkCapabilities.TRANSPORT_ETHERNET))) return n;
        }
        return null;
    }

    private static Socket open(Network n, String host, int ms) throws IOException {
        Socket s = new Socket();
        try {
            if (n != null) n.bindSocket(s);
            s.connect(new InetSocketAddress(host, PORT), ms);
            return s;
        } catch (IOException e) { try { s.close(); } catch (IOException x) { /* already closed */ } throw e; }
    }

    /** Sends the bytes, then waits up to wait ms for expect bytes back. No reply is not an error here: the page decides what it means. */
    static byte[] send(Context c, String host, byte[] data, int expect, int wait, int connect) throws IOException {
        Network n = shop(c);
        Socket s = null;
        long until = System.currentTimeMillis() + connect;
        // the printer takes one caller at a time, so a busy moment is tried again until the time is up
        while (s == null) {
            int left = (int) (until - System.currentTimeMillis());
            if (left <= 0) throw new Unreachable();
            try { s = open(n, host, left); }
            catch (IOException e) { try { Thread.sleep(300); } catch (InterruptedException x) { throw new Unreachable(); } }
        }
        try (Socket k = s) {
            ByteArrayOutputStream got = new ByteArrayOutputStream();
            try { k.getOutputStream().write(data); k.getOutputStream().flush(); } catch (IOException e) { throw new Unreachable(); }
            try {
                InputStream in = k.getInputStream();
                byte[] b = new byte[256];
                long end = System.currentTimeMillis() + wait;
                while (got.size() < expect) {
                    int left = (int) (end - System.currentTimeMillis());
                    if (left <= 0) break;
                    k.setSoTimeout(left);
                    int r = in.read(b);
                    if (r < 0) break;
                    got.write(b, 0, r);
                }
            } catch (SocketTimeoutException e) { /* no answer in time */ } catch (IOException e) { /* closed by the printer */ }
            // closes politely, so the printer keeps what it was sent
            try { k.shutdownOutput(); Thread.sleep(200); } catch (IOException | InterruptedException e) { /* closing anyway */ }
            return got.toByteArray();
        }
    }

    /** Knocks on every address of this network and keeps the ones that take receipts. Nothing is sent, so nothing prints. */
    static List<String> find(Context c) throws InterruptedException {
        List<String> found = new CopyOnWriteArrayList<>();
        Network n = shop(c);
        LinkProperties l = n == null ? null : c.getSystemService(ConnectivityManager.class).getLinkProperties(n);
        if (l == null) return found;
        String me = null;
        for (LinkAddress a : l.getLinkAddresses()) if (a.getAddress() instanceof Inet4Address && isLocal(a.getAddress().getHostAddress())) me = a.getAddress().getHostAddress();
        if (me == null) return found;
        String net = me.substring(0, me.lastIndexOf('.') + 1);
        ExecutorService many = Executors.newFixedThreadPool(48);
        for (int i = 1; i < 255; i++) {
            String host = net + i;
            if (!host.equals(me)) many.execute(() -> { try { open(n, host, 900).close(); found.add(host); } catch (IOException e) { /* nothing there */ } });
        }
        many.shutdown();
        many.awaitTermination(9, TimeUnit.SECONDS);
        many.shutdownNow();
        TreeMap<Integer, String> order = new TreeMap<>();
        for (String h : found) order.put(Integer.parseInt(h.substring(h.lastIndexOf('.') + 1)), h);
        return List.copyOf(order.values());
    }
}
