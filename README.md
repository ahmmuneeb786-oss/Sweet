# Sweet

A private messaging app with a sweet look. The goal: **the server and any third party can never read user data.** Everything sensitive is encrypted on the phone, and nothing is sent to outside companies.

- **Apps from one codebase:** website/PWA, Android app (Capacitor), desktop app (Tauri, minimal). No iPhone app yet.
- **Stack:** React 18 + TypeScript + Vite + Tailwind, Supabase backend (Postgres, Auth, Realtime, Storage, Edge Functions), Dexie for offline storage, libsodium + post-quantum crypto.
- **Accounts:** "Sweet ID" (username + password + phone fingerprint chip). No email.
- **Status (2026-12-13):** in active development. Encryption Phase 3 is built but not fully tested; Phase 4 (encrypted media, offline map) is partly done; Phases 5-8 not started. See [docs/encryption/PROGRESS.md](docs/encryption/PROGRESS.md).

## If you are an AI assistant helping with this project, read this first

1. Read **[PROJECT_RULES.md](PROJECT_RULES.md)**. It lists what must never be broken (privacy, the hand-made Sweet theme, performance levels, offline-first, frozen crypto formats, secrets) and how the owner wants you to work (plan first, wait for "go", verify, never decide for him).
2. Read **[BUILD_SUMMARY.md](BUILD_SUMMARY.md)** for the architecture and folder map.
3. Read **[FEATURES.md](FEATURES.md)** to see what exists, what is half-built and what does not exist.
4. Check **[docs/OPEN_PROBLEMS.md](docs/OPEN_PROBLEMS.md)** before touching an area, and the task folder that matches your task (below).
5. Never open or ask for secrets (signing keys, `.env`, service keys, passwords).
6. If anything here disagrees with the code, trust the code, then tell the owner so the docs can be fixed.

## Document map

**Project-level (describe the whole project, kept current):**

| File | What it answers |
|---|---|
| [README.md](README.md) | This page: what Sweet is and where to read next |
| [PROJECT_RULES.md](PROJECT_RULES.md) | Rules, danger zones, how to verify work |
| [BUILD_SUMMARY.md](BUILD_SUMMARY.md) | How it is built: stack, folders, boot, data flow, encryption, backend, platforms |
| [FEATURES.md](FEATURES.md) | Every feature, its status, and the files behind it |
| [SETUP_GUIDE.md](SETUP_GUIDE.md) | How to install, configure Supabase, run, test, build Android/desktop |

**Working docs (owner's latest tasks and history):**

| File | What it is |
|---|---|
| [docs/DEV_SETUP.md](docs/DEV_SETUP.md) | Owner's PC paths, Android build, release signing steps, Supabase and deploy steps, code-editing lessons |
| [docs/TESTING.md](docs/TESTING.md) | Manual test checklists per step, with results |
| [docs/SESSION_LOG.md](docs/SESSION_LOG.md) | What was done in each work session |
| [docs/OPEN_PROBLEMS.md](docs/OPEN_PROBLEMS.md) | Known unsolved bugs, pending tests, postponed items |

**Task folders (one piece of work each; plans, progress, decisions):**

| Folder | Task | Start with |
|---|---|---|
| [docs/encryption/](docs/encryption/) | End-to-end encryption + Sweet ID (Phases 0-8) | [PROGRESS.md](docs/encryption/PROGRESS.md); formats in [FORMATS.md](docs/encryption/FORMATS.md) (frozen) |
| [docs/app-download/](docs/app-download/) | Website "Get the Android app" + APK publishing | [PROGRESS.md](docs/app-download/PROGRESS.md) |
| [docs/signup/](docs/signup/) | How sign-up/login/activation works, and the web-activation task | [README.md](docs/signup/README.md) |

## Quick start
```bash
npm install
# create .env with VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY (see SETUP_GUIDE.md)
npm run dev
npm test
npm run typecheck
```
Details, Supabase setup and Android/desktop builds: [SETUP_GUIDE.md](SETUP_GUIDE.md).

## Where things are
```
src/         the app            supabase/   migrations + edge functions (sweet-id, send-sweet-push)
android/     Android shell      src-tauri/  desktop shell
scripts/     build tools        public/     icons, offline map data, face models
docs/        working docs       dist/       generated build output (do not edit)
```
