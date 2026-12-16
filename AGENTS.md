# Dashkit — Agent Instructions

Dashkit is a full-stack architecture cockpit combining a React Flow frontend (`frontend/`) and a Python FastAPI / ACP / MCP backend (`backend/`). Keep product assumptions minimal and avoid introducing speculative abstractions while the architecture is still evolving.

## Commands

### Frontend (`frontend/` via `npm`)

- `npm run dev` — start the Vite dev server (proxies `/api` and `/ws` to `http://127.0.0.1:8000`)
- `npm run lint` — run Oxlint (`frontend/.oxlintrc.json`)
- `npm run build` — run full TypeScript project build and Vite bundle (`tsc -b && vite build`)
- `npm run preview` — preview the production build
- `npx shadcn@latest add <component>` — add standard shadcn UI primitives

### Backend (`backend/` via `uv`)

- `uv run uvicorn dashkit.main:app --reload` — start the FastAPI dev server on port `8000`
- `uv run ruff check` — lint Python code (`backend/pyproject.toml`)
- `uv run pytest` — run backend tests (`pytest` + `pytest-asyncio`)

## Stack & Structure

### Frontend (`frontend/`)

- **Stack**:
  - React 19, TypeScript 6, Vite 8
  - Tailwind CSS v4 (`@tailwindcss/vite`)
  - `@xyflow/react` v12, `zustand`, `elkjs`
  - shadcn/ui (`base-nova` style on `@base-ui/react`), `lucide-react`, `react-resizable-panels`, `react-markdown` + `remark-gfm`, `shiki`
  - Oxlint (`frontend/.oxlintrc.json`)
- **Directory map (`frontend/src/`)**:
  - `App.tsx`, `main.tsx`, `index.css` — entry point, app shell, Tailwind v4 theme tokens and canvas animation rules
  - `components/ui/` — shadcn-managed Base UI primitives
  - `components/layout/` — workspace shell, activity bar, app bar menus, project header/selector, and resizable side/bottom panels (`workspace.tsx`, `activity-bar.tsx`, `side-panel.tsx`, `bottom-panel.tsx`, `project-header.tsx`, `appbar-menu.tsx`, `project-selector.tsx`, `hover-scroll-area.tsx`)
  - `components/canvas/` — React Flow canvas, controls, empty/transition overlays, base and custom nodes/edges (`canvas-flow.tsx`, `base-node.tsx`, `cockpit-node.tsx`, `cockpit-node-card-content.tsx`, `routed-edge.tsx`, `canvas-transition.tsx`, `canvas-controls.tsx`, `canvas-menu.tsx`, `canvas-empty.tsx`, `dashed-node-border.tsx`, `tags-row.tsx`)
  - `components/inspector/` — component explorer, inspector, editor, and spec view (`node-inspector.tsx`, `node-explorer.tsx`, `node-inspector-editor.tsx`, `node-spec-section.tsx`)
  - `components/connections/` — data-flow connections panel and chain rows (`connections-panel.tsx`, `connection-list-group.tsx`, `connection-chain-row.tsx`)
  - `components/changes/` — staged diff review panel and change rows (`review-diff-panel.tsx`, `staged-change-row.tsx`)
  - `components/chat/` — ACP chat turns, markdown rendering, plan/question/reconciliation cards, and slash-command menu (`agent-message-list.tsx`, `agent-turn-messages.tsx`, `markdown-content.tsx`, `plan-card.tsx`, `question-card.tsx`, `reconciliation-card.tsx`, `slash-command-menu.tsx`, `response-inspector-dialog.tsx`)
  - `components/agents/` — workspace agent and skill manager (`agents-panel.tsx`, `agents-editor.tsx`)
  - `components/theme/` — `ThemeProvider` and mode toggle
  - `store/` — Zustand store (`useCockpitStore.ts`, `actions/`, `ws-handler.ts`, `helpers.ts`)
  - `lib/` — API client (`api.ts`), graph and domain helpers (`diagrams.ts`, `connection-chains.ts`, `staging.ts`, `review-diff.ts`, `inspector.ts`, `prompt-preview.ts`, `slash-commands.ts`, `payload.ts`, `highlighter.tsx`), canvas builders/focus/transitions (`lib/canvas/`), radial/tree/ELK layout geometry (`lib/layout/`), utilities (`lib/utils.ts` `cn()`)
  - `constants/`, `hooks/`, `types/` — layout constants, canvas/selection/transition hooks, shared types

### Backend (`backend/`)

- **Stack**:
  - Python 3.13 (`uv`, `hatchling`), FastAPI, Uvicorn, `httpx`, `agent-client-protocol` (ACP), `mcp`, Ruff, `pytest` / `pytest-asyncio`
- **Directory map (`backend/`)**:
  - `src/dashkit/main.py` — FastAPI app factory (`create_app`, `app`) exposing REST, internal loopback, and WebSocket endpoints
  - `src/dashkit/models.py`, `store.py`, `agent_store.py`, `staging.py`, `ws_hub.py` — domain models, file-backed project and agent persistence (`backend/data/`), staged change diff/apply engine, WebSocket broadcast hub
  - `src/dashkit/acp_client.py`, `acp_manager.py`, `mcp_server.py`, `mock_acp_agent.py` — ACP session lifecycle, MCP graph tool server, and mock agent
  - `tests/` — `pytest` / `pytest-asyncio` unit and E2E suites (`test_store_and_staging.py`, `test_agents.py`, `test_acp_mcp_e2e.py`)

## Coding Conventions (New & Edited Code Only)

Apply these conventions strictly to new and modified code. **Do not** modify unrelated WIP files or silence pre-existing WIP warnings/errors unless explicitly asked.

- **shadcn / Base UI (not Radix)**:
  - `frontend/components.json` uses `base-nova` backed by `@base-ui/react`.
  - Never install or import `@radix-ui/*`, and do not assume Radix-only APIs such as `asChild` (Base UI uses `render`).
  - Treat `src/components/ui/*` as shadcn-managed primitives; avoid hand-editing them unless requested.
- **Tailwind CSS v4 & theming**:
  - Configuration is CSS-first in `frontend/src/index.css` (`@theme inline`, `@custom-variant dark`)—there is no `tailwind.config.*`.
  - Prefer semantic theme tokens (`bg-card`, `text-foreground`, `border-border`, `bg-muted`, etc.) over hardcoded colors or inline styles.
- **TypeScript 6 strictness**:
  - `frontend/tsconfig.app.json` enables `verbatimModuleSyntax`, `erasableSyntaxOnly`, `noUnusedLocals`, and `noUnusedParameters`.
  - Always use `import type` for type-only imports, avoid TS `enum`/`namespace`/parameter properties, and avoid `any` in new or edited code.
- **Imports & utilities**:
  - Prefer `@/` path aliases (`@/components/...`, `@/lib/...`, etc.) over deep relative paths (`../../`).
  - Import `cn` from `@/lib/utils` (`frontend/src/lib/utils.ts`) in custom components—leave existing imports inside `src/components/ui/*` as generated by shadcn.
  - Keep pure TypeScript helpers in `lib/` rather than `components/` so `store/`, `lib/`, `hooks/`, and `types/` never import from `@/components/`.
- **React Flow (`@xyflow/react` v12)**:
  - Build custom nodes on `BaseNode` (`@/components/canvas/base-node`) and wrap node components in `memo`.
  - Define `nodeTypes` and `edgeTypes` outside render (or memoized) to avoid remount loops.
- **Linting (Frontend)**:
  - Use Oxlint (`frontend/.oxlintrc.json`) and keep `react/only-export-components` clean on `.tsx` files; do not add ESLint or Prettier configs unless asked.
- **Backend (Python 3.13 / Ruff)**:
  - Manage dependencies with `uv` (`backend/pyproject.toml`) and keep Ruff clean (`target-version = "py313"`, `line-length = 100`, rules `E, F, I, UP, B, SIM`).
- **Comments & docstrings**:
  - Do not add comments or docstrings in frontend or backend source files.

## Verification

- **Frontend**: Run `npm run lint` and `npm run build` from `frontend/` after edits, ensuring **zero new lint warnings/errors or TypeScript errors in touched files** (pre-existing WIP warnings in untouched files do not require unsolicited cleanup). Visually verify UI or React Flow canvas changes in `npm run dev`.
- **Backend**: Run `uv run ruff check` and `uv run pytest` from `backend/` after edits.

## Autonomy & Boundaries

- **Ask first** before installing new npm or Python dependencies, or creating new top-level architectural layers/folders.
- **Allowed when clearly needed**: adding standard shadcn primitives via `npx shadcn@latest add <component>` from `frontend/`.

## Git Rules

- **Read-only git commands ONLY** (`git status`, `git diff`, `git log`, `git show`, `git blame`).
- Never run any git command that mutates repository or working-tree state (`add`, `commit`, `push`, `checkout`, `switch`, `restore`, `reset`, `stash`, `clean`, `merge`, `rebase`, etc.).

## Maintaining This File

- When a major stack or structural milestone lands (e.g., adding a test runner, new top-level services/packages, or changing tooling), suggest updating `AGENTS.md` (or splitting into scoped subdirectory `AGENTS.md` files).
