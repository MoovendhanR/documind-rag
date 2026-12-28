# DocuMind

**Ask your team's documents a question. Get an answer with sources you can check.**

DocuMind is a multi-tenant RAG (retrieval-augmented generation) app. Teams upload PDFs and Markdown,
ask questions in plain English, and get streamed answers where every claim points to the page it came from.
Answers the system isn't sure about go to a human review queue instead of being trusted blindly.

![CI](https://github.com/MoovendhanR/documind-rag/actions/workflows/ci.yml/badge.svg)

## Live demo

**Deployed application:** [https://documind-bruy.onrender.com](https://documind-bruy.onrender.com)

[![DocuMind live application](docs/images/live-demo.png)](https://documind-bruy.onrender.com)

The free Render service may sleep during inactivity, so the first request can take 30-60 seconds.

## Features

- **Cited, streamed answers.** Tokens stream over Server-Sent Events. Every `[1]` in the answer links to the exact chunk and page.
- **Copy answers.** Copy a completed answer to the clipboard with one click, including clear success and failure feedback.
- **Start fresh.** Clear the current chat and stop any answer in progress with a confirmation prompt.
- **Hybrid search.** Vector similarity (pgvector, HNSW index) and Postgres full-text search, merged with Reciprocal Rank Fusion. Keyword search catches exact terms (IDs, product names) that embeddings miss.
- **Says "I don't know".** The model may only use the retrieved sources. With no relevant source it replies "I couldn't find this in your documents." instead of guessing.
- **Human in the loop.** Each answer gets a confidence score from source similarity and citations. Low-confidence or uncited answers go to a review queue where admins approve or reject them.
- **Multi-tenant by design.** Every workspace's data is isolated by Postgres **Row-Level Security**, not only by `WHERE` clauses. A test proves that a query with *no* tenant filter still sees nothing from another workspace.
- **Roles.** Owner, admin, member, viewer. Permissions are defined once in a shared package and enforced by both the API and the UI.
- **Secure sessions.** Short-lived JWT access tokens kept in memory. Rotating httpOnly refresh cookies with **reuse detection**: replaying an old refresh token revokes the whole session. Optional Google sign-in (OpenID Connect).
- **Privacy.** Emails, phone numbers, PAN, Aadhaar and card numbers are masked before text is embedded or sent to the model.
- **Append-only audit log.** Sign-ins, uploads, questions and reviews are recorded. A database trigger blocks edits and deletes.
- **Background ingestion.** Uploads return at once (202). A BullMQ worker parses, chunks and embeds them, with retries and backoff.
- **Swappable models.** Azure OpenAI, Google Gemini, local Ollama, or an offline model for development and tests.
- **Observability.** Structured JSON logs with request IDs (pino) and Prometheus metrics at `/metrics`.

## Architecture

```mermaid
flowchart LR
  U[Browser<br/>React + Vite] -- REST / SSE --> A[API<br/>Express 5]
  A -- enqueue --> Q[(Redis<br/>BullMQ)]
  Q --> W[Worker<br/>parse · chunk · embed]
  A <--> P[(Postgres<br/>pgvector + RLS)]
  W --> P
  A -- embed + chat --> L[LLM<br/>Azure OpenAI / Gemini / Ollama]
  W -- embed --> L
```

**How a question is answered**

1. The question is redacted and embedded.
2. Hybrid search finds the top chunks inside the user's workspace (RLS enforced).
3. The chunks go to the model as numbered sources, with instructions to cite and to treat sources as data, not instructions (prompt-injection guard).
4. Tokens stream to the browser. The answer is scored, saved, audited, and queued for review if confidence is low.

## Tech stack

| Layer | Technologies | Purpose |
|---|---|---|
| Frontend | React 19, TypeScript, Vite, Tailwind CSS v4, TanStack Query/Table, React Router | Responsive workspace UI, document management, streaming chat, roles, and review workflows |
| API | Node.js 22, Express 5, TypeScript, Zod, JWT, Multer, Helmet, express-rate-limit | Typed REST/SSE API, validation, authentication, authorization, uploads, and security middleware |
| Data | PostgreSQL 17, pgvector, HNSW, full-text search, Row-Level Security | Persistent tenant data, vector similarity, keyword search, and database-level tenant isolation |
| Background jobs | BullMQ and Redis | Retryable asynchronous document ingestion and embedding |
| AI | Azure OpenAI, Google Gemini, Ollama, or offline provider | Chat answers and 768-dimensional document embeddings |
| Shared code | npm workspaces and `@documind/shared` | Shared roles, permissions, request schemas, and TypeScript types |
| Testing | Vitest, Supertest, PGlite with pgvector | Fast end-to-end and unit tests against real PostgreSQL behavior |
| DevOps | Docker, Docker Compose, GitHub Actions, Render, Neon | Containerized builds, CI, hosted database, and production deployment |

## Run it locally

**No database or API key needed.** Without settings, the API uses an embedded Postgres with pgvector (PGlite), processes uploads in-process, and uses an offline model.

```bash
npm install
npm run dev:api      # http://localhost:4000
npm run dev:web      # http://localhost:5173 (in a second terminal)
```

Create an account, upload `samples/acme-support-policy.md`, then ask "How long do refunds take?".

For real answers, get a free key from [Google AI Studio](https://aistudio.google.com/apikey) and put this in `apps/api/.env`:

```bash
LLM_PROVIDER=gemini
GEMINI_API_KEY=your-key
```

For Azure OpenAI, set `LLM_PROVIDER=azure-openai` and configure `AZURE_OPENAI_API_KEY`,
`AZURE_OPENAI_ENDPOINT`, `AZURE_OPENAI_DEPLOYMENT_NAME`, and
`AZURE_OPENAI_EMBEDDING_DEPLOYMENT_NAME` in `apps/api/.env`. The embedding deployment must
support 768-dimensional output (for example, `text-embedding-3-small`); the chat deployment
alone is not sufficient for document search.

Local API settings are in `apps/api/.env`. This file is git-ignored; do not commit secrets.

For the end-user workflow, see the [DocuMind User Manual](docs/USER_MANUAL.md) or
[download the PDF](docs/USER_MANUAL.pdf).

### Full stack with Docker

```bash
docker compose up --build    # http://localhost:8080
```

This runs Postgres + pgvector, Redis, the API, a separate ingestion worker and the web app behind nginx.

## Tests

```bash
npm test
```

The API tests run the real app against real Postgres + pgvector in memory. They cover: upload → indexing → streamed cited answer, tenant isolation through RLS, role checks, refresh-token reuse detection, the append-only audit log, PII masking, failed uploads, and the review flow.

## Project structure

```
packages/shared   Roles, permissions, request schemas and types shared by API and web
apps/api          Express API and ingestion worker
  src/auth        Tokens, sessions, Google sign-in, permission middleware
  src/db          Postgres / PGlite client, migrations, RLS
  src/ingest      Parsing, queue, indexing pipeline
  src/rag         Chunking, hybrid retrieval, prompts, confidence scoring
  src/llm         Azure OpenAI, Gemini, Ollama and offline providers
  src/routes      Documents, chat (SSE), answers, members, audit
apps/web          React app
```

## Deploying for free

- **Live deployment:** [https://documind-bruy.onrender.com](https://documind-bruy.onrender.com)
- **Database:** Neon PostgreSQL with pgvector. Set `DATABASE_URL`.
- **Redis:** Upstash. Set `REDIS_URL`, and run the worker (`node dist/worker.js`) as a second service.
- **API and web:** Render using the root `Dockerfile`, which serves both the API and built React app.
- **Alternative web hosting:** Vercel or Netlify, with `/api` and `/auth` rewritten to the API so cookies stay same-site.

## License

MIT
