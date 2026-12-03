import { useEffect, useState } from "react";
import { History } from "lucide-react";
import { api, dateOf, errorText, type User } from "./api";
import { ConfirmModal, Empty, Loading, Modal, SearchField, staffNav, useDebounced, useToast, WorkBar } from "./ui";
import { CustomerForm, ImportCustomers, type CustomerFields } from "./CustomerAdmin";
import { ClientProfile, Section } from "./ClientProfile";

interface Row {
  id: string; publicId: string; firstName: string; lastName: string; name: string; email: string; phone: string | null; createdAt: string; marketingOptIn: boolean; birthday: string | null;
  referralSource?: string | null; favorite?: string | null; balance: number; rewardsAvailable?: number; smoothies: number; lastVisit: string | null;
}
interface Change { action: string; changes: Record<string, [unknown, unknown]> | null; createdAt: string; staffName: string }
const ACTION: Record<string, string> = { create: "Registró en Front Desk", update: "Editó", import: "Importó desde CSV", delete: "Borró" };
const FIELD: Record<string, string> = { firstName: "nombre", lastName: "apellido", phone: "teléfono", email: "correo", marketingOptIn: "promociones" };
const shortDate = (iso: string) => new Date(iso).toLocaleString("es-MX", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

const FILTERS = [
  { key: "all", label: "Todas" },
  { key: "optin", label: "Aceptan promociones" },
  { key: "inactive", label: "Sin venir 30+ días" },
  { key: "birthday", label: "Cumplen este mes" },
];
const REFERRAL: Record<string, string> = { instagram: "Instagram", recomendacion: "Recomendación", clase: "Toma clase en Slou", pasaba: "Pasaba por aquí", otro: "Otro" };
const MONTHS = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"];
const bday = (b: string | null) => (b ? `${Number(b.slice(3))} ${MONTHS[Number(b.slice(0, 2)) - 1]}` : "—");

export default function Customers({ user, onLogout }: { user: User; onLogout: () => void }) {
  const toast = useToast();
  const [filter, setFilter] = useState("all");
  const [q, setQ] = useState("");
  const query = useDebounced(q.trim());
  const [rows, setRows] = useState<Row[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const isAdmin = user.role === "admin";
  const [open, setOpen] = useState<{ row: Row; changes: Change[] } | null>(null);
  const [confirmRemove, setConfirmRemove] = useState<Row | null>(null);
  const [removing, setRemoving] = useState(false);
  const [form, setForm] = useState<{ id?: string; initial?: CustomerFields } | null>(null);
  const [importing, setImporting] = useState(false);

  const load = () => {
    setError(null);
    api<{ customers: Row[] }>(isAdmin ? `/admin/customers?filter=${filter}&q=${encodeURIComponent(query)}` : `/staff/customers?q=${encodeURIComponent(query)}`)
      .then((r) => setRows(r.customers))
      .catch((e) => setError(errorText(e)));
  };
  useEffect(load, [filter, query]); // eslint-disable-line react-hooks/exhaustive-deps

  const openRow = async (row: Row) => {
    try {
      const ch = await api<{ changes: Change[] }>(`/staff/customers/${row.id}/changes`);
      setOpen({ row, changes: ch.changes });
    } catch (e) {
      toast(errorText(e), "error");
    }
  };

  // Deep-link from the QuickPalette (?id=<customerId>): open the matching profile once.
  useEffect(() => {
    if (!rows) return;
    const u = new URL(location.href);
    const id = u.searchParams.get("id");
    if (!id) return;
    u.searchParams.delete("id");
    history.replaceState(history.state, "", u.pathname + u.search + u.hash);
    const hit = rows.find((r) => r.id === id);
    if (hit) void openRow(hit);
  }, [rows]); // eslint-disable-line react-hooks/exhaustive-deps

  const edit = (r: Row) => setForm({ id: r.id, initial: { firstName: r.firstName, lastName: r.lastName, phone: r.phone ?? "", email: r.email, marketingOptIn: r.marketingOptIn } });

  const remove = async (r: Row) => {
    setRemoving(true);
    try {
      await api(`/admin/customers/${r.id}`, { method: "DELETE" });
      toast(`${r.name} se borró`);
      setConfirmRemove(null);
      setOpen(null);
      load();
    } catch (err) {
      toast(errorText(err), "error");
    } finally {
      setRemoving(false);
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
        <SearchField placeholder="Buscar por nombre, teléfono o correo…" label="Buscar clienta" value={q} onChange={setQ} />
        {isAdmin ? (
          <div className="chips" role="radiogroup" aria-label="Filtro">
            {FILTERS.map((f) => (
              <button key={f.key} role="radio" aria-checked={filter === f.key} className={filter === f.key ? "chip on" : "chip"} onClick={() => setFilter(f.key)}>{f.label}</button>
            ))}
          </div>
        ) : null}
      </div>
      {error ? <p className="error">{error}</p> : null}
      {!rows && !error ? <Loading /> : null}
      {rows && rows.length === 0 ? (
        <Empty title={query ? `No encontramos a nadie con “${query}”` : "No hay clientas en este filtro"}>
          {query ? "Prueba con el teléfono o el correo." : filter === "all" ? "Aparecen aquí cuando se registran en SLOU o las das de alta con “Nueva clienta”." : "Prueba con otro filtro."}
        </Empty>
      ) : null}
      {rows && rows.length > 0 ? (
        <div className="table-wrap">
          <table className="data">
            <thead>
              <tr><th>Clienta</th><th>Teléfono</th><th>Última visita</th>{isAdmin ? <><th>Cumpleaños</th><th>Promos</th></> : null}</tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id} onClick={() => openRow(r)} tabIndex={0} onKeyDown={(e) => e.key === "Enter" && openRow(r)}>
                  <td><strong>{r.name}</strong><span className="muted block">{r.email}</span></td>
                  <td className={r.phone ? "mono" : "muted"}>{r.phone ?? "Sin teléfono"}</td>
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
          <dl className="facts contact-facts">
            {isAdmin ? <div><dt>Cómo nos conoció</dt><dd>{open.row.referralSource ? REFERRAL[open.row.referralSource] ?? open.row.referralSource : "—"}</dd></div> : null}
            <div><dt>Registro</dt><dd>{dateOf(open.row.createdAt)}</dd></div>
            <div><dt>Contacto</dt><dd className={open.row.phone ? "mono" : "muted"}>{open.row.phone ?? "Sin teléfono"}</dd></div>
            <div className="full"><dt>Correo</dt><dd>{open.row.email}</dd></div>
          </dl>
          <div className="head-actions">
            <button className="small" onClick={() => edit(open.row)}>Editar datos</button>
            {isAdmin ? <button className="small danger" onClick={() => setConfirmRemove(open.row)}>Borrar clienta</button> : null}
          </div>
          <ClientProfile id={open.row.id} />
          {open.changes.length ? (
            <Section icon={History} title="Cambios en sus datos" count={open.changes.length}>
              <ul className="profile-list">
                {open.changes.map((ch, i) => (
                  <li key={i}>
                    <span><span className="muted">{shortDate(ch.createdAt)} · {ch.staffName}</span>
                    <span className="block">{ACTION[ch.action] ?? ch.action}
                    {ch.changes && ch.action === "update" ? `: ${Object.entries(ch.changes).map(([k, [a, b]]) => `${FIELD[k] ?? k} ${String(a === true ? "sí" : a === false ? "no" : a)} → ${String(b === true ? "sí" : b === false ? "no" : b)}`).join(", ")}` : ""}</span></span>
                  </li>
                ))}
              </ul>
            </Section>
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
      {confirmRemove ? (
        <ConfirmModal
          title={`Borrar a ${confirmRemove.name}`}
          body={`¿Borrar a ${confirmRemove.name}? Se eliminan sus datos y su cuenta deja de funcionar. Sus ventas pasadas se conservan sin su nombre. No se puede deshacer.`}
          confirmLabel="Sí, borrar"
          danger
          busy={removing}
          onClose={() => setConfirmRemove(null)}
          onConfirm={() => remove(confirmRemove)}
        />
      ) : null}
    </main>
  );
}
