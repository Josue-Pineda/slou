import { useEffect, useRef, useState } from "react";
import { CheckCircle2, Search } from "lucide-react";
import { api, ApiError, errorText } from "./api";
import { clock } from "./time";
import "./kiosk.css";
interface Booking { id: string; name: string; time: string; className: string; teacher: string; status: string }

export default function Kiosk() {
  const [active, setActive] = useState<boolean | null>(null);
  const [studio, setStudio] = useState("SLOU");
  const [q, setQ] = useState("");
  const [results, setResults] = useState<Booking[] | null>(null);
  const [selected, setSelected] = useState<Booking | null>(null);
  const [done, setDone] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => { if (selected || done) heading.current?.focus(); else input.current?.focus(); }, [selected, done]);
  const generation = useRef(0);
  const reset = () => { generation.current++; setQ(""); setResults(null); setSelected(null); setDone(false); setError(""); input.current?.focus(); };
  useEffect(() => {
    api<{ studioName: string }>("/kiosk").then((r) => { setStudio(r.studioName); setActive(true); }).catch((e) => {
      if (e instanceof ApiError && e.status === 401) setActive(false); else setError(errorText(e));
    });
  }, []);
  useEffect(() => {
    if (!q && !selected && !done) return;
    const timer = setTimeout(reset, done ? 8000 : 60000);
    return () => clearTimeout(timer);
  }, [q, selected, done]);
  const fail = (e: unknown) => { setError(errorText(e)); if (e instanceof ApiError && e.status === 401) { reset(); setActive(false); } };
  const search = async () => {
    const g = ++generation.current;
    setBusy(true); setError(""); setResults(null);
    try { const r = await api<{ bookings: Booking[] }>(`/kiosk/search?q=${encodeURIComponent(q.trim())}`); if (g === generation.current) setResults(r.bookings); }
    catch (e) { if (g === generation.current) fail(e); }
    finally { setBusy(false); }
  };
  const confirm = async () => {
    if (!selected) return;
    const g = ++generation.current;
    setBusy(true); setError("");
    try { await api(`/kiosk/bookings/${selected.id}/checkin`, { method: "POST" }); if (g === generation.current) { setDone(true); setQ(""); setResults(null); } }
    catch (e) { if (g === generation.current) fail(e); }
    finally { setBusy(false); }
  };
  const close = async () => {
    setBusy(true); setError("");
    try { await api("/kiosk/close", { method: "POST" }); location.replace("/staff"); } catch (e) { fail(e); setBusy(false); }
  };
  return <main className="kiosk">
    <header><span className="kiosk-brand">{studio}</span><span>Bienvenida al estudio</span></header>
    <section className="kiosk-panel">
      {active === false ? <><h1>Abre el kiosco con recepción</h1><p>La sesión terminó. El equipo puede volver a activarlo desde Agenda y reservas.</p><a className="btn" href="/staff">Entrar como equipo</a></> : active === null ? <p role="status">{error || "Preparando el kiosco…"}</p> : done ? <>
        <CheckCircle2 size={60} aria-hidden="true" /><h1 ref={heading} tabIndex={-1}>¡Ya registramos tu llegada!</h1><p role="status">Disfruta tu clase.</p><button className="btn primary" onClick={reset}>Siguiente clienta</button>
      </> : selected ? <>
        <span className="eyebrow">CONFIRMA TU CLASE</span><h1 ref={heading} tabIndex={-1}>{selected.name}</h1><p className="kiosk-class">{selected.className} · {clock(selected.time)}</p><p>Con {selected.teacher}</p>
        {selected.status === "attended" ? <p role="status">Tu llegada ya está registrada.</p> : <button className="btn primary" disabled={busy} onClick={confirm}>{busy ? "Registrando…" : "Sí, soy yo. Registrar llegada"}</button>}
        <button className="btn" disabled={busy} onClick={reset}>{selected.status === "attended" ? "Siguiente clienta" : "Buscar otro nombre"}</button>
      </> : <>
        <span className="eyebrow">REGISTRA TU LLEGADA</span><h1>Tu clase empieza aquí</h1><p>Busca tu nombre y confirma tu clase de hoy.</p>
        <form onSubmit={(e) => { e.preventDefault(); if (!busy) void search(); }}>
          <label htmlFor="kiosk-name">Nombre y apellido</label>
          <div className="kiosk-search"><input ref={input} id="kiosk-name" value={q} onChange={(e) => { generation.current++; setQ(e.target.value); setResults(null); setError(""); }} maxLength={80} minLength={2} required autoComplete="off" autoCorrect="off" spellCheck={false} placeholder="Escribe tu nombre" /><button className="btn primary" disabled={busy || q.trim().length < 2}><Search size={20} aria-hidden="true" />{busy ? "Buscando…" : "Buscar"}</button></div>
        </form>
        <div role="status" className="muted">{results && (results.length ? `${results.length} ${results.length === 1 ? "reserva encontrada" : "reservas encontradas"}. Elige la tuya.` : "No encontramos una reserva de hoy con ese nombre. Acércate a recepción para ayudarte.")}</div>
        <div className="kiosk-results">{results?.map((b) => <button key={b.id} className="kiosk-result" onClick={() => { setSelected(b); setQ(""); setResults(null); }}><strong>{b.name}</strong><span>{b.className} · {clock(b.time)} · {b.teacher}</span>{b.status === "attended" && <span>Llegada registrada</span>}</button>)}</div>
      </>}
      {error && active !== null && <p role="alert" className="error">{error}</p>}
    </section>
    <footer><p>¿No tienes reserva o estás en lista de espera? Te ayudamos en recepción.</p><button className="text-btn" disabled={busy} onClick={close}>Cerrar kiosco · equipo</button></footer>
  </main>;
}
