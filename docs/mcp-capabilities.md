# Phase 1 report – environment and Shopify MCP capabilities

Verified on 2026-12-16. Everything here was observed directly; items that are still open are listed at the end.

## Store

| Item | Value |
|---|---|
| Store | Authentic Masala (`authentic-masala.myshopify.com`) |
| Plan | Basic App Development (development store) |
| Currency / country | INR / India |
| Timezone | America/New_York (UTC-05:00) |
| Products | 17 (`productsCount`, precision `EXACT`) |

## Decision gate: can the Agent SDK use the existing connector?

**Yes.** `spike/connector-check.ts` started an Agent SDK session with default options and the runtime reported `claude.ai Shopify: connected`, with all Shopify tools visible under the same names Claude Code uses (`mcp__claude_ai_Shopify__graphql_query`, `…__store_info`, and so on). No `mcpServers` entry, token or `settingSources` value was needed.

What this depends on:

- The session authenticated with the Claude Code login on this machine. `ANTHROPIC_API_KEY` was not set.
- The connector must be signed in from an interactive Claude Code session first (`/mcp`). The SDK cannot run the sign-in itself; an expired sign-in shows as `needs-auth`.
- This arrangement suits personal, local use. Anthropic's documentation requires API-key authentication for products distributed to others, and it is not documented whether a claude.ai connector loads under an API key. Distribution would need a different Shopify connection.

Two findings that shape the design:

- **Every connector on the account is loaded.** The session saw 342 tools from about 40 servers. One trivial turn cost USD 0.19, almost all of it tool definitions. The app must restrict the session to the Shopify read tools and its own audit tools; this is a cost requirement as well as a safety one.
- **Write tools are present.** `graphql_mutation`, `theme_bash`, `theme_commit`, `theme_publish`, `upload_file`, `switch-shop`, `create_store`, `import_mock_shop` and the digital-product tools were all visible. Read-only has to be enforced by the app's deny rules and hooks.

## Verified product query

This query ran successfully against the store:

```graphql
query AuditProducts($first: Int!, $after: String) {
  products(first: $first, after: $after, sortKey: ID) {
    pageInfo { hasNextPage endCursor }
    nodes {
      id title handle status descriptionHtml vendor productType tags
      publishedAt onlineStoreUrl totalInventory tracksInventory
      seo { title description }
      mediaCount { count }
      featuredMedia { id alt }
      variantsCount { count }
      variants(first: 25) {
        pageInfo { hasNextPage endCursor }
        nodes {
          id title sku price inventoryQuantity inventoryPolicy
          inventoryItem { id tracked }
        }
      }
    }
  }
}
```

Changes from the draft in the plan:

- `ProductVariant.barcode` removed. The server rejects deprecated fields (`Use barcodes instead`), and barcodes are not needed for any planned check.
- `pageInfo` added on `variants`, so a product with more than 25 variants is detected as partially read.

How the tool behaves:

- The page size is the tool's own top-level `first` input (1–100), and the cursor is its top-level `after` input. Both are wired to the query's `$first` and `$after` variables.
- The response is plain JSON: `{"data":{"products":{"pageInfo":…,"nodes":[…]}}}`.
- A rejected query returns an error object with `graphql_errors`, and nothing is executed.
- Three products came to about 3.5 KB, so roughly 1.2 KB per product. The whole 17-product catalogue fits in one page.

A recorded page is saved at `server/test/fixtures/products-page-1.json`.

## Observations from the sample data

- `seo.title` and `seo.description` are `null` on all three sampled products. As planned, this is reported as "not customised", since Shopify falls back to the product title and description.
- `descriptionHtml` is an empty string, not `null`, when a product has no description.
- `sku` is `null` when missing.
- `onlineStoreUrl` is `null` on all three products although `publishedAt` is set. On a development store this may reflect the storefront password or the sales-channel setup, so the "active but not on the online store" check must not rely on `onlineStoreUrl` alone until this is understood.
- The gift card product reports `tracked: true` with quantity 0. Gift cards have no physical stock, so inventory checks should skip `productType` gift cards or the product's gift-card flag to avoid a false "out of stock".
- An untracked variant reports `inventoryQuantity: 0`. Inventory checks must test `tracked` first and never report an untracked variant as out of stock.

## Limits confirmed

- Maximum 100 items per connection page.
- Raw introspection (`__schema`, `__type`) is refused; `graphql_schema` is the lookup tool.
- Deprecated fields are rejected.
- Bulk operations are mutations and therefore unavailable to a read-only audit.

## Phase 3 results

- **Output replacement works.** The PostToolUse hook's `updatedToolOutput` replaces the Shopify tool result. The tool result reaches the hook as a plain string. After a live run the agent's transcript contained the summary and none of the product data.
- **The session can be limited to Shopify.** `strictMcpConfig: true` with the connector's own configuration (type `claudeai-proxy`, read from the runtime at start-up) gives a session with one server instead of forty. With the other 33 Shopify tools removed as well, the model sees two tools.
- **Cost.** A full audit of 17 products: 4 turns and USD 0.048 with one page; 7 turns and USD 0.079 with four pages of five. Both runs produced identical findings.
- **`isGiftCard`** exists on `Product` and is now part of the query.
- **`publishedAt` is usable.** It is `null` for the demo products named Hidden, Minimal, Archived and Draft, and set for the others, so the online-store check relies on it. `onlineStoreUrl` is `null` for every product and is not used.

## Still open

| Item | When it is resolved |
|---|---|
| Why `onlineStoreUrl` is `null` for every product; whether the `read_publications` scope is granted | Not needed for the MVP |
| Reading the remaining variants of products with more than 25 | Phase 8 |
| Whether `totalInventory` always equals the sum of variant quantities on multi-location stores | Needs a store with several locations |
| Whether inventory-level (per-location) reads are permitted | Deferred; not in the MVP |
| Query-cost headroom at larger page sizes | Not measurable on 17 products; needs a larger store |
| Behaviour on a large catalogue | Same; the dev store exercises pagination only if the page size is set below 17 |

## Environment

- Node v24.20.0, npm 11.19.0, Windows 11.
- Installed as dev dependencies: `@anthropic-ai/claude-agent-sdk` 0.3.348, `tsx` 4.23.16, `typescript` 7.0.2.
- npm reported that the `esbuild` post-install script is not yet approved (`npm install-scripts approve esbuild`). `tsx` ran correctly regardless.
