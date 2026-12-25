# Stock Buddy — Backend Agent Guide

Read this guide before changing the backend. It describes the architecture and current implementation scope.
Read [CODING_STYLE.md](CODING_STYLE.md) before writing or refactoring code.

## Project overview

Stock Buddy is an evidence-first, conversational research and financial-education application focused initially on Nigerian Exchange (NGX) equities. Users should be able to discover listed companies, inspect the original financial evidence behind claims, reproduce calculations, explore valuation assumptions, and learn to form independent conclusions.

**Current scope:** Restore or complete the Company Catalogue and Source & Evidence modules. Defer valuation, research intelligence, conversation, and other future functionality.

## Technology and architecture

- **Runtime:** Node.js, Express.js, and TypeScript.
- **Architecture:** A feature-based modular monolith in one repository. Add a separate background worker entry point when jobs are needed.
- **Database:** PostgreSQL (Neon) with Prisma. PostgreSQL is the canonical source of truth.
- **Queues and cache:** Redis and BullMQ for long-running jobs when required. Use PostgreSQL for ordinary company lookup.
- **Validation and testing:** Zod, Vitest, and Supertest.
- **Deployment:** Docker Compose and Render. Preserve the existing setup.
- **External data:** Use provider-specific adapters with verified endpoints and permissions. Candidate sources include TickerNG, Investo, official company reports, and NGX public materials. Verify commercial storage rights before relying on them.

## Proposed project structure

Use this structure as a target. Inspect the repository and reuse existing conventions before moving working code. Create files and directories as features need them.

```text
src/
├── app.ts                        # Express app, middleware, and route registration
├── server.ts                     # HTTP lifecycle and shutdown
├── worker.ts                     # Background worker entry point, when needed
├── config/
│   ├── env.ts                    # Validated environment variables
│   ├── database.ts               # Shared Prisma configuration and client
│   └── redis.ts                   # Redis and BullMQ connection configuration
├── modules/
│   ├── auth/                     # Authentication and authorization
│   ├── users/                    # Profiles and account data
│   ├── companies/                # Company catalogue, aliases, sectors, lookup
│   ├── sources/                  # Filings, document versions, evidence passages
│   ├── ingestion/                # Data acquisition and orchestration, when needed
│   ├── financials/               # Verified statements, metrics, and prices
│   ├── valuation/                # Deterministic financial calculations
│   ├── research/                 # Hypotheses and evidence-grounded judgments
│   ├── analysis/                 # Research job lifecycle and publication
│   ├── conversation/             # Context, questions, answers, and citations
│   ├── watchlist/                # User-followed companies
│   └── notifications/            # Alerts and delivery
├── jobs/
│   ├── queues/                   # BullMQ producers
│   ├── processors/               # Background job handlers
│   └── job.types.ts
├── integrations/
│   ├── market-data/              # Company and price provider adapters
│   ├── investo/                  # When an Investo adapter exists
│   ├── tickerng/                 # When a TickerNG adapter exists
│   ├── news/
│   └── intelligence/             # LLM and decision provider adapters, later
├── shared/
│   ├── middleware/
│   ├── errors/
│   ├── validators/
│   ├── logger/
│   ├── types/
│   └── utils/
└── routes/
    └── index.ts
prisma/
├── schema.prisma
└── migrations/
tests/
├── unit/
├── integration/
└── fixtures/
```

Example module layout. Add only the files the module needs.

```text
modules/companies/
├── company.routes.ts            # Route definitions
├── company.controller.ts        # HTTP input and output
├── company.service.ts           # Business rules and orchestration
├── company.repository.ts        # Prisma queries, when useful
├── company.schema.ts            # Zod contracts
├── company-matching.ts          # Name normalization and company matching
└── company-import.service.ts    # Normalization and persistence
```

Keep domain logic in its module. A dedicated repository file is optional when it would only repeat Prisma calls.

Keep Zod contracts and input parsing in the feature's `*.schema.ts` or the provider integration's schema. Validate at the route or provider boundary. Services receive parsed inputs and own business rules and orchestration.

Register paths, middleware, and controller handlers in routes. Controllers read validated requests, call services, and send HTTP responses.

## Module boundaries

| Module | Owns | Outside its responsibility |
| --- | --- | --- |
| `companies` | Company identity, ticker, sectors, aliases, and matching | Financial reports and valuations |
| `sources` | Source documents, versions, original URLs, passages, and provenance | Company identity resolution and AI assessments |
| `financials` (later) | Normalized, verified financial facts | Free-form AI explanations |
| `valuation` (later) | Versioned formulas, assumptions, and scenario calculations | Fetching source documents |
| `research` (later) | Structured hypotheses and contradictory evidence | Unverified arithmetic |
| `analysis` (later) | Analysis runs, deduplication, job states, and atomic publication | Long transactions across external APIs |
| `conversation` (later) | Contextual Q&A and cited explanations | Changing canonical financial data |

## Company Catalogue

1. Search PostgreSQL first. Try exact ticker, official name, and verified alias, then offer partial or fuzzy suggestions.
2. If no suitable local company exists, use a verified and permitted external company lookup provider.
3. Validate and normalize the response. Treat ambiguous matches as suggestions until resolved.
4. Upsert the verified company by `(exchange, ticker)`, reuse its stable ID, and associate a sector and safely generated or verified aliases.
5. Return the stored record. Serve subsequent searches from PostgreSQL when a suitable match exists.
6. Distinguish provider timeouts and rate limits from a genuine no-match. Coalesce simultaneous misses where practical.

Endpoints are `GET /stocks?query=...` and `GET /stocks/:ticker`. Retain any existing API prefix. Do not bulk-import every NGX company or introduce BullMQ for routine search.

## Source & Evidence

1. Start with an existing company or ticker.
2. Return locally known filing metadata first. Discover missing filings through a verified provider where permitted.
3. Store the original publisher URL, title, document type, reporting period, publication date, provider identifier, retrieval time, and revision or checksum where available.
4. Preserve each document version. Link evidence to the exact version and retain previously cited passages.
5. For one selected, permitted PDF, support independent extraction without Investo or TickerNG. Preserve page boundaries and record actual page references where available.
6. Record whether evidence came from `INDEPENDENT_PDF_EXTRACTION` or `PROVIDER_SUPPLIED_EVIDENCE`. Both require separate verification. Never fabricate passages, metrics, or page numbers.
7. Keep raw or bulk passages internal or protected. Public responses should expose document metadata. Future research outputs may include brief selected citations with original document links.

Endpoints are `GET /stocks/:ticker/documents` and `GET /documents/:id`. Review access and permissions before exposing `GET /documents/:id/passages` publicly.

**Permissions:** Check documented permissions for metadata, original links, transient processing, retained excerpts, and public display separately. Permission to view a PDF does not establish permission to store or redistribute its contents. If permissions are unclear, use clearly labeled test fixtures for the affected operation. Never invent permission references.

## Database and correctness

- Keep company IDs stable with Prisma `upsert()` and a unique `(exchange, ticker)` constraint.
- Allow the same alias on different companies. Resolve ambiguity at lookup time.
- Preserve source versions, reporting periods, currencies and units where relevant, timestamps, and provenance.
- Complete external HTTP calls outside database transactions.
- Enforce authorization for user-owned records and internal evidence access.
- Treat external PDF text and provider responses as untrusted.
- Implement future financial calculations as deterministic TypeScript functions.
- Claim API or permanent storage rights only after checking the relevant documentation or agreement.

## Commenting and Documentation Standards

- **Draft the contract first.** For a new or changed interface, write its intended behavior beside the declaration before implementing it. If callers need a long list of exceptions or internal steps to use it correctly, revisit the interface while it is still easy to change.
- **Document what callers need.** Use doc comments at module entry points and exported functions to describe their purpose, input constraints, return semantics, side effects, and failure behavior where relevant. A company lookup caller should be able to tell a genuine no-match from a provider timeout without reading the service body.
- **Make comments add information.** Keep the short function comments required by the coding style. Write for a first-time reader and use the comment to capture a meaningful guarantee, assumption, or reason that the name and types leave implicit. For fields and values, spell out details such as units, sentinel values, or whether a page number is a one-based PDF position or a printed page label. [Coding style](CODING_STYLE.md#simplicity-and-encapsulation)
- **Explain implementation decisions where they matter.** At meaningful steps in a workflow, explain the intent, ordering constraint, or invariant the step protects. For example, evidence must reference a specific document version so a corrected filing cannot change what an existing citation points to. Let the code show the mechanics.
- **Keep shared rules discoverable.** Describe a rule that spans modules once, at its owning schema, type, interface, or design note. Point to that explanation from dependent code a maintainer would need to review when the rule changes.
- **Update documentation with behavior.** In the same change, check that affected contracts and comments agree with the code, and revise or remove stale explanations.

Adapted from Chapters 12, 13, and 15 of John Ousterhout’s [*A Philosophy of Software Design*](https://web.stanford.edu/~ouster/cgi-bin/book.php).

## Implementation and recovery

1. Inspect the repository, scripts, Prisma version, schema, migrations, entry points, tests, and deployment files.
2. Check Git history and the configured Neon database before creating migrations. Recover existing work where possible. Never reset a database by default.
3. Implement in small slices. Complete company search, external fallback and upsert, and tests first. Then add filing discovery, evidence extraction for one report, versioning, and tests.
4. Preserve existing routes, response contracts, environment variables, Docker and Render configuration, and working paths.
5. Defer future modules. Avoid microservices, CQRS, heavy abstractions, and speculative optimization.
6. Run relevant type checks, lint, build, unit and integration tests, Prisma migration checks, and Docker config validation. Report the commands run, their results, and blockers.
7. Handoff with changed files, schema changes, working flows, tested endpoints, provider limits and permissions, and the next concrete step.

## Completion criteria

- Company lookup is database-first and has a functioning approved fallback or an explicit live-provider blocker.
- One permitted report is discoverable with versioned evidence linked to the correct source and page references.

These criteria describe the target state. Implementation and production licensing require separate verification.

## Roadmap

1. Company Catalogue and aliases.
2. Source document discovery, traceable evidence, and document versions.
3. Verified financial facts and normalization.
4. Deterministic industry-appropriate valuation and scenarios.
5. Jev research intelligence with structured, cited findings.
6. BullMQ analysis orchestration, deduplication, concurrency limits, and recoverability.
7. Evidence-grounded conversations, learning mode, and watchlists.
8. Challenge Mode and evaluation after the core workflows are reliable.
