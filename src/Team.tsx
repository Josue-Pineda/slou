import { useEffect, useState } from "react";
import { api, errorText, type User } from "./api";
import { Empty, Loading, staffNav, useToast, WorkBar } from "./ui";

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
      <section className="panel">
        <p className="muted">Estas cuentas de Google pueden registrar ventas, sellar y canjear. Quitar una corta su acceso al instante.</p>
        {!staff ? <Loading /> : staff.length === 0 ? <Empty title="Nadie tiene acceso todavía">Agrega el Gmail de Front Desk abajo.</Empty> : (
          <ul className="list">
            {staff.map((s) => (
              <li key={s.email} className="list-row">{s.email}<button className="link danger" onClick={() => remove(s.email)}>Quitar</button></li>
            ))}
          </ul>
        )}
        <form onSubmit={add} className="search">
          <input type="email" required placeholder="correo@gmail.com" aria-label="Gmail de Front Desk" value={email} onChange={(e) => setEmail(e.target.value)} />
          <button type="submit" className="primary">Dar acceso</button>
        </form>
      </section>
    </main>
  );
}
