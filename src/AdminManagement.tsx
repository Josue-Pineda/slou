import { CommerceDraftSection } from "./CommerceDrafts";
import { ChevronRight, KeyRound, Plus, Pencil, Search } from "lucide-react";
import { PackageRuleSection } from "./PackageRules";
import { ClassCatalogSections } from "./ClassCatalogs";
import { useState } from "react";
import { api, errorText, mxn, type User } from "./api";
import { TeacherForm, useLoad, type Teacher } from "./Finance";
import { Empty, Loading, Modal, staffNav, useToast, WorkBar } from "./ui";

type Entry = { id: string; name: string; uses: number; cents: number };
type Catalogs = { categories: Entry[]; accounts: Entry[] };
export default function AdminManagement({ user, onLogout }: { user: User; onLogout: () => void }) {
  const teachers = useLoad<{ today: string; teachers: Teacher[]; tiers: { minPeople: number; rateCents: number }[] }>("/admin/finance/teachers");
  const catalogs = useLoad<Catalogs>("/admin/finance/catalogs");
  const [teacher, setTeacher] = useState<Teacher | "new" | null>(null);
  const [entry, setEntry] = useState<{ kind: keyof Catalogs; item?: Entry } | null>(null);
  const [query, setQuery] = useState("");
  const reload = () => { teachers.reload(); catalogs.reload(); };
  return <main className="work">
    <WorkBar title="Administración" user={user.name ?? user.email} nav={staffNav(true)} onLogout={onLogout} />
    <div className="page-head"><h1>Administrar catálogos</h1></div>
    <div className="catalogs">
    <label className="catalog-search"><Search aria-hidden /><input type="search" placeholder="Buscar maestras, categorías, cuentas, paquetes…" aria-label="Buscar en los catálogos" value={query} onChange={(e) => setQuery(e.target.value)} /></label>
    <section className="panel">
      <div className="page-head"><h2>Maestras</h2><button className="primary" disabled={!teachers.data} onClick={() => setTeacher("new")}><Plus className="btn-icon" aria-hidden />Agregar maestra</button></div>
      {teachers.error ? <p role="alert">{teachers.error} <button onClick={teachers.reload}>Reintentar</button></p> : !teachers.data ? <Loading /> : <>
        <ul className="list">{teachers.data.teachers.filter((t) => t.name.toLocaleLowerCase().includes(query.toLocaleLowerCase())).map((t) => <li key={t.id} className="list-row"><span><strong>{t.name}</strong><br /><span className="muted">{t.active ? "Activa" : "Inactiva"} · {t.scheme === "per_class_tiered" ? `${t.tiers ? "Tabla propia" : "Tabla general"}${t.tiersFrom ? ` · desde ${t.tiersFrom}` : ""}` : `${mxn(t.rateCents ?? 0)} ${t.scheme === "weekly_fixed" ? "por semana" : "por clase"}`}</span></span><button className="icon-btn" onClick={() => setTeacher(t)} title={`Editar a ${t.name}`} aria-label={`Editar a ${t.name}`}><Pencil aria-hidden /></button></li>)}</ul>
        {!teachers.data.teachers.length && <Empty title="Sin maestras">Agrega una maestra con su forma de pago.</Empty>}
      </>}
      <a className="catalog-link" href="/admin/equipo"><span className="catalog-link-icon"><KeyRound aria-hidden /></span><span><strong>Accesos del equipo</strong><span className="muted block small">Quién entra a la app: recepción y maestras</span></span><ChevronRight aria-hidden /></a>
    </section>
    {(["categories", "accounts"] as const).map((kind) => <section className="panel" key={kind}>
      <div className="page-head"><h2>{kind === "categories" ? "Categorías de gastos" : "Cuentas de dinero"}</h2><button className="primary" onClick={() => setEntry({ kind })}><Plus className="btn-icon" aria-hidden />Agregar {kind === "categories" ? "categoría" : "cuenta"}</button></div>
      {catalogs.error ? <p role="alert">{catalogs.error} <button onClick={catalogs.reload}>Reintentar</button></p> : !catalogs.data ? <Loading /> : <ul className="list">{catalogs.data[kind].filter((x) => x.name.toLocaleLowerCase().includes(query.toLocaleLowerCase())).map((x) => <li className="list-row" key={x.id}><span><strong>{x.name}</strong><br /><span className="muted">{x.uses} movimientos · {mxn(x.cents)}</span></span><button className="icon-btn" onClick={() => setEntry({ kind, item: x })} title={`Editar ${x.name}`} aria-label={`Editar ${x.name}`}><Pencil aria-hidden /></button></li>)}</ul>}
    </section>)}
    <ClassCatalogSections query={query} /><PackageRuleSection query={query} /><CommerceDraftSection />
    </div>
    {teacher && teachers.data && <TeacherForm teacher={teacher === "new" ? undefined : teacher} tiers={teachers.data.tiers} today={teachers.data.today} onClose={() => setTeacher(null)} onSaved={() => { setTeacher(null); reload(); }} />}
    {entry && <CatalogForm kind={entry.kind} item={entry.item} onClose={() => setEntry(null)} onSaved={() => { setEntry(null); reload(); }} />}
  </main>;
}
function CatalogForm({ kind, item, onClose, onSaved }: { kind: keyof Catalogs; item?: Entry; onClose: () => void; onSaved: () => void }) {
  const [name, setName] = useState(item?.name ?? ""), [busy, setBusy] = useState(false), [error, setError] = useState<string | null>(null);
  const toast = useToast();
  return <Modal title={`${item ? "Editar" : "Agregar"} ${kind === "categories" ? "categoría" : "cuenta"}`} onClose={() => { if (!busy) onClose(); }}>
    <form className="product-form" onSubmit={async (e) => {
      e.preventDefault(); if (busy) return; setBusy(true); setError(null);
      try { await api(`/admin/finance/${kind}${item ? `/${item.id}` : ""}`, { method: item ? "PATCH" : "POST", body: { name } }); toast("Cambios guardados"); onSaved(); }
      catch (e) { setError(errorText(e)); } finally { setBusy(false); }
    }}>
      <label>Nombre<input autoFocus name="name" required maxLength={40} value={name} onChange={(e) => { setName(e.target.value); setError(null); }} aria-describedby="catalog-help" /></label>
      <p className="muted" id="catalog-help">El cambio de nombre también se refleja en los movimientos anteriores. Los montos se conservan.</p>
      {error && <p role="alert" className="error">{error}</p>}
      <button type="submit" className="primary" disabled={busy}>{busy ? "Guardando…" : "Guardar cambios"}</button>
    </form>
  </Modal>;
}
