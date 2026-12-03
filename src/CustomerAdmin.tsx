import { useState } from "react";
import { api, ApiError, errorText } from "./api";
import { parseCsv, toCustomerRows, type ImportRow } from "./csv";
import { Modal, useToast } from "./ui";

export interface CustomerFields { firstName: string; lastName: string; phone: string; email: string; marketingOptIn: boolean }

// Reception's wording; the customer's own sign-up form keeps hers.
const TAKEN: Record<string, string> = {
  phone_taken: "Ese teléfono ya es de otra clienta. Búscala en la lista: puede que ya esté registrada.",
  email_taken: "Ese correo ya es de otra clienta. Búscala en la lista: puede que ya esté registrada.",
};

const EMPTY: CustomerFields = { firstName: "", lastName: "", phone: "", email: "", marketingOptIn: false };

// Register a customer at the counter (no id) or edit one (with id).
export function CustomerForm({ id, initial, onClose, onSaved }: { id?: string; initial?: CustomerFields; onClose: () => void; onSaved: (created?: { id: string; publicId: string }) => void }) {
  const toast = useToast();
  const [form, setForm] = useState<CustomerFields>(initial ?? EMPTY);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const set = (k: keyof CustomerFields) => (e: React.ChangeEvent<HTMLInputElement>) =>
    setForm((f) => ({ ...f, [k]: e.target.type === "checkbox" ? e.target.checked : e.target.value }));

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      let created: { id: string; publicId: string } | undefined;
      if (id) await api(`/staff/customers/${id}`, { method: "PATCH", body: form });
      else created = (await api<{ customer: { id: string; publicId: string } }>("/staff/customers", { method: "POST", body: form })).customer;
      toast(id ? "Cambios guardados" : "Clienta registrada");
      onSaved(created);
    } catch (err) {
      const code = err instanceof ApiError ? err.code : "";
      setError(TAKEN[code] ?? errorText(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal title={id ? "Editar clienta" : "Nueva clienta"} onClose={onClose}>
      <form className="product-form customer-form" onSubmit={submit}>
        <div className="form-row">
          <label><span className="tag">Nombre</span><input required autoFocus value={form.firstName} onChange={set("firstName")} /></label>
          <label><span className="tag">Apellido</span><input required value={form.lastName} onChange={set("lastName")} /></label>
        </div>
        <div className="form-row">
          <label><span className="tag">Teléfono</span><input type="tel" required inputMode="tel" autoComplete="tel-national" placeholder="10 dígitos" value={form.phone} onChange={set("phone")} /></label>
          <label><span className="tag">Correo</span><input required type="email" value={form.email} onChange={set("email")} /></label>
        </div>
        <label className="check"><input type="checkbox" checked={form.marketingOptIn} onChange={set("marketingOptIn")} /> Acepta recibir promociones</label>
        {error ? <p className="error">{error}</p> : null}
        <button type="submit" className="primary" disabled={busy}>{busy ? "Guardando…" : id ? "Guardar cambios" : "Registrar clienta"}</button>
        {!id ? <p className="muted hint">Puede entrar a SLOU con su correo. Para registrar su llegada, basta con buscarla por nombre.</p> : null}
      </form>
    </Modal>
  );
}

const REASON: Record<string, string> = {
  invalid_name: "Falta nombre o apellido",
  invalid_phone: "Teléfono no válido (10 dígitos)",
  invalid_email: "Correo no válido",
  phone_taken: "Ese teléfono ya está registrado",
  email_taken: "Ese correo ya está registrado",
  phone_repeated: "Teléfono repetido en el archivo",
  email_repeated: "Correo repetido en el archivo",
};

interface Preview {
  committed: boolean;
  imported: number;
  summary: { ok: number; duplicate: number; invalid: number };
  rows: { line: number; name: string; status: "ok" | "duplicate" | "invalid"; reason?: string }[];
}

// Two steps on purpose: the file is checked and summarized first, and nothing
// is written until the admin confirms what will go in.
export function ImportCustomers({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const [rows, setRows] = useState<ImportRow[] | null>(null);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const send = (data: ImportRow[], commit: boolean) => api<Preview>("/admin/customers/import", { method: "POST", body: { rows: data, commit } });

  const pick = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    setError(null);
    setPreview(null);
    if (!file) return;
    const { rows: parsed, missing } = toCustomerRows(parseCsv(await file.text()));
    if (missing.length) return setError(`No encontramos las columnas: ${missing.map((m) => ({ firstName: "Nombre", phone: "Teléfono", email: "Correo" })[m]).join(", ")}.`);
    if (parsed.length === 0) return setError("El archivo no tiene filas.");
    setRows(parsed);
    setBusy(true);
    try {
      setPreview(await send(parsed, false));
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  };

  const confirm = async () => {
    if (!rows) return;
    setBusy(true);
    try {
      const r = await send(rows, true);
      toast(`${r.imported} clientas importadas`);
      onDone();
    } catch (err) {
      setError(errorText(err));
      setBusy(false);
    }
  };

  const problems = preview?.rows.filter((r) => r.status !== "ok") ?? [];
  return (
    <Modal title="Importar clientas" onClose={onClose}>
      <p className="muted hint">
        Un CSV con columnas <strong>Nombre</strong>, <strong>Apellido</strong>, <strong>Teléfono</strong> y <strong>Correo</strong> (opcional: <strong>Acepta promociones</strong> con Sí/No). Sirve el mismo formato que “Exportar todas”.
      </p>
      <input type="file" accept=".csv,text/csv" aria-label="Archivo CSV" onChange={pick} disabled={busy} />
      {error ? <p className="error">{error}</p> : null}
      {busy && !preview ? <p className="muted">Revisando el archivo…</p> : null}
      {preview ? (
        <>
          <dl className="facts">
            <div><dt>Se importan</dt><dd>{preview.summary.ok}</dd></div>
            <div><dt>Ya existen o repetidas</dt><dd>{preview.summary.duplicate}</dd></div>
            <div><dt>Con errores</dt><dd>{preview.summary.invalid}</dd></div>
          </dl>
          {problems.length ? (
            <div className="table-wrap">
              <table className="data compact">
                <thead><tr><th className="num">Fila</th><th>Clienta</th><th>Se omite porque</th></tr></thead>
                <tbody>
                  {problems.map((r) => (
                    <tr key={r.line}><td className="num">{r.line}</td><td>{r.name || <span className="muted">—</span>}</td><td>{REASON[r.reason ?? ""] ?? r.reason}</td></tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : null}
          <button className="primary" onClick={confirm} disabled={busy || preview.summary.ok === 0}>
            {preview.summary.ok === 0 ? "No hay clientas nuevas para importar" : busy ? "Importando…" : `Importar ${preview.summary.ok} clientas`}
          </button>
        </>
      ) : null}
    </Modal>
  );
}
