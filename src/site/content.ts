// What the website says, taken from the studio's current site on Fitune
// (sloustudio.com.mx). Prices, cancellation hours and packages are not here:
// they come from the app's catalog and settings so there is one source of truth.

export const ABOUT = {
  title: "Un espacio donde el movimiento se integra a tu día.",
  body: [
    "SLOU es un studio de Reformer Pilates enfocado en la precisión, la fuerza y la fluidez, creando sesiones profundas, controladas y conscientes.",
    "SLOU no significa ir despacio; significa moverte con intención, escuchar el cuerpo y encontrar equilibrio en cada movimiento.",
  ],
  sign: "It’s SLOU ’cause we do it with soul.",
};

export const CLUB = [
  { name: "SLOU First Time", image: "/site/club-first-time", text: "Disfruta tu primera clase de Pilates Reformer a un precio especial y recibe una segunda clase de regalo." },
  { name: "SLOU Membership", image: "/site/club-membership", text: "Forma parte de #SLOUCLUB con nuestra membresía mensual y disfruta acceso a nuestras clases durante 1 mes completo." },
];

// Class names match the timetable ("Morning Pulse" is Pulse in the morning).
export const CLASSES = [
  { key: "form", name: "Form", level: "Principiante", image: "/site/clase-form",
    text: "Pilates Reformer clásico, ideal para principiantes o para quienes buscan regresar a la base. Enfocado en técnica, alineación y control, construye fuerza desde el centro y una conexión consciente con el movimiento." },
  { key: "pulse", name: "Pulse", level: "Intensidad media", image: "/site/clase-pulse",
    text: "Para quienes ya conocen el método y buscan un ritmo más dinámico. Secuencias fluidas que activan la fuerza profunda y generan un burn controlado y sostenido." },
  { key: "jump", name: "Jump", level: "Intermedio", image: "/site/clase-jump",
    text: "Pilates Reformer con Jump Board. Cardio de bajo impacto que combina energía, resistencia y precisión, elevando la intensidad sin perder el control característico del Pilates." },
  { key: "strength", name: "Strength", level: "Intensidad alta", image: "/site/clase-strength",
    text: "Para quienes ya dominan el método y quieren llevar su práctica un paso más allá. Secuencias desafiantes que priorizan la fuerza, la estabilidad y el control.", note: "No apta para embarazadas." },
  { key: "balance", name: "Balance", level: "Bajo impacto", image: "/site/clase-balance",
    text: "Fortalece el cuerpo y mejora la movilidad, el equilibrio y la coordinación. Recomendada para adultos mayores y para quienes buscan una práctica de bajo impacto, con ejercicios adaptables." },
];

// The band under the hero.
export const FACTS = (beds: number) => ["Reformer Pilates", `${beds} lugares por clase`, "Clases de 50 min", "Ciudad de México"];

export const LOCATION = {
  street: "Av. Insurgentes Sur 1216-PH1",
  neighborhood: "Tlacoquemecatl del Valle, Benito Juárez, 03200 CDMX",
  note: "Llega 5 minutos antes de tu clase con calcetas antiderrapantes.",
  whatsapp: "5534167956",
  whatsappLabel: "55 3416 7956",
  whatsappUrl: (text = "Hola SLOU, me gustaría información sobre sus clases de Reformer Pilates.") =>
    `https://wa.me/525534167956?text=${encodeURIComponent(text)}`,
  map: "https://www.google.com/maps/place/SLOU+Studio/@19.3763924,-99.178091,21z",
};

export const LINKS = {
  instagram: "https://www.instagram.com/sloustudio__",
  tiktok: "https://www.tiktok.com/@sloustudio__",
  map: LOCATION.map,
  whatsapp: LOCATION.whatsappUrl(),
};

export const FAQ = (cancelHours: number, beds: number) => [
  {
    q: "¿Necesito experiencia previa en Pilates Reformer?",
    a: `No necesitas experiencia. Si es tu primera vez te recomendamos iniciar con Form o Balance: nuestras maestras ajustan el equipo y te guían paso a paso en grupos reducidos de máximo ${beds} personas.`,
  },
  {
    q: "¿Qué debo llevar a mi clase?",
    a: "Ropa cómoda para moverte libremente, calcetas antiderrapantes obligatorias (también tenemos disponibles en recepción) y agua. Te pedimos llegar 5 minutos antes del inicio.",
  },
  {
    q: "¿Con cuánta anticipación puedo cancelar una reserva?",
    a: `Puedes cancelar sin costo hasta ${cancelHours} horas antes del inicio de tu clase para conservar tu crédito y liberar tu lugar. Las cancelaciones tardías o inasistencias descuentan la clase del paquete.`,
  },
  {
    q: "¿Aceptan Fitpass, TotalPass o Wellhub?",
    a: "Sí. Puedes reservar directamente desde Fitpass, TotalPass o Wellhub según disponibilidad, o comprar paquetes y membresías directamente en SLOU.",
  },
  {
    q: "¿Cómo funciona SLOU First Time?",
    a: "Es nuestro paquete de bienvenida para nuevas clientas: disfrutas tu primera clase de Reformer a precio especial y recibes una segunda clase de regalo para conocer el estudio.",
  },
];

export const PACK_BADGE: Record<string, { label: string; tone: "soft" | "ink" }> = {
  "slou first time": { label: "Ideal para empezar", tone: "soft" },
  "slou membership": { label: "Más popular", tone: "ink" },
};

export const SECTION_TITLE = { new: "Nuevo en SLOU", more: "Más de SLOU", club: "SLOU Club" } as const;
