import { api } from "./api";

// Turning class reminders on in this browser. On iPhone, Web Push only works in
// the app installed on the home screen (iOS 16.4 or later).

export const pushSupported = () => "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
export const isIosBrowser = () => /iP(hone|ad|od)/.test(navigator.userAgent) && !((navigator as Navigator & { standalone?: boolean }).standalone || matchMedia("(display-mode: standalone)").matches);

const keyBytes = (b64: string) => Uint8Array.from(atob(b64.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((b64.length + 3) % 4)), (c) => c.charCodeAt(0));

export async function currentSubscription() {
  if (!pushSupported()) return null;
  const reg = await navigator.serviceWorker.getRegistration("/");
  return reg ? reg.pushManager.getSubscription() : null;
}

// Returns why it could not, or null when reminders are on.
export async function enablePush(): Promise<string | null> {
  if (!pushSupported()) return isIosBrowser() ? "ios_install" : "unsupported";
  const { key } = await api<{ key: string | null }>("/push/key");
  if (!key) return "not_configured";
  if ((await Notification.requestPermission()) !== "granted") return "denied";
  const reg = await navigator.serviceWorker.register("/sw.js", { scope: "/" });
  await navigator.serviceWorker.ready;
  const sub = (await reg.pushManager.getSubscription()) ?? (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(key) }));
  await api("/me/push", { method: "POST", body: sub.toJSON() });
  return null;
}

export async function disablePush() {
  const sub = await currentSubscription();
  if (!sub) return;
  await api("/me/push/off", { method: "POST", body: { endpoint: sub.endpoint } });
  await sub.unsubscribe();
}

export const PUSH_WHY: Record<string, string> = {
  ios_install: "En iPhone, primero instala la app: en Safari toca Compartir → Agregar a pantalla de inicio, ábrela desde ahí y vuelve a activar.",
  unsupported: "Este navegador no permite notificaciones.",
  not_configured: "Las notificaciones aún no están activas en el estudio.",
  denied: "Las notificaciones están bloqueadas. Actívalas en los ajustes del celular para SLOU.",
};
