import { useState } from "react";
import { Pencil, Save } from "lucide-react";
import { api, errorText } from "./api";
import { useLoad } from "./Finance";
import { Modal } from "./ui";

type Rules = { weekdays?: number[]; startsAt?: string | null; endsAt?: string | null; dailyLimit?: number | null; firstPurchaseOnly?: boolean };
type Pack = { id: string; name: string; active: number; days: number; credits: number | null; rules: Rules };
export function PackageRuleSection({ query }: { query: string }) {
  const data = useLoad<{ packages: Pack[] }>("/admin/packages/rules");
  const [editing, setEditing] = useState<Pack | null>(null);
  return <section className="panel"><h2>Condiciones de paquetes</h2>
    {data.error ? <p role="alert">{data.error}<button onClick={data.reload}>Reintentar</button></p> : !data.data ? <p>Cargando…</p> : <ul className="list">{data.data.packages.filter((p) => p.name.toLocaleLowerCase().includes(query.toLocaleLowerCase())).map((p) => <li className="list-row" key={p.id}><span><strong>{p.name}</strong><br /><span className="muted">{p.days} días{p.rules.dailyLimit ? ` · ${p.rules.dailyLimit} clase(s) al día` : ""}{p.rules.startsAt ? ` · ${p.rules.startsAt}–${p.rules.endsAt ?? "23:59"}` : ""}</span></span><button className="icon-btn" title={`Editar condiciones de ${p.name}`} aria-label={`Editar condiciones de ${p.name}`} onClick={() => setEditing(p)}><Pencil aria-hidden /></button></li>)}</ul>}
    {editing && <RuleForm pack={editing} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); data.reload(); }} />}
  </section>;
}
function RuleForm({ pack, onClose, onSaved }: { pack: Pack; onClose: () => void; onSaved: () => void }) {
  const [rules, setRules] = useState<Rules>(pack.rules), [busy, setBusy] = useState(false), [error, setError] = useState<string | null>(null);
  return <Modal title={`Condiciones de ${pack.name}`} onClose={onClose}><form className="product-form" onSubmit={async (e) => {
    e.preventDefault(); setBusy(true); setError(null);
    try { await api(`/admin/packages/rules/${pack.id}`, { method: "PATCH", body: { rules } }); onSaved(); }
    catch (e) { setError(errorText(e)); } finally { setBusy(false); }
  }}>
    <fieldset><legend>Días permitidos</legend>{["Lunes", "Martes", "Miércoles", "Jueves", "Viernes", "Sábado", "Domingo"].map((name, i) => <label key={name} className="toggle"><input name={`weekday-${i}`} type="checkbox" checked={(rules.weekdays ?? [1,2,3,4,5,6,7]).includes(i + 1)} onChange={(e) => { const days = rules.weekdays ?? [1,2,3,4,5,6,7]; setRules({ ...rules, weekdays: e.target.checked ? [...days, i + 1].sort() : days.filter((d) => d !== i + 1) }); }} />{name}</label>)}</fieldset>
    <label htmlFor="pack-start">Desde</label><input id="pack-start" name="startsAt" type="time" value={rules.startsAt ?? ""} onChange={(e) => setRules({ ...rules, startsAt: e.target.value || null })} />
    <label htmlFor="pack-end">Hasta (inclusive)</label><input id="pack-end" name="endsAt" type="time" value={rules.endsAt ?? ""} onChange={(e) => setRules({ ...rules, endsAt: e.target.value || null })} />
    <label htmlFor="pack-daily">Máximo de clases al día</label><input id="pack-daily" name="dailyLimit" type="number" min={1} max={20} value={rules.dailyLimit ?? ""} onChange={(e) => setRules({ ...rules, dailyLimit: e.target.value ? Number(e.target.value) : null })} />
    <label className="toggle"><input name="firstPurchaseOnly" type="checkbox" checked={rules.firstPurchaseOnly ?? false} onChange={(e) => setRules({ ...rules, firstPurchaseOnly: e.target.checked })} />Una compra inicial por clienta</label>
    {error && <p role="alert" className="error">{error}</p>}
    <button type="submit" className="primary" disabled={busy}><Save className="btn-icon" aria-hidden />{busy ? "Guardando…" : "Guardar condiciones"}</button>
  </form></Modal>;
}
