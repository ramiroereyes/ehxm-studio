// Código de entrada: APP_PIN si existe; si no, los últimos 6 caracteres de la clave de fal.ai
// (elegido por el dueño de la app el 2026-12-01 para no tener que configurar APP_PIN).
export function expectedPin() {
  if (process.env.APP_PIN) return process.env.APP_PIN.trim();
  const k = (process.env.FAL_KEY || "").trim();
  return k.length >= 6 ? k.slice(-6) : null;
}
