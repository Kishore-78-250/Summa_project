# AI Invoice Intelligence & Automation Platform

**Status**: Approved
**Created**: 2026-12-19
**Mode**: Azure

## 1. Executive Summary

Build an MVP that securely ingests PDF, JPG, and PNG invoices, extracts structured fields, validates totals and GSTIN format, matches suppliers and purchase orders, detects duplicate candidates, routes exceptions for human review, and records every consequential decision.

The system will be a multi-tenant SPA plus API. AI and OCR are decision-support features only: deterministic code owns calculations and state transitions, and no agent or model may approve an invoice or initiate a payment.

## 2. Architecture

```text
React/Vite SPA
  -> Azure Static Web Apps or Azure Container Apps
  -> FastAPI API on Azure Container Apps
  -> PostgreSQL Flexible Server
  -> Blob Storage for immutable invoice documents
  -> Azure Service Bus for processing jobs
  -> Python workers on Container Apps Jobs
       OCR + extraction + deterministic validation + duplicate detection
  -> Email provider, Application Insights, and Key Vault
```

MVP services:
- `frontend`: React + Vite + TypeScript SPA.
- `backend`: Python FastAPI REST API.
- `worker`: Python document-processing worker.
- `database`: PostgreSQL system of record.
- `storage`: private Blob Storage container for originals and derived page images.
- `queue`: Azure Service Bus processing and notification queues.
- `identity`: Microsoft Entra External ID or an approved organization identity provider for user sign-in and RBAC.
- `observability`: Azure Application Insights and Log Analytics.

Processing is asynchronous and idempotent. Upload creates an immutable document record and publishes a single processing message. Retries use the same document/version and never create duplicate invoice state or notifications.

## 3. Technology Stack

| Area | Technology |
|---|---|
| Frontend | React, Vite, TypeScript |
| Component library | Fluent UI v9 |
| API | Python, FastAPI, Pydantic |
| ORM/migrations | SQLAlchemy, Alembic |
| Database | Azure Database for PostgreSQL - Flexible Server |
| Document storage | Azure Blob Storage with private containers |
| Queue/workers | Azure Service Bus, Azure Container Apps Jobs |
| OCR | PaddleOCR or Tesseract |
| Structured extraction | Provider-independent JSON-only LLM integration |
| Validation/risk | Deterministic Python rules |
| ML | pandas, scikit-learn |
| Email | Approved transactional email provider via SMTP/API |
| Secrets | Azure Key Vault and managed identity |
| Deployment | Docker, Azure Container Apps, Azure Static Web Apps |
| Tests | pytest, Alembic/testcontainers, Vitest, React Testing Library, Playwright |

Use decimal strings or integer minor units in API schemas and fixed-precision `Decimal` values in backend code. Never use floating-point arithmetic for invoices.

## 4. Pages and Components

1. Login and workspace selection.
2. Overview dashboard with invoice volume, pending review, due soon, overdue, exceptions, and risk categories.
3. Invoice inbox with PDF/JPG/PNG upload, status filters, supplier/date/amount search, and pagination.
4. Invoice detail with secure document preview, extracted fields, field confidence, and correction history.
5. Review workspace comparing the document, extracted fields, PO, duplicate candidates, and validation evidence.
6. Approval queue with policy-checked approve/reject actions and mandatory reason fields.
7. Supplier directory and supplier profile with payment history.
8. Purchase-order search and detail with remaining PO value.
9. Analytics for trends, exceptions, supplier metrics, and—only after sufficient data—payment prediction.
10. Audit log with organization-scoped actor, action, entity, before/after values, and timestamp.
11. Settings for roles, thresholds, notifications, retention, and processing policy.

Shared components:
- App shell and navigation
- Tenant/workspace switcher
- File dropzone and upload progress
- Paginated/filterable data table
- Status and confidence badges
- Document preview with page navigation
- Structured field editor
- Evidence panel for duplicate, PO, and validation results
- Confirmation dialog and reason form
- Toast and notification center
- Empty, loading, permission-denied, and processing-failed states

Display three distinct concepts: `AI suggestion`, `rule validation`, and `human decision`.

## 5. API Contracts

Expose versioned REST endpoints under `/api/v1`. Implement consistent JSON error bodies, pagination metadata, organization scoping, request limits, rate limits, and idempotency keys for uploads and state-changing operations.

| Method | Endpoint | Purpose |
|---|---|---|
| POST | `/auth/login` | Authenticate and establish an authorized session |
| POST | `/invoices/upload` | Create a document and job with a retry-safe upload key |
| GET | `/invoices` | Search/filter invoice records |
| GET | `/invoices/{id}` | Retrieve invoice details |
| PATCH | `/invoices/{id}` | Apply corrected editable fields |
| POST | `/invoices/{id}/process` | Start or retry processing |
| GET | `/invoices/{id}/validation` | Retrieve deterministic validation evidence |
| GET | `/invoices/{id}/duplicates` | Retrieve duplicate candidates and similarity evidence |
| POST | `/invoices/{id}/review` | Record a human review decision |
| POST | `/invoices/{id}/approve` | Approve according to RBAC and policy |
| POST | `/invoices/{id}/reject` | Reject with reason and audit record |
| GET | `/suppliers` | Search suppliers |
| POST | `/suppliers` | Create a supplier |
| GET | `/purchase-orders` | Search purchase orders |
| GET | `/analytics/overview` | Return dashboard metrics |
| GET | `/audit-events` | Retrieve authorized audit events |

API rules:
- Never accept frontend-provided status or organization identifiers as a trusted state change.
- Use allowed-transition state machines in the backend.
- Return signed, short-lived document URLs rather than storage paths.
- Use Pydantic strict parsing for upload metadata and extraction JSON.
- Preserve original extraction values separately from human corrections.
- Use `202 Accepted` for asynchronous processing and expose document/job status.

## 6. Design System & UI

**Component Library**: Fluent UI v9

Use Fluent UI v9 primitives, theme tokens, icon set, layout, and accessible components for all screens.

Core patterns:
- Calm finance operations dashboard rather than a decorative AI landing page.
- Three-column review layout: document preview, extracted fields, and evidence.
- Dense but readable tables for invoice and audit records.
- Visible status, confidence, risk, and source labels.
- Confirmation dialogs for approval, rejection, correction submission, and settings changes.
- Responsive layouts for desktop-first finance workflows.
- Accessible keyboard navigation, labels, contrast, loading states, and focus indicators.

## 7. Azure Services

| Azure service | MVP role |
|---|---|
| Azure Container Apps | Host FastAPI API and static frontend if not using Static Web Apps |
| Azure Static Web Apps | Recommended hosting for the React/Vite SPA |
| Azure Database for PostgreSQL - Flexible Server | Relational system of record |
| Azure Blob Storage | Private original documents and derived page images |
| Azure Service Bus | Durable processing, notification, and retry queues |
| Azure Container Apps Jobs | Run OCR, extraction, validation, duplicate, and ML workers |
| Azure Key Vault | Store provider credentials and application secrets |
| Microsoft Entra ID / External ID | Organization sign-in and identity claims |
| Azure Application Insights | API, worker, job, and model telemetry |
| Azure Monitor / Log Analytics | Metrics, alerts, audit operational logs, and diagnostics |
| Azure Defender for Storage / approved malware service | Quarantine and malware-scan uploaded files where available |

Use private endpoints and managed identity where practical. Blob containers remain private, and document access requires an organization-authorized short-lived SAS or equivalent signed URL.

## 8. Data Model

Tenant-owned records must include `organization_id` and enforce isolation in every API query and worker lookup.

Core entities:
- `organizations`
- `users`
- `organization_memberships`
- `suppliers`
- `purchase_orders`
- `purchase_order_line_items`
- `invoices`
- `invoice_line_items`
- `invoice_documents`
- `invoice_extractions`
- `invoice_validation_results`
- `duplicate_candidates`
- `risk_assessments`
- `approval_tasks`
- `payments`
- `audit_events`
- `notification_events`

Required constraints and conventions:
- UUID primary keys.
- Fixed-precision decimals and explicit currency codes.
- Unique supplier policy per organization.
- Unique invoice identity is policy-aware, usually `(organization_id, supplier_id, normalized_invoice_number)`.
- UTC timestamps; locale rendering in the frontend.
- Immutable original document blobs and upload versions.
- Raw OCR, model output, model/provider/version, confidence, and correction provenance.
- Indexes for organization, supplier, invoice number, invoice date, due date, status, and audit entity.
- Restricted allowed transitions for invoice workflow states.
- Out-of-band state records for `UPLOADED`, `PROCESSING`, `NEEDS_REVIEW`, `PENDING_APPROVAL`, `APPROVED`, `READY_FOR_PAYMENT`, `PAID`, `REJECTED`, `DUPLICATE_SUSPECTED`, `PROCESSING_FAILED`, and `CANCELLED`.

## 9. Security

- Enforce organization and role checks on every read/write endpoint and background job.
- RBAC roles: Organization Admin, Finance Operator, Approver, Auditor/Read-only, and System Admin.
- Never permit an Approver or AI agent to initiate payment or bypass the approval policy.
- Store secrets in Key Vault or environment variables; never commit `.env` or credentials.
- Validate extension, MIME type, file signature, size, dimensions/page count, and malware signal.
- Hash uploads with SHA-256 and deduplicate or preserve versions according to policy.
- Encrypt in transit and at rest; keep blob containers private.
- Record immutable audit events for review, correction, approval, rejection, and configuration changes.
- Send only approved, necessary invoice text to external models; redact or disable external processing for organizations that disallow it.
- Treat OCR and document text as untrusted. Strictly validate model JSON and ignore instruction-like text inside documents.
- Add retention, deletion, export, backup, restore, and key-rotation policies.
- Add rate limits and abuse protections to upload and processing endpoints.

## 10. AI and Business Rules

OCR and structured extraction:
1. Preprocess and OCR PDF/page images.
2. Produce OCR text and page coordinates.
3. Ask the selected provider/model for strict Pydantic-compatible JSON.
4. Preserve unknown fields as `null`; never infer unsupported values.
5. Recompute subtotal, tax components, and total in backend code.
6. Record provider, model/version, prompt/version, confidence, raw output, and corrections.

Validation:
- Supplier exists and is active.
- Required fields are present.
- Arithmetic and currency rounding are valid.
- GSTIN passes format validation only; compliance requires an authorized current source or qualified review.
- PO supplier matches; quantities and prices are within configured tolerance; remaining PO value is not exceeded.
- Invoice and due dates follow configured policy.

Duplicate detection:
- SHA-256 exact file match.
- Supplier plus normalized invoice number.
- Supplier plus amount and date.
- Fuzzy invoice-number, supplier, amount, date, and PO comparison.
- Return candidate evidence and similarity scores; never automatically reject or delete a suspected duplicate.

Risk and ML:
- Start with explainable rule flags for unusual amount, unusual frequency, changed bank details, rounded amounts, and mismatches.
- Keep extraction confidence separate from business risk.
- Consider Phase 2 models only when sufficient representative and defensible data exists.
- Use time-based splits, baselines, precision/recall/F1, ROC-AUC/PR-AUC, calibration, and segment checks.
- Never use future payment fields or final outcomes as training features.
- An anomaly or risk flag is not proof of fraud.

## 11. Implementation Roadmap

Phase 0 — Discovery and data audit:
- Verify licenses and define the documented extraction schema.
- Generate and label a synthetic dataset.
- Define roles, status transitions, thresholds, and review policy.

Phase 1 — Foundation:
- Create repository and branch structure.
- Set up FastAPI, React/Vite, PostgreSQL, migrations, authentication, RBAC, and tenant isolation.
- Implement organizations, users, suppliers, POs, invoices, and invoice list/detail APIs.
- Add the first safely validated upload flow.

Phase 2 — Intake and extraction:
- Build private Blob upload and malware/signature validation.
- Add preprocessing, OCR, and strict Pydantic extraction.
- Build document preview and human correction UI.

Phase 3 — Business validation:
- Implement totals/tax validation, PO matching, and duplicate candidates.
- Add review queues, reason codes, approval policy, and audit events.

Phase 4 — ML intelligence:
- Build reproducible feature and evaluation pipelines.
- Establish baselines and train only with sufficient labeled/history data.
- Version datasets, features, prompts, and models.

Phase 5 — Automation and reporting:
- Add worker retries, dead-letter handling, notifications, reminders, dashboards, and grounded summaries.
- Expose read-only assistant tools with permission checks and write confirmations.

Phase 6 — Hardening:
- Run tenant-isolation, permission, migration, upload, processing, retry, and end-to-end tests.
- Add backups, restore tests, monitoring, alerting, rate limits, retention controls, and deployment automation.
- Pilot with explicitly authorized data.

## 12. Validation and Acceptance

Extraction validation:
- Evaluate normalized field exact match and field-level precision/recall/F1.
- Measure line-item extraction and human-correction rate.
- Report by scan quality, layout, file type, and provider/model version.

Duplicate validation:
- Evaluate exact and near-duplicate precision/recall on labeled pairs.
- Track false-positive cost and supplier-specific invoice-number behavior.

Validation and matching:
- Detect injected arithmetic, supplier, PO, amount, and missing-evidence cases.
- Never silently accept missing required evidence.
- Ensure every exception is explainable.

Payment prediction:
- Use a time-based holdout.
- Compare against a sensible baseline.
- Report PR-AUC, precision, recall, calibration, and segment performance.
- Do not deploy a model worse than baseline or with too little real history.

Product acceptance:
- [ ] A user can authenticate and access only their organization.
- [ ] PDF/JPG/PNG uploads are validated and stored securely.
- [ ] The original evidence remains immutable and retrievable.
- [ ] Extraction is schema-valid and editable.
- [ ] Unknown fields remain `null`.
- [ ] Arithmetic, supplier, PO, and GSTIN-format validations run deterministically.
- [ ] Duplicate candidates include evidence and similarity reasons.
- [ ] Exceptions enter review queues.
- [ ] Only authorized users approve/reject.
- [ ] Every important state change is audited.
- [ ] Notifications are retry-safe and non-duplicating.
- [ ] Dashboard values match database queries.
- [ ] Tests cover normal, invalid, duplicate, permission, retry, and failure scenarios.
