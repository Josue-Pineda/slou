// One way to show a class hour everywhere: "7:00 am", "9:15 pm". Reads the
// stored HH:MM and also "7:00" or "7:00 pm", so an odd value never shows as
// "12:0 am pm"; anything else comes back as it was.
export function clock(t: string | null | undefined, empty = "—"): string {
  if (!t) return empty;
  const m = /^\s*(\d{1,2}):(\d{2})(?::\d{2})?\s*([ap])?/i.exec(t);
  if (!m) return t;
  let h = Number(m[1]);
  if (m[3]) h = (h % 12) + (m[3].toLowerCase() === "p" ? 12 : 0);
  if (h > 23) return t;
  return `${h % 12 || 12}:${m[2]} ${h < 12 ? "am" : "pm"}`;
}

// A timestamp's local hour in the same style (sales, messages).
export const clockOf = (iso: string) => {
  const d = new Date(iso);
  return clock(`${d.getHours()}:${String(d.getMinutes()).padStart(2, "0")}`);
};

// "1 clase", "3 clases": counts in the UI never read "1 clases".
export const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
