# Marca SLOU

Fuente: preferencias del sitio en Fitune (Website y App → Preferencias, `admin.fitune.io/admin/app/online/customize-store/common-settings`), registradas por el estudio y verificadas en esa pantalla el 26-oct-2026, y el logo `Slou-Logo CMYK.ai`.

| Token | Valor | Uso |
|---|---|---|
| Primario | `#B79E81` · RGB 183 158 129 · HSL 32° 27 % 61 % (tostado) | Color de acento: botones e indicadores en el sitio de Fitune; aquí, rellenos de barras, metas y el logo sobre fondo oscuro |
| Secundario | `#282313` · RGB 40 35 19 · HSL 46° 36 % 12 % (café oscuro) | Banners, textos de acción, texto principal (`--ink`) y fondo del ícono de la app |
| Crema | `#F2E7DA` | Fondo claro del logo (variante del archivo .ai) |
| Tema | Claro | — |
| Fuente de encabezado | Roboto (en Fitune) | La web usa Manrope; las apps nativas conservan su tipografía de plataforma. El logo es un trazo vectorial propio |
| Fuente del cuerpo | Arial (en Fitune) | — |

- **Logo:** wordmark horizontal y vertical, en 5 combinaciones de color (tostado sobre café, tostado sobre crema, crema sobre tostado, negro y blanco). En la app vive como path SVG en `src/LoyaltyCard.tsx` (`Logo`), en `public/logo.svg` y en los íconos de `public/`.
- **Contraste:** texto blanco sobre `#B79E81` no alcanza el contraste mínimo para texto normal. Los botones con texto van en `#282313`, y el tostado queda para rellenos y acentos.

## Preferencias de horario en Fitune (base para las reservas de la Fase 2)

- Tipo de horario: vista de calendario. Intervalo: semana. Se muestran todos los días.
- En cada clase se ve: personal o instructora, ubicación y tipo de actividad. No se muestran ni la imagen principal de la actividad ni el precio.
- Filtros disponibles: ubicaciones, tipo de lugar, clases e instructora.
- Idioma por defecto: español.

## Aplicación de las reglas de frontend (4-nov-2026)

- Las secciones operativas siguen el flujo de la página, sin superficies de tarjeta ni tarjetas anidadas. Se conservan superficies para elementos individuales repetidos, métricas, modales y herramientas que requieren marco.
- La paleta de marca y la escala existente de radios 28/20/14 se mantienen como sistema de diseño del proyecto; las secciones sin marco tienen radio 0.
- Interletraje 0. Web: tamaños en rem, sin escalarlos con el ancho de pantalla ni fijar el tamaño raíz; los contenedores admiten texto ampliado. Nativas: tamaños escalables de plataforma y controles que admiten crecimiento del texto.
- Herramientas con iconos de Lucide o la biblioteca nativa existente y nombres accesibles; las opciones usan listas, segmentos o casillas según corresponda. Los textos de negocio y validación se conservan; se evitan instrucciones sobre cómo usar la interfaz.
