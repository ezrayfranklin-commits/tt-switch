# Capability registry

Standard capabilities that Every Free API can route across providers. Design: [ADR-0002](../docs/adr/0002-capabilities-and-routing.md).

- `capabilities/<id>.json`: one capability, validated by `schema/capability.schema.json`.
- `excluded.json`: tools that look similar but were left out, with the reason.

## Adding a capability or implementation

1. Find the same upstream endpoint in at least **two** free public catalogs (Treg `/catalog/endpoints/<id>`, o11 `/v1/tool-reference/`, Monid `/public/v1/providers/<p>/endpoints/<e>`).
2. Check that every parameter the standard input uses has the same name, type and values on each provider, and that a sample response maps to the standard output.
3. Add the implementation with `params` (standard field -> upstream name), `fixed`, `drop`, `output` mapping and one `providers.<kind>` entry per catalog with `verification` and `evidence` (URL and what you checked).
4. Output mapping: a dot path (`"results.0.title"`), `{"from": "<path>", "each": {...}}` for arrays, or `{"const": value}`.
5. Run `npm test`. `tests/unit/registry.test.ts` checks the schema, that every standard input field is mapped or dropped, and that mappings work on sample responses.

If a look-alike tool does not qualify, add it to `excluded.json` with the reason.

An implementation needs at least two platforms (provider kinds) pointing at the same upstream route; the schema rejects `providers` with fewer than 2 entries. An equivalent tool that only one platform lists goes to `excluded.json` with `"rule": "single-platform"` (for example Treg's crawl4ai `/tools/search` and `/tools/scrape`) and can come back once a second platform lists the same route. A capability whose implementations list is empty is kept as a definition but is reported as not routable and never called.
