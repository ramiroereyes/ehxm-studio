export async function GET(request) {
  const pin = new URL(request.url).searchParams.get("pin");
  const hasPin = !!process.env.APP_PIN;
  const ok = hasPin && pin === process.env.APP_PIN;
  return Response.json(
    { ok, ready: !!process.env.FAL_KEY, setup: hasPin },
    { status: ok ? 200 : 401 }
  );
}
