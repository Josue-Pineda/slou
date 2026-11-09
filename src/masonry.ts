// Card grids without holes: each card keeps its own height and the next one
// slides up under whichever column ends first, still read left to right.
// Works on any grid listed in GRIDS (CSS sets the 4px rows once `masonry`
// is on); re-measures when a card's content or the width changes.
const GRIDS = ".chart-grid, .teacher-grid, .source-grid, .slot-grid, .calc-grid";
const ROW = 4;

const sized = new WeakSet<Element>();
const resize = new ResizeObserver((entries) => {
  const grids = new Set<HTMLElement>();
  for (const e of entries) { const g = e.target.parentElement; if (g?.classList.contains("masonry")) grids.add(g); }
  grids.forEach(place);
});

function place(grid: HTMLElement) {
  const gap = parseFloat(getComputedStyle(grid).rowGap) || 0;
  for (const card of Array.from(grid.children) as HTMLElement[]) {
    if (!sized.has(card)) { sized.add(card); resize.observe(card); }
    const h = card.getBoundingClientRect().height;
    card.style.gridRowEnd = `span ${Math.max(1, Math.ceil((h + gap) / (ROW + gap)))}`;
  }
}

let queued = false;
function scan() {
  queued = false;
  document.querySelectorAll<HTMLElement>(GRIDS).forEach((g) => { g.classList.add("masonry"); place(g); });
}
export function installMasonry() {
  if (typeof ResizeObserver === "undefined") return;
  new MutationObserver(() => { if (!queued) { queued = true; requestAnimationFrame(scan); } })
    .observe(document.body, { childList: true, subtree: true });
  scan();
}
