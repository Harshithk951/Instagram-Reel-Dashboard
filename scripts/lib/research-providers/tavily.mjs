export async function search(query) {
  const apiKey = process.env.TAVILY_API_KEY;
  if (!apiKey) throw new Error("TAVILY_API_KEY not set");
  const res = await fetch("https://api.tavily.com/search", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ api_key: apiKey, query, search_depth: "basic", max_results: 5 }),
  });
  if (!res.ok) {
    if ([401, 402, 429].includes(res.status)) throw new Error(`Tavily HTTP ${res.status}`);
    throw new Error(`Tavily HTTP ${res.status}: ${(await res.text()).slice(0, 200)}`);
  }
  const data = await res.json();
  return (data.results || []).map((r) => ({
    title: r.title || "",
    url: r.url || "",
    snippet: r.content || r.snippet || "",
    publishedAt: r.published_date || r.publishedDate || "",
  }));
}
