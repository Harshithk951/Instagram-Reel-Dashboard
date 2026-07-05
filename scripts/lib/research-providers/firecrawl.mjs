export async function search(query) {
  const apiKey = process.env.FIRECRAWL_API_KEY;
  if (!apiKey) throw new Error("FIRECRAWL_API_KEY not set");
  const res = await fetch("https://api.firecrawl.dev/v1/search", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${apiKey}` },
    body: JSON.stringify({ query, pageOptions: { fetchPageContent: false } }),
  });
  if (!res.ok) {
    if ([401, 402, 429].includes(res.status)) throw new Error(`Firecrawl HTTP ${res.status}`);
    throw new Error(`Firecrawl HTTP ${res.status}: ${(await res.text()).slice(0, 200)}`);
  }
  const data = await res.json();
  return (data.data || []).map((r) => ({
    title: r.title || r.metadata?.title || "",
    url: r.url || "",
    snippet: r.description || r.metadata?.description || "",
    publishedAt: r.metadata?.publishedDate || "",
  }));
}
