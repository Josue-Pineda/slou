# Marca SLOU

Fuente: preferencias del sitio en Fitune (Website y App → Preferencias), registradas por el estudio, y el logo `Slou-Logo CMYK.ai`.

| Token | Valor | Uso |
|---|---|---|
| Primario | `#B79E81` (tostado) | Color de acento: botones e indicadores en el sitio de Fitune; aquí, rellenos de barras, metas y el logo sobre fondo oscuro |
| Secundario | `#282313` (café oscuro) | Banners, textos de acción, texto principal (`--ink`) y fondo del ícono de la app |
| Crema | `#F2E7DA` | Fondo claro del logo (variante del archivo .ai) |
| Tema | Claro | — |
| Fuente de encabezado | Roboto (en Fitune) | La app usa la fuente del sistema; el logo es un trazo vectorial propio |
| Fuente del cuerpo | Arial (en Fitune) | — |

- **Logo:** wordmark horizontal y vertical, en 5 combinaciones de color (tostado sobre café, tostado sobre crema, crema sobre tostado, negro y blanco). En la app vive como path SVG en `src/LoyaltyCard.tsx` (`Logo`), en `public/logo.svg` y en los íconos de `public/`.
- **Contraste:** texto blanco sobre `#B79E81` no alcanza el contraste mínimo para texto normal. Los botones con texto van en `#282313`, y el tostado queda para rellenos y acentos.
