import type { CapacitorConfig } from "@capacitor/cli";

// The iOS app (Capacitor) around the same React app. For now it opens the live
// site, so the session cookie, the API and every update stay on one origin and
// ship without a new App Store build. The bundled build (dist/client) is the
// fallback Capacitor needs; native features (push through APNs, Wallet) come
// next, and are also what App Review asks of an app that is more than a website.
const config: CapacitorConfig = {
  appId: "mx.com.sloustudio.app",
  appName: "SLOU",
  webDir: "dist/client",
  server: {
    // Opens on the website (packages, schedule); "Mi cuenta" leads to the card and bookings.
    url: process.env.SLOU_APP_URL ?? "https://slou-loyalty.slou-loyalty.workers.dev/sitio",
    cleartext: false,
  },
  ios: {
    contentInset: "always",
    backgroundColor: "#f6f1ea",
    scheme: "SLOU",
  },
};

export default config;
