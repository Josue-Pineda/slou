import { useCallback, useEffect, useState } from "react";
import { Check, Smartphone } from "lucide-react";
import { api, errorText, type User } from "./api";
import { parseCsv } from "./csv";
import { toFituneRows, type FituneKind } from "./fitune";
import { Empty, Loading, staffNav, useRefreshOnReturn, useToast, WorkBar } from "./ui";

// WhatsApp follow-ups. Each pending message comes written; one tap opens
// WhatsApp with it ready and records it as sent (with "Deshacer"). When the
// WhatsApp Cloud API is configured, the same queue can send by itself.

interface Item {
  userId: string; firstName: string | null; lastName: string | null; phone: string | null; packageName: string;
  step: 1 | 2; triggerKey: string; templateKey: string; firstClass: string; secondClass: string | null;
  lastClassName: string | null; expiresOn: string; expiresApprox: boolean; text: string; waUrl: string | null;
}
interface Template { key: string; name: string; body: string; purpose: string; wa_template_name: string | null; wa_params: string | null; active: number }
interface Sent { id: string; name: string; templateName: string | null; channel: string; status: string; body: string; createdAt: string; sentBy: string | null }
type Tab = "queue" | "sent" | "templates" | "import";

const day = (d: string) => new Date(`${d}T12:00:00`).toLocaleDateString("es-MX", { weekday: "short", day: "numeric", month: "short" });
const fullName = (i: { firstName: string | null; lastName: string | null }) => [i.firstName, i.lastName].filter(Boolean).join(" ") || "Sin nombre";
const IMPORT_CHUNK = 400;
const waLink = (phone: string, text: string) => `https://wa.me/52${phone}?text=${encodeURIComponent(text)}`;

export default function Messages({ user, onLogout }: { user: User; onLogout: () => void }) {
  const isAdmin = user.role === "admin";
  const initial = (new URLSearchParams(location.search).get("tab") as Tab) || "queue";
  const [tab, setTab] = useState<Tab>(initial);
  const tabs: { key: Tab; label: string }[] = [
    { key: "queue", label: "Por enviar" },
    { key: "sent", label: "Enviados" },
    ...(isAdmin ? ([{ key: "templates", label: "Mensajes" }, { key: "import", label: "Importar de Fitune" }] as const) : []),
  ];
  return (
    <main className="work">
      <WorkBar title={isAdmin ? "Administración" : "Front Desk"} user={user.name ?? user.email} nav={staffNav(isAdmin)} onLogout={onLogout} />
      <div className="page-head">
        <div>
          <h1>Seguimiento</h1>
          <p className="muted">Mensajes de WhatsApp a las clientas de First Time</p>
        </div>
      </div>
      <div className="seg compact tabs" role="tablist">
        {tabs.map((t) => (
          <button key={t.key} role="tab" aria-selected={tab === t.key} className={tab === t.key ? "on" : ""}
            onClick={() => { setTab(t.key); history.replaceState(history.state, "", `/staff/mensajes${t.key === "queue" ? "" : `?tab=${t.key}`}`); }}>{t.label}</button>
        ))}
      </div>
      {tab === "queue" ? <Queue isAdmin={isAdmin} goImport={() => setTab("import")} /> : null}
      {tab === "sent" ? <SentList /> : null}
      {tab === "templates" && isAdmin ? <Templates /> : null}
      {tab === "import" && isAdmin ? <Import /> : null}
    </main>
  );
}

function Queue({ isAdmin, goImport }: { isAdmin: boolean; goImport: () => void }) {
  const toast = useToast();
  const [d, setD] = useState<{ items: Item[]; apiEnabled: boolean } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [text, setText] = useState<Record<string, string>>({});
  const [phone, setPhone] = useState<Record<string, string>>({});
  const load = useCallback(() => { api<{ items: Item[]; apiEnabled: boolean }>("/staff/messages/queue").then(setD).catch((e) => setError(errorText(e))); }, []);
  useEffect(load, [load]);
  useRefreshOnReturn(load);

  const undo = (id: string) => () => api(`/staff/messages/${id}/void`, { method: "POST" }).then(load).catch((e) => toast(errorText(e), "error"));
  const log = async (i: Item, status: "sent" | "skipped", body: string) => {
    const { id } = await api<{ id: string }>("/staff/messages/log", { method: "POST", body: { userId: i.userId, templateKey: i.templateKey, triggerKey: i.triggerKey, text: body, status } });
    toast(status === "sent" ? `Mensaje a ${i.firstName ?? "la clienta"} registrado` : `${i.firstName ?? "Clienta"}: omitido`, "ok", { label: "Deshacer", run: undo(id) });
    load();
  };
  const send = (i: Item) => {
    const body = text[i.triggerKey] ?? i.text;
    // Open WhatsApp inside the tap itself (popup blockers), then record it.
    window.open(waLink(i.phone!, body), "_blank", "noopener");
    log(i, "sent", body).catch((e) => toast(errorText(e), "error"));
  };
  const sendApi = (i: Item) =>
    api("/staff/messages/send-api", { method: "POST", body: { triggerKey: i.triggerKey } })
      .then(() => { toast(`Enviado a ${i.firstName ?? "la clienta"} por WhatsApp`); load(); })
      .catch((e) => toast(errorText(e), "error"));
  const savePhone = (i: Item) =>
    api("/staff/messages/phone", { method: "POST", body: { userId: i.userId, phone: phone[i.userId] ?? "" } })
      .then(() => { toast("Teléfono guardado"); load(); })
      .catch((e) => toast(errorText(e), "error"));

  if (error) return <p className="error">{error}</p>;
  if (!d) return <Loading />;
  if (!d.items.length) {
    return (
      <Empty title="No hay mensajes pendientes">
        Aquí aparecen las clientas de First Time después de su 1ª y de su 2ª clase.{isAdmin ? <> Los datos llegan al <button className="link" onClick={goImport}>importar los reportes de Fitune</button>.</> : null}
      </Empty>
    );
  }
  const groups: { step: 1 | 2; title: string; hint: string }[] = [
    { step: 1, title: "Después de su 1ª clase", hint: "Recordarle su 2ª clase y la vigencia" },
    { step: 2, title: "Completaron First Time", hint: "Cómo se sintió y qué está buscando" },
  ];
  return (
    <>
      {groups.map((g) => {
        const list = d.items.filter((i) => i.step === g.step);
        if (!list.length) return null;
        return (
          <section key={g.step} className="pay-section">
            <h2 className="tag section-title">{g.title} · {list.length} <span className="muted">— {g.hint}</span></h2>
            <div className="pay-list">
              {list.map((i) => (
                <article key={i.triggerKey} className="panel pay-row msg-card">
                  <div className="pay-main">
                    <div className="pay-who">
                      <h2>{fullName(i)}</h2>
                      <span className="muted small-note">
                        1ª clase {day(i.firstClass)}{i.secondClass ? ` · 2ª ${day(i.secondClass)}` : ""}{i.step === 1 ? ` · vence ${i.expiresApprox ? "≈ " : ""}${day(i.expiresOn)}` : ""}
                      </span>
                    </div>
                  </div>
                  <textarea className="msg-text" rows={5} value={text[i.triggerKey] ?? i.text} onChange={(e) => setText({ ...text, [i.triggerKey]: e.target.value })} aria-label={`Mensaje para ${fullName(i)}`} />
                  {i.phone ? (
                    <div className="pay-actions">
                      <span className="muted small-note"><Smartphone className="inline-icon" aria-hidden /> {i.phone.replace(/(\d{2})(\d{4})(\d{4})/, "$1 $2 $3")}</span>
                      <button className="link small" onClick={() => log(i, "skipped", text[i.triggerKey] ?? i.text).catch((e) => toast(errorText(e), "error"))}>Omitir</button>
                      {d.apiEnabled ? <button className="small" onClick={() => sendApi(i)}>Enviar automático</button> : null}
                      <button className="primary pay-btn wa-btn" onClick={() => send(i)}>Enviar por WhatsApp</button>
                    </div>
                  ) : (
                    <div className="pay-actions">
                      <span className="due-text small-note">Sin teléfono en Fitune</span>
                      <input className="phone-input" type="tel" inputMode="tel" autoComplete="tel-national" placeholder="10 dígitos" value={phone[i.userId] ?? ""} onChange={(e) => setPhone({ ...phone, [i.userId]: e.target.value })} />
                      <button className="small" onClick={() => savePhone(i)}>Guardar</button>
                      <button className="link small" onClick={() => log(i, "skipped", text[i.triggerKey] ?? i.text).catch((e) => toast(errorText(e), "error"))}>Omitir</button>
                    </div>
                  )}
                </article>
              ))}
            </div>
          </section>
        );
      })}
    </>
  );
}

function SentList() {
  const [list, setList] = useState<Sent[] | null>(null);
  useEffect(() => { api<{ messages: Sent[] }>("/staff/messages/history").then((r) => setList(r.messages)).catch(() => setList([])); }, []);
  if (!list) return <Loading />;
  if (!list.length) return <Empty title="Aún no se ha enviado ningún mensaje">Los mensajes enviados u omitidos quedan aquí, con quién lo hizo.</Empty>;
  return (
    <section className="panel">
      <ul className="changes">
        {list.map((m) => (
          <li key={m.id}>
            <strong>{m.name || "Clienta"}</strong> · {m.templateName ?? "Mensaje"} · {m.status === "skipped" ? "omitido" : m.channel === "whatsapp_api" ? `automático (${m.status})` : "enviado"}
            <span className="muted"> · {m.sentBy ?? ""}, {new Date(m.createdAt).toLocaleString("es-MX", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}

function Templates() {
  const toast = useToast();
  const [list, setList] = useState<Template[] | null>(null);
  const [edit, setEdit] = useState<Record<string, string>>({});
  const load = () => api<{ templates: Template[] }>("/admin/messages/templates").then((r) => setList(r.templates)).catch(() => setList([]));
  useEffect(() => { load(); }, []);
  if (!list) return <Loading />;
  const save = (t: Template) =>
    api(`/admin/messages/templates/${t.key}`, { method: "PUT", body: { body: edit[t.key] ?? t.body } })
      .then(() => { toast("Mensaje guardado"); load(); })
      .catch((e) => toast(errorText(e), "error"));
  return (
    <>
      <p className="muted hint">Escribe el mensaje como lo mandarías. Se rellenan solos: <code>{"{nombre}"}</code> (su primer nombre), <code>{"{vence}"}</code> (cuándo vence su First Time) y <code>{"{clase}"}</code> (su última clase).</p>
      {list.map((t) => (
        <section key={t.key} className="panel product-form">
          <h2>{t.name}</h2>
          <textarea className="msg-text" rows={5} value={edit[t.key] ?? t.body} onChange={(e) => setEdit({ ...edit, [t.key]: e.target.value })} />
          <div className="head-actions">
            <button className="primary" disabled={(edit[t.key] ?? t.body) === t.body} onClick={() => save(t)}>Guardar</button>
            <span className="muted small-note">{t.purpose === "marketing" ? "Promoción" : "Aviso de servicio"}{t.wa_template_name ? ` · aprobado en WhatsApp como ${t.wa_template_name}` : ""}</span>
          </div>
        </section>
      ))}
    </>
  );
}

// Two CSVs exported from Fitune's reports; the browser reads them and the
// server matches people, packages and classes. Preview first, then import.
function Import() {
  const toast = useToast();
  const [files, setFiles] = useState<{ name: string; kind: FituneKind; rows: Record<string, string | null>[]; skipped: number; preview?: Summary; done?: Summary }[]>([]);
  const [busy, setBusy] = useState(false);
  type Summary = { rows: number; contacts: number; newContacts: number; withoutPhone: number; packages: number; visits: number; bookings?: number; bookingsUpdated?: number; firstTime: number; issueCount: number; issues: string[] };

  // Big files (a year of classes) go in parts: each request stays small for the Worker.
  const send = async (kind: FituneKind, rows: Record<string, string | null>[], commit: boolean) => {
    let total: Summary | null = null;
    for (let i = 0; i < rows.length; i += IMPORT_CHUNK) {
      const s = await api<Summary>("/admin/fitune/import", { method: "POST", body: { kind, rows: rows.slice(i, i + IMPORT_CHUNK), commit } });
      total = !total ? s : {
        ...s, rows: total.rows + s.rows, contacts: total.contacts + s.contacts, newContacts: total.newContacts + s.newContacts, withoutPhone: total.withoutPhone + s.withoutPhone,
        packages: total.packages + s.packages, visits: total.visits + s.visits, bookings: (total.bookings ?? 0) + (s.bookings ?? 0), bookingsUpdated: (total.bookingsUpdated ?? 0) + (s.bookingsUpdated ?? 0), firstTime: Math.max(total.firstTime, s.firstTime),
        issueCount: total.issueCount + s.issueCount, issues: [...total.issues, ...s.issues].slice(0, 20),
      };
    }
    return total!;
  };
  const pick = async (list: FileList | null) => {
    const out: typeof files = [];
    for (const f of Array.from(list ?? [])) {
      const parsed = toFituneRows(parseCsv(await f.text()));
      if (!parsed.kind) { toast(`${f.name}: no parece un reporte de Fitune (Detalles de contacto, Membresías y packs o Últimas asistencias)`, "error"); continue; }
      out.push({ name: f.name, kind: parsed.kind, rows: parsed.rows, skipped: parsed.skipped });
    }
    // Contacts first (phones, birthdays), then packages, so the classes attach to the right purchase.
    const ORDER: Record<FituneKind, number> = { contacts: 0, packs: 1, attendance: 2 };
    out.sort((a, b) => ORDER[a.kind] - ORDER[b.kind]);
    setBusy(true);
    try {
      for (const f of out) f.preview = await send(f.kind, f.rows, false);
      setFiles(out);
    } catch (e) {
      toast(errorText(e), "error");
    } finally {
      setBusy(false);
    }
  };
  const commit = async () => {
    setBusy(true);
    try {
      const next = [...files];
      for (const f of next) f.done = await send(f.kind, f.rows, true);
      setFiles(next);
      toast("Importado. Revisa la pestaña Por enviar.");
    } catch (e) {
      toast(errorText(e), "error");
    } finally {
      setBusy(false);
    }
  };
  return (
    <section className="panel product-form">
      <h2>Traer clientas y clases de Fitune</h2>
      <ol className="steps">
        <li>En Fitune entra a <strong>Reportes → Membresías y packs</strong>, elige el periodo (por ejemplo, últimos 30 días) y descarga la tabla en <strong>CSV</strong>.</li>
        <li>Haz lo mismo en <strong>Reportes → Últimas asistencias (visitas)</strong> y en <strong>Clientes → Detalles de contacto</strong> (trae a todas, con teléfono, cumpleaños y próxima reserva).</li>
        <li>Sube los archivos aquí. Puedes volver a subirlos cuando quieras: lo que ya existe se actualiza, no se duplica.</li>
      </ol>
      <label className="file-pick"><span className="tag">Archivos CSV</span><input type="file" accept=".csv,text/csv" multiple disabled={busy} onChange={(e) => pick(e.target.files)} /></label>
      {files.map((f) => {
        const s = f.done ?? f.preview!;
        return (
          <div key={f.name} className="import-summary">
            <strong>{f.kind === "packs" ? "Membresías y packs" : f.kind === "contacts" ? "Detalles de contacto" : "Últimas asistencias"}</strong> <span className="muted">· {f.name}</span>
            <p>{s.rows} renglones · {s.contacts} clientas ({s.newContacts} nuevas, {s.withoutPhone} sin teléfono) · {s.packages} paquetes nuevos · {f.kind === "attendance" ? `${s.visits} clases · ${s.bookings ?? 0} reservas próximas (en Agenda y reservas)${s.bookingsUpdated ? `, ${s.bookingsUpdated} actualizadas` : ""} · ` : f.kind === "contacts" ? `${s.visits} próximas reservas · ` : ""}{s.firstTime} First Time</p>
            {s.issueCount || f.skipped ? <p className="due-text small-note">{s.issueCount + f.skipped} renglones sin fecha o correo se omitieron.</p> : null}
            {f.done ? <p className="ok-text small-note"><Check className="inline-icon" aria-hidden /> Importado</p> : null}
          </div>
        );
      })}
      {files.length && !files.every((f) => f.done) ? <button className="primary big" disabled={busy} onClick={commit}>{busy ? "Importando…" : "Importar"}</button> : null}
    </section>
  );
}
