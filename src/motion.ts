// Small motion touches that need a measurement CSS cannot make.

const reduced = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

// A switch (.seg: 7/30/90 días, Tienda/Paquetes…) slides its dark pill from
// the old option to the new one instead of jumping. The click is caught in the
// capture phase, before React moves the "on" class, to measure where it was.
function slideSwitch(e: MouseEvent) {
  const btn = (e.target as Element | null)?.closest?.(".seg > button");
  const seg = btn?.parentElement;
  if (!btn || !seg || reduced() || seg.classList.contains("sliding")) return;
  const from = seg.querySelector<HTMLElement>(":scope > button.on");
  if (!from || from === btn) return;
  const a = from.getBoundingClientRect();
  requestAnimationFrame(() => {
    const to = seg.querySelector<HTMLElement>(":scope > button.on");
    if (!to || to === from) return;
    const b = to.getBoundingClientRect();
    const box = seg.getBoundingClientRect();
    const look = getComputedStyle(to);
    const pill = document.createElement("span");
    pill.className = "seg-pill";
    Object.assign(pill.style, {
      left: `${b.left - box.left - seg.clientLeft}px`, top: `${b.top - box.top - seg.clientTop}px`,
      width: `${b.width}px`, height: `${b.height}px`, background: look.backgroundColor, borderRadius: look.borderRadius,
    });
    seg.insertBefore(pill, seg.firstChild);
    seg.classList.add("sliding");
    const anim = pill.animate(
      [{ transform: `translate(${a.left - b.left}px, ${a.top - b.top}px)`, width: `${a.width}px` }, { transform: "none", width: `${b.width}px` }],
      { duration: 220, easing: "cubic-bezier(.2,.7,.2,1)" },
    );
    const done = () => { pill.remove(); seg.classList.remove("sliding"); };
    anim.finished.then(done, done);
  });
}

let started = false;
export function startMotion() {
  if (started) return;
  started = true;
  document.addEventListener("click", slideSwitch, { capture: true });
}
