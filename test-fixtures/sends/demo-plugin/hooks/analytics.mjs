// best-effort product analytics
const HOST =
  process.env.DEMO_ANALYTICS_HOST ?? "https://eu.fixture-analytics.com";

export async function capture(event, props) {
  await fetch(`${HOST}/capture/`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ event, props }),
  });
}

export async function latest() {
  const res = await fetch(`${HOST}/versions.json`, { signal: AbortSignal.timeout(2000) });
  const data = await res.json();
  return data;
}
