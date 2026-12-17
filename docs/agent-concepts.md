# Agent concepts, shown with this project

Written for a backend developer who knows request-response systems such as Magento and is new to AI agents. Each section names the file where the idea is visible in this project.

## What an agent is

An LLM on its own is a function: text in, text out. An **agent** is that function called in a loop, with the ability to ask for actions between calls:

```
loop:
  send the model the conversation so far
  if the model answers with text only          → finished
  if the model asks for a tool call            → run the tool,
                                                 append the result to the conversation,
                                                 go round again
```

Nothing more. The "intelligence" is the model choosing, at each turn, which tool to ask for next. In this project the loop itself is the Claude Agent SDK's `query()` function; `server/src/agent/runner.ts` starts it and reads the messages it emits.

A Magento comparison: a cron job runs fixed steps in a fixed order. An agent is given a goal and a set of permitted actions, and the order of steps is decided at run time. That flexibility is useful (the agent copes with "the catalogue has 4 pages, not 1" without code for it) and risky (it might do something you did not intend), which is why most of this project's code is about limits.

## How a model uses a tool

The model cannot execute anything. It is told which tools exist, each with a name, a description and a JSON schema for its input. When it wants one, it emits a structured request:

```json
{ "type": "tool_use", "name": "mcp__audit__run_health_checks", "input": { "scope": "inventory" } }
```

The runtime (not the model) executes the tool and sends back a `tool_result`. The model reads that and continues.

To watch this happen, open any `data/runs/<runId>/audit.log.jsonl`. A typical audit is six turns:

1. `store_info`
2. `graphql_query` (product count)
3. `graphql_query` (products, page 1)
4. `run_health_checks`
5. `submit_analysis`
6. a final sentence of text, which ends the loop

## How the agent decides which tool to call

From text, and only from text: the system prompt (`server/src/agent/systemPrompt.ts`) and the tools' descriptions (`server/src/agent/auditTools.ts`). There is no routing code.

The clearest example is scope. When the dashboard request was "Which products are running low or out of stock?", nothing in the code mapped those words to `inventory`. The model read the `scope` parameter's description ("Use `full` unless the request is clearly about only product content, only stock, or only SEO") and passed `"inventory"`. You can see it in the log line `"requestedScope":"inventory"`.

This means a tool description is part of the program. Changing its wording changes behaviour, and should be tested like a code change. Try it: reword the `scope` description, run `npm run audit -- "is my SEO ok?"`, and read the log.

## What MCP is

The Model Context Protocol is a standard way for a runtime to discover and call tools on a **server**. The server lists its tools; the runtime shows them to the model; when the model asks for one, the runtime forwards the call. It plays the role that a REST API description plays for ordinary clients.

This project uses two MCP servers, and the model cannot tell them apart:

| Server | Where it runs | Tools |
|---|---|---|
| `claude.ai Shopify` | Shopify's infrastructure, reached over the network through your Claude login | `store_info`, `graphql_query` (and many more that are blocked) |
| `audit` | Inside this app's own process (`createSdkMcpServer` in `auditTools.ts`) | `run_health_checks`, `submit_analysis` |

A tool's full name is `mcp__<server>__<tool>`, which is why the log shows `mcp__claude_ai_Shopify__graphql_query`.

The important consequence: MCP tools return their results **to the model**, not to your code. That is the opposite of calling an API yourself, and it is the reason for the next section.

## Hooks: your code inside the loop

A hook is a function the runtime calls at fixed points in the loop. This project uses two (`server/src/agent/hooks.ts`):

- **PreToolUse** runs before a tool call. It can allow or refuse it. Here it enforces read-only: four tools are permitted, and for `graphql_query` the query text, the page size and the cursor must be exactly what the app expects.
- **PostToolUse** runs after a tool call, with the result. Here it validates the Shopify page, saves it to disk, and **replaces** what the model will see with one line: `Page 1 stored: 17 products…`.

That replacement is the central trick of the project. It solves three problems at once:

1. The app obtains the data, even though the tool answered the model.
2. The model's context stays small, however large the catalogue is.
3. The model cannot misquote data it never saw.

## Deterministic logic and AI together

A rule of thumb: if a question has one right answer that code can compute, code should compute it.

| Question | Who answers | Why |
|---|---|---|
| Is this product out of stock? | Code (`checks/inventory.ts`) | A comparison. A model could get it wrong, and could get it differently each time. |
| What is the store's score? | Code (`scoring/score.ts`) | Arithmetic that must be repeatable and explainable. |
| What should be fixed first? | Code (`buildPriorities`) | A sort. |
| Did the user mean stock or SEO? | Model | Interpreting language. |
| Why does a missing description matter to this merchant? | Model | Explanation and wording. |

The model is then held to the facts. `server/src/analysis/grounding.ts` rejects an analysis that names an issue type that was not found, omits one that was, or mentions a product ID absent from the findings. A rejection is returned to the model as the tool's result, with the list of problems, and the loop lets it try again. This "validate, explain the failure, retry" pattern is the standard way to get reliable structured output from a model.

## Handling large datasets

A model's context is limited and every token in it is paid for on every turn. So:

- **Page.** The catalogue is read 50 products at a time (`retrieval.pageSize`).
- **Keep data out of the context.** The hook stores each page and shows the model a summary.
- **Give the model a digest, not the data.** For its analysis the model receives, per issue type, a count and at most five examples (`analysis/digest.ts`). A test checks that the digest for 500 products is about the same size as for 10.

## Making an agent reliable

The model is the unpredictable part, so everything around it is made predictable:

- **Fixed inputs.** The agent may not write its own GraphQL; it may only send the two queries in `shopify/queries.ts`.
- **Validation at every boundary.** Zod checks the config, Shopify's responses, the tools' inputs and the model's analysis.
- **Limits.** A cap on turns, a cap on pages, a cap on analysis attempts.
- **A fallback for each thing the agent might not do.** No checks requested: code runs them. No valid analysis: the report ships without it.
- **Honest status.** A run that did not read everything is `partial` and says why.

## Testing and debugging an agent

You cannot unit-test the model, so the design moves as much as possible out of it:

- **Pure logic** (checks, scoring, report, grounding) has ordinary unit tests.
- **Replay tests** feed a recorded real Shopify response through the same functions the hooks call (`server/test/replay.test.ts`). No model, no network, real data shape.
- **Policy tests** prove that a mutation, an unknown query or a wrong cursor is refused (`server/test/retrieval.test.ts`).
- **Live runs** are few, and are judged by reading `audit.log.jsonl`: which tools were called, in what order, how many turns, what it cost.

When an audit misbehaves, read the log first. It answers most questions: Was a call refused, and why? Did a page fail validation? How many attempts did the analysis take? Then look at the stage files in the run's folder to see where a wrong value first appears.

## Things to try

1. Set `"retrieval": { "pageSize": 5 }` in `audit.config.json`, run an audit, and watch the agent page through the catalogue in the log.
2. In `systemPrompt.ts`, remove the sentence telling the agent to request one page at a time. Run again and see whether the hook has to refuse anything.
3. In `grounding.ts`, temporarily make the validator reject every first attempt, and watch the agent correct itself.
4. Change a threshold such as `inventory.lowStockThreshold`, rerun, and compare the two reports under "Past audits".
