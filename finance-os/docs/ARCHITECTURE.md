# Architecture

```
Chrome + APEX CONNECT ──native messaging──> apex-connect ──┐
                                                           ▼
Desktop window (Tauri) ── http://127.0.0.1 ──> FastAPI backend ──> SQLite or local PostgreSQL (encrypted events)
                                                  │   │   │   └──> Documents (encrypted files, SHA-256 names)
                                                  │   │   └──────> Tesseract; Ollama if installed
                                                  │   └──────────> Backups
                                                  └──────────────> Calculation engine (JavaScript in V8, in-process)
```

| Folder | Holds |
|---|---|
| `engine/` | All accounting, GST, tax, audit and law rules. No input or output, no network. |
| `backend/apex/` | Login, encryption, storage, documents, OCR, backup, network guard, API. |
| `frontend/` | React and TypeScript screens. They show what the engine returns. |
| `extension/` | APEX CONNECT, Manifest V3. |
| `desktop/`, `packaging/` | Tauri window, PyInstaller recipe, installer. |

**Why the engine is JavaScript inside a Python backend.** One engine means one answer: the same code gives the figures on screen, in exports and in tests. Python calls it in-process, so there is no second service.

**Events, not edits.** Every change is an event with user, time and a hash of the event before it. Books are rebuilt by replaying events. The engine checks a command, the backend writes it in one database transaction, and if that write fails the change is undone in memory. Database triggers refuse updates and deletes on events.

**Money** is held in whole paise. GST registers are in rupees with two decimals, as on the portal.

**Law by date.** Each rule in `engine/law.js` has a start date, an end date, a source and a status. The rule used is the one in force on the transaction date. Proposed changes are shown but never applied.

**Six checks on a drafted entry:** reading, classification, tax, reconciliation, second check, human approval. The backend repeats them on every submission, so a client cannot hide a warning.

**Volume.** 1,00,000 journal vouchers import and re-verify in about 5 seconds. 24,000 GST invoices are matched to GSTR-2B, audited and shown in about 3 seconds after each change. Both were measured on a 4-core machine. The first case used about 0.9 GB of memory.
