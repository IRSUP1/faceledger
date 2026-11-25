package com.faceledger.app;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;

import java.net.Inet4Address;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.NetworkInterface;
import java.net.Socket;
import java.util.ArrayList;
import java.util.Collections;
import java.util.Enumeration;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.TreeSet;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;

/**
 * Finds cameras on the Wi-Fi this phone is on (or on its own hotspot): a quick connect-scan of the
 * local /24 network on the ports IP cameras and phone-webcam apps use. Same rules as the PC scanner.
 */
final class LanScanner {
    static final int[] PORTS = {554, 8554, 80, 8000, 8080, 4747, 37777};

    private LanScanner() {}

    static JSObject scan() throws InterruptedException {
        Map<String, String> subnets = new LinkedHashMap<>(); // base -> this phone's own address
        try {
            for (Enumeration<NetworkInterface> e = NetworkInterface.getNetworkInterfaces(); e != null && e.hasMoreElements(); ) {
                NetworkInterface ni = e.nextElement();
                if (!ni.isUp() || ni.isLoopback()) continue;
                for (InetAddress a : Collections.list(ni.getInetAddresses())) {
                    if (!(a instanceof Inet4Address) || a.isLinkLocalAddress() || !a.isSiteLocalAddress()) continue;
                    String ip = a.getHostAddress();
                    String base = ip.substring(0, ip.lastIndexOf('.'));
                    if (!subnets.containsKey(base)) subnets.put(base, ip);
                }
            }
        } catch (Exception ignored) {
            // no network information: nothing to scan
        }
        Map<String, Set<Integer>> open = new ConcurrentHashMap<>();
        ExecutorService pool = Executors.newFixedThreadPool(96);
        for (Map.Entry<String, String> s : subnets.entrySet()) {
            for (int i = 1; i <= 254; i++) {
                String ip = s.getKey() + "." + i;
                if (ip.equals(s.getValue())) continue;
                for (int port : PORTS) {
                    pool.execute(() -> {
                        if (!probe(ip, port, 450)) return;
                        open.putIfAbsent(ip, Collections.synchronizedSet(new TreeSet<Integer>())); // (computeIfAbsent needs Android 7)
                        open.get(ip).add(port);
                    });
                }
            }
        }
        pool.shutdown();
        pool.awaitTermination(90, TimeUnit.SECONDS);

        List<String> ips = new ArrayList<>(open.keySet());
        Collections.sort(ips, (a, b) -> {
            int ca = camLike(open.get(a)), cb = camLike(open.get(b));
            if (ca != cb) return ca - cb;
            return Integer.parseInt(a.substring(a.lastIndexOf('.') + 1)) - Integer.parseInt(b.substring(b.lastIndexOf('.') + 1));
        });
        JSArray found = new JSArray();
        for (String ip : ips) {
            Set<Integer> ports = open.get(ip);
            JSObject o = new JSObject();
            o.put("ip", ip);
            JSArray p = new JSArray();
            synchronized (ports) { for (int x : ports) p.put(x); }
            o.put("ports", p);
            o.put("guess", guess(ports));
            found.put(o);
        }
        JSObject r = new JSObject();
        r.put("found", found);
        return r;
    }

    private static int camLike(Set<Integer> p) {
        return p.contains(554) || p.contains(8554) || p.contains(8080) || p.contains(4747) ? 0 : 1;
    }

    static String guess(Set<Integer> p) {
        if (p.contains(4747)) return "droidcam";
        if (p.contains(8080) && !p.contains(554)) return "ipwebcam";
        if (p.contains(37777)) return "imou";
        if (p.contains(8000) && p.contains(554)) return "hikvision";
        if (p.contains(554) || p.contains(8554)) return "rtsp";
        return "http";
    }

    private static boolean probe(String ip, int port, int timeoutMs) {
        try (Socket s = new Socket()) {
            s.connect(new InetSocketAddress(ip, port), timeoutMs);
            return true;
        } catch (Exception e) {
            return false;
        }
    }
}
