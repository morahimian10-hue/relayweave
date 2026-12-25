const baseUrl = process.env.RELAYWEAVE_URL || 'http://127.0.0.1:8787';
const apiKey = process.env.RELAYWEAVE_API_KEY || '';

const res = await fetch(`${baseUrl}/v1/messages`, {
  method: 'POST',
  headers: {
    'content-type': 'application/json',
    ...(apiKey ? { 'x-api-key': apiKey } : {}),
  },
  body: JSON.stringify({
    model: 'fusion',
    max_tokens: 256,
    system: 'Keep responses concise and structured.',
    messages: [{ role: 'user', content: 'Give three tips for reliable API retries.' }],
  }),
});

if (!res.ok) {
  console.error(`HTTP ${res.status}:`, await res.text());
  process.exit(1);
}

const data = await res.json();
console.log(JSON.stringify(data, null, 2));
