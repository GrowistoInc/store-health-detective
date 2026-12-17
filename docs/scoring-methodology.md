# Scoring methodology

The health score is calculated by code in `server/src/scoring/score.ts`. The AI never calculates or adjusts it. Every number below can be changed in `audit.config.json`.

## Which products are scored

Only products with status `ACTIVE`. Draft and archived products are still checked and their findings appear in the report, but they do not lower the score, because customers cannot see them. Set `scoring.includeInactiveProducts` to `true` to score them as well.

## Formula

For each check, within one category:

```
affected ratio = scored products with this problem ÷ scored products
```

A product counts once per check, however many of its variants are affected.

```
category penalty = sum over the category's checks of (severity weight × affected ratio), at most 1
category score   = round(100 × (1 − category penalty))
overall score    = round(weighted mean of the category scores)
```

| Severity | Weight |
|---|---|
| Critical | 1.0 |
| Warning | 0.4 |
| Info | 0.1 |

| Category | Share of the overall score |
|---|---|
| Products | 40 % |
| Inventory | 30 % |
| SEO | 30 % |

## Worked example

Four active products:

| Category | Problem | Calculation | Penalty | Score |
|---|---|---|---|---|
| Products | 1 of 4 has no description (critical) | 1.0 × 0.25 = 0.25 | | |
| | 2 of 4 have no vendor (info) | 0.1 × 0.50 = 0.05 | 0.30 | 70 |
| Inventory | 2 of 4 are out of stock (critical) | 1.0 × 0.50 = 0.50 | 0.50 | 50 |
| SEO | 4 of 4 have no SEO title (warning) | 0.4 × 1.00 = 0.40 | 0.40 | 60 |

Overall: 0.4 × 70 + 0.3 × 50 + 0.3 × 60 = **61**.

This example is a unit test (`server/test/score.test.ts`, "matches a hand calculation").

## Special cases

- **Single-category audit.** Only that category is scored; the others show no score, and the overall score equals the audited category's score.
- **Nothing to score.** With no active products, the score is empty rather than 100.
- **Partial data.** If part of the catalogue could not be fetched, the score is marked partial and covers only the products that were read.
- **Floor.** A category cannot go below 0.

## How to read the score

The score measures how widespread problems are and how serious, relative to the size of the catalogue. It is this tool's own measure, defined by the weights above. It is not a Shopify metric and does not predict sales or search ranking.

## Fix-first order

The report lists checks in this order, also fixed by code (`buildPriorities`):

1. Severity: critical, then warning, then info.
2. Number of products affected, highest first.
3. Category weight, highest first.
4. Check name, alphabetically, so the order is always the same.
