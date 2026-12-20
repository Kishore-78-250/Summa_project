# AI Invoice Intelligence & Automation Platform
## Project Blueprint and Implementation Specification

**Project type:** AI-powered accounts-payable automation SaaS  
**Primary users:** Finance teams, accounts-payable teams, accountants, and business owners  
**Initial target:** A working MVP that processes invoice documents, validates extracted data, detects exceptions, and supports human-approved payment workflows.

---

## 1. Executive summary

Build a platform that receives supplier invoices (PDFs, scans, images, and email attachments), extracts structured data, validates it against business records, detects duplicates and suspicious patterns, predicts payment delays where sufficient historical data exists, and routes exceptions to the right people.

The platform should reduce repetitive data entry and help finance teams prioritize work. It must **not** autonomously release money or approve a payment. High-impact decisions remain subject to configurable business rules and human approval.

### Business problem

Accounts-payable teams often process invoices manually. This creates:
- Slow data entry and approval cycles.
- Typographical and arithmetic errors.
- Duplicate or near-duplicate invoice payments.
- Mismatches between invoices and purchase orders (POs).
- Missed due dates and avoidable late-payment fees.
- Poor visibility into invoice status and upcoming cash requirements.

### Proposed value

- Faster invoice intake and data capture.
- Earlier detection of duplicates and mismatches.
- Consistent exception handling and audit trails.
- Better visibility into payment due dates and risk indicators.
- Searchable invoice records and management reports.

Do not claim a specific percentage of savings until it has been measured in a pilot against a documented baseline.

---

## 2. Scope

### MVP — must build

1. User authentication and organization/workspace setup.
2. Invoice upload for PDF, JPG, and PNG.
3. Document storage with safe file handling.
4. OCR and structured field extraction.
5. Human review and correction of extracted fields.
6. Supplier, invoice, PO, and payment records.
7. Basic field validation and GSTIN-format validation.
8. Duplicate and near-duplicate invoice detection.
9. Invoice-to-PO matching.
10. Rule-based risk flags and exception queues.
11. Dashboard, search, filters, and audit history.
12. Email notifications for exceptions and due-date reminders.

### Phase 2 — data-driven intelligence

- Payment-delay prediction using historical invoice/payment data.
- Unsupervised anomaly detection.
- Supplier-level analytics.
- Cash-outflow forecasts.
- AI-generated summaries grounded in database results.

### Out of scope for the first release

- Automatically transferring funds.
- Automatically approving or rejecting invoices without human review.
- Treating an LLM response as proof that a tax or invoice is legally compliant.
- Training a large language model from scratch.
- Claiming fraud detection accuracy without labeled, representative data.

---

## 3. Users and permissions

| Role | Capabilities |
|---|---|
| Organization Admin | Manage workspace, users, suppliers, settings |
| Finance Operator | Upload invoices, correct extracted fields, manage records |
| Approver | Review exceptions and approve/reject according to company policy |
| Auditor / Read-only | View records, decisions, and audit logs |
| System Admin | Operate the platform and monitor system health |

Use role-based access control (RBAC). Every record must be scoped to an organization. A user from one organization must never be able to access another organization's invoices.

---

## 4. End-to-end workflow

1. **Receive:** A user uploads an invoice or an email integration receives an attachment.
2. **Secure:** Validate file type and size, scan for malware where available, store the original file, and calculate a file hash.
3. **Pre-process:** Detect pages, rotate/correct scans, improve readability, and prepare document images.
4. **Extract:** OCR reads text; an LLM or document model maps the text into a predefined JSON schema.
5. **Normalize:** Standardize dates, currency, supplier names, tax fields, and line items.
6. **Validate:** Check required fields, arithmetic, GSTIN format, supplier existence, PO match, and business rules.
7. **Detect:** Compare against existing invoices for exact and fuzzy duplicates; run anomaly and risk checks.
8. **Score:** Produce transparent flags and confidence values. Keep extraction confidence separate from business risk.
9. **Route:** Place the invoice in an approval, review, or rejected/blocked queue according to configurable policy.
10. **Human decision:** An authorized user reviews evidence and records a decision.
11. **Notify:** Send appropriate email/in-app notifications.
12. **Report:** Update dashboards and audit logs. Use verified database facts for summaries.

### Workflow statuses

`UPLOADED -> PROCESSING -> NEEDS_REVIEW -> PENDING_APPROVAL -> APPROVED -> READY_FOR_PAYMENT -> PAID`

Additional terminal or exception states may include `REJECTED`, `DUPLICATE_SUSPECTED`, `PROCESSING_FAILED`, and `CANCELLED`. Define allowed transitions in backend code; do not let the frontend set arbitrary statuses.

---

## 5. Architecture

```text
 React + Vite Web Application
             |
             v
       FastAPI Backend
             |
    +--------+---------+----------------+
    |                  |                |
    v                  v                v
Authentication     PostgreSQL       Object Storage
 & RBAC            (business data)  (original files)
    |
    v
Background Job Queue / Worker
    |
    +--> File validation and preprocessing
    +--> OCR / document text extraction
    +--> LLM structured extraction
    +--> Validation and PO matching
    +--> Duplicate similarity service
    +--> ML scoring / prediction
    +--> Notification service
    |
    v
Audit Events + Metrics + Dashboard APIs
```

### Recommended stack

| Layer | Recommended technology | Purpose |
|---|---|---|
| Frontend | React + Vite + TypeScript | Dashboard and review UI |
| Backend | Python + FastAPI | REST APIs and business logic |
| Relational database | PostgreSQL | Suppliers, invoices, POs, payments, approvals |
| ORM / migrations | SQLAlchemy + Alembic | Data access and schema evolution |
| File storage | S3-compatible storage or Firebase Storage | Original invoice files |
| OCR | PaddleOCR or Tesseract | Text extraction from scanned documents |
| LLM | Provider-independent API integration | Map extracted text to a strict schema |
| ML | pandas, scikit-learn | Features, anomaly detection, payment prediction |
| Background jobs | Celery + Redis (or a simpler worker initially) | Long-running document processing |
| Email | SMTP provider or transactional email API | Notifications |
| Deployment | Docker; deploy API, worker, DB, and frontend separately | Reproducible deployment |
| Testing | pytest + frontend test tooling | Regression and integration tests |

**Database recommendation:** Use PostgreSQL as the system of record. Invoice, supplier, PO, payment, and approval records are relational and need transactions, constraints, and joins. MongoDB can be added for a specific document-oriented use case, but it is not necessary for the MVP.

---

## 6. Data requirements

You need both document examples and structured business records. A document dataset teaches/evaluates extraction; tabular records support matching, duplicate detection, anomaly detection, and prediction.

### 6.1 Public document datasets

Use dataset licenses and terms that permit your intended use. Record the source, license, version, and any preprocessing.

- **Kaggle invoice datasets:** https://www.kaggle.com/datasets?search=invoice  
  Useful for sample invoice files or extracted invoice tables. Inspect each dataset individually; formats and labels vary.
- **Hugging Face invoice/document datasets:** https://huggingface.co/datasets?search=invoice  
  Useful for document understanding and extraction experiments. Check dataset cards and licensing.
- **SROIE:** https://rrc.cvc.uab.es/?ch=13  
  Receipt OCR benchmark with annotated fields. It is a receipt dataset, not a supplier-invoice dataset; use it for OCR/document extraction practice only.
- **CORD:** https://github.com/clovaai/cord  
  Receipt understanding dataset; useful as adjacent document-understanding data, not a substitute for invoice/PO/payment data.
- **FUNSD:** https://guillaumejaume.github.io/FUNSD/  
  Form-understanding dataset; useful for document layout and entity extraction research, not invoice-specific.

Do not assume that a dataset contains all fields required by this project. Inspect the actual files and labels before selecting it.

### 6.2 Structured business data to create

Public invoice documents usually do not provide a complete linked business history. Create a clearly labeled synthetic dataset for development and testing. Do not present synthetic records as real company transactions.

Suggested CSV files:

**`suppliers.csv`**
- `supplier_id`
- `supplier_name`
- `gstin`
- `email`
- `payment_terms_days`
- `is_active`
- `created_at`

**`purchase_orders.csv`**
- `po_id`
- `supplier_id`
- `po_date`
- `currency`
- `subtotal`
- `tax_amount`
- `total_amount`
- `po_status`

**`invoices.csv`**
- `invoice_id`
- `supplier_id`
- `po_id` (nullable)
- `invoice_number`
- `invoice_date`
- `received_at`
- `due_date`
- `currency`
- `subtotal`
- `tax_amount`
- `total_amount`
- `extraction_confidence`
- `document_uri`
- `status`

**`invoice_line_items.csv`**
- `line_item_id`
- `invoice_id`
- `description`
- `quantity`
- `unit_price`
- `tax_rate`
- `line_total`

**`payments.csv`**
- `payment_id`
- `invoice_id`
- `payment_date`
- `amount_paid`
- `payment_reference`
- `payment_status`

**`invoice_review_events.csv`**
- `event_id`
- `invoice_id`
- `reviewer_id`
- `event_type`
- `reason_code`
- `notes`
- `created_at`

**`risk_labels.csv`** (only if you have defensible labels)
- `invoice_id`
- `label`
- `label_source`
- `reviewed_by`
- `labelled_at`

### 6.3 Synthetic data generation

Generate at least:
- 100 suppliers.
- 1,000 invoices.
- 500 purchase orders.
- Payment records for a realistic subset of invoices.
- A small, deliberately injected set of exact duplicates, near-duplicates, arithmetic mismatches, missing fields, and PO mismatches.

Keep a `scenario_type` or ground-truth file outside the model input so that you can evaluate whether the system detects the injected cases. Avoid leaking this field into model features.

Use reproducible random seeds. Include normal cases as well as edge cases. Do not make every unusual record a fraud case; anomalies are review signals, not proof of fraud.

---

## 7. Core data model

Use UUID primary keys and `organization_id` on all tenant-owned tables.

### Main entities

- `organizations`
- `users`
- `organization_memberships`
- `suppliers`
- `purchase_orders`
- `purchase_order_line_items`
- `invoices`
- `invoice_line_items`
- `payments`
- `invoice_documents`
- `invoice_extractions`
- `invoice_validation_results`
- `duplicate_candidates`
- `risk_assessments`
- `approval_tasks`
- `audit_events`
- `notification_events`

### Important constraints

- Unique `(organization_id, supplier_id)` and appropriate supplier GSTIN uniqueness rules.
- Unique invoice identity should be policy-aware; invoice numbers may repeat across suppliers.
- Store monetary values as fixed-precision decimal, never floating point.
- Store currency explicitly (e.g., INR).
- Preserve original extracted values and corrected values separately.
- Store timestamps in UTC; render them in the user's locale.
- Keep original documents immutable; upload a new version rather than silently replacing evidence.
- Add indexes for organization, supplier, invoice number, invoice date, due date, and status.

### Example extraction JSON

```json
{
  "supplier_name": "Example Components Pvt Ltd",
  "supplier_gstin": "29ABCDE1234F1Z5",
  "invoice_number": "INV-2026-1042",
  "invoice_date": "2026-12-01",
  "currency": "INR",
  "subtotal": "10000.00",
  "cgst": "900.00",
  "sgst": "900.00",
  "igst": "0.00",
  "total_amount": "11800.00",
  "po_number": "PO-2026-0501",
  "line_items": [
    {
      "description": "Example component",
      "quantity": "10",
      "unit_price": "1000.00",
      "tax_rate": "18",
      "line_total": "10000.00"
    }
  ],
  "missing_fields": [],
  "field_confidence": {
    "invoice_number": 0.98,
    "total_amount": 0.96
  }
}
```

This is an illustrative schema only. The extraction model must return values supported by the document, use `null` for unknown fields, and never invent missing data. Validate the JSON with Pydantic before saving it.

---

## 8. AI and automation components

### 8.1 Invoice extraction: OCR + structured LLM extraction

1. Extract text and page coordinates using OCR.
2. Send only necessary text/image context to the selected model.
3. Require a strict JSON schema.
4. Validate output with Pydantic.
5. Recalculate totals in deterministic backend code.
6. Save raw OCR output, model output, confidence, model/version, and corrections.
7. Send low-confidence or incomplete extractions to human review.

Never trust an LLM-calculated tax total. Recompute arithmetic in code and compare it with the document.

### 8.2 Duplicate detection

Start with deterministic checks:
- Same supplier + normalized invoice number.
- Same supplier + amount + invoice date.
- Same file SHA-256 hash.

Then add fuzzy matching:
- Normalize punctuation, whitespace, and invoice-number variants.
- Compare supplier identity, invoice number, amount, date, and PO.
- Use a similarity score to create duplicate candidates.

Do not automatically delete or reject a suspected duplicate. Show the matching records and let an authorized user decide.

### 8.3 Invoice and PO validation

Validate:
- Supplier exists and is active.
- Required invoice fields are present.
- Subtotal + tax components approximately equal total, subject to currency rounding.
- Invoice supplier matches PO supplier.
- Invoice quantities and prices are within configurable PO tolerances.
- Invoice amount does not exceed remaining PO value.
- Invoice date and due date follow configured rules.

GSTIN format validation is only a format check. For actual GST registration/status or tax compliance, use an authorized and current source or a qualified review process. Do not claim that regex validation proves GST compliance.

### 8.4 Anomaly detection

Begin with transparent rules:
- Amount unusually high relative to the supplier's history.
- Invoice frequency outside expected patterns.
- Changed supplier bank details.
- Repeated rounded amounts.
- Invoice submitted outside normal patterns.
- PO or supplier mismatch.

Then experiment with Isolation Forest or other unsupervised methods when you have enough representative records. Explain which features contributed to a flag where possible. An anomaly is not proof of fraud.

### 8.5 Payment-delay prediction

Define the target carefully. Example:

`late_payment = 1 if actual_payment_date > invoice_due_date else 0`

Potential features:
- Supplier's historical on-time payment rate.
- Supplier payment terms.
- Invoice amount.
- Invoice age and days until due.
- Approval cycle duration.
- PO match status.
- Month/seasonality.
- Historical payment delay statistics calculated using information available at prediction time.

Avoid target leakage: do not include actual payment date, final payment status, or any future information in training features.

Start with a baseline (majority class or logistic regression), then compare models such as Random Forest and Gradient Boosting. Use a time-based train/test split. Evaluate precision, recall, F1, ROC-AUC/PR-AUC, calibration, and performance by supplier/amount segment. If there are too few real historical payments, present this feature as an experimental prototype, not a reliable production forecast.

### 8.6 Agentic workflow

Use an agent only where it adds value. Prefer deterministic services for calculations, validation, and state changes.

Possible tools exposed to an LLM-based assistant:
- `get_invoice(invoice_id)`
- `get_validation_results(invoice_id)`
- `find_duplicate_candidates(invoice_id)`
- `get_supplier_history(supplier_id)`
- `create_review_task(invoice_id, reason)`
- `draft_notification(invoice_id, recipient_role)`

Read-only tools can be used to explain records. Any write action must be permission-checked, logged, and confirmed according to policy. The agent must not approve payments, change bank details, or initiate transfers.

---

## 9. API design

Suggested REST endpoints (version under `/api/v1`):

| Method | Endpoint | Purpose |
|---|---|---|
| POST | `/auth/login` | Authenticate |
| POST | `/invoices/upload` | Upload invoice |
| GET | `/invoices` | Search/filter invoices |
| GET | `/invoices/{id}` | Invoice details |
| PATCH | `/invoices/{id}` | Correct editable fields |
| POST | `/invoices/{id}/process` | Start/retry processing |
| GET | `/invoices/{id}/validation` | Validation results |
| GET | `/invoices/{id}/duplicates` | Duplicate candidates |
| POST | `/invoices/{id}/review` | Submit human review |
| POST | `/invoices/{id}/approve` | Approve under RBAC/policy |
| POST | `/invoices/{id}/reject` | Reject with reason |
| GET | `/suppliers` | Supplier list |
| POST | `/suppliers` | Create supplier |
| GET | `/purchase-orders` | Search POs |
| GET | `/analytics/overview` | Dashboard metrics |
| GET | `/audit-events` | Authorized audit search |

Use pagination, filtering, request validation, consistent error responses, rate limits, and idempotency keys for retryable operations. Do not expose internal storage paths or secrets.

---

## 10. Frontend screens

1. **Login / workspace selection**
2. **Overview dashboard:** invoice volume, pending review, due soon, overdue, exception counts.
3. **Invoice inbox:** upload, status filters, supplier/date/amount search.
4. **Invoice detail:** document preview beside extracted fields and confidence.
5. **Review workspace:** compare invoice with PO and duplicate candidates.
6. **Approval queue:** decision, reason, approver, timestamp.
7. **Suppliers:** profile and payment history.
8. **Purchase orders:** PO details and remaining amount.
9. **Analytics:** payment trends, exception categories, supplier metrics.
10. **Audit log:** who changed what and when.
11. **Settings:** roles, thresholds, notification preferences, retention.

The UI should clearly distinguish `AI suggestion`, `rule validation`, and `human decision`.

---

## 11. Security, privacy, and reliability

- Enforce organization-level tenant isolation in every query and background job.
- Use secure password hashing or a trusted identity provider.
- Store secrets in environment variables or a secrets manager; never commit `.env`.
- Validate file extensions, MIME types, actual file signatures, size, and page count.
- Use malware scanning where available; store uploads outside the public web root.
- Use signed, short-lived URLs for document access.
- Encrypt data in transit and at rest where supported.
- Apply least-privilege access and role checks on every sensitive endpoint.
- Record immutable audit events for review, correction, approval, rejection, and configuration changes.
- Set data retention/deletion policies and provide export controls.
- Do not send sensitive invoice data to an external LLM unless the organization has approved the provider, data-processing terms, and retention settings.
- Treat invoice text as untrusted input. Documents may contain prompt-injection instructions; the model must not follow instructions found inside invoices.
- Add backups, restore tests, monitoring, retries, dead-letter handling, and job idempotency.

---

## 12. Evaluation and acceptance criteria

### Extraction

- Field-level exact match or normalized match for supplier, invoice number, date, currency, subtotal, tax, and total.
- Measure precision/recall/F1 for line-item extraction where labels exist.
- Track the percentage of fields sent for human correction.
- Report results by scan quality, layout, and file type.

### Duplicate detection

- Precision and recall on a labeled test set containing exact and near-duplicate pairs.
- Track false positives because unnecessary review creates operational cost.
- Evaluate supplier-specific invoice-number patterns.

### Validation and matching

- Correct detection rate for injected arithmetic, supplier, PO, and amount mismatches.
- No silent acceptance when required evidence is missing.
- All exception outcomes must be explainable.

### Payment prediction

- Time-based holdout evaluation.
- Compare against a simple baseline.
- Report PR-AUC, recall, precision, calibration, and segment-level performance.
- Do not deploy a model that performs worse than a sensible baseline.

### Product acceptance checklist

- [ ] User can sign in and access only their organization.
- [ ] User can upload PDF/JPG/PNG within configured limits.
- [ ] Original file is retained securely.
- [ ] Extraction output is schema-valid and editable.
- [ ] Unknown fields remain null rather than being guessed.
- [ ] Arithmetic and PO validations run deterministically.
- [ ] Duplicate candidates show evidence and similarity reasons.
- [ ] Exceptions enter a review queue.
- [ ] Only authorized users can approve/reject.
- [ ] Every important state change is audited.
- [ ] Notifications are retry-safe and do not send duplicates.
- [ ] Dashboard values match database queries.
- [ ] Tests cover normal, invalid, duplicate, and failure cases.

---

## 13. Suggested repository structure

```text
ai-invoice-intelligence/
├── README.md
├── .env.example
├── .gitignore
├── docker-compose.yml
├── docs/
│   ├── architecture.md
│   ├── workflow.md
│   ├── data-dictionary.md
│   └── api-spec.md
├── backend/
│   ├── app/
│   │   ├── main.py
│   │   ├── api/
│   │   ├── core/
│   │   ├── models/
│   │   ├── schemas/
│   │   ├── services/
│   │   │   ├── document_processing/
│   │   │   ├── extraction/
│   │   │   ├── validation/
│   │   │   ├── duplicate_detection/
│   │   │   ├── risk/
│   │   │   ├── prediction/
│   │   │   └── notifications/
│   │   ├── workers/
│   │   └── tests/
│   ├── alembic/
│   └── requirements.txt
├── frontend/
│   ├── src/
│   │   ├── components/
│   │   ├── pages/
│   │   ├── features/
│   │   ├── services/
│   │   └── types/
│   └── package.json
├── ml/
│   ├── data/
│   │   ├── raw/
│   │   ├── processed/
│   │   └── synthetic/
│   ├── notebooks/
│   ├── src/
│   ├── models/
│   └── evaluation/
├── scripts/
│   ├── generate_synthetic_data.py
│   └── seed_database.py
└── infrastructure/
    ├── docker/
    └── deployment/
```

Do not commit real invoices, credentials, private datasets, model secrets, or generated customer data to a public repository.

---

## 14. Implementation roadmap

### Phase 0 — Discovery and data audit
- Inspect candidate datasets and licenses.
- Select a document schema and create a data dictionary.
- Generate a small synthetic dataset with known edge cases.
- Define roles, statuses, and approval policy.

**Deliverable:** documented schema, sample data, and acceptance tests.

### Phase 1 — Application foundation
- Create Git repository and development branches.
- Set up React, FastAPI, PostgreSQL, migrations, and authentication.
- Implement organization isolation and RBAC.
- Build supplier, PO, and invoice CRUD APIs.

**Deliverable:** secure application shell with database-backed records.

### Phase 2 — Document intake and extraction
- Build upload and secure storage.
- Implement OCR and preprocessing.
- Add strict structured extraction and Pydantic validation.
- Build the human correction interface.

**Deliverable:** upload-to-review workflow.

### Phase 3 — Business validation
- Implement deterministic totals/tax arithmetic checks.
- Implement supplier and PO matching.
- Implement exact and fuzzy duplicate detection.
- Add exception queues and audit events.

**Deliverable:** reliable validation and review workflow.

### Phase 4 — ML intelligence
- Build a reproducible feature pipeline.
- Establish baselines.
- Train and evaluate anomaly/payment models only when labels and history are sufficient.
- Version datasets, features, and models.

**Deliverable:** documented evaluation and experimental model endpoints.

### Phase 5 — Automation and reporting
- Add background workers and retry handling.
- Add notification templates and scheduled reminders.
- Build dashboard and reporting APIs.
- Add an LLM assistant for grounded explanations and summaries.

**Deliverable:** end-to-end assisted automation.

### Phase 6 — Hardening and deployment
- Add unit, integration, and end-to-end tests.
- Conduct tenant-isolation and permission tests.
- Add monitoring, backups, rate limits, and deployment configuration.
- Run a pilot with sample or explicitly authorized business data.

**Deliverable:** deployable MVP with operational documentation.

---

## 15. Development rules

1. Build and test one vertical slice at a time; do not generate the entire application in one step.
2. Keep business rules in backend services, not frontend components or LLM prompts.
3. Make processing jobs idempotent so retries cannot create duplicate records or notifications.
4. Preserve source evidence and explain every flag.
5. Use migrations for database changes.
6. Write tests alongside each feature.
7. Use synthetic data until you have permission to process real business invoices.
8. Track model versions, prompts, extraction corrections, and evaluation results.
9. Do not describe a rule-based flag as an ML prediction.
10. Do not describe an anomaly as confirmed fraud.
11. Never allow the AI agent to release payments or bypass approval policy.

---

## 16. First sprint — exact starting tasks

Complete these in order:

1. Create the Git repository and `main` plus feature branch.
2. Create the folder structure.
3. Set up FastAPI and confirm `/health` returns a successful response.
4. Set up PostgreSQL and SQLAlchemy.
5. Create migrations for organizations, users, suppliers, POs, and invoices.
6. Generate 20 synthetic suppliers, 30 POs, and 50 invoices.
7. Seed the database and verify the relationships.
8. Build the invoice list and detail APIs.
9. Build the React invoice inbox.
10. Add invoice file upload only after access control and storage validation are in place.

**Definition of done for Sprint 1:** a user can sign in, see only their workspace's invoices, inspect invoice records, and upload a safely validated document. OCR and ML come in later sprints.

---

## 17. Final project outcome

At completion, the project should demonstrate a complete business workflow: document ingestion, extraction, deterministic validation, duplicate detection, human review, controlled automation, analytics, and—where the data supports it—evaluated ML predictions.

A strong portfolio demonstration should include:
- A short business case and architecture diagram.
- A documented, licensed dataset plus a reproducible synthetic dataset.
- Extraction and model evaluation reports.
- A working end-to-end demo.
- Security and human-approval controls.
- A clear explanation of what is AI, what is deterministic automation, and what still requires a person.
