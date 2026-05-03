# LumenTale

LumenTale is a local-first personal AI character chat platform. It starts as a clean multi-page workspace for chats, characters, worldbooks, assets, presets, and settings.

## Run Locally

```bash
npm install
npm run dev
```

The frontend runs at `http://localhost:5173` and the backend runs at `http://localhost:8787`.

To stop the background dev services started by Codex:

```bash
kill $(cat .lumentale-api.pid) $(cat .lumentale-web.pid)
```

## First MVP Scope

- Multi-page React workspace
- Local Express API
- JSON-backed local data store
- Character and worldbook management screens
- OpenAI-compatible provider preset structure
- Basic chat flow with local fallback replies

## Project Layout

```text
backend/
  src/
    server.js
    store.js
    importers.js
  data/
frontend/
  src/
    components/
    pages/
    lib/
```
