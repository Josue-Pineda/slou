# Artefacto 04 — Gobernanza de Subagentes Antigravity, Diagramas de Arquitectura y Trazabilidad

- **ID:** `ART-04`
- **Fecha:** 2 de diciembre de 2026
- **Subagentes involucrados:** Manager (Coordinador del monorepo), Documentación y Reglas del Workspace
- **Artefactos resultantes en el repositorio:**
  - `README.md` (sección de Arquitectura con 2 diagramas Mermaid y tabla de mapeo componente ↔ directorio ↔ subagente)
  - `AGENTS.md` (raíz autocontenido sin delegación a rutas locales externas)
  - `worker/AGENTS.md`, `src/AGENTS.md`, `ios/AGENTS.md`, `android/AGENTS.md`, `extension/fitune-sync/AGENTS.md`
  - `.agents/rules/security-and-logging.md`, `.agents/rules/dependency-governance.md`, `.agents/rules/subagent-orchestration.md`
  - `docs/registro-prompts-y-artefactos.md` y `docs/artefactos/01..04`

---

## 1. Prompt inicial introducido en el Manager (literal)

### Prompt `P-07` — Implementación de retroalimentación de evaluación Etapa 1 de 3 (02-dic-2026)

> **Retroalimentación evaluada en el curso (Etapa 1 de 3):**
> - *Definición de servicios y frontend en README.md:* **Logrado**
> - *Diagrama de arquitectura legible:* **Falta**
> - *Ficheros `agents.md` y reglas para subagentes:* **Falta**
> - *Registro de prompts y ajustes sobre artefactos:* **Falta**
>
> **Texto literal introducido por Josué al Manager:**
>
> «El archivo README.md detalla exhaustivamente el propósito funcional de la plataforma para un estudio de pilates, documentando el alcance de los perfiles de usuarias (clientas, recepción, administración), la API en Cloudflare Workers ('worker/') y los clientes web, móviles (iOS y Android) y de sincronización.
> Falta incorporar en el README.md un diagrama de arquitectura legible (por ejemplo, mediante sintaxis Mermaid o un esquema visual) que ilustre el flujo e interacción entre los componentes y su correspondencia con la estructura de directorios.
> El repositorio cuenta únicamente con un archivo general 'AGENTS.md' en la raíz que además delega el contexto a rutas locales fuera del repositorio ('~/Documents/Slou/AGENTS.md'); se requiere estructurar directrices específicas para cada subagente (backend, frontend, apps nativas) con restricciones explícitas como límites de dependencias o políticas de no registrar credenciales en logs.
> No se incluye documentación ni registro de los prompts iniciales introducidos en el gestor (manager) ni de los comentarios iterativos de ajuste sobre los artefactos generados para validar el proceso de construcción.
> Tengo esta retroalimentación de un curso que estoy tomando para antigravity, tomalo en cuenta e implmenta todas las sugerencias, recuerda hacer lo más detallado posible en la creación de todos los actefectados y que sea legible»

---

## 2. Desglose de hallazgos de retroalimentación y ajustes aplicados

| Hallazgo de la rúbrica | Estado previo | Artefacto / Ajuste implementado | Verificación |
|---|---|---|---|
| **1. Diagrama de arquitectura legible en `README.md`** | `README.md` describía perfiles y tabla de carpetas, pero no incluía ningún diagrama de arquitectura ni flujos de interacción, y referenciaba rutas locales externas (`~/Documents/Slou`). | Se incorporaron en `README.md` un **diagrama de componentes Mermaid** (`flowchart TB`) con mapeo directo a directorios (`src/`, `worker/`, `migrations/`, `ios/`, `android/`, `extension/fitune-sync/`, `.github/`), un **diagrama de secuencia Mermaid** (`sequenceDiagram`) de autenticación/CSRF/Bearer/Cron, y una tabla que vincula cada componente con su `AGENTS.md`. Se eliminaron las referencias a rutas locales fuera del repo. | Renderizado sintáctico Mermaid verificado y alineado con `worker/index.ts`, `worker/auth.ts`, `wrangler.jsonc` y `package.json`. |
| **2. Ficheros `AGENTS.md` y reglas específicas por subagente** | Existía solo un `AGENTS.md` breve en raíz que delegaba el contexto a `~/Documents/Slou/AGENTS.md` (ruta rota fuera de la máquina local), sin archivos por subagente ni restricciones explícitas de dependencias o logging de credenciales. | Se reescribió `AGENTS.md` raíz de forma **100 % autocontenida** y se crearon 5 `AGENTS.md` jerárquicos (`worker/AGENTS.md`, `src/AGENTS.md`, `ios/AGENTS.md`, `android/AGENTS.md`, `extension/fitune-sync/AGENTS.md`) más 3 reglas transversales en `.agents/rules/` (`security-and-logging.md`, `dependency-governance.md`, `subagent-orchestration.md`), cada una con límites estrictos de dependencias, política explícita de cero credenciales en logs y comandos de verificación. | Cobertura total de subdirectorios, tamaño `< 24 KB` por archivo (límite del sistema de reglas de Antigravity) y cero rutas locales externas en el repositorio. |
| **3. Registro de prompts iniciales y ajustes iterativos sobre artefactos** | No existía documentación versionada en el repositorio que acreditara los prompts iniciales del Manager ni las rondas de ajuste sobre los artefactos generados. | Se creó el registro maestro [`docs/registro-prompts-y-artefactos.md`](../registro-prompts-y-artefactos.md) y cuatro expedientes detallados (`docs/artefactos/01..04`) trazando prompts iniciales (`P-01` a `P-07`), artefactos generados, comentarios iterativos de revisión, reglas derivadas y commits reales en `main`. | Trazabilidad cruzada contra el historial Git real (`f980c8a` → `7ba2fd3`) y nota de transparencia metodológica explícita. |

---

## 3. Reglas explícitas verificables añadidas en esta iteración

1. **Política de cero credenciales en logs (`.agents/rules/security-and-logging.md`):**
   - Enumera explícitamente cookies (`slou_session`), encabezados (`Cookie`, `Authorization`, `X-Stripe-Signature`), secretos de `worker/env.ts`, contraseñas, códigos OTP en producción, tokens OAuth/biometría/App Attest/Play Integrity/FCM/APNs y PII cruda.
   - Aplica con mecanismos concretos en cada runtime (`console.*` en Workers/Web, `print`/`NSLog`/`os_log` en iOS, `Log.*`/OkHttp en Android, `chrome.storage.local` en extensión).
2. **Límites de dependencias por subagente (`.agents/rules/dependency-governance.md`):**
   - `worker/`: solo `hono`, `jose` y Web Standards (0 ORMs, 0 polyfills Node).
   - `src/`: solo React 19, `lucide-react` y 3 fuentes `@fontsource/*` (0 frameworks CSS, 0 kits UI, 0 librerías de gráficas/routers/stores).
   - `ios/`: **0 dependencias de terceros** (solo frameworks Apple).
   - `android/`: catálogo único `libs.versions.toml`, **`lucide` bloqueado en `1.1.0`**, 0 WebViews/Retrofit/Hilt/Room sin autorización.
   - `extension/fitune-sync/`: **0 dependencias y 0 build step** (Vanilla JS MV3 + `"key"` fija en `manifest.json`).
3. **Orquestación de subagentes (`.agents/rules/subagent-orchestration.md`):**
   - Orden obligatorio **contrato → backend → clientes → verificación**, fixtures compartidos desde base limpia de `smoke` (`ios/SLOUTests/Fixtures`) y paridad `APIError.messages` ↔ `ApiErrors.kt`.

---

## 4. Validación del repositorio tras los cambios

- **Revisión de enlaces internos y ausencia de rutas locales externas:** comprobado que ningún `AGENTS.md`, regla en `.agents/rules/` ni `README.md` delegue a `~/Documents/Slou/`.
- **Límite de tamaño de reglas Antigravity (`< 24 KB`):** verificado en todos los archivos `AGENTS.md` y `.agents/rules/*.md`.
- **Gates de integración continua del proyecto:** `npm run typecheck`, `npm run build`, `npm run smoke` (`ALL PASSED`), `npm run test:ios`, `./gradlew :app:compileDebugKotlin :app:testDebugUnitTest` y despliegue verde en GitHub Actions.
