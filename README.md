# AI Invoice Intelligence & Automation Platform

Tenant-scoped invoice operations MVP based on the approved project plan. It includes a Fluent UI React SPA, FastAPI REST API, SQLAlchemy/Alembic schema, local worker, private document storage adapter, Azure Blob Storage and Service Bus adapters, and local Docker services.

The application is a **decision-support system**: deterministic rules own validation and workflow transitions; only authorized human users can approve or reject. The app does not initiate payments. GSTIN checks validate format only, not tax compliance.

## Run locally with Docker

Prerequisites:

- Docker Desktop running with the Linux containers engine
- Docker Compose v2 (`docker compose`)

From the repository root in PowerShell:

```powershell
docker compose up --build -d
```

- Check container status: `docker compose ps`
- Follow service logs: `docker compose logs -f`
- Stop the stack: `docker compose down`
- Stop the stack and delete database/blob volumes: `docker compose down -v`

- Web: http://localhost:4173
- API docs: http://localhost:8000/docs
- Health: http://localhost:8000/health
- Local demo account: `ap@demo.local` / `local-dev-only`

The demo credentials, JWT secret, and PostgreSQL password are for local development only. Replace them and use managed identity/Key Vault before any shared or deployed use. The compose stack uses PostgreSQL, the private local filesystem document adapter, and a local durable file-spool queue. Azure Blob Storage and Azure Service Bus adapters are enabled separately with environment configuration.

## Run services without Docker

Python 3.11+ and Node 20+ are required. Copy `.env.example` to `.env` and update it for local development. From the repository root:

```powershell
python -m venv services/api/.venv
services/api/.venv/Scripts/python -m pip install -e services/api
services/api/.venv/Scripts/alembic -c services/api/alembic.ini upgrade head
services/api/.venv/Scripts/uvicorn app.main:app --app-dir services/api --reload --port 8000
```

Start the background processor in a second terminal:

```powershell
services/api/.venv/Scripts/python -m app.worker
```

Run the SPA in another terminal:

```powershell
npm --prefix services/web install
npm --prefix services/web run dev
```

For non-Windows shells, activate the venv and use `alembic -c services/api/alembic.ini`, `uvicorn app.main:app --app-dir services/api`, and `python -m app.worker`.

## Workflow

1. Sign in; upload accepts PDF/JPEG/PNG with extension, MIME and signature checks, a 15 MiB default size cap, SHA-256 digest and an idempotency key.
2. The upload is stored under a tenant-scoped immutable key and queued. A worker runs PDF text extraction or optional local Tesseract OCR, conservative labelled-field extraction, Decimal arithmetic checks, GSTIN format checks, PO/supplier/value checks, duplicate evidence and explainable risk flags.
3. Missing/ambiguous values remain blank and enter review. No external LLM provider is configured by default. Scanned PDFs without a text layer and image files without Tesseract are explicitly marked for human review.
4. Human review/correction is reasoned and audited. Approvers can approve or reject only after review policy checks. A suspected duplicate is never silently deleted or rejected.
5. Approved invoices move through `READY_FOR_PAYMENT` to `PAID` as audited bookkeeping steps: finance releases the invoice for payment, then records an externally executed payment reference. This app never initiates a transfer or releases funds.

## API

All business endpoints are under `/api/v1` and require a bearer token except login. Authentication uses organization membership claims and role checks. Every tenant data query is scoped to the signed-in organization.

Implemented endpoints: `/auth/login`, `/auth/me`, `/invoices/upload`, `/invoices`, `/invoices/{id}`, `/invoices/{id}/document`, `/invoices/{id}/process`, `/invoices/{id}/validation`, `/invoices/{id}/duplicates`, `/invoices/{id}/review`, `/invoices/{id}/approve`, `/invoices/{id}/reject`, `/invoices/{id}/ready-for-payment`, `/invoices/{id}/record-payment`, `/suppliers`, `/purchase-orders`, `/analytics/overview`, and `/audit-events`.

Use the `Idempotency-Key` request header for uploads. Upload returns HTTP 202. Document preview URLs are API routes requiring a valid tenant-scoped bearer token; local filesystem paths are never returned.

## Storage, queue and cloud configuration

`BLOB_MODE=local` stores private files below `BLOB_LOCAL_PATH`. `BLOB_MODE=azure` uses the private `invoice-documents` Azure Blob container via `AZURE_STORAGE_CONNECTION_STRING`. `QUEUE_MODE=local` uses an idempotent file spool under `./data/queue`; `QUEUE_MODE=azure` uses Azure Service Bus via `AZURE_SERVICE_BUS_CONNECTION_STRING` and `SERVICE_BUS_QUEUE`. For production, provision the queue with lock duration, max delivery count, dead-letter alerting, and use managed identity rather than connection strings where possible.

The Azure adapters are intentionally opt-in. Before production, configure private networking, managed identity, Key Vault, Entra ID, malware scanning/quarantine, Azure Monitor/Application Insights, backups/retention, distributed rate limiting, and tenant-specific external AI consent. The in-memory API rate limit is a local guard, not a distributed production control.

## Validation and tests

```powershell
python -m pip install -e "services/api[test]"
python -m pytest services/api/tests
npm --prefix services/web install
npm --prefix services/web run test
npm --prefix services/web run build
```

Tests cover Decimal arithmetic, validation, tenant-scoped worker lookup, authentication and protected endpoints. The development OCR extractor is conservative; it is not an accuracy-certified production OCR/LLM pipeline. No seed invoice data is included.
