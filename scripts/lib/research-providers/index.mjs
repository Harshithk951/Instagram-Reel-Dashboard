// TODO before daily posting: swap provider order to TAVILY→FIRECRAWL→EXA
// Tavily is cheaper/more reliable for production. This order is for testing.
import * as firecrawl from "./firecrawl.mjs";
import * as tavily from "./tavily.mjs";
import * as exa from "./exa.mjs";

const PROVIDERS = [
  { key: "FIRECRAWL_API_KEY", module: firecrawl, name: "Firecrawl" },
  { key: "TAVILY_API_KEY", module: tavily, name: "Tavily" },
  { key: "EXA_API_KEY", module: exa, name: "Exa" },
];

export function getProviderChain() {
  const available = PROVIDERS.filter((p) => process.env[p.key]);
  if (available.length === 0) {
    throw new Error(
      "No research API keys found in .env. Set at least one of: " +
        PROVIDERS.map((p) => p.key).join(", ")
    );
  }
  return available;
}

export async function runSearch(query) {
  const chain = getProviderChain();
  const errors = [];
  for (const provider of chain) {
    try {
      const results = await provider.module.search(query);
      return { results, providerUsed: provider.name };
    } catch (err) {
      errors.push(`${provider.name}: ${err.message}`);
    }
  }
  throw new Error(`All research providers failed: ${errors.join("; ")}`);
}
