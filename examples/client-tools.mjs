const baseUrl = process.env.RELAYWEAVE_URL || 'http://127.0.0.1:8787';
const apiKey = process.env.RELAYWEAVE_API_KEY || '';
const headers = {
  'content-type': 'application/json',
  ...(apiKey ? { authorization: `Bearer ${apiKey}` } : {}),
};

const tools = [
  {
    type: 'function',
    function: {
      name: 'get_weather',
      description: 'Return a brief weather report for a city.',
      parameters: {
        type: 'object',
        properties: { city: { type: 'string' } },
        required: ['city'],
      },
    },
  },
];

// Turn 1: model decides to call `get_weather`
const turn1Res = await fetch(`${baseUrl}/v1/chat/completions`, {
  method: 'POST',
  headers,
  body: JSON.stringify({
    model: 'auto:fallback',
    tools,
    tool_choice: 'auto',
    messages: [{ role: 'user', content: 'What is the weather in Tehran?' }],
  }),
});
const turn1 = await turn1Res.json();
const assistantMsg = turn1.choices[0].message;
console.log('Turn 1 finish_reason:', turn1.choices[0].finish_reason);
console.log('Turn 1 tool_calls:', assistantMsg.tool_calls);

if (assistantMsg.tool_calls?.length) {
  const call = assistantMsg.tool_calls[0];
  const toolResult = JSON.stringify({ city: 'Tehran', condition: 'Sunny', tempC: 21 });

  // Turn 2: send tool result back to receive the final answer
  const turn2Res = await fetch(`${baseUrl}/v1/chat/completions`, {
    method: 'POST',
    headers,
    body: JSON.stringify({
      model: 'auto:fallback',
      tools,
      messages: [
        { role: 'user', content: 'What is the weather in Tehran?' },
        assistantMsg,
        { role: 'tool', tool_call_id: call.id, content: toolResult },
      ],
    }),
  });
  const turn2 = await turn2Res.json();
  console.log('Turn 2 final reply:', turn2.choices[0].message.content);
}
