// Progressive enhancement for responsive data tables: reads each table.data's
// <thead> column headers and stamps data-label / layout hints onto <tbody> cells
// so small screens (< 768 px) stack rows cleanly without horizontal scrolling.
// Matches Modern Web Guidance's responsive-table pattern while keeping standard
// semantic <table> markup intact on tablet and desktop.

const SELECTOR = ":is(.work, .modal) table.data:not(.sheet-table)";

function annotate(table: HTMLTableElement) {
  const headRows = table.tHead?.rows;
  const headerRow = headRows && headRows.length ? headRows[headRows.length - 1] : null;
  const headers: string[] = [];
  if (headerRow) {
    for (const cell of Array.from(headerRow.cells)) {
      const label = cell.textContent?.trim() ?? "";
      const span = Math.max(1, cell.colSpan || 1);
      for (let i = 0; i < span; i++) headers.push(label);
    }
  } else {
    // Tables without <thead> (e.g. 2-column statement tables like Flujo de caja and Balance del mes).
    let inferred = 0;
    for (const tbody of Array.from(table.tBodies)) {
      for (const row of Array.from(tbody.rows)) {
        if (row.classList.contains("group")) continue;
        if (row.cells.length === 1 && (row.cells[0].colSpan || 1) > 1) continue;
        inferred = Array.from(row.cells).reduce((n, c) => n + Math.max(1, c.colSpan || 1), 0);
        if (inferred > 0) break;
      }
      if (inferred > 0) break;
    }
    for (let i = 0; i < inferred; i++) headers.push("");
  }
  if (!headers.length) return;
  if (table.dataset.mobileCards !== "1") table.dataset.mobileCards = "1";
  const cols = String(headers.length);
  if (table.dataset.cols !== cols) table.dataset.cols = cols;
  const numRow3 = Boolean(
    headerRow && headerRow.cells.length === 4 &&
    [1, 2, 3].every((idx) => headerRow.cells[idx].classList.contains("num")),
  );
  if (numRow3) {
    if (table.dataset.numRow !== "3") table.dataset.numRow = "3";
  } else if (table.dataset.numRow) {
    delete table.dataset.numRow;
  }

  for (const tbody of Array.from(table.tBodies)) {
    for (const row of Array.from(tbody.rows)) {
      const cells = Array.from(row.cells);
      const isSingle = row.classList.contains("group") || (cells.length === 1 && (cells[0].colSpan || 1) > 1);
      if (isSingle) {
        if (row.dataset.singleCell !== "1") row.dataset.singleCell = "1";
        continue;
      }
      if (row.dataset.singleCell) delete row.dataset.singleCell;

      let col = 0;
      for (let i = 0; i < cells.length; i++) {
        const cell = cells[i];
        const span = Math.max(1, cell.colSpan || 1);
        const label = headers[col] ?? "";
        const hasText = Boolean(cell.textContent?.trim());
        const hasInteractive = Boolean(cell.querySelector("button, a, input, select, svg"));

        if (i === 0) {
          if (cell.dataset.label) delete cell.dataset.label;
          if (cell.dataset.empty) delete cell.dataset.empty;
          if (cell.dataset.actions) delete cell.dataset.actions;
        } else {
          if (!hasText && !hasInteractive) {
            if (cell.dataset.empty !== "1") cell.dataset.empty = "1";
            if (cell.dataset.label) delete cell.dataset.label;
            if (cell.dataset.actions) delete cell.dataset.actions;
          } else {
            if (cell.dataset.empty) delete cell.dataset.empty;
            if (!label && hasInteractive) {
              if (cell.dataset.actions !== "1") cell.dataset.actions = "1";
              if (cell.dataset.label) delete cell.dataset.label;
            } else {
              if (cell.dataset.actions) delete cell.dataset.actions;
              if (label && headers.length > 2) {
                if (cell.dataset.label !== label) cell.dataset.label = label;
              } else if (cell.dataset.label) {
                delete cell.dataset.label;
              }
            }
          }
        }
        col += span;
      }
    }
  }
}

let queued = false;
function scan() {
  queued = false;
  document.querySelectorAll<HTMLTableElement>(SELECTOR).forEach(annotate);
}

export function installResponsiveTables() {
  if (typeof MutationObserver === "undefined") return;
  new MutationObserver(() => {
    if (!queued) {
      queued = true;
      requestAnimationFrame(scan);
    }
  }).observe(document.body, { childList: true, subtree: true });
  scan();
}
