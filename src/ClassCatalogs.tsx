import { useState } from "react";
import { Plus, Pencil } from "lucide-react";
import { api, errorText, mxn, pesos } from "./api";
import { useLoad } from "./Finance";
import { Loading, Modal, useToast } from "./ui";

export type ClassOption = { id: string; name: string; active: number; classRateCents?: number | null; description?: string | null; durationMinutes?: number | null; level?: string | null; imageUrl?: string | null };
export type ClassCatalog = { today: string; types: ClassOption[]; groups: ClassOption[]; rates: { sourceId: string; startsOn: string; rateCents: number }[] };
export function ClassCatalogSections({ query }: { query: string }) {
  const data = useLoad<ClassCatalog>("/staff/classes/catalogs");
  const [editing, setEditing] = useState<{ kind: "types" | "groups"; row?: ClassOption } | null>(null);
  return <>
    {(["groups", "types"] as const).map((kind) => <section className="panel" key={kind}>
      <div className="page-head"><h2>{kind === "groups" ? "Grupos y convenios" : "Tipos de clase"}</h2><button className="primary" disabled={!data.data} onClick={() => setEditing({ kind })}><Plus className="btn-icon" aria-hidden />Agregar {kind === "groups" ? "convenio" : "tipo de clase"}</button></div>
      {data.error ? <p role="alert">{data.error} <button type="button" className="secondary small" onClick={data.reload}>Reintentar</button></p> : !data.data ? <Loading /> : <ul className="list">{data.data[kind].filter((r) => r.name.toLocaleLowerCase().includes(query.toLocaleLowerCase())).map((row) => <li className="list-row" key={row.id}>
        <span><strong>{row.name}</strong><br /><span className="muted">{row.active ? "Activo" : "Inactivo"}{kind === "groups" && row.id !== "studio" ? ` · ${mxn(data.data!.rates.find((r) => r.sourceId === row.id && r.startsOn <= data.data!.today)?.rateCents ?? 0)} por clase` : ""}</span></span>
        <button className="icon-btn" title={`Editar ${row.name}`} aria-label={`Editar ${row.name}`} onClick={() => setEditing({ kind, row })}><Pencil aria-hidden /></button>
      </li>)}</ul>}
    </section>)}
    {editing && data.data && <ClassCatalogForm {...editing} catalog={data.data} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); data.reload(); }} />}
  </>;
}
function ClassCatalogForm({ kind, row, catalog, onClose, onSaved }: { kind: "types" | "groups"; row?: ClassOption; catalog: ClassCatalog; onClose: () => void; onSaved: () => void }) {
  const toast = useToast();
  const history = catalog.rates.filter((r) => r.sourceId === row?.id);
  const current = history.find((r) => r.startsOn <= catalog.today);
  const [name, setName] = useState(row?.name ?? ""), [active, setActive] = useState(row?.active !== 0);
  const [amount, setAmount] = useState(current ? String(current.rateCents / 100) : ""), [startsOn, setStartsOn] = useState(catalog.today);
  const [changeRate, setChangeRate] = useState(!row), [busy, setBusy] = useState(false), [error, setError] = useState<string | null>(null);
  const [description, setDescription] = useState(row?.description ?? ""), [duration, setDuration] = useState(row?.durationMinutes?.toString() ?? ""), [level, setLevel] = useState(row?.level ?? ""), [imageUrl, setImageUrl] = useState(row?.imageUrl ?? "");
  const hasRate = kind === "groups" && row?.id !== "studio";
  return <Modal title={`${row ? "Editar" : "Agregar"} ${kind === "groups" ? "grupo o convenio" : "tipo de clase"}`} onClose={() => { if (!busy) onClose(); }}>
    <form className="product-form" onSubmit={async (e) => {
      e.preventDefault(); if (busy) return; setBusy(true); setError(null);
      try {
        await api(`/admin/classes/${kind}${row ? `/${row.id}` : ""}`, { method: row ? "PATCH" : "POST", body: { name, active, ...(kind === "types" ? { description, durationMinutes: duration ? Number(duration) : null, level, imageUrl } : {}), ...(hasRate && changeRate ? { rateCents: pesos(amount), startsOn } : {}) } });
        toast("Cambios guardados"); onSaved();
      } catch (e) { setError(errorText(e)); } finally { setBusy(false); }
    }}>
      <label htmlFor="class-catalog-name">Nombre</label><input id="class-catalog-name" name="name" required maxLength={40} value={name} onChange={(e) => setName(e.target.value)} />
      {row?.id !== "studio" && row?.id !== "class-default" && <label className="toggle"><input name="active" type="checkbox" checked={active} onChange={(e) => setActive(e.target.checked)} />Activo</label>}
      {kind === "types" && <>
        <label htmlFor="type-description">Descripción</label><textarea id="type-description" name="description" rows={3} maxLength={2000} value={description} onChange={(e) => setDescription(e.target.value)} />
        <label htmlFor="type-duration">Duración (minutos)</label><input id="type-duration" name="duration" type="number" min={5} max={240} value={duration} onChange={(e) => setDuration(e.target.value)} />
        <label htmlFor="type-level">Nivel</label><input id="type-level" name="level" maxLength={60} value={level} onChange={(e) => setLevel(e.target.value)} />
        <label htmlFor="type-image">Imagen (URL HTTPS)</label><input id="type-image" name="imageUrl" type="url" pattern="https://.*" maxLength={500} value={imageUrl} onChange={(e) => setImageUrl(e.target.value)} />
      </>}
      {hasRate && <>
        {row && <label className="toggle"><input name="changeRate" type="checkbox" checked={changeRate} onChange={(e) => setChangeRate(e.target.checked)} />Establecer tarifa por clase</label>}
        {changeRate && <><label htmlFor="class-group-rate">Tarifa del convenio por clase (MXN)</label><input id="class-group-rate" name="rate" type="number" min="0" max="1000000" step="0.01" required value={amount} onChange={(e) => setAmount(e.target.value)} />
          <label htmlFor="class-rate-date">Vigente desde</label><input id="class-rate-date" name="startsOn" type="date" required value={startsOn} onChange={(e) => setStartsOn(e.target.value)} /></>}
        {!!history.length && <fieldset><legend>Historial de tarifas</legend><ul>{history.map((r) => <li key={r.startsOn}><button type="button" className="ghost" onClick={() => { setStartsOn(r.startsOn === "0000-01-01" ? catalog.today : r.startsOn); setAmount(String(r.rateCents / 100)); setChangeRate(true); }}>{r.startsOn === "0000-01-01" ? "Tarifa inicial" : `Desde ${r.startsOn}`} · {mxn(r.rateCents)}</button></li>)}</ul></fieldset>}
      </>}
      {error && <p role="alert" className="error">{error}</p>}
      <button type="submit" className="primary" disabled={busy}>{busy ? "Guardando…" : "Guardar cambios"}</button>
    </form>
  </Modal>;
}

export function ClassAssignmentFields({ catalog, typeId, sourceId, onType, onGroup, currentType, currentSource }: { catalog: ClassCatalog; typeId: string; sourceId: string; onType: (id: string) => void; onGroup: (id: string) => void; currentType?: string; currentSource?: string }) {
  return <div className="form-row">
    <label>Tipo de clase<select name="classTypeId" required value={typeId} onChange={(e) => onType(e.target.value)}>{catalog.types.filter((r) => r.active || r.id === currentType).map((r) => <option key={r.id} value={r.id}>{r.name}{!r.active ? " (inactivo)" : ""}</option>)}</select></label>
    <label>Grupo o convenio<select name="sourceId" required value={sourceId || "studio"} onChange={(e) => onGroup(e.target.value === "studio" ? "" : e.target.value)}>{catalog.groups.filter((r) => r.active || r.id === currentSource).map((r) => <option key={r.id} value={r.id}>{r.name}{!r.active ? " (inactivo)" : ""}</option>)}</select></label>
  </div>;
}
