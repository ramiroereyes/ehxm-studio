# EHXM Studio

App de videos de EHXM: saca la letra del audio, anima fotos con IA y exporta MP4 con letra, neón y visualizador.

- `public/index.html`: la app (todo el editor de video corre en el teléfono).
- `public/ai.js`: letra automática (Whisper) y animación de fotos (Hailuo / Kling) vía fal.ai.
- `app/api/fal/[pin]/route.js`: servidor que guarda la clave de fal.ai y solo deja usar esos modelos.

Variables en Vercel: `FAL_KEY` (clave de fal.ai) y `APP_PIN` (código para entrar).
