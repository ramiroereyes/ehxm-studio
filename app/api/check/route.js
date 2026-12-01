export async function GET(request) {
  const pin = new URL(request.url).searchParams.get("pin");
  const ok = !!process.env.APP_PIN && pin === process.env.APP_PIN;
  return Response.json({ ok, ready: !!process.env.FAL_KEY }, { status: ok ? 200 : 401 });
}
