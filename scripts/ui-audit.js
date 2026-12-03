// Visual audit of the work area. Paste into the browser console (or run it with the
// browser tool) on any /admin page while signed in as admin, then:
//   await uiAudit()                       every page in the menu at 390, 820 and 1440 px
//   await uiAudit({ paths: ["/admin"] })  just some pages
//   await uiAudit({ paths: ["/maestros"], dialogs: false }) // teacher session
// Each page loads in an iframe of that width, so one call covers phone, tablet and
// desktop. It reports what made bugs before:
//   wide      the page is wider than the screen (sideways scroll)
//   clipped   text that does not fit its box and is cut or spills out
//   split     an amount or percentage broken across two lines ("23" / "%")
//   corner    text crowding a rounded corner (padding smaller than the radius asks)
//   overlap   two siblings drawn over each other
//   stacked   a checkbox or radio above its text instead of beside it
//   word      a word broken across lines ("Adicional" one letter per line)
//   cut       a border, outline or shadow cut off by a box that clips its content
//   hidden    content tucked in a scroll inside the page (it looks cut, and is missed)
//   tight     a title glued to (or under) the box that follows it (a negative margin
//             pulled the Clientas card over its title)
//   crowded   a button or field stacked too close to its neighbour: 10 px from text,
//             6 px from another control, 4 px for a small link or tag (a form hint
//             touched "Agendar clase")
//   table     a row or cell that stopped being one (a generic class like .result
//             made the income statement's last row a flex box)
//   spacing   page blocks not one gap apart (a margin added to the gap)
//   radius    a filled box rounded off the scale (theme.css: 28, 20, 14 or a pill),
//             so every card, row and field looks like the same family
// Run scripts/ui-seed.mjs first: long names, long reasons and big amounts are what
// break layouts, and everyday local data has none.
// It returns the issues and prints them as a table; [] means nothing found.

// Buttons that only open a form (nothing is saved by clicking them): each one found
// on a page is opened, its dialog audited, then closed.
const FORM_BUTTONS = ["Revisar calendario de Fitune", "Personalizar horas", "Registrar clase", "Agregar maestra", "Tarifa por asistencia", "Otro monto", "Monto adicional", "Registrar gasto", "Registrar pago", "Registrar ingreso",
  "Agregar plataforma u origen", "Nueva clienta", "Nueva factura", "Tus datos fiscales", "+ Clase extra", "Agregar cliente", "Agregar convenio", "Agregar tipo de clase", "Agregar categoría", "Agregar cuenta",
  // Nómina → Últimos pagos: the day of a payment (nothing is saved until "Guardar fecha").
  "Cambiar fecha", "Editar pago", "Agregar clase", "Guardar escenario",
  // Editors that open in a dialog from the menu itself (nothing is saved until "Guardar orden").
  "Ordenar",
  // Finanzas → Plataformas: manual check-in paste modal (nothing is saved until "Cargar").
  "Cargar check-ins"];

// Openers found by selector, when text varies or a label is reused by an inline form.
// A platform card in Ingresos opens its income form, whose "Cambiar tarifa" opens the rates form.
const OPENERS = [".line-open", '.line-open[data-kind="general"]', '.line-open[data-kind="fitune"]', ".source-grid .panel.source", ".tile-restock",
  '[data-invoice-state="open"]', '[data-invoice-state="paid"][data-payment-method="PPD"]', "button.projection-slot", ".projection-rate-btn", ".projection-library-open",
  ".expense-edit-btn", ".expense-confirm-btn", ".recurring-adjust-btn"];
// Buttons inside an opened sheet that open a second form (nothing is saved by clicking them).
// Fitune's sheet: its card fee rates and the bank statement box (nothing is saved until "Guardar").
const INNER_FORMS = ["Corregir", "Cambiar tarifa", "Tarifa de Stripe", "Pegar estado de cuenta", "Volver a pegar", "Comparar escenarios"];

// Every page of the work area (staffNav in src/ui.tsx, plus the ones reached from it).
// A page added to the menu should be added here too; links on the current page are
// included anyway.
const PAGES = ["/admin", "/admin/catalogos", "/admin/ventas", "/admin/clientas", "/admin/equipo", "/admin/productos", "/admin/horario", "/admin/reservas", "/admin/pagos",
  "/admin/finanzas", "/admin/finanzas?vista=flujo", "/admin/finanzas/ingresos", "/admin/finanzas/gastos", "/admin/finanzas/maestras", "/admin/finanzas/plataformas", "/admin/finanzas/facturas",
  "/staff", "/staff/hoy", "/staff/clases", "/staff/clientas", "/staff/productos", "/staff/inventario", "/staff/reportes", "/staff/mensajes",
  // Public pages of the online purchase (the client's /cuenta needs her session: run uiAudit({ paths: ["/cuenta"] }) signed in as her).
  "/sitio", "/sitio/horario", "/sitio/comprar", "/compra?compra=ok"];

// The radius scale of the work area (--r-xl, --r-lg, --r-md in theme.css).
const RADII = [28, 20, 14];
// Type scale in px (theme.css). A size outside it is drawn by a stray rule.
const FONT_SIZES = [11, 12, 13, 14, 15, 16, 18, 20, 24, 28, 30, 32];

async function uiAudit({ widths = [390, 820, 1440], wait = 1500, paths, dialogs = true, textScale = 1 } = {}) {
  const menu = paths ?? [...new Set([...PAGES, ...[...document.querySelectorAll('a[href^="/admin"], a[href^="/staff"]')].map((a) => a.getAttribute("href").split("?")[0])])];
  const issues = [];
  const checked = [];
  for (const width of widths) {
    for (const path of menu) {
      const frame = document.createElement("iframe");
      frame.style.cssText = `position:fixed;left:-10000px;top:0;width:${width}px;height:900px;border:0`;
      document.body.append(frame);
      await new Promise((ok) => { frame.onload = ok; frame.src = path; });
      await new Promise((ok) => setTimeout(ok, wait));
      const win = frame.contentWindow;
      if (textScale !== 1) win.document.documentElement.style.fontSize = `${textScale * 100}%`;
      await win.document.fonts.ready;
      for (const i of auditDocument(win)) issues.push({ width, path, ...i });
      checked.push(`${width} ${path}`);
      if (dialogs) {
        for (const name of FORM_BUTTONS) {
          const button = [...win.document.querySelectorAll("button")].find((b) => b.textContent.trim() === name && !b.disabled);
          if (!button) continue;
          button.click();
          await new Promise((ok) => setTimeout(ok, 400));
          const modal = win.document.querySelector(".modal");
          const region = modal ?? (button.getAttribute("aria-expanded") === "true" && win.document.getElementById(button.getAttribute("aria-controls")));
          if (!region) continue;
          for (const i of auditDocument(win, region)) issues.push({ width, path: `${path} › ${name}`, ...i });
          checked.push(`${width} ${path} › ${name}`);
          if (modal) modal.querySelector('[aria-label="Cerrar"]')?.click();
          else button.click();
          await new Promise((ok) => setTimeout(ok, 300));
        }
      }
      // The side menu, open with its section's pages: a mouse pointer over it opens
      // it like hover does (keyboard focus is not "visible" inside this hidden
      // frame; ☰ would pin it on this device). Nothing is saved.
      const sideBar = win.document.querySelector(".sidebar");
      if (dialogs && sideBar && win.innerWidth >= 768) {
        // A hidden pane throttles transitions: audit the open menu's final state.
        const still = win.document.createElement("style");
        still.textContent = ".sidebar, .sidebar * { transition: none !important; animation: none !important; }";
        win.document.head.append(still);
        sideBar.dispatchEvent(new win.PointerEvent("pointerover", { bubbles: true, pointerType: "mouse", relatedTarget: win.document.body }));
        await new Promise((ok) => setTimeout(ok, 500));
        const side = win.document.querySelector(".sidebar.expanded");
        if (side) {
          for (const i of auditDocument(win, side)) issues.push({ width, path: `${path} › menú abierto`, ...i });
          checked.push(`${width} ${path} › menú abierto`);
        } else issues.push({ width, path, kind: "menu", element: "aside.sidebar", text: "", detail: "el menú no se abrió con el puntero" });
        sideBar.dispatchEvent(new win.PointerEvent("pointerout", { bubbles: true, pointerType: "mouse", relatedTarget: win.document.body }));
        still.remove();
      }
      // Elements that open a sheet without a fixed label (a line of Resumen del mes):
      // the first one is opened, then the first "Corregir" form inside it.
      if (dialogs) {
        for (const selector of OPENERS) {
          const opener = win.document.querySelector(selector);
          if (!opener) continue;
          opener.click();
          await new Promise((ok) => setTimeout(ok, 900));
          const modal = win.document.querySelector(".modal");
          if (!modal) continue;
          for (const i of auditDocument(win, modal)) issues.push({ width, path: `${path} › ${selector}`, ...i });
          checked.push(`${width} ${path} › ${selector}`);
          const fix = [...modal.querySelectorAll("button")].find((b) => INNER_FORMS.includes(b.textContent.trim()));
          if (fix) {
            const name = fix.textContent.trim();
            fix.click();
            await new Promise((ok) => setTimeout(ok, 300));
            for (const i of auditDocument(win, win.document.querySelector(".modal"))) issues.push({ width, path: `${path} › ${selector} › ${name}`, ...i });
            checked.push(`${width} ${path} › ${selector} › ${name}`);
          }
          win.document.querySelector('.modal [aria-label="Cerrar"]')?.click();
          await new Promise((ok) => setTimeout(ok, 300));
        }
      }
      frame.remove();
    }
  }
  console.log(`ui-audit: ${checked.length} pantallas revisadas`, checked);
  console.table(issues);
  uiAudit.checked = checked;
  return issues;
}

// root: audit only inside this element (an open dialog); the whole page otherwise.
function auditDocument(win, root = null) {
  const doc = win.document;
  const found = [];
  const seen = new Set();
  const label = (el) => {
    const cls = typeof el.className === "string" && el.className.trim() ? `.${el.className.trim().split(/\s+/).join(".")}` : "";
    return `${el.tagName.toLowerCase()}${cls}`;
  };
  const text = (el) => (el.textContent ?? "").replace(/\s+/g, " ").trim().slice(0, 60);
  const add = (kind, el, detail) => {
    const key = `${kind}|${label(el)}|${text(el)}`;
    if (seen.has(key)) return;
    seen.add(key);
    found.push({ kind, element: label(el), text: text(el), detail });
  };
  const visible = (el) => {
    if (el.closest(".sr-only")) return false;
    const r = el.getBoundingClientRect();
    const s = win.getComputedStyle(el);
    return r.width > 0 && r.height > 0 && s.visibility !== "hidden" && s.display !== "none" && Number(s.opacity) > 0.05;
  };
  // Shown at all, even squeezed to 0 px wide (the squeezed ones are the bugs).
  const shown = (el) => { const s = win.getComputedStyle(el); return el.getClientRects().length > 0 && s.visibility !== "hidden" && s.display !== "none"; };
  const scrolls = (el) => { const s = win.getComputedStyle(el); return /(auto|scroll)/.test(s.overflowX); };
  const insideScroller = (el) => { for (let p = el.parentElement; p; p = p.parentElement) if (scrolls(p)) return true; return false; };

  if (!root && doc.documentElement.scrollWidth > win.innerWidth + 1) {
    found.push({ kind: "wide", element: "page", text: "", detail: `${doc.documentElement.scrollWidth}px en ${win.innerWidth}px` });
  }

  // Phone tabs stay on a single compact scrollable row with the active tab fully in view.
  if (!root && win.innerWidth <= 767) {
    const tabs = doc.querySelector(".page-tabs");
    if (tabs) {
      const box = tabs.getBoundingClientRect();
      if (box.height > 60) add("clipped", tabs, `barra de pestañas demasiado alta (${Math.round(box.height)}px en móvil)`);
      const active = tabs.querySelector("a.on");
      if (active) {
        const ar = active.getBoundingClientRect();
        if (ar.left < box.left - 2 || ar.right > box.right + 2) add("clipped", active, `pestaña activa fuera de vista en móvil`);
      }
    }
  }

  // The month sheet must show both amounts on a phone without scrolling sideways.
  const sheet = !root && doc.querySelector(".sheet-scroll");
  if (sheet && win.innerWidth <= 767 && sheet.scrollWidth > sheet.clientWidth + 1) {
    add("clipped", sheet, `${sheet.scrollWidth}px de la Hoja del mes en ${sheet.clientWidth}px`);
  }

  const all = [...(root ? root.querySelectorAll("*") : doc.querySelectorAll("main *, header *, nav *, .modal *"))].filter((el) => !(el instanceof win.SVGElement) && visible(el));

  // A sidebar scrolls vertically but every line of a visible label must fit horizontally.
  if (root?.matches(".sidebar.expanded")) {
    const right = root.getBoundingClientRect().left + root.clientWidth;
    const range = doc.createRange();
    for (const el of all.filter((el) => el.matches(".nav-label, .side-sub a"))) {
      const box = el.getBoundingClientRect();
      range.selectNodeContents(el);
      if ([...range.getClientRects()].some((line) => line.left < box.left - 1 || line.right > Math.min(box.right, right) + 1)) {
        add("clipped", el, "el título supera el ancho disponible en el menú");
      }
    }
  }

  for (const el of all) {
    const s = win.getComputedStyle(el);
    if (s.display === "inline" || /^(INPUT|SELECT|TEXTAREA|OPTION|IMG|CANVAS|VIDEO)$/.test(el.tagName)) continue;
    // clipped: content wider than the box, outside any scrolling strip
    // (an ellipsis on purpose is not a bug)
    // The closed side menu clips its open width on purpose (it opens without reflowing).
    if (!scrolls(el) && s.textOverflow !== "ellipsis" && el.scrollWidth > el.clientWidth + 2 && el.clientWidth > 0 && text(el) && !insideScroller(el) && !el.closest(".sidebar:not(.expanded)")) {
      add("clipped", el, `${el.scrollWidth}px de contenido en ${el.clientWidth}px`);
    }
    // radius: off the scale. Pills and circles (radius ≥ half the height) are fine.
    {
      const r0 = parseFloat(s.borderTopLeftRadius);
      const h = el.getBoundingClientRect().height;
      const fill = s.backgroundColor !== "rgba(0, 0, 0, 0)" && s.backgroundColor !== "transparent";
      if (fill && r0 >= 6 && r0 < h / 2 - 1 && h >= 24 && !RADII.includes(Math.round(r0)) && !el.closest(".site, .pass, .card-pass")) add("radius", el, `radio de ${r0}px (escala: ${RADII.join(", ")})`);
    }
    // corner: a filled, rounded box whose text starts inside the curve
    const radius = parseFloat(s.borderTopLeftRadius);
    const filled = s.backgroundColor !== "rgba(0, 0, 0, 0)" && s.backgroundColor !== "transparent";
    const box = el.getBoundingClientRect();
    if (filled && radius >= 16 && box.height > radius * 2.4 && !/^(BUTTON|A)$/.test(el.tagName)) {
      const range = doc.createRange();
      const walker = doc.createTreeWalker(el, NodeFilter.SHOW_TEXT, { acceptNode: (n) => (n.textContent.trim() ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT) });
      const first = walker.nextNode();
      if (first) {
        range.selectNodeContents(first);
        const t = range.getBoundingClientRect();
        const dx = t.left - box.left, dy = t.top - box.top;
        // Crowded when the text starts within the curve's height and closer to the
        // side than 70 % of the radius (the Inicio card: 16 px of side on a 28 px corner).
        if (t.width > 0 && dx < radius * 0.7 && dy < radius) add("corner", el, `texto a ${Math.round(dx)}×${Math.round(dy)}px de una esquina de ${radius}px`);
      }
    }
    // overlap: siblings in normal flow drawn over each other
    if (el.children.length > 1 && /(flex|grid)/.test(s.display)) {
      const kids = [...el.children].filter((k) => visible(k) && !/(absolute|fixed)/.test(win.getComputedStyle(k).position));
      for (let i = 0; i < kids.length; i++) {
        for (let j = i + 1; j < kids.length; j++) {
          const a = kids[i].getBoundingClientRect(), b = kids[j].getBoundingClientRect();
          const w = Math.min(a.right, b.right) - Math.max(a.left, b.left), h = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
          if (w > 2 && h > 2) add("overlap", el, `${label(kids[i])} sobre ${label(kids[j])} (${Math.round(w)}×${Math.round(h)}px)`);
        }
      }
    }
  }

  // stacked: a checkbox or radio drawn above its own text instead of beside it
  for (const box of (root ?? doc).querySelectorAll('label input[type="checkbox"], label input[type="radio"]')) {
    const lab = box.closest("label");
    if (!visible(box) || !text(lab)) continue;
    const r = box.getBoundingClientRect(), l = lab.getBoundingClientRect();
    if (r.bottom <= l.bottom - 8 && l.height > r.height * 2 && Math.abs((r.left + r.width / 2) - (l.left + l.width / 2)) < 12) add("stacked", lab, "la casilla queda arriba del texto");
  }

  // spacing: blocks of a page sit one gap apart; a margin on top of the gap left a
  // hole between the sales filters and the low-stock banner
  if (!root) {
    const work = doc.querySelector("main.work");
    const gap = work ? parseFloat(win.getComputedStyle(work).rowGap) || 0 : 0;
    const blocks = work ? [...work.children].filter((el) => { const s = win.getComputedStyle(el); return visible(el) && !["fixed", "absolute", "sticky"].includes(s.position) && el.getBoundingClientRect().height > 0; }) : [];
    for (let i = 1; i < blocks.length; i++) {
      const space = blocks[i].getBoundingClientRect().top - blocks[i - 1].getBoundingClientRect().bottom;
      // a title on a page without tabs shares the top bar's row and sits a few px lower
      const slack = blocks[i - 1].matches(".page-head") ? 7 : 2;
      if (Math.abs(space - gap) > slack) add("spacing", blocks[i], `${Math.round(space)}px desde ${label(blocks[i - 1])} (el espacio de la página es ${gap}px)`);
    }
  }

  // tight: a title needs air before what follows; less than 6 px reads as overlapping
  for (const h of (root ?? doc).querySelectorAll("h1, h2, h3, .section-title")) {
    const next = h.nextElementSibling;
    if (!next || !visible(h) || !visible(next) || !text(h)) continue;
    // Only boxes (a card, a panel): a subtitle right under its title is by design.
    const ns = win.getComputedStyle(next);
    const boxed = (ns.backgroundColor !== "rgba(0, 0, 0, 0)" && ns.backgroundColor !== "transparent") || parseFloat(ns.borderTopWidth) > 0;
    if (!boxed) continue;
    // Only what sits under the title: a close button or controls beside it are fine.
    const hr = h.getBoundingClientRect(), nr = next.getBoundingClientRect();
    if (nr.left >= hr.right - 1 || nr.right <= hr.left + 1) continue;
    const range = doc.createRange();
    range.selectNodeContents(h);
    const bottom = Math.max(...[...range.getClientRects()].map((r) => r.bottom));
    const gap = next.getBoundingClientRect().top - bottom;
    if (gap < 6) add("tight", h, `${label(next)} empieza a ${Math.round(gap)}px del título`);
  }

  // crowded: stacked neighbours where one is a control need room between them
  // A link styled as text ("Anular", a customer's name) reads as text, not as a control.
  const control = (el) => el.matches("button:not(.link), input, select, textarea, .seg, a.button, label:has(input, select, textarea)");
  for (const el of all) {
    if (el.tagName === "LABEL" || el.children.length < 2) continue;
    const kids = [...el.children].filter((k) => visible(k) && !/(absolute|fixed)/.test(win.getComputedStyle(k).position));
    for (let i = 1; i < kids.length; i++) {
      const a = kids[i - 1], b = kids[i];
      if (!control(a) && !control(b)) continue;
      const ra = a.getBoundingClientRect(), rb = b.getBoundingClientRect();
      if (rb.left >= ra.right - 1 || rb.right <= ra.left + 1) continue; // side by side, not stacked
      // Words and links in a line of text wrap like text: not a layout gap.
      const inline = (x) => win.getComputedStyle(x).display.startsWith("inline");
      if (win.getComputedStyle(el).display === "block" && inline(a) && inline(b)) continue;
      // How much room: a control next to text 10 px, two controls 6 px, a small link or tag 4 px.
      const small = (x) => x.matches(".chip, .client-tag, .link, .tag");
      const need = small(a) || small(b) ? 4 : control(a) && control(b) ? 6 : 10;
      const gap = rb.top - ra.bottom;
      if (gap < need) add("crowded", b, `a ${Math.round(gap)}px de ${label(a)} «${text(a).slice(0, 25)}»`);
    }
  }

  // table: rows and cells laid out as table parts (not hidden on purpose)
  for (const el of (root ?? doc).querySelectorAll("table tr, table td, table th")) {
    const d = win.getComputedStyle(el).display;
    const isRow = el.tagName === "TR";
    const stackedSheet = win.innerWidth <= 767 && el.closest(".sheet-table tbody, table[data-mobile-cards='1'] tbody");
    const isFullRow = el.matches(".group, [data-single-cell='1']") || Boolean(el.closest("tr.group, tr[data-single-cell='1']"));
    const want = stackedSheet ? (isRow && !isFullRow ? "grid" : "block") : (isRow ? "table-row" : "table-cell");
    if (d !== want && d !== "none") add("table", el, `display: ${d} en lugar de ${want} (¿clase que choca con otra?)`);
  }

  // cut / hidden: what a clipping box does to its content
  const clipper = (el) => { for (let p = el.parentElement; p && p !== doc.body; p = p.parentElement) { const o = win.getComputedStyle(p); if (o.overflowX !== "visible" || o.overflowY !== "visible") return p; } return null; };
  for (const el of all) {
    const s = win.getComputedStyle(el);
    // hidden: a vertical scroll inside the page holding more than it shows
    if (/(auto|scroll)/.test(s.overflowY) && el.scrollHeight > el.clientHeight + 4 && el.tagName !== "TEXTAREA" && !el.closest(".modal, .sidebar, .sheet, .ticket, .pop")) {
      add("hidden", el, `${el.scrollHeight - el.clientHeight}px escondidos en un scroll interno`);
    }
    // clipped vertically: a box that hides what does not fit (not a deliberate line clamp)
    const hiddenSheetHeader = el.matches(".sheet-table thead, table[data-mobile-cards='1'] thead") && s.clipPath === "inset(50%)";
    if (!hiddenSheetHeader && s.overflowY === "hidden" && s.webkitLineClamp === "none" && el.scrollHeight > el.clientHeight + 4 && text(el) && el.clientHeight > 0) {
      add("clipped", el, `${el.scrollHeight - el.clientHeight}px de alto cortados`);
    }
    // cut: the painted edge (outline, border, shadow) reaches past the clipping box
    const outline = s.outlineStyle !== "none" ? parseFloat(s.outlineWidth) + parseFloat(s.outlineOffset || "0") : 0;
    const shadow = s.boxShadow !== "none" && !s.boxShadow.includes("inset") ? 2 : 0;
    const edge = Math.max(outline, shadow);
    const bordered = ["Top", "Right", "Bottom", "Left"].some((d) => parseFloat(s[`border${d}Width`]) > 0 && s[`border${d}Style`] !== "none");
    if (!edge && !bordered) continue;
    const c = clipper(el);
    // A strip that scrolls sideways (a wide table) shows its cells by scrolling: not cut.
    if (!c || c.scrollWidth > c.clientWidth + 2) continue;
    const r = el.getBoundingClientRect(), b = c.getBoundingClientRect();
    const cs = win.getComputedStyle(c);
    const inner = { left: b.left + parseFloat(cs.borderLeftWidth), right: b.right - parseFloat(cs.borderRightWidth), top: b.top + parseFloat(cs.borderTopWidth), bottom: b.bottom - parseFloat(cs.borderBottomWidth) };
    // Only the sides: a scroller cuts its bottom on purpose; left and right edges never should be.
    if (r.left - edge < inner.left - 0.5 || r.right + edge > inner.right + 0.5) add("cut", el, `el borde se sale ${Math.round(Math.max(inner.left - (r.left - edge), r.right + edge - inner.right))}px de ${label(c)} y se corta`);
  }

  // word: a word broken across lines (a column squeezed to nothing)
  const words = doc.createTreeWalker(root ?? doc.body, NodeFilter.SHOW_TEXT);
  for (let n = words.nextNode(); n; n = words.nextNode()) {
    if (!n.parentElement || !shown(n.parentElement)) continue;
    for (const m of n.textContent.matchAll(/[\p{L}\d]{4,}/gu)) {
      const range = doc.createRange();
      range.setStart(n, m.index);
      range.setEnd(n, m.index + m[0].length);
      const tops = new Set([...range.getClientRects()].filter((r) => r.width > 0).map((r) => Math.round(r.top)));
      if (tops.size > 1) { add("word", n.parentElement, `"${m[0]}" partida en ${tops.size} líneas`); break; }
    }
  }

  // split: an amount or a percentage that wraps in the middle
  const walker = doc.createTreeWalker(root ?? doc.body, NodeFilter.SHOW_TEXT);
  const money = /\$\s?\d[\d,.]*|\d[\d,.]*\s?%/g;
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    if (!n.parentElement || !shown(n.parentElement)) continue;
    for (const m of n.textContent.matchAll(money)) {
      const range = doc.createRange();
      range.setStart(n, m.index);
      range.setEnd(n, m.index + m[0].length);
      const tops = new Set([...range.getClientRects()].filter((r) => r.width > 0).map((r) => Math.round(r.top)));
      if (tops.size > 1) add("split", n.parentElement, `"${m[0]}" en ${tops.size} líneas`);
    }
  }
  // A figure alone in its box ("$1,300", "23 %") must take one line of text; the
  // lines are counted on the text itself, so padding and min-height do not count.
  for (const el of all) {
    if (el.children.length || !/^\$?\s?\d[\d,.]*\s?%?$/.test(text(el))) continue;
    const range = doc.createRange();
    range.selectNodeContents(el);
    const tops = new Set([...range.getClientRects()].filter((r) => r.width > 0).map((r) => Math.round(r.top)));
    if (tops.size > 1) add("split", el, `la cifra ocupa ${tops.size} líneas`);
  }

  // contrast: text against what is really painted behind it (WCAG AA: 4.5:1, or
  // 3:1 for large text). A light kpi.feature card lost its white text when a later
  // rule repainted it light; nothing compared the two colours.
  const rgba = (c) => { const m = c.match(/rgba?\(([^)]+)\)/); if (!m) return null; const p = m[1].split(/[\s,/]+/).filter(Boolean).map(Number); return [p[0], p[1], p[2], p[3] ?? 1]; };
  const over = (top, under) => { const a = top[3]; return [0, 1, 2].map((i) => top[i] * a + under[i] * (1 - a)).concat(1); };
  const lum = (c) => { const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(c[0]) + 0.7152 * f(c[1]) + 0.0722 * f(c[2]); };
  const ratio = (a, b) => { const x = lum(a), y = lum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
  // What is behind an element: its own and its ancestors' fills, blended down to the page.
  // null when an image or gradient is behind it (the ratio cannot be read from CSS).
  const backdrop = (el) => {
    const layers = [];
    for (let p = el; p; p = p.parentElement) {
      const ps = win.getComputedStyle(p);
      if (ps.backgroundImage !== "none" && !p.matches("html, body")) return null;
      const bg = rgba(ps.backgroundColor);
      if (bg && bg[3] > 0) { layers.push(bg); if (bg[3] >= 1) break; }
    }
    let c = [255, 255, 255, 1];
    for (const l of layers.reverse()) c = over(l, c);
    return c;
  };
  // Opacity counts only when it is meant to stay: an entrance animation (frozen at 0
  // in a hidden browser pane) would make every card read as invisible.
  const faded = (el) => { let o = 1; for (let p = el; p; p = p.parentElement) if (!p.getAnimations?.().length) o *= Number(win.getComputedStyle(p).opacity); return o; };
  const ownText = (el) => [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim());
  const textNodes = [...(root ? root.querySelectorAll("*") : doc.querySelectorAll("main *, header *, nav *, .modal *"))]
    .filter((el) => ownText(el) && visible(el) && !el.closest("[disabled], [aria-disabled=true], .voided, option"));
  for (const el of textNodes) {
    const s = win.getComputedStyle(el);
    const svg = el instanceof win.SVGElement;
    const ink = rgba(svg ? s.fill : s.color);
    const bg = backdrop(svg ? el.closest("svg") : el);
    if (!ink || !bg) continue;
    const shown = over([ink[0], ink[1], ink[2], ink[3] * faded(el)], bg);
    const size = parseFloat(s.fontSize) * (svg ? (el.getScreenCTM?.()?.a ?? 1) : 1);
    const large = size >= 24 || (size >= 18.66 && Number(s.fontWeight) >= 700);
    const need = large ? 3 : 4.5;
    const r = ratio(shown, bg);
    if (r < need) add("contrast", el, `${r.toFixed(2)}:1 (mínimo ${need}:1) · texto ${s.color} sobre rgb(${bg.slice(0, 3).map(Math.round).join(", ")})`);
  }

  // Chart text: drawn at the page's size, inside the chart, never on top of other text.
  for (const svgEl of (root ?? doc).querySelectorAll("svg.chart")) {
    if (!shown(svgEl)) continue;
    const box = svgEl.getBoundingClientRect();
    const texts = [...svgEl.querySelectorAll("text")].filter((t) => t.textContent.trim());
    // scaled: a chart stretched to its panel blew 11 px labels up to ~24 px
    const scale = svgEl.getScreenCTM()?.a ?? 1;
    if (Math.abs(scale - 1) > 0.05) add("chart-scale", svgEl, `el texto se dibuja a ${Math.round(scale * 100)} % de su tamaño (${(11 * scale).toFixed(1)}px en vez de 11px)`);
    const rects = texts.map((t) => ({ t, r: t.getBoundingClientRect() }));
    for (const { t, r } of rects) {
      // cut: "$80k" lost its "$" past the left edge
      if (r.left < box.left - 1 || r.right > box.right + 1 || r.top < box.top - 1 || r.bottom > box.bottom + 1) add("chart-cut", t, `se sale ${Math.round(Math.max(box.left - r.left, r.right - box.right, box.top - r.top, r.bottom - box.bottom))}px del gráfico`);
    }
    for (let i = 0; i < rects.length; i++) for (let j = i + 1; j < rects.length; j++) {
      const a = rects[i].r, b = rects[j].r;
      const w = Math.min(a.right, b.right) - Math.max(a.left, b.left), h = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
      if (w > 1 && h > 1) add("chart-overlap", rects[j].t, `encima de «${rects[i].t.textContent.trim()}»`);
    }
  }

  // font: text sizes come from the type scale; an odd size means a rule (or a
  // scaled SVG) is drawing text off the scale.
  for (const el of textNodes) {
    if (el instanceof win.SVGElement) continue;
    const px = Math.round(parseFloat(win.getComputedStyle(el).fontSize) * 10) / 10;
    // A census, for setting the scale: window.__fontCensus[px] = [count, example].
    const census = (window.__fontCensus ??= {});
    census[px] = [(census[px]?.[0] ?? 0) + 1, census[px]?.[1] ?? `${label(el)} «${text(el).slice(0, 30)}»`];
    if (!FONT_SIZES.length) continue;
    // Exempt: the public site and pass (their own type), and figures fitted to their card (cqi).
    if (!FONT_SIZES.includes(px) && !el.closest(".site, .pass, .card-pass, .brand, .logo") && !el.matches(".kpi strong")) add("font", el, `${px}px fuera de la escala (${FONT_SIZES.join(", ")})`);
  }
  // button: action buttons in the work area must read as buttons (visible border,
  // distinct fill against their parent backdrop, or elevation), never flat text.
  const NON_PILL_BTN = ".link, .icon-btn, .line-open, .side-toggle, .side-caret, .nav-sort-btn, .avatar-btn, .bottom-link, .pop-item, .amount-edit, .tile, .panel, .week-class, .board-slot, .board-gear, .projection-slot, .projection-cell-add, .projection-teacher-pill, .projection-bin, .projection-date, .projection-add-day";
  for (const el of all) {
    if (el.tagName !== "BUTTON" || !el.closest(".work, .modal") || el.matches(NON_PILL_BTN) || el.closest(".seg, .stepper")) continue;
    const s = win.getComputedStyle(el);
    const parentBg = el.parentElement ? backdrop(el.parentElement) : null;
    const selfFill = rgba(s.backgroundColor);
    const paintedFill = selfFill && parentBg ? over(selfFill, parentBg) : selfFill;
    const diff = paintedFill && parentBg ? Math.max(...[0, 1, 2].map((i) => Math.abs(paintedFill[i] - parentBg[i]))) : 999;
    const bc = rgba(s.borderTopColor);
    const hasBorder = parseFloat(s.borderTopWidth) >= 1 && s.borderTopStyle !== "none" && !!bc && bc[3] >= 0.1;
    const hasShadow = s.boxShadow !== "none";
    if (!hasBorder && !hasShadow && diff < 20) {
      add("button", el, `no se distingue como botón (fondo ${s.backgroundColor} casi igual al fondo detrás y sin borde)`);
    }
  }

  return found;
}

if (typeof window !== "undefined") Object.assign(window, { uiAudit, auditDocument });
