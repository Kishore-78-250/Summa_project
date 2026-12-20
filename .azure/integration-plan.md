# Integration hand-off

## Backend
- Project: `services/api`
- API: FastAPI; local command: `python -m uvicorn app.main:app --app-dir services/api --reload --port 8000`
- Worker: `python -m app.worker` (same Python environment; shared `data/queue` and database)
- Migration: `alembic -c services/api/alembic.ini upgrade head` (from workspace root)
- Build/check: `python -m compileall services/api/app services/api/migrations`
- Health: `GET http://localhost:8000/health`
- Local database: SQLite; container profile uses PostgreSQL 16 (`DATABASE_URL`)
- Document adapter: local filesystem or Azure Blob (`BLOB_MODE`, `AZURE_STORAGE_CONNECTION_STRING`)
- Queue adapter: local durable file spool or Azure Service Bus (`QUEUE_MODE`, `AZURE_SERVICE_BUS_CONNECTION_STRING`, `SERVICE_BUS_QUEUE`)
- Local auth demo: `ap@demo.local` / `local-dev-only`; production must use Entra ID and strong secrets.

## Frontend
- Project: `services/web`
- Build: `npm --prefix services/web run build`
- Dev: `npm --prefix services/web run dev`
- API client seam: `src/api/client.ts`; configure `VITE_API_URL` (defaults to `http://localhost:8000`)
- Existing client calls use `/api/v1` live endpoints. No mock client, mock datasets, preview-state switcher, or duplicate API types are present.
- Preview compatibility: Vite host/allowed-hosts enabled, non-strict port, iframe-safe `index.html`; let the preview view own its dev server.

## API route inventory
- `GET /health`
- `POST /api/v1/auth/login`; `GET /api/v1/auth/me`
- `POST /api/v1/invoices/upload`; `GET /api/v1/invoices`; `GET /api/v1/invoices/{invoice_id}`; `PATCH /api/v1/invoices/{invoice_id}`
- `POST /api/v1/invoices/{invoice_id}/process`; `GET /api/v1/invoices/{invoice_id}/validation`; `GET /api/v1/invoices/{invoice_id}/duplicates`
- `GET /api/v1/invoices/{invoice_id}/document`
- `POST /api/v1/invoices/{invoice_id}/review`; `POST /api/v1/invoices/{invoice_id}/approve`; `POST /api/v1/invoices/{invoice_id}/reject`
- `GET /api/v1/suppliers`; `POST /api/v1/suppliers`; `GET /api/v1/purchase-orders`
- `GET /api/v1/analytics/overview`; `GET /api/v1/audit-events`

## Data and services
- Schema: SQLAlchemy models under `services/api/app/models.py`; Alembic at `services/api/migrations/`; initial schema migration is `0001_initial.py`.
- Migration contains schema only—no seed statements. Local-only bootstrap creates a demo organization/account and suppliers; no invoices are seeded.
- Database environment: `DATABASE_URL`; PostgreSQL driver `psycopg`; local fallback SQLite.
- Shared types: no shared package yet; frontend currently owns API response types in `services/web/src/api/client.ts`.
- Essential: React SPA, FastAPI, PostgreSQL, Blob Storage, Service Bus, processing worker, organization identity/RBAC, audit.
- Enhancements: Azure Monitor/Application Insights, malware scanning, email notifications, Redis cache, external LLM provider, and experimental ML/payment prediction. None are configured by default.
- Database policy: create/adjust migrations as necessary; **do not add seed data**. Preserve human approval, tenant scoping, decimal arithmetic, and no payment initiation.
