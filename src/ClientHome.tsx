import { useCallback, useEffect, useRef, useState } from "react";
import { Award, CalendarPlus, CheckCircle2, Flame, Share2, Sparkles } from "lucide-react";
import { api, errorText, mxn, type User } from "./api";
import type { Schedule, ScheduleClass } from "./Book";
import type { ForSaleRes } from "./Buy";
import { startCheckout } from "./Buy";
import { Modal } from "./ui";
import { clock } from "./time";

export interface MyStats {
  total: number;
  days: number;
  thisMonth: number;
  last30: number;
  streakWeeks: number;
  bestStreakWeeks: number;
  attendedThisWeek: boolean;
  week: { date: string; attended: boolean; booked: boolean }[];
  months: { month: string; classes: number }[];
  favoriteWeekday: number | null;
  favoriteHour: number | null;
  firstClass: string | null;
  nextMilestone: number | null;
  reachedMilestone?: number | null;
  classesToNextMilestone?: number | null;
  justHitMilestone?: number | null;
  weeklyGoal?: number;
  thisWeekCount?: number;
  welcomeStage?: { done: number; target: number } | null;
  returnedAfterBreak?: boolean;
  notifyNudges?: boolean;
}

export function useMyStats() {
  const [data, setData] = useState<MyStats | null>(null);
  const load = useCallback(() => {
    api<MyStats>("/me/stats").then(setData).catch(() => {});
  }, []);
  useEffect(load, [load]);
  return { data, load, setData };
}

const shortDay = (iso: string) =>
  new Date(`${iso}T12:00:00`).toLocaleDateString("es-MX", { weekday: "short", day: "numeric", month: "short" });

const WD_LETTERS = ["L", "M", "X", "J", "V", "S", "D"];

// Renders a clean 9:16 vertical milestone card matching SLOU's warm cream & ink aesthetic.
function drawMilestoneCard(canvas: HTMLCanvasElement, milestone: number, name: string) {
  const w = 1080, h = 1920;
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  ctx.fillStyle = "#EBE4DA";
  ctx.fillRect(0, 0, w, h);

  // Warm card panel
  const pad = 88;
  const rx = pad, ry = 220, rw = w - pad * 2, rh = h - 440, r = 56;
  ctx.fillStyle = "#FFFDF9";
  ctx.beginPath();
  ctx.roundRect(rx, ry, rw, rh, r);
  ctx.fill();

  // Brand top rule
  ctx.fillStyle = "#B79E81";
  ctx.fillRect(w / 2 - 64, ry + 110, 128, 6);

  ctx.textAlign = "center";
  ctx.fillStyle = "#6F6357";
  ctx.font = "600 34px Manrope, -apple-system, BlinkMacSystemFont, sans-serif";
  ctx.fillText("SLOU STUDIO · REFORMER PILATES", w / 2, ry + 200);

  // Big milestone numeral
  ctx.fillStyle = "#282313";
  ctx.font = "800 280px Manrope, -apple-system, BlinkMacSystemFont, sans-serif";
  ctx.fillText(String(milestone), w / 2, ry + 620);

  ctx.font = "700 58px Manrope, -apple-system, BlinkMacSystemFont, sans-serif";
  ctx.fillText(milestone === 1 ? "PRIMERA CLASE" : "CLASES EN SLOU", w / 2, ry + 720);

  // Divider pill
  ctx.fillStyle = "#E0E8DE";
  ctx.beginPath();
  ctx.roundRect(w / 2 - 220, ry + 810, 440, 84, 42);
  ctx.fill();
  ctx.fillStyle = "#282313";
  ctx.font = "700 34px Manrope, -apple-system, BlinkMacSystemFont, sans-serif";
  ctx.fillText("Constancia en el Reformer", w / 2, ry + 864);

  if (name) {
    ctx.fillStyle = "#6F6357";
    ctx.font = "600 40px Manrope, -apple-system, BlinkMacSystemFont, sans-serif";
    ctx.fillText(name, w / 2, ry + 1060);
  }

  ctx.fillStyle = "#6F6357";
  ctx.font = "500 30px Manrope, -apple-system, BlinkMacSystemFont, sans-serif";
  ctx.fillText("sloustudio.com.mx", w / 2, ry + rh - 100);
}

function MilestoneShareModal({ milestone, userName, onClose }: { milestone: number; userName: string; onClose: () => void }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [status, setStatus] = useState<string | null>(null);

  useEffect(() => {
    if (canvasRef.current) drawMilestoneCard(canvasRef.current, milestone, userName);
  }, [milestone, userName]);

  const share = async () => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    canvas.toBlob(async (blob) => {
      if (!blob) return;
      const file = new File([blob], `slou-${milestone}-clases.png`, { type: "image/png" });
      if (navigator.canShare?.({ files: [file] })) {
        try {
          await navigator.share({ files: [file], title: `${milestone} clases en SLOU`, text: `¡Cumplí ${milestone} clases en SLOU Studio!` });
          setStatus("Listo para compartir.");
          return;
        } catch {
          // User cancelled or browser refused: fall back to direct download.
        }
      }
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `slou-${milestone}-clases.png`;
      a.click();
      URL.revokeObjectURL(url);
      setStatus("Imagen guardada para tus Stories o WhatsApp.");
    }, "image/png");
  };

  return (
    <Modal title={milestone === 1 ? "¡Tu primera clase!" : `¡${milestone} clases en SLOU!`} onClose={onClose}>
      <p className="muted">Comparte tu constancia en Instagram Stories o WhatsApp.</p>
      <div className="milestone-preview-wrap">
        <canvas ref={canvasRef} className="milestone-canvas" aria-label={`Tarjeta de logro de ${milestone} clases en SLOU`} />
      </div>
      {status ? <p className="notice" role="status">{status}</p> : null}
      <div className="head-actions">
        <button type="button" className="primary" onClick={share}><Share2 className="btn-icon" aria-hidden="true" />Compartir logro</button>
        <button type="button" className="secondary" onClick={onClose}>Cerrar</button>
      </div>
    </Modal>
  );
}

export function ClientHome({
  user,
  s,
  stats,
  forSale,
  onGoBook,
  onPickClass,
  onGoalChanged,
}: {
  user: User;
  s: Schedule;
  stats: MyStats | null;
  forSale: ForSaleRes | null;
  onGoBook: () => void;
  onPickClass: (k: ScheduleClass) => void;
  onGoalChanged: (goal: number) => void;
}) {
  const [goalBusy, setGoalBusy] = useState(false);
  const [goalErr, setGoalErr] = useState<string | null>(null);
  const [renewBusy, setRenewBusy] = useState(false);
  const [shareMilestone, setShareMilestone] = useState<number | null>(null);
  const [celebrationDismissed, setCelebrationDismissed] = useState<number>(() => {
    try { return Number(localStorage.getItem("slou_celebrated_milestone") ?? "0"); } catch { return 0; }
  });

  const pack = s.packages[0] ?? null;
  const urgency = pack?.urgency ?? "ok";
  const recommendedPack = forSale?.enabled && forSale.recommendedId
    ? forSale.packages.find((p) => p.id === forSale.recommendedId) ?? null
    : null;

  const routineClass = s.routineSuggestion
    ? s.classes.find((k) => k.date === s.routineSuggestion!.date && k.time === s.routineSuggestion!.time) ?? null
    : null;

  const updateGoal = async (goal: number) => {
    setGoalBusy(true);
    setGoalErr(null);
    try {
      await api("/me/preferences", { method: "PATCH", body: { weeklyGoal: goal } });
      onGoalChanged(goal);
    } catch (e) {
      setGoalErr(errorText(e));
    } finally {
      setGoalBusy(false);
    }
  };

  const renewNow = async () => {
    if (!recommendedPack) {
      document.getElementById("buy-packages")?.scrollIntoView({ behavior: "smooth" });
      return;
    }
    setRenewBusy(true);
    const err = await startCheckout(recommendedPack.id, "web");
    if (err) { setGoalErr(err); setRenewBusy(false); }
  };

  const dismissCelebration = (m: number) => {
    setCelebrationDismissed(m);
    try { localStorage.setItem("slou_celebrated_milestone", String(m)); } catch { /* ignore */ }
  };

  const nextMilestone = stats?.nextMilestone ?? null;
  const prevMilestone = stats?.reachedMilestone ?? 0;
  const showBannerMilestone = stats?.justHitMilestone && stats.justHitMilestone > celebrationDismissed ? stats.justHitMilestone : null;
  const weeklyGoal = stats?.weeklyGoal ?? 2;
  const thisWeekCount = stats?.thisWeekCount ?? 0;

  return (
    <section className="client-home" aria-label="Resumen de tu práctica">
      {/* Celebratory banner when hitting a new milestone */}
      {showBannerMilestone ? (
        <article className="home-card celebration">
          <div className="home-card-head">
            <Award className="inline-icon" aria-hidden="true" />
            <strong>{showBannerMilestone === 1 ? "¡Felicidades por tu primera clase!" : `¡Alcanzaste ${showBannerMilestone} clases!`}</strong>
          </div>
          <p className="muted small">Cada clase suma. Comparte este logro o guarda tu tarjeta.</p>
          <div className="head-actions">
            <button type="button" className="primary small" onClick={() => { setShareMilestone(showBannerMilestone); dismissCelebration(showBannerMilestone); }}>
              <Share2 className="btn-icon" aria-hidden="true" />Compartir logro
            </button>
            <button type="button" className="link small" onClick={() => dismissCelebration(showBannerMilestone)}>Ahora no</button>
          </div>
        </article>
      ) : null}

      {/* Package status panel with warm amber urgency when low or expiring */}
      {pack ? (
        <article className={`home-card pack-card${urgency !== "ok" ? " warn" : " sage"}`}>
          <div className="pack-card-top">
            <span className="tag">{pack.name}</span>
            {urgency === "expiring" && pack.daysLeft != null ? (
              <span className="urgency-pill">Vence en {pack.daysLeft === 0 ? "hoy" : pack.daysLeft === 1 ? "1 día" : `${pack.daysLeft} días`}</span>
            ) : urgency === "low" ? (
              <span className="urgency-pill">Última clase</span>
            ) : null}
          </div>
          <strong className="pack-count">
            {pack.left == null ? "Clases ilimitadas" : `${pack.left} ${pack.left === 1 ? "clase disponible" : "clases disponibles"}`}
          </strong>
          {urgency === "expiring" ? (
            <p className="small">Aprovecha tus clases antes del {pack.expiresOn ? shortDay(pack.expiresOn) : "vencimiento"}.</p>
          ) : urgency === "low" ? (
            <p className="small">Te queda 1 clase en este paquete. Renueva cuando quieras para no perder ritmo.</p>
          ) : pack.expiresOn ? (
            <p className="muted small">Vigencia hasta {shortDay(pack.expiresOn)}{pack.terms ? ` · ${pack.terms}` : ""}</p>
          ) : null}
          <div className="head-actions">
            {urgency === "low" ? (
              <>
                <button type="button" className="primary small" disabled={renewBusy} onClick={renewNow}>
                  {renewBusy ? "Abriendo…" : recommendedPack ? `Renovar ${recommendedPack.name} (${mxn(recommendedPack.priceCents)})` : "Renovar paquete"}
                </button>
                <button type="button" className="secondary small" onClick={onGoBook}>Reservar</button>
              </>
            ) : (
              <button type="button" className="primary small" onClick={onGoBook}>Reservar clase</button>
            )}
          </div>
        </article>
      ) : (
        <article className="home-card">
          <strong>Sin paquete activo</strong>
          <p className="muted small">Elige un paquete abajo para empezar a reservar tus clases en línea.</p>
          <a className="button primary small" href="#buy-packages">Ver paquetes</a>
        </article>
      )}

      {/* Routine 1-tap suggestion */}
      {s.routineSuggestion && routineClass ? (
        <article className="home-card routine-card">
          <div className="home-card-head">
            <CalendarPlus className="inline-icon" aria-hidden="true" />
            <span className="tag">{s.routineSuggestion.reason}</span>
          </div>
          <strong>{s.routineSuggestion.name} · {clock(s.routineSuggestion.time)}</strong>
          <p className="muted small">{shortDay(s.routineSuggestion.date)} · con {s.routineSuggestion.teacher} · {s.routineSuggestion.free} {s.routineSuggestion.free === 1 ? "lugar" : "lugares"}</p>
          <button type="button" className="primary small" onClick={() => onPickClass(routineClass)}>Reservar este horario</button>
        </article>
      ) : null}

      {/* First 3 classes onboarding guide */}
      {stats?.welcomeStage ? (
        <article className="home-card welcome-card">
          <div className="home-card-head">
            <Sparkles className="inline-icon" aria-hidden="true" />
            <strong>Primeras {stats.welcomeStage.target} clases en SLOU</strong>
            <span className="muted small">{stats.welcomeStage.done} de {stats.welcomeStage.target}</span>
          </div>
          <div className="welcome-steps" aria-hidden="true">
            {Array.from({ length: stats.welcomeStage.target }, (_, i) => (
              <span key={i} className={i < stats.welcomeStage!.done ? "step-dot done" : "step-dot"} />
            ))}
          </div>
          <p className="muted small">Trae calcetines antiderrapantes y llega 10 minutos antes para ajustar tu Reformer con calma.</p>
          <button type="button" className="secondary small" onClick={onGoBook}>Agendar mi siguiente clase</button>
        </article>
      ) : null}

      {/* Milestone progress & share card */}
      {stats && stats.total > 0 ? (
        <article className="home-card">
          <div className="home-card-head">
            <Award className="inline-icon" aria-hidden="true" />
            <strong>{stats.total} {stats.total === 1 ? "clase completada" : "clases completadas"}</strong>
            {stats.reachedMilestone ? (
              <button type="button" className="link small" onClick={() => setShareMilestone(stats.reachedMilestone!)}>
                <Share2 className="inline-icon" aria-hidden="true" /> Compartir
              </button>
            ) : null}
          </div>
          {nextMilestone ? (
            <>
              <div className="milestone-track" role="progressbar" aria-valuenow={stats.total} aria-valuemin={prevMilestone} aria-valuemax={nextMilestone} aria-label={`Avance hacia ${nextMilestone} clases`}>
                <span className="milestone-fill" style={{ width: `${Math.min(100, Math.max(4, Math.round(((stats.total - prevMilestone) / Math.max(nextMilestone - prevMilestone, 1)) * 100)))}%` }} />
              </div>
              <p className="muted small">
                {stats.total} de {nextMilestone} clases · {stats.classesToNextMilestone === 1 ? "¡A solo 1 clase de tu siguiente hito!" : `Faltan ${stats.classesToNextMilestone} para tu hito de ${nextMilestone}`}
              </p>
            </>
          ) : null}
        </article>
      ) : null}

      {/* Guilt-free weekly streak + editable weekly goal */}
      {stats ? (
        <article className="home-card">
          <div className="home-card-head">
            <Flame className="inline-icon" aria-hidden="true" />
            <strong>
              {stats.returnedAfterBreak
                ? "Qué gusto tenerte de vuelta esta semana"
                : stats.streakWeeks > 0
                  ? `${stats.streakWeeks} ${stats.streakWeeks === 1 ? "semana" : "semanas"} seguidas`
                  : "Tu semana en SLOU"}
            </strong>
          </div>
          <div className="week-dots" role="list" aria-label="Esta semana">
            {stats.week.map((d, i) => (
              <span key={d.date} role="listitem" className={`week-dot${d.attended ? " done" : d.booked ? " booked" : ""}`} title={d.date}>
                {d.attended ? <CheckCircle2 className="inline-icon" aria-hidden="true" /> : WD_LETTERS[i]}
              </span>
            ))}
          </div>
          <p className="muted small">
            Meta semanal: {thisWeekCount} de {weeklyGoal} {weeklyGoal === 1 ? "clase" : "clases"} esta semana
          </p>
          <div className="goal-picker" role="group" aria-label="Elegir meta semanal">
            {[1, 2, 3, 4, 5].map((n) => (
              <button key={n} type="button" disabled={goalBusy} aria-pressed={weeklyGoal === n} className={weeklyGoal === n ? "chip on" : "chip"} onClick={() => updateGoal(n)}>
                {n}/sem
              </button>
            ))}
          </div>
          {goalErr ? <p className="error small" role="alert">{goalErr}</p> : null}
        </article>
      ) : null}

      {shareMilestone ? (
        <MilestoneShareModal
          milestone={shareMilestone}
          userName={[user.firstName, user.lastName].filter(Boolean).join(" ")}
          onClose={() => setShareMilestone(null)}
        />
      ) : null}
    </section>
  );
}
