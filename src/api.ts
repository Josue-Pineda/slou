export type Role = "customer" | "teacher" | "staff" | "admin";

export interface User {
  id: string;
  publicId: string;
  email: string;
  firstName: string | null;
  lastName: string | null;
  name: string | null;
  photoUrl: string | null;
  role: Role;
}

export interface Card {
  balance: number;
  rewardsAvailable: number;
  progress: number;
  stampsPerReward: number;
}

export interface Member {
  id: string;
  publicId: string;
  name: string | null;
  email: string;
  phoneLast4: string | null;
  photoUrl: string | null;
  card: Card;
}

export interface Config {
  studioName: string;
  googleClientId: string | null;
  googleRedirect?: boolean;
  devLogin: boolean;
  stampsPerReward: number;
  beds?: number;
  turnstileSiteKey: string | null;
  // The sign-in doors that are on (worker/login.ts loginOptions).
  // Packages paid in the app with Stripe Checkout (worker/stripe.ts).
  onlineSales?: boolean;
  login?: { password?: boolean; email: boolean; phone: "whatsapp" | "dev" | null; google: boolean; apple: boolean; appleWebClientId: string | null };
}

export type Category = "smoothie" | "merch" | "other";

export interface Product {
  id: string;
  name: string;
  category: Category;
  group: string;
  priceCents: number;
  costCents: number | null;
  earnsStamp: boolean;
  trackStock: boolean;
  active: boolean;
  sort: number;
  stock: number | null;
  stockStatus: "out" | "low" | "ok" | null;
  package?: { credits: number | null; days: number } | null;
  description?: string | null;
  siteSection?: "new" | "more" | "club" | null;
  buyUrl?: string | null;
  sellOnline?: boolean;
}

export interface SaleItem {
  name: string;
  qty: number;
  category: Category;
  unitPriceCents: number;
  isReward: boolean;
}

export interface Sale {
  id: string;
  customerId: string | null;
  customerName: string | null;
  staffName: string;
  paymentMethod: "card" | "cash" | "free" | "stripe";
  totalCents: number;
  createdAt: string;
  voidedAt: string | null;
  voidReason: string | null;
  edited?: boolean;
  items: SaleItem[];
}

export interface History {
  totalSmoothies: number;
  visits: { id: string; createdAt: string; items: { name: string; qty: number; isReward: boolean }[] }[];
}

export const CATEGORY_LABEL: Record<Category, string> = { smoothie: "Smoothies", merch: "Ropa y artículos", other: "Otros" };
export const PAYMENT_LABEL = { card: "Tarjeta", cash: "Efectivo", free: "Gratis", stripe: "En línea" } as const;

// Whole pesos without decimals; with centavos always two digits ($22,480.80, never $22,480.8).
const wholeFmt = new Intl.NumberFormat("es-MX", { style: "currency", currency: "MXN", maximumFractionDigits: 0 });
const centsFmt = new Intl.NumberFormat("es-MX", { style: "currency", currency: "MXN", minimumFractionDigits: 2, maximumFractionDigits: 2 });
export const mxn = (cents: number) => (cents % 100 === 0 ? wholeFmt : centsFmt).format(cents / 100);

export { clockOf as timeOf } from "./time";
export const dateOf = (iso: string) => new Date(iso).toLocaleDateString("es-MX", { day: "numeric", month: "short" });
export const itemsSummary = (items: { name: string; qty: number; isReward?: boolean }[]) =>
  items.map((i) => `${i.qty > 1 ? `${i.qty}× ` : ""}${i.name}${i.isReward ? " (gratis)" : ""}`).join(", ");

export class ApiError extends Error {
  constructor(public status: number, public code: string, public body: unknown) {
    super(code);
  }
}

export async function api<T>(path: string, init: { method?: string; body?: unknown } = {}): Promise<T> {
  const res = await fetch(`/api${path}`, {
    method: init.method ?? "GET",
    credentials: "same-origin",
    headers: init.body !== undefined ? { "Content-Type": "application/json" } : undefined,
    body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(res.status, (data as { error?: string }).error ?? "error", data);
  return data as T;
}

export const ERROR_TEXT: Record<string, string> = {
  member_not_found: "No encontramos a esa clienta.",
  loyalty_paused: "El programa de lealtad está pausado.",
  not_enough_stamps: "Todavía no completa sus sellos.",
  cannot_stamp_self: "No puedes sellar tu propia tarjeta. Pídele a otra compañera que registre la venta.",
  cannot_redeem_self: "No puedes canjear en tu propia tarjeta.",
  negative_balance: "El ajuste dejaría el saldo en negativo.",
  note_required: "Escribe el motivo del ajuste.",
  forbidden: "No tienes permiso para esto.",
  invalid_email: "Revisa el correo.",
  invalid_phone: "Escribe tu celular real de 10 dígitos, con lada (por ejemplo 55 1234 5678).",
  invalid_class_type: "Selecciona un tipo de clase activo del catálogo.",
  catalog_exists: "Ese nombre ya está en uso. Elige otro.",
  default_required: "Esta opción predeterminada debe permanecer activa.",
  invalid_name: "Escribe tu nombre y apellido.",
  privacy_required: "Acepta el aviso de privacidad para continuar.",
  phone_taken: "Ese teléfono ya tiene una cuenta. Entra con tu correo.",
  email_taken: "Ese correo ya tiene una cuenta. Entra con un código por correo o recupera tu contraseña.",
  not_staff: "Esta cuenta de Google no tiene acceso al equipo SLOU.",
  invalid_token: "El token no es válido. Vuelve a intentarlo.",
  passkey_not_found: "Esa Passkey ya no existe en SLOU. Entra con correo o Google.",
  passkey_verify_failed: "No pudimos verificar tu Passkey. Intenta de nuevo.",
  challenge_expired: "La solicitud venció. Intenta otra vez.",
  invalid_passkey: "No se recibió una Passkey válida.",
  invalid_birthday: "Revisa la fecha de tu cumpleaños.",
  bot_check_failed: "No pudimos confirmar que no eres un robot. Intenta de nuevo.",
  payment_required: "Elige cómo pagó: tarjeta o efectivo.",
  empty_sale: "Agrega al menos un producto.",
  invalid_items: "Revisa las cantidades del ticket.",
  invalid_product: "Uno de los productos ya no está disponible. Recarga la página.",
  reward_needs_customer: "Para dar el smoothie gratis, primero agrega a la clienta.",
  reward_must_be_smoothie: "El premio es un smoothie.",
  void_needs_admin: "Solo puedes cancelar tus ventas de los últimos 30 minutos. Para otras, pide a administración.",
  already_voided: "Esta venta ya estaba cancelada.",
  stamps_already_used: "La clienta ya canjeó esos sellos. Pide a administración un ajuste.",
  package_needs_customer: "Un paquete de clases necesita a la clienta: búscala o regístrala antes de cobrar.",
  package_already_used: "La clienta ya tomó clases con ese paquete; no se puede cancelar la venta.",
  invalid_package: "Revisa el paquete: días de vigencia (1 a 366) y clases (vacío = ilimitado).",
  invalid_price: "Revisa el precio.",
  invalid_cost: "Revisa el costo.",
  invalid_group: "El grupo puede tener hasta 40 caracteres.",
  product_exists: "Ya hay un producto con ese nombre. Para tallas o colores, agrégalo al nombre: “Playera · M”.",
  invalid_product_name: "Escribe el nombre del producto.",
  stock_not_tracked: "Este producto no lleva inventario.",
  invalid_qty: "Revisa la cantidad.",
  invalid_scheme: "Elige cómo se le paga.",
  invalid_rate: "Escribe el monto de la tarifa.",
  fitune_automatic: "Las ventas de Fitune de ese mes ya llegan solas desde Fitune; no hace falta capturarlas.",
  net_above_rate: "El neto por visita no puede ser mayor que la tarifa con IVA.",
  teacher_exists: "Ya hay una maestra con ese nombre.",
  teacher_email_has_staff_access: "Ese correo ya tiene acceso a recepción o administración. Usa un correo exclusivo para el maestro.",
  teacher_email_in_use: "Ese correo ya está asignado a otro maestro.",
  teacher_roster_not_open: "La lista se habilita 15 minutos antes de la clase.",
  teacher_linked: "Esta maestra tiene historial o asignaciones. Desactívala para conservar sus datos.",
  teacher_not_found: "Esa maestra no está activa.",
  invalid_tiers: "Revisa la tarifa: cada rango necesita un número de personas distinto y un monto.",
  tiers_need_zero: "La tarifa necesita una fila que empiece en 0 personas.",
  people_required: "Escribe cuántas personas llegaron: su pago depende de eso.",
  invalid_date: "Revisa la fecha.",
  invalid_payroll_scenario: "Revisa el horario y la maestra. Si cambió la agenda, restablece la simulación.",
  invalid_payroll_scenario_name: "Escribe un nombre de hasta 80 caracteres.",
  payroll_scenario_name_taken: "Ya tienes un escenario con ese nombre.",
  payroll_scenario_conflict: "El escenario cambió en otra pestaña o dispositivo. Ábrelo de nuevo o guarda tus cambios como copia.",
  payroll_scenario_too_large: "Este escenario tiene demasiados cambios para guardarlos juntos.",
  invalid_amount: "Revisa el monto.",
  invoice_payment_short: "El depósito debe cubrir el total de la factura.",
  invoice_income_mismatch: "El depósito debe corresponder al cliente, al mes facturado y a la fecha del cobro.",
  invoice_income_linked: "El depósito o la factura ya se vincularon. Actualiza la información para revisar el cobro.",
  withholdings_not_pending: "Confirma el importe del depósito y las retenciones de la factura.",
  invalid_method: "Elige efectivo o transferencia.",
  invalid_paid_from: "Escribe de qué cuenta salió el dinero.",
  invalid_period: "Revisa el mes.",
  statement_unreadable: "No encontramos el periodo del estado de cuenta («Periodo DEL … AL …»). Copia el texto completo del PDF.",
  statement_no_card_movements: "El texto no tiene ventas de terminal ni comisiones.",
  statement_fees_mismatch: "Las comisiones leídas no cuadran con el «Total Comisiones» del estado de cuenta. Revisa que pegaste todas las páginas.",
  invalid_visits: "Revisa las visitas.",
  source_exists: "Ya existe ese origen de ingreso.",
  source_not_found: "Ese origen de ingreso no existe.",
  invalid_concept: "Escribe el concepto del gasto.",
  recurring_exists: "Ya existe ese gasto fijo.",
  kind_required: "Elige si es producto de tienda o paquete de clases.",
  date_in_future: "La fecha y hora no pueden ser en el futuro.",
  invalid_time: "Revisa la hora.",
  free_sale_payment: "Una venta gratis (premio) no tiene método de pago.",
  invalid_every_months: "Elige cada cuánto llega.",
  invalid_due_day: "El día de pago va del 1 al 31.",
  future_class: "La asistencia se registra el día de la clase.",
  invalid_people: "Máximo 6 personas por clase.",
  auto_needs_amount: "Para registrarlo solo cada mes, pon el monto.",
  kind_locked: "Este producto ya tiene ventas: solo administración puede cambiar su tipo.",
  catalog_not_found: "Este registro ya no está disponible. Actualiza la lista.",
  catalog_name_exists: "Ese nombre ya corresponde a otro registro. Elige uno distinto.",
  invalid_category: "Elige si es producto de tienda o paquete de clases. Smoothies y bebidas ya no se venden.",
  empty_import: "El archivo no tiene filas.",
  import_too_large: "Máximo 1,000 clientas por archivo. Divídelo en partes.",
  invalid_code: "Ese código no es correcto. Revísalo e intenta de nuevo.",
  code_expired: "Ese código ya venció o ya se usó. Pide uno nuevo.",
  too_many_attempts: "Demasiados intentos con ese código. Pide uno nuevo.",
  too_many_codes: "Pediste varios códigos seguidos. Espera unos minutos.",
  channel_off: "Esa forma de entrar todavía no está disponible.",
  send_failed: "No pudimos enviar el código. Intenta de nuevo en un momento.",
  ticket_expired: "Se acabó el tiempo para completar tu perfil. Entra de nuevo.",
  invalid_credential: "No se pudo confirmar tu cuenta. Intenta de nuevo.",
  invalid_password_login: "El correo o la contraseña no son correctos.",
  invalid_new_password: "Usa una contraseña de entre 15 y 128 caracteres.",
  apple_not_configured: "Entrar con Apple todavía no está disponible.",
};

export const errorText = (e: unknown) => {
  const code = e instanceof ApiError ? e.code : (e as { code?: string } | null)?.code;
  if (code) return ERROR_TEXT[code] ?? `Error (${code})`;
  return "Sin conexión. Intenta de nuevo.";
};

// A card sitting on an unredeemed reward shows full, not empty: 8 stamps read as 8/8, not 0/8.
export const shownStamps = (card: Card) =>
  card.progress === 0 && card.rewardsAvailable > 0 ? card.stampsPerReward : card.progress;

export const pct = (part: number, whole: number) => (whole ? Math.round((part / whole) * 100) : 0);
export const pesos = (s: string) => Math.round(Number(s.replace(/[$,\s]/g, "").replace(",", ".")) * 100);

// Reformers in the studio, from /config (App sets it on load); 6 until then.
export let studioBeds = 6;
export const setStudioBeds = (n: number | undefined) => { if (n && n > 0) studioBeds = n; };
