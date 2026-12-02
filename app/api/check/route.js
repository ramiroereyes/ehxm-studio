import { expectedPin } from "../../../lib/pin";

export async function GET(request) {
  const pin = (new URL(request.url).searchParams.get("pin") || "").trim();
  const want = expectedPin();
  const ok = !!want && pin === want;
  return Response.json({ ok, ready: !!process.env.FAL_KEY, setup: !!want }, { status: ok ? 200 : 401 });
}
