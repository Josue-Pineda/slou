// What the website says, taken from the studio's current site on Fitune
// (sloustudio.com.mx). Prices and packages are not here: they come from the app's
// catalog, so a price changed in Productos is the price on the site.

export const ABOUT = {
  title: "Un espacio donde el movimiento se integra a tu día.",
  body: [
    "SLOU es un studio de Reformer Pilates enfocado en la precisión, la fuerza y la fluidez, creando sesiones profundas, controladas y conscientes.",
    "SLOU no significa ir despacio; significa moverte con intención, escuchar el cuerpo y encontrar equilibrio en cada movimiento.",
  ],
  sign: "It’s SLOU ’cause we do it with soul.",
};

export const CLUB = [
  { name: "SLOU First Time", image: "/site/club-first-time.jpg", text: "Disfruta tu primera clase de Pilates Reformer a un precio especial y recibe una segunda clase de regalo." },
  { name: "SLOU Membership", image: "/site/club-membership.jpg", text: "Forma parte de #SLOUCLUB con nuestra membresía mensual y disfruta acceso a nuestras clases durante 1 mes completo." },
];

// Class names match the timetable ("Morning Pulse" is Pulse in the morning).
export const CLASSES = [
  { key: "form", name: "Form", level: "Principiante", image: "/site/clase-form.jpg",
    text: "Pilates Reformer clásico, ideal para principiantes o para quienes buscan regresar a la base. Enfocado en técnica, alineación y control, construye fuerza desde el centro y una conexión consciente con el movimiento." },
  { key: "pulse", name: "Pulse", level: "Intensidad media", image: "/site/clase-pulse.jpg",
    text: "Para quienes ya conocen el método y buscan un ritmo más dinámico. Secuencias fluidas que activan la fuerza profunda y generan un burn controlado y sostenido." },
  { key: "jump", name: "Jump", level: "Intermedio", image: "/site/clase-jump.jpg",
    text: "Pilates Reformer con Jump Board. Cardio de bajo impacto que combina energía, resistencia y precisión, elevando la intensidad sin perder el control característico del Pilates." },
  { key: "strength", name: "Strength", level: "Intensidad alta", image: "/site/clase-strength.jpg",
    text: "Para quienes ya dominan el método y quieren llevar su práctica un paso más allá. Secuencias desafiantes que priorizan la fuerza, la estabilidad y el control.", note: "No apta para embarazadas." },
  { key: "balance", name: "Balance", level: "Bajo impacto", image: "/site/clase-balance.jpg",
    text: "Fortalece el cuerpo y mejora la movilidad, el equilibrio y la coordinación. Recomendada para adultos mayores y para quienes buscan una práctica de bajo impacto, con ejercicios adaptables." },
];

// The tan band under the hero.
export const FACTS = (beds: number) => ["Reformer Pilates", `${beds} lugares por clase`, "Clases de 50 min", "Ciudad de México"];

export const LINKS = {
  instagram: "https://www.instagram.com/sloustudio__",
  tiktok: "https://www.tiktok.com/@sloustudio__",
  map: "https://www.google.com/maps/place/SLOU+Studio/@19.3763924,-99.178091,21z",
};

export const SECTION_TITLE = { new: "Nuevo en SLOU", more: "Más de SLOU", club: "SLOU Club" } as const;
