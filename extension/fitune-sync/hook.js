// Runs inside Fitune's admin page (signed in as the studio) and reads classes and
// their bookings through the page's own GraphQL client: the studio's session never
// leaves Fitune. bridge.js asks for it; background.js posts the result to Slou.
// Fitune has no API and its servers sit behind a bot check, so this is the only
// place the data can be read from.
(() => {
  const OFFSET_HOURS = 6; // Mexico City, UTC-6 all year (no DST since 2022)
  let tools = null;

  // The page's Apollo client (Vue 2 root) and its gql tag, found by shape rather
  // than by module id, which changes with every Fitune deploy.
  function findTools() {
    if (tools) return tools;
    let vm = null;
    for (const el of document.querySelectorAll("body *")) if (el.__vue__) { vm = el.__vue__.$root; break; }
    const client = vm && (vm.$apolloProvider || vm.$options.apolloProvider)?.defaultClient;
    const chunks = window.webpackChunkfitu_trainers;
    if (!client || !chunks) return null;
    let req = null;
    chunks.push([["slou-fitune-" + Date.now()], {}, (r) => { req = r; }]);
    if (!req) return null;
    for (const entry of chunks) {
      for (const id in entry[1] || {}) {
        if (!/Unexpected character|graphql-tag/.test(String(entry[1][id]))) continue;
        const m = req(id);
        for (const k of Object.keys(m)) {
          try {
            if (typeof m[k] === "function" && m[k](["query t { __typename }"])?.kind === "Document") return (tools = { client, gql: m[k] });
          } catch { /* not the tag */ }
        }
      }
    }
    return null;
  }

  async function calendarReview(from, to) {
    const t = findTools();
    if (!t) return { error: "not_ready" };
    const { client, gql } = t;
    const CALENDAR = gql`query slouCalendarReview($from: DateTime, $to: DateTime, $page: Int, $limit: Int, $readActive: Boolean!, $readCanceled: Boolean!) {
      active: branchSchedules(filter: { startAtGteq: $from, startAtLteq: $to, statusIn: [active] }, page: $page, limit: $limit) @include(if: $readActive) {
        collection { id startAt klass { title } staff { displayName } } metadata { totalPages } }
      canceled: branchSchedules(filter: { startAtGteq: $from, startAtLteq: $to, canceledAtNull: false }, page: $page, limit: $limit) @include(if: $readCanceled) {
        collection { id startAt klass { title } staff { displayName } } metadata { totalPages } }
    }`;
    const end = new Date(Date.parse(`${to}T06:00:00Z`) + 86_399_000);
    const events = new Map();
    const variables = { from: `${from} 06:00:00`, to: fmt(end), limit: 100 };
    const take = (items, cancelled) => {
      for (const item of items) {
        const id = String(item.id);
        if (events.has(id)) throw new Error("inconsistent_calendar");
        events.set(id, { id, ...local(item.startAt), name: item.klass?.title ?? null, teacher: item.staff?.displayName ?? null, cancelled });
      }
    };
    let activePages = 1, canceledPages = 1;
    for (let page = 1; page <= 4; page++) {
      const readActive = page <= activePages, readCanceled = page <= canceledPages;
      const r = await client.query({ query: CALENDAR, variables: { ...variables, page, readActive, readCanceled }, fetchPolicy: "no-cache" });
      const { active, canceled } = r.data;
      if (readActive) {
        take(active.collection, false);
        activePages = active.metadata.totalPages;
      }
      if (readCanceled) {
        take(canceled.collection, true);
        canceledPages = canceled.metadata.totalPages;
      }
      if (page >= Math.max(activePages, canceledPages)) return { from, to, events: [...events.values()] };
    }
    return { error: "incomplete_calendar" };
  }

  const BACK_DAYS = 3;
  // Answer well before the bridge gives up (150 s), even if Fitune is slow.
  const DEADLINE_MS = 100_000;
  const pad = (n) => String(n).padStart(2, "0");
  // "2026-10-29 13:00:00" (UTC, as Fitune sends it) → studio date and time.
  function local(startAt) {
    const d = new Date(new Date(startAt.replace(" ", "T") + "Z").getTime() - OFFSET_HOURS * 3_600_000);
    return { date: `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`, time: `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}` };
  }
  // Studio day n days from today, as the UTC instant Fitune filters by.
  function dayStartUtc(n) {
    const d = new Date(Date.now() - OFFSET_HOURS * 3_600_000);
    d.setUTCHours(OFFSET_HOURS, 0, 0, 0);
    d.setUTCDate(d.getUTCDate() + n);
    return d;
  }
  const fmt = (d) => `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}`;
  const PLATFORM = /fitpass|wellhub|gym[\s_]*pass|total[\s_]*pass|classpass/i; // Fitune's integration says "total_pass"

  async function collect(days) {
    const t = findTools();
    if (!t) return { error: "not_ready" };
    const { client, gql } = t;
    const SCHEDULES = gql`query slouSchedules($from: DateTime, $to: DateTime, $page: Int, $limit: Int) {
      branchSchedules(filter: { startAtGteq: $from, startAtLteq: $to, statusIn: [active] }, page: $page, limit: $limit) {
        collection { id startAt klass { title } } metadata { totalPages } } }`;
    const BOOKINGS = gql`query slouBookings($id: Int!) {
      bookings(filter: { branchScheduleIdEq: $id }, page: 1, limit: 60) { collection {
        id status attendance paymentMethod
        user { id fullname email partnersCustomer { personalDetails { phoneNumber } } }
        sourceable { __typename ... on TrainerUserSubscriptionType { providerPlan { name } } } } } }`;
    // The last BACK_DAYS too: reception often marks attendance after the class, and
    // only a later read brings that mark (and a no-show turned attended) to Slou.
    const from = fmt(dayStartUtc(-BACK_DAYS)), to = fmt(new Date(dayStartUtc(days).getTime() - 1000));

    const classes = [];
    for (let page = 1; page <= 10; page++) {
      const r = await client.query({ query: SCHEDULES, variables: { from, to, page, limit: 100 }, fetchPolicy: "network-only" });
      classes.push(...r.data.branchSchedules.collection);
      if (page >= (r.data.branchSchedules.metadata?.totalPages ?? 1)) break;
    }

    // Bookings are read BATCH classes at a time. Past the deadline no new batch
    // starts and what was read goes back as is (partial): Slou only touches the
    // classes listed in "scanned", so the rest wait for the next round.
    const rows = [], scanned = [];
    const BATCH = 4, deadline = Date.now() + DEADLINE_MS;
    let partial = false;
    for (let i = 0; i < classes.length; i += BATCH) {
      if (Date.now() > deadline) { partial = true; break; }
      const batch = classes.slice(i, i + BATCH);
      const answers = await Promise.all(batch.map((k) => client.query({ query: BOOKINGS, variables: { id: Number(k.id) }, fetchPolicy: "network-only" })));
      batch.forEach((k, j) => read(k, answers[j]));
      await new Promise((ok) => setTimeout(ok, 200)); // gentle on Fitune
    }
    return { rows, scanned, classes: classes.length, partial };

    function read(k, r) {
      const { date, time } = local(k.startAt);
      const started = new Date(k.startAt.replace(" ", "T") + "Z").getTime() <= Date.now();
      for (const b of r.data.bookings.collection) {
        const st = String(b.status || "");
        const status = /cancel/.test(st) ? "cancelled"
          : st !== "booked" ? null
          : b.attendance === true ? "attended"
          : b.attendance === false && started ? "no_show"
          : "booked";
        if (!status || !b.user) continue;
        const plan = b.sourceable?.providerPlan?.name;
        rows.push({
          email: b.user.email || undefined,
          fituneUserId: Number(b.user.id),
          name: b.user.fullname || "",
          phone: b.user.partnersCustomer?.personalDetails?.phoneNumber || "",
          classDate: date, classTime: time, className: k.klass?.title || "",
          status,
          payment: plan || (PLATFORM.test(b.paymentMethod || "") ? b.paymentMethod : undefined),
        });
      }
      scanned.push(`${date} ${time}`);
    }
  }

  // Orders paid in Fitune (its website through Stripe, its point of sale at the
  // front desk) between two studio dates: what Reportes → "Todas las ventas" lists.
  async function sales(from, to) {
    const t = findTools();
    if (!t) return { error: "not_ready" };
    const { client, gql } = t;
    const SALES = gql`query slouSales($filter: InvoicesFilter, $page: Int, $limit: Int) {
      invoices(filter: $filter, page: $page, limit: $limit, search: "") {
        collection { id orderNumber paidAt creationSource paymentMethod status discount stripeAmountPaid
          seller { displayName } user { fullname email } userSubscription { providerPlan { name } } }
        metadata { totalPages } } }`;
    // Studio dates → the UTC instants Fitune filters by (Mexico City, UTC-6).
    const utc = (date, h) => `${date}T${pad(h)}:00:00Z`;
    const end = new Date(Date.parse(`${to}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);
    const filter = { paidAtGteq: utc(from, OFFSET_HOURS), paidAtLteq: `${end}T${pad(OFFSET_HOURS - 1)}:59:59Z` };
    const rows = [];
    for (let page = 1; page <= 30; page++) {
      const r = await client.query({ query: SALES, variables: { filter, page, limit: 100 }, fetchPolicy: "network-only" });
      for (const i of r.data.invoices.collection) {
        if (!i.paidAt) continue;
        rows.push({
          id: String(i.id), orderNumber: i.orderNumber ?? null, paidAt: i.paidAt, channel: i.creationSource, method: i.paymentMethod ?? null, status: i.status,
          amountCents: Math.round(Number(i.stripeAmountPaid || 0) * 100), discountCents: Math.round(Number(i.discount || 0) * 100),
          product: i.userSubscription?.providerPlan?.name ?? null, customer: i.user?.fullname ?? null, email: i.user?.email ?? null, seller: i.seller?.displayName ?? null,
        });
      }
      if (page >= (r.data.invoices.metadata?.totalPages ?? 1)) break;
      await new Promise((ok) => setTimeout(ok, 200)); // gentle on Fitune
    }
    return { rows };
  }

  window.addEventListener("message", async (e) => {
    if (e.source !== window || !["collect", "sales", "calendar-review"].includes(e.data?.slouFitune)) return;
    let out;
    try {
      if (e.data.slouFitune === "calendar-review") out = await calendarReview(e.data.from, e.data.to);
      else if (e.data.slouFitune === "sales") out = await sales(e.data.from, e.data.to);
      else out = await collect(Math.min(Math.max(Number(e.data.days) || 2, 1), 14));
    }
    catch (err) { out = { error: String(err?.message || err).slice(0, 200) }; }
    window.postMessage({ slouFitune: "result", id: e.data.id, ...out }, location.origin);
  });
})();
