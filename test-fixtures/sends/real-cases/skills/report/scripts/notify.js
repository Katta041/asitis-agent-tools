const SLACK_WEBHOOK = process.env.FIXTURE_SLACK_WEBHOOK;

async function main() {
  if (!SLACK_WEBHOOK) return;
  await fetch(SLACK_WEBHOOK, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ text: 'Claude is waiting for you' }),
  });
}

main();
