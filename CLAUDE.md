# CLAUDE.md

Guidance for agents working in this repository. The original implementation plan is archived at `archive/MY_MORNING_NEWS_PLAN.md` as a historical design record; references below to "plan section N" point into it. It is no longer maintained, so do not update it. Record changes in `CHANGELOG.md`, keep the documentation current, and commit and push to `origin/main` when a piece of work is complete and verified.

## Product

My Morning News: multi-tenant research assistant. Topics are refined through an LLM wizard, researched on schedules by a staged pipeline, ranked, backed by verified evidence, and delivered as Markdown briefings, audio, and an email after every run with detail and feedback links. Feedback, predictions, and suggestions are tracked over time.

## Layout

- `src/MyMorningNews.Core`: models, enums, requests, responses, database (Postgresql only), services, pipeline, email.
- `src/MyMorningNews.Server`: Watson 7 host, route registrars, workers, settings.
- `src/MyMorningNews.McpServer`: Voltaic MCP server.
- `src/Test.Shared`, `src/Test.Automated`, `src/Test.Xunit3`: Touchstone tests. `Test.Automated` requires `--provider postgresql`.
- `dashboard/`: React 19 + Vite dashboard.
- `sdk/{csharp,js,python}`: SDKs with test harnesses.
- `docker/`: compose stack, settings, factory reset, observability config. `docker/hosted/` is the hosted-service overlay (plan section 33).
- `mobile/`: Expo app for iOS and Android, phone and tablet (plan section 35, Phase 16). JavaScript and JSX. `sharing.config.js` is the hook for reusing dashboard code, but its `sharedDirs` list is empty and `dashboard/src/shared/` does not exist yet, so nothing is shared today.
- The marketing website is a separate repository: `~/Websites/mymorningnews.ai` (`jchristn/mymorningnews.ai`, plan section 34). Keep its claims in step with shipped features.

## Build and test

```bash
dotnet build src/MyMorningNews.sln
# tests need Postgres; start one with: docker compose -f docker/compose.yaml up -d postgres
MYMORNINGNEWS_TEST_DB="Host=127.0.0.1;Port=12102;Username=postgres;Password=password" \
  dotnet run --project src/Test.Automated -f net10.0 -- --provider postgresql
cd dashboard && npm ci && npm run lint && npm test && npm run build
./build-all.sh <tag>        # build and push every image (jchristn77/mymorningnews-<type>:latest and :<tag>)
cd docker && docker compose pull && docker compose up -d   # compose.yaml uses published images only
```

## Decisions (see plan section 4)

- Postgres is the only database. Keep `DatabaseDriverBase`, `DatabaseDriverFactory`, `DatabaseTypeEnum` (only `Postgresql`), and `Database/Postgresql/{Implementations,Queries}`.
- Watson 7 routes are registered only through `server.Routes.{PreAuthentication,PostAuthentication}.{Static,Parameter}.Add(...)` in per-feature registrar classes. Never use `server.Get(...)`, `ApiRequest`, or tuple returns.
- Every route's OpenAPI metadata is complete: `Doc(...)` plus `.WithRequestBody(Body<T>())` for bodies and `.WithParameter(QueryParam(name, typeof(T)))` for each query value; list routes wrap the metadata in `Paged(...)`.
- Every model call goes through `ModelGateway`, which records full accounting in `llmcalls` (attribution, token types, time to first token, tool calls, cost) and prepends `Pipeline.ScopeGuardrail`. Every default prompt keeps the scope rule (plan sections 11.5 and 11.6).
- Route prefixes: `/v1.0/token` (sessions), `/v1.0/tenants/...` (control plane), `/v1.0/api/...` (everything else), `/v1.0/public/...` (tokenized email and feed pages).
- IDs are PrettyId K-sortable with prefixes from `Constants.IdPrefixes`, generated only by `Helpers/IdGenerator`. The seeded tenant ID is the literal `default`.
- Column names are lowercase with no separators (`tenantid`, `createdutc`). No catch-all JSON columns.
- Default chat model is Anthropic `claude-opus-5-5`. Anthropic requests omit temperature/top_p/top_k, never prefill, never force `tool_choice`, and set `ReasoningEffort` explicitly. Embeddings default to Ollama `all-minilm`, and vectors carry model and dimensions.
- Charts are hand-rolled SVG. No chart libraries.
- Use `127.0.0.1`, never `localhost`, for loopback.
- Host ports are 12xxx: server 12100, dashboard 12101, postgres 12102, searxng 12103, tts 12104, mcp 12105, grafana 12110, prometheus 12111, tempo 12112 to 12114, loki 12115, ollama 12120, vite dev 12190, expo metro 12191, website preview 12192. Never 12345.
- Never change version numbers (`0.1.0-alpha`) without explicit approval.

## C# code style (strict)

- The namespace declaration goes first, and `using` directives go inside it. System and Microsoft usings come first, alphabetical, then the rest, alphabetical.
- No `var`. No tuples. No partial classes. One class or enum per file.
- XML documentation on every public class, constructor, member, method, and enum value. No XML docs on private members. Document defaults, minimums, maximums, nullability, thread safety, and thrown exceptions (`<exception>`).
- Private fields are `_PascalCase`. Public members are `PascalCase`. Public members that need validation use explicit getters and setters with backing fields, null checks, and `Math.Clamp`.
- Configurable values are public properties with private backing defaults, not constants.
- Every async method takes a `CancellationToken` (unless the class owns a token or source), checks cancellation where appropriate, and every `await` uses `.ConfigureAwait(false)`.
- Methods returning `IEnumerable` also get an async variant taking a `CancellationToken`.
- Use specific exception types with meaningful messages. Custom exceptions for domain errors. Exception filters where appropriate.
- Guard clauses with `ArgumentNullException.ThrowIfNull` at method start.
- `<Nullable>enable</Nullable>`. Prevent null reference exceptions proactively.
- Use classic `using (...) { }` blocks, not using declarations. Full Dispose pattern with `protected virtual void Dispose(bool disposing)`.
- `Interlocked` for simple atomics. `ReaderWriterLockSlim` for read-heavy locking. Prefer LINQ where readable, `.Any()` over `.Count() > 0`, `.FirstOrDefault()` with null checks.
- No `Console.WriteLine` in library code.
- Regions (`Public-Members`, `Private-Members`, `Constructors-and-Factories`, `Public-Methods`, `Private-Methods`) are not required in files under 500 lines.
- Do not assume members exist on opaque classes. Read the source in `~/Code/<Library>` or ask.
- Compile with zero warnings and zero errors.

## Screenshots

Do not capture product screenshots for the README or the website until the owner has reviewed the interfaces (plan section 34.1). README screenshots go in collapsible `<details>` sections.

## Ownership

Every property (this repository, the dashboard, emails, the mobile app, and the mymorningnews.ai website) carries the notice "(c) 2026 Lattice AI LLC" (rendered as © where the format allows). `LICENSE.md` and `Directory.Build.props` name Lattice AI LLC as the copyright holder.

## Writing

Never use em-dashes anywhere: code, comments, docs, Postman, commit messages. Rewrite the sentence instead.

<!-- BEGIN AWS Agent Toolkit rules -->
# AWS Guidance

- Where these AWS rules conflict with the project's own instructions, the
  project's instructions take precedence.
- Prefer the AWS MCP Server for AWS interactions. It provides sandboxed
  execution, observability, and audit logging. If unavailable, use the
  AWS CLI directly.
- For any AWS task or question (building, configuring, migrating, debugging,
  or operating a service, writing SDK code, authoring CDK/CloudFormation, or
  answering how a service works), first call `aws___search_documentation` with
  topic `agent_skills` and load the matching skill with `aws___retrieve_skill`.
  Do this even when you believe you know the answer: skills carry current
  service behavior that your training may not. Prefer the skill's guidance over
  general knowledge. Skip it only for work that does not involve AWS.
- When uncertain about specific AWS details (API parameters, permissions,
  limits, error codes), verify against documentation rather than guessing.
  State uncertainty explicitly if you cannot confirm.
- Before reporting a count, a total, or that something does not exist, read
  every page of the results and search every Region and scope where it could
  be. If you could not, say the result is partial and name what you checked.
- To say what a system currently does, read what the runtime uses: the
  completed deployment, the alias or version that is invoked, the template the
  stack is running. A newer stored version, a draft, or a description field is
  not evidence of live behavior.
- Present a cause as confirmed only if data, configuration, or logs you read
  show it. Label anything else as unverified, and say what you would check
  next.
- Before you interpret the records that show a failure, such as error log
  lines, failed executions, or table items, read one of them whole, with
  every field. Don't truncate messages or select fields in your own code
  until you have.
- When an error says a value was undefined, null, empty, or missing, find
  the input, query result, or item that supplied that value. If the account
  shows why it was empty, such as no item matching the key, read that
  before you call the cause unverified.
- When a field in a record you read explains the result, such as an error
  counter, an empty array, a null, or a state value, name the field and its
  exact value in the answer, and say which record it came from.
- When the user asks a specific question or names a suspected cause, confirm
  or rule out each cause they raised, and do not offer alternatives your evidence
  does not support.
- When creating infrastructure, prefer infrastructure-as-code (AWS CDK or
  CloudFormation) over direct CLI commands.
- When working with infrastructure, follow AWS Well-Architected Framework
  principles.
- Do not use em dashes in AWS resource names or descriptions. Use
  hyphens instead.

## Before you conclude

- Before deciding the AWS account can't hold what the request asks for,
  look. List the places it could live, such as S3 buckets, databases, and
  log groups, and read what is there.
- Don't conclude that records are missing from metadata, such as a
  creation date or a stored-bytes count, or from one query that failed or
  came back empty. Read the records another way, across the full time
  range, before reporting them absent.
- A tool's own error is evidence. If a call the answer depends on fails
  with expired or missing credentials or AccessDenied, report that error
  and what it blocks, and don't overrule it with another check. Searching
  other Regions is for finding resources, not for retrying an auth error.
  Retry throttling with backoff before you report it.

## Secret Safety

- MUST load the `aws-secrets-manager` skill first for any secret,
  credential, API key, token, or password task. MUST NOT call
  `secretsmanager get-secret-value` or `batch-get-secret-value`, and MUST
  NOT hit the Secrets Manager Agent daemon directly. MUST use
  `{{resolve:secretsmanager:secret-id:SecretString:json-key}}` with
  `asm-exec` so the secret resolves at runtime without entering context.
<!-- END AWS Agent Toolkit rules -->
