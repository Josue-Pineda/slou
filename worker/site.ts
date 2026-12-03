import type { Hono } from "hono";
import type { AppEnv } from "./env";
import { classesBetween, settings } from "./bookings";
import { STUDIO_BEDS } from "./rules";
import { localToday, offsetHours } from "./util";
import { FITUNE_PRICING, stripeOn } from "./stripe";

// The public website (sloustudio.com.mx, served by Fitune today): the packages
// for sale and the week's classes. No session needed. While the app cannot take
// payments or open bookings to clients, "Comprar" and "Reservar" go to Fitune;
// both switch to the app on their own (Stripe on and the package sold online,
// client booking opened).

const FITUNE_BOOKING = "https://my.fitune.io/slou-studio/activities";
const addDays = (d: string, n: number) => new Date(Date.parse(`${d}T12:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

export function registerSiteRoutes(app: Hono<AppEnv>) {
  app.get("/site", async (c) => {
    const [{ results }, cfg] = await Promise.all([
      c.env.DB.prepare(
        `SELECT id, name, price_cents AS priceCents, package_credits AS credits, package_days AS days, description, site_section AS section, buy_url AS buyUrl,
                sell_online AS sellOnline
         FROM products WHERE active = 1 AND site_section IS NOT NULL ORDER BY sort, name`,
      ).all<{ id: string; name: string; priceCents: number; credits: number | null; days: number | null; description: string | null; section: string; buyUrl: string | null; sellOnline: number }>(),
      settings(c.env),
    ]);
    const online = stripeOn(c.env);
    c.header("Cache-Control", "public, max-age=300");
    return c.json({
      beds: STUDIO_BEDS,
      cancelHours: cfg.cancelHours,
      packages: results.map(({ sellOnline, ...p }) => ({ ...p, buyUrl: p.buyUrl ?? FITUNE_PRICING, checkout: online && sellOnline === 1 && p.priceCents >= 1000 })),
      booking: cfg.clientBooking ? { inApp: true, url: "/cuenta" } : { inApp: false, url: FITUNE_BOOKING },
    });
  });

  // The next 7 days of classes, without client-only ones (Koltin) and without names of who booked.
  app.get("/site/schedule", async (c) => {
    const from = localToday(c.env), to = addDays(from, 6);
    const [classes, { results: taken }] = await Promise.all([
      classesBetween(c.env, from, to),
      c.env.DB.prepare(
        `SELECT class_date AS date, class_time AS time, COUNT(*) AS n FROM bookings
         WHERE class_date BETWEEN ? AND ? AND status IN ('booked', 'attended', 'no_show') GROUP BY class_date, class_time`,
      ).bind(from, to).all<{ date: string; time: string; n: number }>(),
    ]);
    const used = new Map(taken.map((t) => [`${t.date} ${t.time}`, t.n]));
    const nowLocal = new Date(Date.now() + offsetHours(c.env) * 3_600_000).toISOString().slice(0, 16).replace("T", " ");
    c.header("Cache-Control", "public, max-age=120");
    return c.json({
      beds: STUDIO_BEDS,
      classes: classes.filter((k) => !k.client && `${k.date} ${k.time}` > nowLocal).map((k) => ({
        date: k.date, time: k.time, name: k.name, teacher: k.teacher.split(" ")[0],
        free: Math.max(0, STUDIO_BEDS - (used.get(`${k.date} ${k.time}`) ?? 0)),
      })),
    });
  });
}
