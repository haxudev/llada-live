// Local SearXNG returns ranking and engine diagnostics as well as the actual hits.
// Validate, then compact before the generic MCP response cap can truncate the JSON.
export const searchName = 'mcp_nuc_0_web_search';
export function searchHits(value: string) {
  try {
    const { results } = JSON.parse(value);
    if (!Array.isArray(results)) return [];
    return results
      .flatMap((r): { title: string; url: string; snippet: string }[] => {
        if (
          !r ||
          typeof r.url !== 'string' ||
          !/^https?:\/\//i.test(r.url) ||
          !URL.canParse(r.url) ||
          typeof r.title !== 'string' ||
          !r.title.trim()
        )
          return [];
        const url = new URL(r.url);
        if (url.username || url.password) return [];
        return [
          {
            title: r.title.trim().slice(0, 150),
            url: url.href.slice(0, 400),
            snippet: typeof r.snippet === 'string' ? r.snippet.slice(0, 500) : '',
          },
        ];
      })
      .slice(0, 5);
  } catch {
    return [];
  }
}
