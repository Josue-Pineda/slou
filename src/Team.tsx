import { useEffect, useState } from "react";
import { api, errorText, type User } from "./api";
import { Empty, Loading, staffNav, useToast, WorkBar } from "./ui";

// A long email breaks before "@" on a narrow screen, not in the middle of a word.
const breakEmail = (email?: string | null) => {
  const at = email?.indexOf("@") ?? -1;
  return at > 0 && email ? <>{email.slice(0, at)}<wbr />{email.slice(at)}</> : email;
};

export default function Team({ user, onLogout }: { user: User; onLogout: () => void }) {
  const toast = useToast();
  const [staff, setStaff] = useState<{ email: string }[] | null>(null);
  const [email, setEmail] = useState("");
  const load = () => api<{ staff: { email: string }[] }>("/admin/staff").then((r) => setStaff(r.staff)).catch((e) => toast(errorText(e), "error"));
  useEffect(() => { load(); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const add = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await api("/admin/staff", { method: "POST", body: { email } });
      toast(`${email} ya puede entrar a Front Desk`);
      setEmail("");
      load();
    } catch (err) { toast(errorText(err), "error"); }
  };
  const remove = async (target: string) => {
    try {
      await api(`/admin/staff/${encodeURIComponent(target)}`, { method: "DELETE" });
      toast(`${target} ya no tiene acceso`);
      load();
    } catch (err) { toast(errorText(err), "error"); }
  };

  return (
    <main className="work">
      <WorkBar title="Administración" user={user.name ?? user.email} nav={staffNav(true)} onLogout={onLogout} />
      <div className="page-head"><h1>Equipo y accesos</h1></div>
      <div className="catalogs">
      <section className="panel">
        <div className="page-head"><h2>Recepción (Front Desk)</h2></div>
        <p className="muted small">Estas cuentas de Google pueden registrar ventas, sellar y canjear. Quitar una corta su acceso al instante.</p>
        {!staff ? <Loading /> : staff.length === 0 ? <Empty title="Nadie tiene acceso todavía">Agrega el Gmail de Front Desk abajo.</Empty> : (
          <ul className="list">
            {staff.map((s) => (
              <li key={s.email} className="list-row access-row">
                <span className="access-avatar" aria-hidden>{s.email.slice(0, 1).toUpperCase()}</span>
                <span className="access-who"><strong>{breakEmail(s.email)}</strong><span className="muted block small">Front Desk</span></span>
                <button className="link danger" onClick={() => remove(s.email)} aria-label={`Quitar acceso a ${s.email}`}>Quitar</button>
              </li>
            ))}
          </ul>
        )}
        <form onSubmit={add} className="access-form">
          <label>Dar acceso a otra cuenta<span className="access-form-row">
            <input type="email" required placeholder="correo@gmail.com" value={email} onChange={(e) => setEmail(e.target.value)} />
            <button type="submit" className="primary">Dar acceso</button>
          </span></label>
        </form>
      </section>
      <TeacherAccess />
      </div>
    </main>
  );
}


type TeacherAccessRow = { id: string; name: string; active: number; email: string | null };
function TeacherAccess() {
  const toast = useToast();
  const [teachers, setTeachers] = useState<TeacherAccessRow[] | null>(null);
  const [teacherId, setTeacherId] = useState("");
  const [email, setEmail] = useState("");
  const [busy, setBusy] = useState(false);
  const load = () => api<{ teachers: TeacherAccessRow[] }>("/admin/teacher-access").then((r) => setTeachers(r.teachers)).catch((e) => toast(errorText(e), "error"));
  useEffect(() => { void load(); }, []);
  const save = async (e: React.FormEvent) => {
    e.preventDefault(); setBusy(true);
    try {
      await api(`/admin/teacher-access/${encodeURIComponent(teacherId)}`, { method: "PUT", body: { email } });
      toast("Acceso de maestro guardado"); setEmail(""); setTeacherId(""); await load();
    } catch (err) { toast(errorText(err), "error"); } finally { setBusy(false); }
  };
  const remove = async (id: string) => {
    setBusy(true);
    try { await api(`/admin/teacher-access/${encodeURIComponent(id)}`, { method: "DELETE" }); toast("Acceso de maestro retirado"); await load(); }
    catch (err) { toast(errorText(err), "error"); } finally { setBusy(false); }
  };
  return <section className="panel">
    <div className="page-head"><h2>Maestras y maestros</h2></div>
    <p className="muted small">Cada maestro entra en <a href="/maestros">/maestros</a> con la cuenta de Google del correo que registres. Solo ve sus clases del día y puede pasar lista desde 15 minutos antes. El código por correo aparecerá cuando esté habilitado en SLOU.</p>
    {!teachers ? <Loading /> : <>
      <ul className="list">{teachers.filter((t) => t.email).map((t) => <li className="list-row access-row" key={t.id}><span className="access-avatar" aria-hidden>{t.name.slice(0, 1).toUpperCase()}</span><span className="access-who"><strong>{t.name}</strong><span className="muted block small">{breakEmail(t.email)}{!t.active && " · Inactiva"}</span></span><button className="link danger" disabled={busy} onClick={() => void remove(t.id)} aria-label={`Quitar acceso a ${t.name}`}>Quitar acceso</button></li>)}</ul>
      {!teachers.some((t) => t.email) && <Empty title="Sin accesos de maestros">Asigna el correo a cada maestro que necesite pasar lista.</Empty>}
      <form className="teacher-access-form access-form" onSubmit={save}>
        <strong className="access-form-title">Dar acceso a una maestra</strong>
        <label>Maestro<select required value={teacherId} onChange={(e) => { const id = e.target.value; setTeacherId(id); setEmail(teachers.find((t) => t.id === id)?.email ?? ""); }}><option value="">Selecciona un maestro</option>{teachers.filter((t) => t.active).map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</select></label>
        <label>Correo de acceso<input type="email" required autoComplete="off" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="correo@ejemplo.com" /></label>
        <button type="submit" className="primary" disabled={busy || !teacherId}>{busy ? "Guardando…" : "Dar acceso"}</button>
      </form>
    </>}
  </section>;
}
