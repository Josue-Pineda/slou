# Artefacto 02 — Operación del Estudio: Finanzas, Nómina, Facturas RESICO, Reservas y Sync Fitune

- **ID:** `ART-02`
- **Periodo:** 15 de octubre al 2 de diciembre de 2026
- **Subagentes involucrados:** Manager, Backend (`worker/`, `migrations/`), Frontend Web (`src/`), Extensión Chrome (`extension/fitune-sync/`)
- **Artefactos resultantes en el repositorio:** `worker/finance.ts`, `worker/invoices.ts`, `worker/card-fees.ts`, `worker/cashflow.ts`, `worker/payroll-projection.ts`, `worker/payroll-scenarios.ts`, `worker/bookings.ts`, `worker/platform-checkins.ts`, `worker/fitune-sales.ts`, `worker/fitune-calendar.ts`, `extension/fitune-sync/*`, `migrations/0008..0059`

---

## 1. Prompts iniciales introducidos en el Manager

### Prompt `P-03` — Sustitución del Excel financiero, nómina semanal y módulo fiscal RESICO (15-oct a 02-dic-2026)
> **Intención y alcance entregado al Manager:**
> Reemplazar el Excel manual de finanzas y pagos a maestras por un módulo administrativo completo en SLOU: estado de resultados («Hoja del mes» en bruto y neto), gastos fijos automáticos y bimestrales, ingresos por plataforma basados únicamente en cifras reales, nómina semanal por asistencia con tarifas diferenciadas y convenios (Koltin), simulador de escenarios de nómina, flujo de caja y calculadora/control de facturas RESICO (ISR/IVA retenidos y complementos PPD).

### Prompt `P-04` — Fase 2 de reservas, retiro de smoothies/QR y sincronización con Fitune y plataformas (26-oct a 26-nov-2026)
> **Intención y alcance entregado al Manager:**
> Habilitar reservas de clases con lista de espera, deslinde de salud, recordatorios automáticos por cron cada 15 minutos y paquetes con reglas de reserva. Como Fitune no ofrece API ni webhooks, diseñar e implementar una extensión de Chrome Manifest V3 que sincronice reservas en vivo, ventas propias y check-ins validados nocturnos de Fitpass, TotalPass y Wellhub hacia SLOU, asegurando reconciliación determinística sin sobrescribir datos validados.

---

## 2. Artefacto generado inicialmente

1. **Finanzas y Nómina (`worker/finance.ts`, `src/Finance.tsx`, `src/Payroll.tsx`):** tablero semanal de pago por clase (`$200` estándar, `$100` sin asistencia, `$0` cancelada, tarifas individuales y socias), gastos fijos automáticos y balance mensual.
2. **Facturas RESICO (`worker/invoices.ts`, `src/Invoices.tsx`, `worker/tax.ts`):** cálculo fiscal para persona física RESICO con clientes fiscales (Koltin, Fitpass, TotalPass, Wellhub).
3. **Reservas y Recordatorios (`worker/bookings.ts`, `worker/push.ts`):** calendario semanal, cupo de 6 lugares por clase, lista de espera y cron `*/15 * * * *` con Web Push (VAPID), APNs y FCM.
4. **Extensión Chrome MV3 (`extension/fitune-sync/`):** service worker `background.js` + `hook.js`/`bridge.js` + `platforms.js` + `when.js`, autenticada con `Authorization: Bearer <FITUNE_SYNC_TOKEN>` y excepción controlada en `worker/auth.ts`.

---

## 3. Comentarios iterativos de ajuste sobre el artefacto

### Ajuste 1 — Regla «una sola definición por regla» entre Inicio y vistas de detalle
- **Comentario en revisión (15-oct y 02-dic):** El aviso de renta seguía activo tras pagarse; más adelante, el aviso «Por pagar a maestras» en Inicio mostraba deuda de maestras cuya semana de clases todavía no terminaba.
- **Ajuste:** Se extrajeron funciones compartidas en servidor (`payrollWeekBoard` en `worker/finance.ts`, reutilizada por `worker/home.ts`, y `platformIncome` reutilizada entre Ingresos y Plataformas). El aviso de nómina solo alerta maestras en estado `due_today`, `today_last` u `overdue` (`19e5b49`, `0a09578`, `f0d297e`).

### Ajuste 2 — Correcciones fiscales críticas en Facturas v2 y Koltin PPD
- **Comentario en revisión (28-oct y 24-nov):** Auditoría contra LISR/LIVA detectó tres errores: agrupación por fecha de emisión en lugar de cobro, aplicación del tramo RESICO sobre importe con IVA y retención de IVA por omisión. Además, Koltin pagó por transferencia un abono diferente al CFDI PPD, requiriendo sustitución y REP 2.0.
- **Ajuste:** Se construyó **Facturas v2** (`cf6c57a`, migración `0029`) y el soporte de retenciones ISR + IVA en PPD con captura de abono bancario real, importe aplicado y excedente visible (`aa23a28`, migración `0057`).

### Ajuste 3 — Retiro de smoothies, reservas sin cama, asistencia por nombre y pausa de lealtad
- **Comentarios de negocio (29-oct al 04-nov):**
  - El nuevo local no tiene cocina → retirar smoothies/bebidas del alta y mover `/` a entrada de staff (`ef5fb26`).
  - Las clientas no eligen cama física → omitir `bed` en todas las plataformas; solo control de cupo en servidor (30-oct).
  - Check-in más rápido en recepción → asistencia por nombre («Llegó»), retiro de QR de clienta, código de recepción y SMS/Twilio; pausa de sellos detrás de `LOYALTY_ENABLED` (03–04-nov).
- **Ajuste:** Reglas aplicadas en servidor y validadas con `scripts/loyalty-pause-test.mjs` y `scripts/smoke.mjs`.

### Ajuste 4 — Dinero de plataformas solo con datos reales y tarifas netas
- **Comentario en revisión (09–11-nov):** Prohibido estimar ingresos con promedios; usar cobrado, facturado o tarifa real × check-ins validados.
- **Ajuste:** Se creó `platform_checkins` (migración `0048`, donde el portal manda sobre Fitune), `income_sources.visit_net_cents` (migración `0051`) y bloqueo `409 fitune_automatic` para impedir captura manual duplicada de ventas de Fitune (`0052`).

### Ajuste 5 — Comisiones integradas en la línea de ingreso, días de pago y flujo de caja
- **Comentario en revisión (18-nov):** Las comisiones de terminal BBVA (`2.5 % + IVA`) y Stripe (`2.97 % + $3 + IVA`) no deben mostrarse como una línea suelta, y el estado de cuenta bancario debe servir solo para comprobar discrepancias; además, cada plataforma deposita en su día fijo del mes siguiente.
- **Ajuste:** Se reemplazó la línea suelta por neteo directo dentro de cada fuente (`worker/card-fees.ts`, migración `0056`), seguimiento de pagos por `pay_day` y vista **Flujo de caja** en ciclos desde el día 18 (`worker/cashflow.ts`, commit `63a88aa`).

### Ajuste 6 — Cuenta programada en gastos fijos y edición auditable de gastos
- **Comentario en revisión (01-dic):** Un gasto fijo automático heredó una cuenta equivocada y al confirmar pagos faltaba elegir cuenta y editar gastos ya capturados sin perder trazabilidad.
- **Ajuste:** Modal de confirmación con monto/día/cuenta, botón «Editar» con historial en anulados (`02e7c1b`) y columna `recurring_expenses.account_id` (`75cf5c4`, migración `0059`).

### Ajuste 7 — Pago a maestras ordenado por último día de clase y alertas por reasignación
- **Comentario en revisión (26-nov y 01-dic):** Reasignar clases entre maestras después de registrar un pago generaba saldo desfasado en semanas posteriores; además, al pagar el fin de semana convenía ver primero a las maestras listas para pago hoy.
- **Ajuste:** Aviso automático de pagos ligados a clases reasignadas (`2b8b6c4`), cálculo en servidor de `lastClassDay`, `payOn` y `payState`, y orden por defecto «Orden de pago» + filtro automático «Para pagar hoy» (`74d8739`).

### Ajuste 8 — Identidad estable de la extensión Chrome y lectura de calendario sin sobrescritura
- **Comentario en revisión (10-nov y 26-nov):** Cambiar de carpeta rotaba el ID de la extensión y perdía el token guardado; además, se necesitaba comparar la planificación de Fitune sin pisar coberturas manuales de SLOU.
- **Ajuste:** Campo `"key"` fijo en `extension/fitune-sync/manifest.json` (ID estable `nekhgkmcpddbbioodfkecpjdakhcjnbl`) y lectura semanal en modo **solo lectura** (`1af8c7a`, `extension/fitune-sync` v1.4.0) respetando la jerarquía: clase impartida → cobertura local → titular SLOU.

---

## 4. Evidencia de verificación
- Commits verificables: `e8a5864`, `19e5b49`, `cf6c57a`, `ef5fb26`, `63a88aa`, `aa23a28`, `2b8b6c4`, `1af8c7a`, `17575fc`, `02e7c1b`, `75cf5c4`, `74d8739`, `f0d297e`.
- Pruebas automatizadas: `smoke.mjs`, `teacher-pay-test.mjs` (32 checks), `class-catalogs-test.mjs`, `package-rules-test.mjs`, `extension-platforms-test.mjs`, `fitune-calendar-review-test.mjs`, `loyalty-pause-test.mjs`.
