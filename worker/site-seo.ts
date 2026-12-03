import type { Env } from "./env";

interface PageMeta {
  title: string;
  description: string;
  canonicalPath: string;
  preloadHero?: boolean;
}

const META_BY_PATH: Record<string, PageMeta> = {
  "/sitio": {
    title: "SLOU Studio · Reformer Pilates CDMX",
    description: "Estudio de Reformer Pilates en Tlacoquemecatl del Valle, CDMX. Clases de 50 min con máximo 6 lugares (Form, Pulse, Jump, Strength y Balance). Breathe. Align. Move SLOU.",
    canonicalPath: "/sitio",
    preloadHero: true,
  },
  "/sitio/horario": {
    title: "Horario de clases · SLOU Studio",
    description: "Consulta los horarios y lugares disponibles de Reformer Pilates en SLOU Studio CDMX para los próximos 7 días.",
    canonicalPath: "/sitio/horario",
  },
  "/sitio/comprar": {
    title: "Paquetes y membresías · SLOU Studio",
    description: "Conoce SLOU First Time, paquetes de clases y membresía mensual de Reformer Pilates en SLOU Studio CDMX.",
    canonicalPath: "/sitio/comprar",
  },
};

const escAttr = (s: string) => s.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");

function studioJsonLd(origin: string) {
  return JSON.stringify({
    "@context": "https://schema.org",
    "@type": "ExerciseGym",
    name: "SLOU Studio",
    description: "Estudio de Reformer Pilates enfocado en precisión, fuerza y fluidez en Ciudad de México.",
    url: `${origin}/sitio`,
    image: `${origin}/site/hero.jpg`,
    telephone: "+525534167956",
    priceRange: "$$",
    address: {
      "@type": "PostalAddress",
      streetAddress: "Av. Insurgentes Sur 1216-PH1, Tlacoquemecatl del Valle",
      addressLocality: "Benito Juárez",
      addressRegion: "CDMX",
      postalCode: "03200",
      addressCountry: "MX",
    },
    geo: {
      "@type": "GeoCoordinates",
      latitude: 19.3763924,
      longitude: -99.178091,
    },
    sameAs: [
      "https://www.instagram.com/sloustudio__",
      "https://www.tiktok.com/@sloustudio__",
    ],
  });
}

export function robotsResponse(origin: string) {
  const body = [
    "User-agent: *",
    "Allow: /sitio",
    "Allow: /privacidad",
    "Disallow: /api/",
    "Disallow: /admin",
    "Disallow: /staff",
    "Disallow: /maestros",
    "Disallow: /cuenta",
    "Disallow: /entrar",
    `Sitemap: ${origin}/sitemap.xml`,
    "",
  ].join("\n");
  return new Response(body, {
    headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "public, max-age=3600" },
  });
}

export function sitemapResponse(origin: string) {
  const urls = ["/sitio", "/sitio/horario", "/sitio/comprar", "/privacidad"];
  const body = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
    ...urls.map((u) => `  <url><loc>${origin}${u}</loc></url>`),
    "</urlset>",
    "",
  ].join("\n");
  return new Response(body, {
    headers: { "Content-Type": "application/xml; charset=utf-8", "Cache-Control": "public, max-age=3600" },
  });
}

export async function siteHtmlResponse(request: Request, env: Env): Promise<Response | null> {
  if (request.method !== "GET" && request.method !== "HEAD") return null;
  if (!env.ASSETS) return null;
  const url = new URL(request.url);
  const clean = url.pathname.replace(/\/+$/, "") || "/sitio";
  const meta = META_BY_PATH[clean] ?? META_BY_PATH["/sitio"];
  const assetRes = await env.ASSETS.fetch(new Request(new URL("/index.html", url.origin), { method: "GET" }));
  if (!assetRes.ok) return null;

  const canonical = `${url.origin}${meta.canonicalPath}`;
  const ogImage = `${url.origin}/site/hero.jpg`;
  const extraHead = [
    `<link rel="canonical" href="${escAttr(canonical)}" />`,
    `<meta property="og:url" content="${escAttr(canonical)}" />`,
    ...(meta.preloadHero
      ? [`<link rel="preload" as="image" type="image/webp" imagesrcset="/site/hero-640.webp 640w, /site/hero-1200.webp 1200w, /site/hero-2000.webp 2000w" imagesizes="100vw" fetchpriority="high" />`]
      : []),
    `<script type="application/ld+json">${studioJsonLd(url.origin)}</script>`,
  ].join("\n    ");

  return new HTMLRewriter()
    .on("title", {
      element(el) { el.setInnerContent(meta.title); },
    })
    .on('meta[name="description"]', {
      element(el) { el.setAttribute("content", meta.description); },
    })
    .on('meta[property="og:title"]', {
      element(el) { el.setAttribute("content", meta.title); },
    })
    .on('meta[property="og:description"]', {
      element(el) { el.setAttribute("content", meta.description); },
    })
    .on('meta[property="og:image"]', {
      element(el) { el.setAttribute("content", ogImage); },
    })
    .on('meta[name="twitter:title"]', {
      element(el) { el.setAttribute("content", meta.title); },
    })
    .on('meta[name="twitter:description"]', {
      element(el) { el.setAttribute("content", meta.description); },
    })
    .on('meta[name="twitter:image"]', {
      element(el) { el.setAttribute("content", ogImage); },
    })
    .on("head", {
      element(el) { el.append(`\n    ${extraHead}\n  `, { html: true }); },
    })
    .transform(assetRes);
}
