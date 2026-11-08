import { useState } from "react";
import { Pencil, Plus, Save } from "lucide-react";
import { api, errorText, mxn, pesos } from "./api";
import { useLoad } from "./Finance";
import { Loading, Modal, useToast } from "./ui";

type Rules = { weekdays?: number[]; startsAt?: string | null; endsAt?: string | null; dailyLimit?: number | null; firstPurchaseOnly?: boolean };
type Pack = { id: string; name: string; active: number; priceCents?: number; days: number; credits: number | null; rules: Rules };
export function PackageRuleSection({ query }: { query: string }) {
  const data = useLoad<{ packages: Pack[] }>("/admin/packages/rules");
  const [editing, setEditing] = useState<Pack | null>(null);
  const [adding, setAdding] = useState(false);
  return <section className="panel">
    <div className="page-head"><h2>Paquetes y condiciones</h2><button className="primary" disabled={!data.data} onClick={() => setAdding(true)}><Plus className="btn-icon" aria-hidden />Agregar paquete</button></div>
    {data.error ? <p role="alert">{data.error} <button onClick={data.reload}>Reintentar</button></p> : !data.data ? <Loading /> : <ul className="list">{data.data.packages.filter((p) => p.name.toLocaleLowerCase().includes(query.toLocaleLowerCase())).map((p) => <li className="list-row" key={p.id}><span><strong>{p.name}</strong><br /><span className="muted">{p.active ? "" : "Oculto · "}{p.priceCents != null ? `${mxn(p.priceCents)} · ` : ""}{p.credits ?? "Ilimitadas"} {p.credits === 1 ? "clase" : "clases"} · {p.days} días{p.rules.dailyLimit ? ` · ${p.rules.dailyLimit} clase(s) al día` : ""}{p.rules.startsAt ? ` · ${p.rules.startsAt}–${p.rules.endsAt ?? "23:59"}` : ""}</span></span><button className="icon-btn" title={`Editar condiciones de ${p.name}`} aria-label={`Editar condiciones de ${p.name}`} onClick={() => setEditing(p)}><Pencil aria-hidden /></button></li>)}</ul>}
    {editing && <RuleForm pack={editing} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); data.reload(); }} />}
    {adding && <NewPackageForm onClose={() => setAdding(false)} onSaved={() => { setAdding(false); data.reload(); }} />}
  </section>;
}

// Same fields as the booking-terms editor; the server validates them (validRules).
function RuleFields({ rules, setRules, idPrefix }: { rules: Rules; setRules: (r: Rules) => void; idPrefix: string }) {
  return <>
    <fieldset><legend>Días permitidos</legend>{["Lunes", "Martes", "Miércoles", "Jueves", "Viernes", "Sábado", "Domingo"].map((name, i) => <label key={name} className="toggle"><input name={`weekday-${i}`} type="checkbox" checked={(rules.weekdays ?? [1,2,3,4,5,6,7]).includes(i + 1)} onChange={(e) => { const days = rules.weekdays ?? [1,2,3,4,5,6,7]; setRules({ ...rules, weekdays: e.target.checked ? [...days, i + 1].sort() : days.filter((d) => d !== i + 1) }); }} />{name}</label>)}</fieldset>
    <label htmlFor={`${idPrefix}-start`}>Desde</label><input id={`${idPrefix}-start`} name="startsAt" type="time" value={rules.startsAt ?? ""} onChange={(e) => setRules({ ...rules, startsAt: e.target.value || null })} />
    <label htmlFor={`${idPrefix}-end`}>Hasta (inclusive)</label><input id={`${idPrefix}-end`} name="endsAt" type="time" value={rules.endsAt ?? ""} onChange={(e) => setRules({ ...rules, endsAt: e.target.value || null })} />
    <label htmlFor={`${idPrefix}-daily`}>Máximo de clases al día</label><input id={`${idPrefix}-daily`} name="dailyLimit" type="number" min={1} max={20} value={rules.dailyLimit ?? ""} onChange={(e) => setRules({ ...rules, dailyLimit: e.target.value ? Number(e.target.value) : null })} />
    <label className="toggle"><input name="firstPurchaseOnly" type="checkbox" checked={rules.firstPurchaseOnly ?? false} onChange={(e) => setRules({ ...rules, firstPurchaseOnly: e.target.checked })} />Una compra inicial por clienta</label>
  </>;
}

function RuleForm({ pack, onClose, onSaved }: { pack: Pack; onClose: () => void; onSaved: () => void }) {
  const [rules, setRules] = useState<Rules>(pack.rules), [busy, setBusy] = useState(false), [error, setError] = useState<string | null>(null);
  return <Modal title={`Condiciones de ${pack.name}`} onClose={onClose}><form className="product-form" onSubmit={async (e) => {
    e.preventDefault(); setBusy(true); setError(null);
    try { await api(`/admin/packages/rules/${pack.id}`, { method: "PATCH", body: { rules } }); onSaved(); }
    catch (e) { setError(errorText(e)); } finally { setBusy(false); }
  }}>
    <RuleFields rules={rules} setRules={setRules} idPrefix="pack" />
    <p className="muted">Precio, nombre y venta en línea se cambian en <a href={`/staff/productos/${pack.id}`}>la ficha del paquete</a>.</p>
    {error && <p role="alert" className="error">{error}</p>}
    <button type="submit" className="primary" disabled={busy}><Save className="btn-icon" aria-hidden />{busy ? "Guardando…" : "Guardar condiciones"}</button>
  </form></Modal>;
}

// Creates the package through the regular catalog endpoint (POST /staff/catalog),
// sending its booking terms in the same request so it never sells without them.
function NewPackageForm({ onClose, onSaved }: { onClose: () => void; onSaved: () => void }) {
  const toast = useToast();
  const [form, setForm] = useState({ name: "", price: "", cost: "", credits: "", days: "30" });
  const [rules, setRules] = useState<Rules>({}), [busy, setBusy] = useState(false), [error, setError] = useState<string | null>(null);
  const set = (k: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement>) => { setForm({ ...form, [k]: e.target.value }); setError(null); };
  return <Modal title="Agregar paquete" onClose={() => { if (!busy) onClose(); }}><form className="product-form" onSubmit={async (e) => {
    e.preventDefault(); if (busy) return;
    if (rules.weekdays && !rules.weekdays.length) return setError("Elige al menos un día permitido.");
    if (rules.startsAt && rules.endsAt && rules.startsAt >= rules.endsAt) return setError("La hora «Hasta» debe ser después de «Desde».");
    setBusy(true); setError(null);
    try {
      const priceCents = pesos(form.price), costCents = form.cost.trim() ? pesos(form.cost) : null;
      if (!Number.isFinite(priceCents) || priceCents < 0) throw Object.assign(new Error(), { code: "invalid_price" });
      if (costCents !== null && (!Number.isFinite(costCents) || costCents < 0)) throw Object.assign(new Error(), { code: "invalid_cost" });
      const clean: Rules = { ...rules };
      for (const k of ["startsAt", "endsAt", "dailyLimit"] as const) if (clean[k] == null) delete clean[k];
      if (!clean.firstPurchaseOnly) delete clean.firstPurchaseOnly;
      if (clean.weekdays?.length === 7) delete clean.weekdays;
      const { product } = await api<{ product: { name: string } }>("/staff/catalog", { method: "POST", body: { name: form.name, category: "other", priceCents, costCents, package: { credits: form.credits.trim() ? Number(form.credits) : null, days: Number(form.days) }, bookingRules: clean } });
      toast(`${product.name} ya está a la venta`); onSaved();
    } catch (e) { setError(errorText(e)); } finally { setBusy(false); }
  }}>
    <label htmlFor="new-pack-name">Nombre</label><input id="new-pack-name" name="name" required autoFocus maxLength={60} placeholder="Ej. 8 Clases" value={form.name} onChange={set("name")} />
    <label htmlFor="new-pack-price">Precio de venta (MXN)</label><input id="new-pack-price" name="price" required inputMode="decimal" value={form.price} onChange={set("price")} />
    <label htmlFor="new-pack-cost">Costo (opcional)</label><input id="new-pack-cost" name="cost" inputMode="decimal" value={form.cost} onChange={set("cost")} />
    <label htmlFor="new-pack-credits">Clases (vacío = ilimitado)</label><input id="new-pack-credits" name="credits" type="number" min={1} max={500} placeholder="Ilimitado" value={form.credits} onChange={set("credits")} />
    <label htmlFor="new-pack-days">Vigencia en días</label><input id="new-pack-days" name="days" type="number" required min={1} max={366} value={form.days} onChange={set("days")} />
    <RuleFields rules={rules} setRules={(r) => { setRules(r); setError(null); }} idPrefix="new-pack" />
    <p className="muted">Al venderlo en Nueva venta queda en la ficha de la clienta con estas condiciones. La venta en línea se activa después en la ficha del paquete.</p>
    {error && <p role="alert" className="error">{error}</p>}
    <button type="submit" className="primary" disabled={busy}><Plus className="btn-icon" aria-hidden />{busy ? "Guardando…" : "Agregar paquete"}</button>
  </form></Modal>;
}
