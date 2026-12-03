import { createRouteHandler } from "@fal-ai/server-proxy/nextjs";
import { expectedPin } from "../../../../lib/pin";

// Solo estos modelos se pueden usar desde la app.
const proxy = createRouteHandler({
  allowedEndpoints: [
    "fal-ai/whisper","fal-ai/demucs",
    "fal-ai/kling-video/v2.5-turbo/pro/image-to-video",
    "fal-ai/minimax/hailuo-02/standard/image-to-video",
  ],
});

async function guard(request, context, method) {
  const { pin } = await context.params;
  const want = expectedPin();
  if (!want || decodeURIComponent(pin).trim() !== want) {
    return Response.json({ error: "Código incorrecto" }, { status: 401 });
  }
  return proxy[method](request);
}

export const GET = (req, ctx) => guard(req, ctx, "GET");
export const POST = (req, ctx) => guard(req, ctx, "POST");
export const PUT = (req, ctx) => guard(req, ctx, "PUT");
