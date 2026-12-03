# Registro de Prompts del Gestor (Manager) y Ajustes Iterativos sobre Artefactos

Este documento centraliza la trazabilidad del proceso de construcción de **SLOU**: los prompts iniciales introducidos al gestor (**Manager**), los artefactos de diseño, arquitectura, código y gobernanza generados en cada etapa, los **comentarios iterativos de revisión y ajuste** hechos durante la validación y la evidencia en commits y pruebas automatizadas.

> **Nota de transparencia metodológica:** SLOU se construyó de forma iterativa entre el **28 de septiembre y el 2 de diciembre de 2026** (237+ commits en `main` y 59 migraciones en D1). Los prompts de las etapas `ART-01` a `ART-03` fueron consolidados y documentados fielmente a partir de las bitácoras reales de ingeniería del proyecto (decisiones fechadas, notas de revisión y mensajes de commit del historial Git), mientras que la etapa `ART-04` (2 de diciembre de 2026) registra de forma literal el prompt introducido en la sesión de Antigravity para atender la retroalimentación del curso.

---

## Flujo de validación del proceso de construcción

```mermaid
flowchart LR
    P["Prompt inicial al Manager<br/>(objetivo, alcance y restricciones)"]
    A["Artefacto generado<br/>(diseño, contrato API, UI, reglas)"]
    R["Revisión iterativa y comentarios<br/>(observaciones de negocio, UX y pruebas)"]
    F["Ajuste en artefacto + regla/prueba<br/>(para evitar regresiones)"]
    V["Validación y despliegue<br/>(smoke, ui-audit, iOS, Android, CI)"]

    P --> A --> R --> F --> V
    R -.->|"Siguiente ronda de ajuste"| A
```

---

## Índice maestro de prompts y artefactos

| ID | Etapa / Artefacto | Periodo | Prompts del Manager | Rondas de ajuste registradas | Documento detallado |
|---|---|---|---|---:|---|
| **ART-01** | Arquitectura base, Cloudflare Workers + D1, Auth y CI/CD | 28-sep a 27-oct-2026 | `P-01`, `P-02` | 6 ajustes mayores | [`01-arquitectura-y-diseno.md`](artefactos/01-arquitectura-y-diseno.md) |
| **ART-02** | Operación del estudio: Finanzas, Nómina, Facturas RESICO, Reservas y Sync Fitune | 15-oct a 02-dic-2026 | `P-03`, `P-04` | 8 ajustes mayores | [`02-operacion-finanzas-y-reservas.md`](artefactos/02-operacion-finanzas-y-reservas.md) |
| **ART-03** | Sistema visual Web v2, Auditoría automatizada, Apps nativas (iOS/Android) y Kiosco | 27-oct a 02-dic-2026 | `P-05`, `P-06` | 7 ajustes mayores | [`03-clientes-web-y-apps-nativas.md`](artefactos/03-clientes-web-y-apps-nativas.md) |
| **ART-04** | Gobernanza Antigravity: Diagramas Mermaid, `AGENTS.md` por subagente y registro de artefactos | 02-dic-2026 | `P-07` (literal) | 3 bloqueadores de rúbrica cerrados | [`04-gobernanza-subagentes-y-antigravity.md`](artefactos/04-gobernanza-subagentes-y-antigravity.md) |

---

## Bitácora resumida de comentarios iterativos de ajuste

Cada comentario de revisión de producto, diseño o ingeniería se tradujo tanto en un cambio concreto sobre el artefacto como en una **regla explícita o prueba automatizada** para evitar regresiones futuras:

| Fecha | Artefacto | Comentario / Hallazgo en revisión | Ajuste aplicado | Validación / Commit |
|---|---|---|---|---|
| 28-sep-2026 | `ART-01` | Evaluar self-host en router RT-AX86U o Raspberry Pi 5 vs nube gratuita comercial. | Se descartó el router (riesgo de seguridad y RAM), Vercel Hobby (uso no comercial) y Supabase Free (pausa a 7 días). Se aprobó **Cloudflare Workers + Hono + D1 + Static Assets** en lugar de Next.js por límite de 10 ms de CPU. | `f980c8a`, `bc562b1` |
| 15-oct-2026 | `ART-02` | El aviso de renta en Inicio seguía apareciendo después de marcarla pagada. | Se instauró la regla **«una sola definición por regla»**: aviso e historial comparten la misma consulta del servidor. | `19e5b49` (165 checks) |
| 27-oct-2026 | `ART-01` | El smoke fallaba al azar (`D1_ERROR: internal error` en 2 de 8 corridas locales). | Causa raíz: iCloud Drive tocando SQLite en `~/Documents`. Se movió el estado local a `~/Library/Caches/slou/state` con `SLOU_STATE` en `scripts/local-state.mjs`. | `adc2464` (0/8 fallos) |
| 27-oct-2026 | `ART-03` | Una app Capacitor solo envolviendo web corre riesgo de rechazo en App Store (guía 4.2). | Se reemplazó la base Capacitor por **app iOS nativa en SwiftUI** con App Attest, APNs y Face ID, sin dependencias externas. | `9b08cc5`, `86a588b` |
| 28-oct-2026 | `ART-03` | En el iPhone real en modo oscuro, títulos y listas se volvían ilegibles sobre tarjetas crema. | Se impuso **solo modo claro** en todas las plataformas (`.preferredColorScheme(.light)` en iOS, `color-scheme: light` en web, tema claro fijo en Android). | `83df79b` |
| 28-oct-2026 | `ART-02` | Revisión fiscal de Facturas detectó 3 errores: agrupación por fecha de factura y no de cobro, tramo RESICO con IVA incluido y retención de IVA por omisión. | Se rehízo **Facturas v2** (clientes fiscales, impuestos por fecha de cobro, IVA de gastos, PPD/complementos y retenciones exactas de Koltin). | `cf6c57a`, `aa23a28` |
| 29-oct-2026 | `ART-02` | El local nuevo de noviembre ya no tiene cocina ni barra de smoothies. | Se retiraron smoothies/bebidas del flujo activo (conservando histórico como «Otros» en reportes) y `/` pasó a ser la entrada directa de staff. | `ef5fb26`, `2c8b908` |
| 29-oct-2026 | `ART-03` | Al revisar en móvil aparecieron encabezados encimados, cifras partidas y formularios pegados. | Se creó `scripts/ui-seed.mjs` + `scripts/ui-audit.js` con reglas de contraste, tipografía, espaciado y gráficas; se instauró la regla **ningún push de UI sin auditoría limpia en 4 anchos**. | `667a904`, `6aac266`, `c23d7aa` |
| 30-oct / 03-nov | `ART-02` | Operativamente las clientas no eligen cama y recepción pasa lista por nombre; el QR y SMS generan fricción. | Se eliminó la selección de cama en web/iOS/Android, se retiró el QR de clienta y SMS/Twilio, se pausó lealtad detrás de `LOYALTY_ENABLED` y se fijó WhatsApp como único canal telefónico. | `test:loyalty-pause` + smoke |
| 18-nov-2026 | `ART-02` | Las comisiones bancarias y de Stripe no deben vivir como línea suelta, y cada plataforma paga en un día fijo del mes siguiente. | Se integraron las comisiones dentro de cada línea que cobra (`worker/card-fees.ts`, migración `0056`), se añadió seguimiento por día de pago (`pay_day`) y flujo de caja en ciclo día 18 (`worker/cashflow.ts`). | `63a88aa` |
| 24-nov-2026 | `ART-03` | Las maestras necesitan pasar lista en la tablet del estudio sin iniciar sesión con cuenta personal. | Se construyó el **modo kiosco en Android** (activado por recepción en Agenda) con pase de lista de la clase actual (15 min antes) e íconos confirmados (palomita verde / tache roja) solo tras respuesta del servidor. | `d670fce`, `db0a83c` |
| 01-dic-2026 | `ART-03` | Varios botones de acción parecían texto plano y la pestaña Plataformas no cuadraba con Ingresos. | Se añadió regla `button` en `ui-audit.js`, se estilizaron todos los `<button>` en `.work` y `GET /admin/finance/platforms` pasó a reutilizar `platformIncome`. | `0a09578` |
| 01–02-dic-2026 | `ART-02` / `ART-03` | En teléfono, Nómina mostraba maestras sin orden de pago, Inicio avisaba deuda de maestras cuya semana aún no terminaba, y tablas/gráficas tenían scroll lateral. | Nómina ordenada por `lastClassDay`/`payState` (`payrollWeekBoard` reutilizado en Inicio), `responsiveTables.ts` sin scroll horizontal a 390 px, `VoidButton` en 2 pasos y cabecera móvil esmerilada. | `74d8739`, `f0d297e`, `7daea02`, `7ba2fd3` |
| 02-dic-2026 | `ART-04` | Retroalimentación del curso de Antigravity: faltaban diagrama de arquitectura legible en `README.md`, `AGENTS.md` autocontenidos por subagente (sin rutas externas locales) con límites de dependencias y política de cero credenciales en logs, y registro de prompts/artefactos. | Se añadieron 2 diagramas Mermaid en `README.md`, `AGENTS.md` raíz + 5 `AGENTS.md` de subagentes + 3 reglas en `.agents/rules/`, y este registro `docs/` completo. | Ver [`04-gobernanza-subagentes-y-antigravity.md`](artefactos/04-gobernanza-subagentes-y-antigravity.md) |
