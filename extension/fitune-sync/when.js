// When to read Fitune, kept light so the studio's admin isn't hit more than
// needed: every 10 minutes while classes run (7–11 am and 5–8 pm, Mexico City),
// once an hour otherwise, and the whole week only once on Sunday.
const CLASS_HOURS = [[7, 11], [17, 20]]; // inclusive hours: 7:00–11:59 and 17:00–20:59
const HOURLY_MS = 55 * 60 * 1000; // a little under an hour, since the alarm ticks every 10 min
const TZ = "America/Mexico_City";

function localParts(now) {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-CA", {
    timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", hourCycle: "h23", weekday: "short",
  }).formatToParts(now).map((x) => [x.type, x.value]));
  return { date: `${p.year}-${p.month}-${p.day}`, hour: Number(p.hour), sunday: p.weekday === "Sun" };
}

// What a tick should do: null to skip, or how many days to read.
function plan(now, lastRun = 0, lastFullDate = "") {
  const t = localParts(now);
  if (t.sunday && lastFullDate !== t.date) return { days: 8, full: true, date: t.date };
  const inClass = CLASS_HOURS.some(([a, b]) => t.hour >= a && t.hour <= b);
  if (inClass || now.getTime() - lastRun >= HOURLY_MS) return { days: 2, full: false, date: t.date };
  return null;
}

function calendarWindow(now) {
  const day = new Date(localParts(now).date + "T00:00:00Z");
  day.setUTCDate(day.getUTCDate() - (day.getUTCDay() + 6) % 7);
  const from = day.toISOString().slice(0, 10);
  day.setUTCDate(day.getUTCDate() + 13);
  return { from, to: day.toISOString().slice(0, 10) };
}

if (typeof module !== "undefined") module.exports = { plan };
