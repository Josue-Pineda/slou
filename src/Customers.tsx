import { useEffect, useState } from "react";
import { Gift } from "lucide-react";
import { api, dateOf, errorText, type User } from "./api";
import { Empty, Loading, Modal, staffNav, useDebounced, useToast, WorkBar } from "./ui";
import { CustomerForm, ImportCustomers, type CustomerFields } from "./CustomerAdmin";
import { ClientProfile } from "./ClientProfile";

interface Row {
  id: string; publicId: string; firstName: string; lastName: string; name: string; email: string; phone: string; createdAt: string; marketingOptIn: boolean; birthday: string | null;
  referralSource?: string | null; favorite?: string | null; balance: number; rewardsAvailable?: number; smoothies: number; lastVisit: string | null;
}
interface Change { action: string; changes: Record<string, [unknown, unknown]> | null; createdAt: string; staffName: string }
const ACTION: Record<string, string> = { create: "Registró en Front Desk", update: "Editó", import: "Importó desde CSV", delete: "Borró" };
const FIELD: Record<string, string> = { firstName: "nombre", lastName: "apellido", phone: "teléfono", email: "correo", marketingOptIn: "promociones" };
const shortDate = (iso: string) => new Date(iso).toLocaleString("es-MX", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
interface Event { id: string; qty: number; kind: string; note: string | null; createdAt: string; staffName: string }

const FILTERS = [
  { key: "all", label: "Todas" },
  { key: "optin", label: "Aceptan promociones" },
  { key: "reward", label: "Con premio pendiente" },
  { key: "inactive", label: "Sin venir 30+ días" },
  { key: "birthday", label: "Cumplen este mes" },
];
// The sale screen opens with her card and the free-smoothie picker.
const redeemHref = (r: { publicId: string }) => `/staff?canjear=${encodeURIComponent(r.publicId)}`;
const REFERRAL: Record<string, string> = { instagram: "Instagram", recomendacion: "Recomendación", clase: "Toma clase en Slou", pasaba: "Pasaba por aquí", otro: "Otro" };
const KIND: Record<string, string> = { stamp: "Sellos", redeem: "Canje", adjust: "Ajuste" };
const MONTHS = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"];
const bday = (b: string | null) => (b ? `${Number(b.slice(3))} ${MONTHS[Number(b.slice(0, 2)) - 1]}` : "—");

export default function Customers({ user, onLogout }: { user: User; onLogout: () => void }) {
  const toast = useToast();
  // "?filtro=premio" (from the home alert) opens the list on customers with a free smoothie.
  const [filter, setFilter] = useState(() => (new URLSearchParams(location.search).get("filtro") === "premio" ? "reward" : "all"));
  const [q, setQ] = useState("");
  const query = useDebounced(q.trim());
  const [rows, setRows] = useState<Row[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const isAdmin = user.role === "admin";
  const [open, setOpen] = useState<{ row: Row; events: Event[]; changes: Change[] } | null>(null);
  const [form, setForm] = useState<{ id?: string; initial?: CustomerFields } | null>(null);
  const [importing, setImporting] = useState(false);
  const [adj, setAdj] = useState({ qty: "", note: "" });

  const load = () => {
    setError(null);
    api<{ customers: Row[] }>(isAdmin ? `/admin/customers?filter=${filter}&q=${encodeURIComponent(query)}` : `/staff/customers?q=${encodeURIComponent(query)}`)
      .then((r) => setRows(isAdmin || filter !== "reward" ? r.customers : r.customers.filter((c) => (c.rewardsAvailable ?? 0) > 0)))
      .catch((e) => setError(errorText(e)));
  };
  useEffect(load, [filter, query]); // eslint-disable-line react-hooks/exhaustive-deps

  const openRow = async (row: Row) => {
    try {
      const [ev, ch] = await Promise.all([
        isAdmin ? api<{ events: Event[] }>(`/admin/members/${row.id}/events`) : Promise.resolve({ events: [] as Event[] }),
        api<{ changes: Change[] }>(`/staff/customers/${row.id}/changes`),
      ]);
      setOpen({ row, events: ev.events, changes: ch.changes });
      setAdj({ qty: "", note: "" });
    } catch (e) {
      toast(errorText(e), "error");
    }
  };

  const adjust = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!open) return;
    try {
      await api("/admin/adjust", { method: "POST", body: { eventId: crypto.randomUUID(), userId: open.row.id, qty: Number(adj.qty), note: adj.note } });
      toast("Ajuste registrado");
      const r = await api<{ events: Event[]; member: { card: { balance: number } } }>(`/admin/members/${open.row.id}/events`);
      setOpen({ ...open, row: { ...open.row, balance: r.member.card.balance }, events: r.events });
      setAdj({ qty: "", note: "" });
      load();
    } catch (err) {
      toast(errorText(err), "error");
    }
  };

  const edit = (r: Row) => setForm({ id: r.id, initial: { firstName: r.firstName, lastName: r.lastName, phone: r.phone, email: r.email, marketingOptIn: r.marketingOptIn } });

  const remove = async (r: Row) => {
    if (!window.confirm(`¿Borrar a ${r.name}? Se eliminan sus datos y su tarjeta deja de funcionar. Sus ventas pasadas se conservan sin su nombre. No se puede deshacer.`)) return;
    try {
      await api(`/admin/customers/${r.id}`, { method: "DELETE" });
      toast(`${r.name} se borró`);
      setOpen(null);
      load();
    } catch (err) {
      toast(errorText(err), "error");
    }
  };

  return (
    <main className="work">
      <WorkBar title={isAdmin ? "Administración" : "Front Desk"} user={user.name ?? user.email} nav={staffNav(isAdmin)} onLogout={onLogout} />
      <div className="page-head">
        <h1>Clientas {rows ? <span className="muted count">{rows.length}</span> : null}</h1>
        <div className="head-actions">
          <button className="primary small" onClick={() => setForm({})}>Nueva clienta</button>
          {isAdmin ? (
            <>
              <button className="small" onClick={() => setImporting(true)}>Importar CSV</button>
              <a className="button small" href="/api/admin/customers.csv?filter=optin">Exportar promociones (CSV)</a>
              <a className="button small ghost" href="/api/admin/customers.csv">Exportar todas</a>
            </>
          ) : null}
        </div>
      </div>
      <div className="filters">
        <input type="search" placeholder="Buscar por nombre, teléfono o correo" aria-label="Buscar clienta" value={q} onChange={(e) => setQ(e.target.value)} />
        {isAdmin ? (
          <div className="chips" role="radiogroup" aria-label="Filtro">
            {FILTERS.map((f) => (
              <button key={f.key} role="radio" aria-checked={filter === f.key} className={filter === f.key ? "chip on" : "chip"} onClick={() => setFilter(f.key)}>{f.label}</button>
            ))}
          </div>
        ) : (
          <div className="chips">
            <button className={filter === "reward" ? "chip on" : "chip"} onClick={() => setFilter(filter === "reward" ? "all" : "reward")}><Gift className="btn-icon" aria-hidden />Con premio</button>
          </div>
        )}
      </div>
      {error ? <p className="error">{error}</p> : null}
      {!rows && !error ? <Loading /> : null}
      {rows && rows.length === 0 ? (
        <Empty title={query ? `No encontramos a nadie con “${query}”` : "No hay clientas en este filtro"}>
          {query ? "Prueba con el teléfono o el correo." : filter === "all" ? "Aparecen aquí cuando se registran con el QR del Front Desk o las das de alta con “Nueva clienta”." : "Prueba con otro filtro."}
        </Empty>
      ) : null}
      {rows && rows.length > 0 ? (
        <div className="table-wrap">
          <table className="data">
            <thead>
              <tr><th>Clienta</th><th>Teléfono</th><th className="num">Sellos</th><th className="num">Smoothies</th><th>Última visita</th>{isAdmin ? <><th>Cumpleaños</th><th>Promos</th></> : null}</tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id} onClick={() => openRow(r)} tabIndex={0} onKeyDown={(e) => e.key === "Enter" && openRow(r)}>
                  <td><strong>{r.name}</strong><span className="muted block">{r.email}</span></td>
                  <td className="mono">{r.phone}</td>
                  <td className="num">{r.balance}{(r.rewardsAvailable ?? 0) > 0 ? <a className="chip reward redeem" href={redeemHref(r)} onClick={(e) => e.stopPropagation()}><Gift className="btn-icon" aria-hidden />Canjear</a> : null}</td>
                  <td className="num">{r.smoothies}</td>
                  <td>{r.lastVisit ? dateOf(`${r.lastVisit}T12:00:00`) : <span className="muted">Nunca</span>}</td>
                  {isAdmin ? (
                    <>
                      <td>{bday(r.birthday ?? null)}</td>
                      <td>{r.marketingOptIn ? "Sí" : <span className="muted">No</span>}</td>
                    </>
                  ) : null}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}

      {open ? (
        <Modal title={open.row.name} onClose={() => setOpen(null)}>
          <dl className="facts">
            <div><dt>Sellos</dt><dd>{open.row.balance}</dd></div>
            <div><dt>Smoothies</dt><dd>{open.row.smoothies}</dd></div>
            {isAdmin ? <div><dt>Favorito</dt><dd>{open.row.favorite ?? "—"}</dd></div> : null}
            {isAdmin ? <div><dt>Cómo nos conoció</dt><dd>{open.row.referralSource ? REFERRAL[open.row.referralSource] ?? open.row.referralSource : "—"}</dd></div> : null}
            <div><dt>Registro</dt><dd>{dateOf(open.row.createdAt)}</dd></div>
            <div><dt>Contacto</dt><dd className="mono">{open.row.phone}</dd></div>
            <div><dt>Correo</dt><dd>{open.row.email}</dd></div>
          </dl>
          {(open.row.rewardsAvailable ?? 0) > 0 ? (
            <a className="button primary reward-cta" href={redeemHref(open.row)}><Gift className="btn-icon" aria-hidden />Canjear smoothie gratis{(open.row.rewardsAvailable ?? 0) > 1 ? ` (tiene ${open.row.rewardsAvailable})` : ""}</a>
          ) : null}
          <div className="head-actions">
            <button className="small" onClick={() => edit(open.row)}>Editar datos</button>
            {isAdmin ? <button className="small danger" onClick={() => remove(open.row)}>Borrar clienta</button> : null}
          </div>
          <ClientProfile id={open.row.id} />
          {open.changes.length ? (
            <>
              <h3 className="tag">Cambios en sus datos</h3>
              <ul className="changes">
                {open.changes.map((ch, i) => (
                  <li key={i}>
                    <span className="muted">{shortDate(ch.createdAt)} · {ch.staffName}</span> {ACTION[ch.action] ?? ch.action}
                    {ch.changes && ch.action === "update" ? `: ${Object.entries(ch.changes).map(([k, [a, b]]) => `${FIELD[k] ?? k} ${String(a === true ? "sí" : a === false ? "no" : a)} → ${String(b === true ? "sí" : b === false ? "no" : b)}`).join(", ")}` : ""}
                  </li>
                ))}
              </ul>
            </>
          ) : null}
          {isAdmin ? (
          <>
          <h3 className="tag">Movimientos de sellos</h3>
          {open.events.length === 0 ? <p className="muted">Todavía no tiene movimientos.</p> : (
            <div className="table-wrap">
              <table className="data compact">
                <thead><tr><th>Fecha</th><th>Tipo</th><th className="num">Cant.</th><th>Quién</th><th>Nota</th></tr></thead>
                <tbody>
                  {open.events.map((e) => (
                    <tr key={e.id}><td>{shortDate(e.createdAt)}</td><td>{KIND[e.kind] ?? e.kind}</td><td className="num">{e.qty > 0 ? `+${e.qty}` : e.qty}</td><td>{e.staffName}</td><td>{e.note ?? ""}</td></tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <form onSubmit={adjust} className="adjust">
            <input type="number" placeholder="±n" aria-label="Cantidad del ajuste" value={adj.qty} onChange={(e) => setAdj({ ...adj, qty: e.target.value })} required />
            <input placeholder="Motivo (obligatorio)" aria-label="Motivo del ajuste" value={adj.note} onChange={(e) => setAdj({ ...adj, note: e.target.value })} required />
            <button type="submit" className="primary">Ajustar sellos</button>
          </form>
          <p className="muted hint">Usa ajustes solo para corregir errores; cada venta ya suma sus sellos sola.</p>
          </>
          ) : null}
        </Modal>
      ) : null}
      {form ? (
        <CustomerForm
          id={form.id}
          initial={form.initial}
          onClose={() => setForm(null)}
          onSaved={() => {
            setForm(null);
            setOpen(null);
            load();
          }}
        />
      ) : null}
      {importing ? (
        <ImportCustomers
          onClose={() => setImporting(false)}
          onDone={() => {
            setImporting(false);
            load();
          }}
        />
      ) : null}
    </main>
  );
}
