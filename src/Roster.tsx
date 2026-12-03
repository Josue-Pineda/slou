import { useCallback, useEffect, useState } from "react";
import { BadgePercent, TriangleAlert, UserRound } from "lucide-react";
import { api, ApiError, errorText, type Member } from "./api";
import { ConfirmModal, Loading, MemberSearch, Modal, useToast } from "./ui";
import { clock } from "./time";

// One class at the counter: who reserved a place, how she pays, check-in, no-show,
// and booking someone in (with a package, a platform or as a courtesy).

interface Row { platformCap?: { platform: string; visits: number; cap: number }; firstVisit?: number; milestoneTag?: string | null; id: string; userId: string; bed: number | null; via: string; platform?: string | null; status: string; name: string; phone: string | null; healthNotes: string | null; waiver: number; packageName: string | null; source?: string }
const VIA: Record<string, string> = { package: "Paquete", fitpass: "Fitpass", totalpass: "TotalPass", wellhub: "Wellhub", courtesy: "Cortesía" };
// Platforms Fitune knows that count as courtesy here (booking.platform).
const OTHER: Record<string, string> = { classpass: "ClassPass", koltin: "Koltin" };
const viaLabel = (r: { via: string; platform?: string | null }) => (r.platform && OTHER[r.platform]) || VIA[r.via] || r.via;
const STATUS: Record<string, string> = { booked: "Reservada", attended: "Llegó", no_show: "No llegó", waitlist: "En espera" };
const ERR: Record<string, string> = {
  no_credits: "No tiene clases en su paquete para ese día. Véndele un paquete en Nueva venta o regístrala por plataforma.",
  platform_full: "Ya no hay lugares para esa plataforma en esta clase.",
  class_full: "La clase está llena: puedes ponerla en lista de espera.",
  bed_taken: "La disponibilidad cambió. Intenta reservar de nuevo.",
  already_booked: "Ya está en esta clase.",
  weekly_limit: "Llegó a su límite de clases de la semana.",
};
const hhmm = (t: string) => clock(t);

export function Roster({ date, time, onClose, onChange }: { date: string; time: string; onClose: () => void; onChange: () => void }) {
  const toast = useToast();
  const [firstOnly, setFirstOnly] = useState(false);
  const [d, setD] = useState<{ class: { name: string; teacher: string } | null; beds: number; bookings: Row[] } | null>(null);
  const [adding, setAdding] = useState<{ m: Member | null; via: string } | null>(null);
  const [confirmWaitlist, setConfirmWaitlist] = useState(false);
  const load = useCallback(() => { api<typeof d>(`/staff/bookings/roster?date=${date}&time=${encodeURIComponent(time)}`).then(setD).catch((e) => toast(errorText(e), "error")); }, [date, time]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(load, [load]);

  const act = async (r: Row, action: "checkin" | "noshow" | "cancel", label: string) => {
    try { await api(`/staff/bookings/${r.id}/${action}`, { method: "POST", body: {} }); toast(`${r.name.split(" ")[0]}: ${label}`); load(); onChange(); }
    catch (e) { toast(errorText(e), "error"); }
  };
  const add = async (waitlist = false) => {
    if (!adding?.m) return;
    try {
      await api("/staff/bookings", { method: "POST", body: { publicId: adding.m.publicId, date, time, via: adding.via, waitlist } });
      toast(waitlist ? `${adding.m.name} quedó en lista de espera` : `${adding.m.name} reservada`);
      setAdding(null); load(); onChange();
    } catch (e) {
      const code = e instanceof ApiError ? e.code : "";
      if (code === "class_full") { setConfirmWaitlist(true); return; }
      toast(ERR[code] ?? errorText(e), "error");
    }
  };

  const inBeds = (d?.bookings ?? []).filter((b) => b.status !== "waitlist");
  const waiting = (d?.bookings ?? []).filter((b) => b.status === "waitlist");
  const checkedIn = inBeds.filter((b) => b.status === "attended").length;
  return (
    <Modal title={`${d?.class?.name ?? "Clase"} · ${hhmm(time)}`} onClose={onClose}>
      {!d ? <Loading /> : (
        <>
          <p className="muted">{d.class ? `Con ${d.class.teacher} · ` : ""}{inBeds.length} de {d.beds} lugares reservados · {checkedIn} con check-in</p>
          <label className="toggle"><input type="checkbox" checked={firstOnly} onChange={e => setFirstOnly(e.target.checked)} />Primera visita</label>
          {inBeds.length === 0 ? <p className="muted">Nadie ha reservado esta clase.</p> : (
            <ul className="roster">
              {inBeds.filter(r => !firstOnly || r.firstVisit === 1).map((r) => (
                <li key={r.id} className={`roster-row ${r.status}`}>
                  <span className="roster-bed" aria-hidden="true"><UserRound className="inline-icon" /></span>
                  <span className="roster-who">
                    <span className="roster-name-line">
                      <strong>{r.name || "Clienta"}</strong>
                      {r.milestoneTag ? <span className="roster-milestone">{r.milestoneTag}</span> : r.firstVisit === 1 ? <span className="muted small">Primera visita</span> : null}
                    </span>
                    <span className="muted small">{viaLabel(r)}{r.packageName ? ` · ${r.packageName}` : ""} · {STATUS[r.status]}{r.source === "fitune" ? " · reservó en Fitune" : ""}</span>
                    {r.platformCap ? <span className="roster-cap"><BadgePercent className="inline-icon" aria-hidden /> {r.platformCap.platform} {r.platformCap.visits}/{r.platformCap.cap} este mes · ofrécele un paquete</span> : null}
                    {r.healthNotes ? <span className="roster-health"><TriangleAlert className="inline-icon" aria-hidden /> {r.healthNotes}</span> : null}
                    {!r.waiver && r.source !== "fitune" ? <span className="muted small">Falta firmar el deslinde en su app</span> : null}
                  </span>
                  <span className="roster-actions">
                    {r.status !== "attended" ? <button className="primary small" onClick={() => act(r, "checkin", "llegó")}>Llegó</button> : null}
                    {r.status === "booked" ? <button className="small" onClick={() => act(r, "noshow", "no llegó")}>No llegó</button> : null}
                    {r.status === "booked" ? <button className="link small" onClick={() => act(r, "cancel", "reserva cancelada")}>Cancelar</button> : null}
                  </span>
                </li>
              ))}
            </ul>
          )}
          {waiting.length ? (
            <>
              <h3 className="tag">Lista de espera</h3>
              <ul className="roster">{waiting.map((r, i) => (
                <li key={r.id} className="roster-row"><span className="roster-bed">{i + 1}</span><span className="roster-who"><strong>{r.name}</strong><span className="muted small">{viaLabel(r)}</span></span>
                  <span className="roster-actions"><button className="link small" onClick={() => act(r, "cancel", "salió de la lista")}>Quitar</button></span></li>
              ))}</ul>
            </>
          ) : null}
          {adding ? (
            <div className="panel roster-add">
              <h3 className="tag">Agregar a la clase</h3>
              {adding.m ? <p><strong>{adding.m.name}</strong> <button className="link small" onClick={() => setAdding({ ...adding, m: null })}>Cambiar</button></p> : <MemberSearch autoFocus onPick={(m) => setAdding({ ...adding, m })} />}
              <div className="seg kind" role="radiogroup" aria-label="Cómo paga">
                {Object.entries(VIA).map(([k, label]) => <button key={k} type="button" role="radio" aria-checked={adding.via === k} className={adding.via === k ? "on" : ""} onClick={() => setAdding({ ...adding, via: k })}>{label}</button>)}
              </div>
              <div className="head-actions"><button className="primary" disabled={!adding.m} onClick={() => add()}>Reservar</button><button className="link" onClick={() => setAdding(null)}>Cancelar</button></div>
            </div>
          ) : <button className="secondary full" onClick={() => setAdding({ m: null, via: "package" })}>+ Agregar clienta a esta clase</button>}
        </>
      )}
      {confirmWaitlist ? (
        <ConfirmModal
          title="Clase llena"
          body="La clase ya no tiene lugares disponibles. ¿Quieres anotarla en la lista de espera?"
          confirmLabel="Poner en lista de espera"
          onClose={() => setConfirmWaitlist(false)}
          onConfirm={() => { setConfirmWaitlist(false); return add(true); }}
        />
      ) : null}
    </Modal>
  );
}
