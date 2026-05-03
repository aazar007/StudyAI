# StudyAI — AI-Powered Study Assistant

StudyAI lets you upload your study materials and instantly get a personal AI tutor that answers questions, explains concepts, generates quizzes, and solves problems — all grounded in *your own files*, not the internet.

**Live:** https://study-ai-ruddy-psi.vercel.app

---

## What it does

| Page | What happens |
|------|-------------|
| `/train` | Upload a file → extract text → split into chunks → generate embeddings → save to database |
| `/chat` | Ask a question → find the most relevant chunks → feed them to the AI → stream the answer back |

### Chat modes

| Mode | Behaviour |
|------|-----------|
| **General Q&A** | Answers questions directly from your material |
| **Summarize** | Structured summary with `##` headings and bullet points |
| **Explain Simply** | Plain-language explanation with analogies, no jargon |
| **Solve Problems** | Step-by-step solution showing every formula and calculation |
| **Quiz Me** | 5–8 mixed questions (MCQ, true/false, short answer) with answers at the end |
| **Step-by-Step** | Numbered walkthrough with practical tips per step |

The AI automatically replies in **Arabic or English** — whichever language you write in.

---

## The AI: Google Gemini

All intelligence in this app comes from **Google Gemini**, accessed through the official `@google/generative-ai` Node.js SDK.

### Models

| Task | Model | Role |
|------|-------|------|
| Tutoring & chat | `gemini-2.5-flash` | Reads the retrieved context + chat history and generates the answer |
| Semantic embeddings | `gemini-embedding-001` | Converts text into 3072-dimensional vectors for similarity search |
| Image OCR | `gemini-2.5-flash` (vision) | Reads uploaded images and transcribes all visible text, equations, and labels |

### How the AI is used in each stage

**Training — turning files into searchable knowledge**

1. The uploaded file is parsed into raw text (page by page or slide by slide).
2. The text is split into overlapping ~1 400-character chunks.
3. Every chunk is sent to `gemini-embedding-001`, which returns a 3 072-dimensional vector that encodes the *meaning* of that chunk.
4. The chunks and their vectors are stored in Turso (a distributed SQLite database).

For image files, `gemini-2.5-flash`'s vision capability is used first to transcribe all visible content into text, and then that text goes through the same chunking and embedding pipeline.

**Chatting — Retrieval-Augmented Generation (RAG)**

When you send a message:

1. Your question is converted to a vector by `gemini-embedding-001`.
2. Every stored chunk for that subject is compared against your question's vector using **cosine similarity**.
3. The top 5 most relevant chunks are selected and injected into the system prompt as context.
4. `gemini-2.5-flash` reads the context, the conversation history (last 8 turns), and your message, then streams back an answer.
5. The source file and page number for each retrieved chunk are shown below the answer.

This RAG design means the AI never makes things up from general knowledge — it always answers from the text in your uploaded files.

---

## Architecture

```
TRAINING PIPELINE
─────────────────
File upload
    │
    ├── PDF  ──────── pdf-parse  ──────────┐
    ├── DOCX ──────── mammoth ─────────────┤
    ├── PPTX ──────── jszip + XML ─────────┤──▶ Raw text (per page / slide)
    ├── TXT  ──────── native ──────────────┤
    └── Image ─────── Gemini vision OCR ───┘
                                           │
                            chunker.ts ◀──┘
                      ~1 400-char chunks, 200-char overlap
                                           │
                         embeddings.ts ◀──┘
                      gemini-embedding-001, batched in 100s
                                           │
                          storage.ts ◀────┘
                      Turso (prod) / local JSON (dev)


CHAT PIPELINE
─────────────
User message
    │
    ├── embeddings.ts ── embed the question (gemini-embedding-001)
    │
    ├── vectorStore.ts ─ cosine similarity search → top 5 chunks
    │
    ├── chat/route.ts ── build system prompt + inject context + history
    │
    └── gemini-2.5-flash ── streaming response via SSE → browser
```

---

## Tech stack

| Concern | Technology |
|---------|-----------|
| Framework | Next.js 16 (App Router) |
| Language | TypeScript |
| Styling | Tailwind CSS |
| AI | `@google/generative-ai` (Google Gemini) |
| Database | Turso (libSQL / SQLite at the edge) |
| PDF parsing | `pdf-parse` |
| DOCX parsing | `mammoth` |
| PPTX parsing | `jszip` |
| Markdown rendering | `react-markdown` + `remark-gfm` |
| Streaming | Server-Sent Events via `TransformStream` |
| Deployment | Vercel |

---

## Storage strategy

The `lib/storage.ts` layer auto-detects which backend to use, in priority order:

1. **Turso** — if `TURSO_DATABASE_URL` and `TURSO_AUTH_TOKEN` are set → stores everything in a cloud SQLite table (`studyai_store`). Recommended for production.
2. **Upstash Redis / KV** — if `KV_REST_API_URL` and `KV_REST_API_TOKEN` are set → uses the Upstash REST API as a fallback.
3. **Local filesystem** — no cloud vars → writes JSON files under `data/`. Works out of the box for local development.

All subjects, file records, and vector embeddings (serialised as JSON arrays) flow through this single abstraction.

---

## Local development

```bash
# 1. Clone and install
git clone <repo-url>
cd study-ai
npm install

# 2. Environment
cat > .env.local <<EOF
GEMINI_API_KEY=your_key_here
GEMINI_MODEL=gemini-2.5-flash
GEMINI_EMBEDDING_MODEL=gemini-embedding-001
EOF

# 3. Start
npm run dev
# Open http://localhost:3000
```

---

## Deploy to Vercel (with Turso)

```bash
# Install CLI
npm i -g vercel

# Create a Turso database
brew install tursodatabase/tap/turso   # or: curl -sSfL https://get.tur.so/install.sh | bash
turso auth login
turso db create study-ai
turso db show study-ai --url            # → TURSO_DATABASE_URL
turso db tokens create study-ai         # → TURSO_AUTH_TOKEN

# Link and add env vars
vercel link
vercel env add GEMINI_API_KEY           # production
vercel env add GEMINI_MODEL             # gemini-2.5-flash
vercel env add GEMINI_EMBEDDING_MODEL   # gemini-embedding-001
vercel env add TURSO_DATABASE_URL
vercel env add TURSO_AUTH_TOKEN

# Deploy
vercel --prod
```

---

## Environment variables

| Variable | Required | Default | Description |
|----------|----------|---------|-------------|
| `GEMINI_API_KEY` | ✅ | — | Google AI Studio API key |
| `GEMINI_MODEL` | — | `gemini-2.5-flash` | Model for chat and image OCR |
| `GEMINI_EMBEDDING_MODEL` | — | `gemini-embedding-001` | Model for embeddings |
| `TURSO_DATABASE_URL` | ✅ on Vercel | — | `libsql://...` connection URL |
| `TURSO_AUTH_TOKEN` | ✅ on Vercel | — | Turso JWT auth token |
| `KV_REST_API_URL` | — | — | Upstash Redis REST URL (alternative) |
| `KV_REST_API_TOKEN` | — | — | Upstash Redis token (alternative) |
| `STUDYAI_STORAGE_PREFIX` | — | `study-ai` | Namespace prefix for all storage keys |

---

## Supported file types

| Extension | Parser | Notes |
|-----------|--------|-------|
| `.pdf` | `pdf-parse` | Text-based PDFs; text distributed across pages |
| `.docx` | `mammoth` | Microsoft Word — full document text |
| `.pptx` | `jszip` + XML | PowerPoint — text extracted per slide |
| `.txt` | native | UTF-8 plain text |
| `.jpg` `.jpeg` `.png` `.webp` | Gemini vision | AI-powered OCR — works on handwritten notes and diagrams |
