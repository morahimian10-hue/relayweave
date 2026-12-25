const baseUrl = process.env.RELAYWEAVE_URL || 'http://127.0.0.1:8787';
const apiKey = process.env.RELAYWEAVE_API_KEY || '';

const res = await fetch(`${baseUrl}/v1/chat/completions`, {
  method: 'POST',
  headers: {
    'content-type': 'application/json',
    ...(apiKey ? { authorization: `Bearer ${apiKey}` } : {}),
  },
  body: JSON.stringify({
    model: 'auto:fallback',
    messages: [{ role: 'user', content: 'Summarize what an LLM routing gateway does in one sentence.' }],
  }),
});

if (!res.ok) {
  console.error(`HTTP ${res.status}:`, await res.text());
  process.exit(1);
}

const data = await res.json();
console.log('Route:', data.relayweave);
console.log('Reply:', data.choices[0].message.content);
