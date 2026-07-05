export async function search(query) {
  const apiKey = process.env.EXA_API_KEY;
  if (!apiKey) throw new Error("EXA_API_KEY not set");
  const res = await fetch("https://api.exa.ai/search", {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-api-key": apiKey },
    body: JSON.stringify({ query, num_results: 5, use_autoprompt: true }),
  });
  if (!res.ok) {
    if ([401, 402, 429].includes(res.status)) throw new Error(`Exa HTTP ${res.status}`);
    throw new Error(`Exa HTTP ${res.status}: ${(await res.text()).slice(0, 200)}`);
  }
  const data = await res.json();
  return (data.results || []).map((r) => ({
    title: r.title || "",
    url: r.url || "",
    snippet: r.snippet || r.text || "",
    publishedAt: r.published_date || r.publishedDate || "",
  }));
}
