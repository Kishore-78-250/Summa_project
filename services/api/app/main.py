import re
import uuid
from contextlib import asynccontextmanager
from datetime import date, datetime, timezone
from decimal import Decimal
from pathlib import Path
from threading import Lock
from time import monotonic

from fastapi import Depends, FastAPI, File, Header, HTTPException, Query, UploadFile, status
from fastapi.responses import JSONResponse
from fastapi.middleware.cors import CORSMiddleware
from starlette.middleware.base import BaseHTTPMiddleware
from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session, joinedload

from app.config import get_settings
from app.database import Base, SessionLocal, engine, get_db
from app.models import ApprovalTask, AuditEvent, Invoice, InvoiceDocument, InvoiceStatus, Membership, Organization, Payment, PurchaseOrder, Role, Supplier, User
from app.processing import TRANSITIONS, detect_duplicates, transition, validate_fields
from app.schemas import InvoiceCorrection, LoginRequest, PaymentRecordRequest, ReasonRequest, ReviewRequest, SupplierCreate
from app.security import create_access_token, current_principal, hash_password, require_roles, verify_password
from app.services import documents, queue, validate_upload

_rate_lock = Lock()
_rate_windows: dict[tuple[str, str], list[float]] = {}


class RateLimitMiddleware(BaseHTTPMiddleware):
    async def dispatch(self, request, call_next):
        if request.url.path.startswith(settings.api_prefix) and request.method in {"POST", "PATCH"}:
            bucket = "upload" if request.url.path.endswith("/upload") else "mutation"
            maximum = 10 if bucket == "upload" else 60
            now = monotonic()
            client = request.client.host if request.client else "unknown"
            key = (client, bucket)
            with _rate_lock:
                recent = [t for t in _rate_windows.get(key, []) if now - t < 60]
                if len(recent) >= maximum:
                    return JSONResponse(
                        status_code=429, content={"detail": "Rate limit exceeded; retry shortly"},
                        headers={"Retry-After": "60"},
                    )
                recent.append(now)
                _rate_windows[key] = recent
        return await call_next(request)

settings = get_settings()


def json_safe(value):
    if isinstance(value, uuid.UUID):
        return str(value)
    if isinstance(value, Decimal):
        return format(value, "f")
    if isinstance(value, (date, datetime)):
        return value.isoformat()
    if isinstance(value, dict):
        return {k: json_safe(v) for k, v in value.items()}
    if isinstance(value, list):
        return [json_safe(v) for v in value]
    return value


def invoice_dict(invoice: Invoice) -> dict:
    return {
        "id": str(invoice.id), "supplier_id": str(invoice.supplier_id) if invoice.supplier_id else None,
        "supplier_name": invoice.supplier_name, "invoice_number": invoice.invoice_number,
        "invoice_date": json_safe(invoice.invoice_date), "due_date": json_safe(invoice.due_date),
        "currency": invoice.currency, "subtotal": str(invoice.subtotal) if invoice.subtotal is not None else None,
        "tax_amount": str(invoice.tax_amount) if invoice.tax_amount is not None else None,
        "total_amount": str(invoice.total_amount) if invoice.total_amount is not None else None,
        "gstin": invoice.gstin, "status": invoice.status.value, "risk_level": invoice.risk_level,
        "purchase_order_id": str(invoice.purchase_order_id) if invoice.purchase_order_id else None,
        "purchase_order_number": (invoice.extraction or {}).get("purchase_order_number"),
        "validation": invoice.validation or {}, "extraction": invoice.extraction or {},
        "document": ({
            "filename": invoice.document.filename,
            "content_type": invoice.document.content_type,
            "size_bytes": invoice.document.size_bytes,
            "sha256": invoice.document.sha256,
            "preview_url": f"/api/v1/invoices/{invoice.id}/document",
            "scan_status": invoice.document.scan_status,
        } if invoice.document else None),
        "created_at": json_safe(invoice.created_at),
        "updated_at": json_safe(invoice.updated_at),
    }


def audit(db: Session, principal: dict, action: str, entity_type: str, entity_id: str, before=None, after=None, reason=None):
    db.add(AuditEvent(
        organization_id=principal["organization_id"], actor_id=principal["user_id"],
        action=action, entity_type=entity_type, entity_id=entity_id,
        before=json_safe(before or {}), after=json_safe(after or {}), reason=reason,
    ))


def get_invoice(db: Session, invoice_id: uuid.UUID, organization_id: uuid.UUID) -> Invoice:
    invoice = db.scalar(select(Invoice).options(joinedload(Invoice.document)).where(
        Invoice.id == invoice_id, Invoice.organization_id == organization_id,
    ))
    if not invoice:
        raise HTTPException(404, "Invoice not found")
    return invoice


def bootstrap_local():
    if __import__("os").environ.get("APP_ENV") == "production" and settings.jwt_secret == "local-development-only-change-this-secret-32":
        raise RuntimeError("JWT_SECRET must be set to a strong secret in production")
    if engine.dialect.name == "sqlite":
        Base.metadata.create_all(bind=engine)
    if __import__("os").environ.get("APP_ENV", "local") != "local":
        return
    email = settings.demo_admin_email.lower()
    password = settings.demo_admin_password
    with SessionLocal() as db:
        user = db.scalar(select(User).where(User.email == email))
        if not user:
            org = Organization(name="Northstar Trading (Demo)")
            user = User(email=email, display_name="Avery Patel", password_hash=hash_password(password))
            db.add_all([org, user])
            db.flush()
            db.add(Membership(organization_id=org.id, user_id=user.id, role=Role.organization_admin))
            db.add_all([
                Supplier(organization_id=org.id, name="Acme Office Supplies", gstin="29ABCDE1234F1Z5", email="ap@acme.example"),
                Supplier(organization_id=org.id, name="Cedar Logistics", gstin="27FGHIJ5678K1Z2", email="billing@cedar.example"),
            ])
            db.commit()


@asynccontextmanager
async def lifespan(_: FastAPI):
    bootstrap_local()
    yield


app = FastAPI(title=settings.app_name, version="1.0.0", lifespan=lifespan)
app.add_middleware(RateLimitMiddleware)
app.add_middleware(
    CORSMiddleware,
    allow_origins=[x.strip() for x in settings.cors_origins.split(",") if x.strip()],
    allow_credentials=True, allow_methods=["*"], allow_headers=["*"],
)


@app.get("/health")
def health():
    return {"status": "ok", "service": "invoice-api"}


@app.post(f"{settings.api_prefix}/auth/login")
def login(payload: LoginRequest, db: Session = Depends(get_db)):
    user = db.scalar(select(User).where(User.email == payload.email.lower(), User.active.is_(True)))
    if not user or not verify_password(payload.password, user.password_hash):
        raise HTTPException(401, "Invalid email or password")
    memberships = db.scalars(select(Membership).where(Membership.user_id == user.id)).all()
    membership = next((m for m in memberships if str(m.organization_id) == payload.organization_id), None) if payload.organization_id else (memberships[0] if memberships else None)
    if not membership:
        raise HTTPException(403, "No organization membership")
    return {
        "access_token": create_access_token(user, membership), "token_type": "bearer",
        "user": {"id": str(user.id), "name": user.display_name, "email": user.email},
        "organization": {"id": str(membership.organization_id), "name": membership.organization.name},
        "role": membership.role.value,
    }


@app.get(f"{settings.api_prefix}/auth/me")
def me(principal: dict = Depends(current_principal), db: Session = Depends(get_db)):
    user = db.get(User, principal["user_id"])
    org = db.get(Organization, principal["organization_id"])
    return {"user": {"id": str(user.id), "name": user.display_name, "email": user.email},
            "organization": {"id": str(org.id), "name": org.name}, "role": principal["role"].value}


@app.post(f"{settings.api_prefix}/invoices/upload", status_code=status.HTTP_202_ACCEPTED)
async def upload_invoice(
    file: UploadFile = File(...),
    idempotency_key: str = Header(..., alias="Idempotency-Key", min_length=8, max_length=128),
    principal: dict = Depends(require_roles(Role.organization_admin, Role.finance_operator)),
    db: Session = Depends(get_db),
):
    content = await file.read(settings.upload_max_bytes + 1)
    if len(content) > settings.upload_max_bytes:
        raise HTTPException(413, "File exceeds upload size limit")
    try:
        content_type = validate_upload(file.filename or "", file.content_type or "", content)
    except ValueError as exc:
        raise HTTPException(415, str(exc))
    existing = db.scalar(select(Invoice).options(joinedload(Invoice.document)).where(
        Invoice.organization_id == principal["organization_id"], Invoice.idempotency_key == idempotency_key,
    ))
    if existing:
        if existing.status in (InvoiceStatus.UPLOADED, InvoiceStatus.PROCESSING_FAILED):
            queue.enqueue(existing.id, principal["organization_id"])
        return {"invoice": invoice_dict(existing), "replayed": True}
    invoice_id = uuid.uuid4()
    key, digest = documents.put(principal["organization_id"], invoice_id, file.filename or "invoice", content)
    invoice = Invoice(
        id=invoice_id, organization_id=principal["organization_id"], idempotency_key=idempotency_key,
        status=InvoiceStatus.UPLOADED, extraction={}, currency="INR",
    )
    db.add(invoice)
    db.flush()
    db.add(InvoiceDocument(
        organization_id=principal["organization_id"], invoice_id=invoice.id,
        filename=Path(file.filename or "invoice").name, content_type=content_type,
        sha256=digest, blob_key=key, size_bytes=len(content),
    ))
    audit(db, principal, "invoice.uploaded", "invoice", str(invoice.id), after={"sha256": digest, "size_bytes": len(content)})
    try:
        db.commit()
    except IntegrityError:
        db.rollback()
        replay = db.scalar(select(Invoice).options(joinedload(Invoice.document)).where(
            Invoice.organization_id == principal["organization_id"], Invoice.idempotency_key == idempotency_key,
        ))
        if replay:
            if replay.status in (InvoiceStatus.UPLOADED, InvoiceStatus.PROCESSING_FAILED):
                queue.enqueue(replay.id, principal["organization_id"])
            return {"invoice": invoice_dict(replay), "replayed": True}
        raise HTTPException(409, "Upload could not be committed")
    queue.enqueue(invoice.id, principal["organization_id"])
    db.refresh(invoice)
    return {"invoice": invoice_dict(invoice), "replayed": False}


@app.get(f"{settings.api_prefix}/invoices")
def list_invoices(
    status_filter: str | None = Query(None, alias="status"),
    q: str | None = Query(None, max_length=100),
    page: int = Query(1, ge=1), page_size: int = Query(25, ge=1, le=100),
    principal: dict = Depends(current_principal), db: Session = Depends(get_db),
):
    query = select(Invoice).options(joinedload(Invoice.document)).where(Invoice.organization_id == principal["organization_id"])
    if status_filter:
        try:
            query = query.where(Invoice.status == InvoiceStatus(status_filter))
        except ValueError:
            raise HTTPException(400, "Unknown invoice status")
    if q:
        term = f"%{q.strip()}%"
        query = query.where((Invoice.supplier_name.ilike(term)) | (Invoice.invoice_number.ilike(term)))
    total = db.scalar(select(func.count()).select_from(query.subquery())) or 0
    items = db.scalars(query.order_by(Invoice.created_at.desc()).offset((page - 1) * page_size).limit(page_size)).unique().all()
    return {"items": [invoice_dict(i) for i in items], "pagination": {"page": page, "page_size": page_size, "total": total}}


@app.get(f"{settings.api_prefix}/invoices/{{invoice_id}}")
def invoice_detail(invoice_id: uuid.UUID, principal: dict = Depends(current_principal), db: Session = Depends(get_db)):
    return invoice_dict(get_invoice(db, invoice_id, principal["organization_id"]))


@app.patch(f"{settings.api_prefix}/invoices/{{invoice_id}}")
def correct_invoice(
    invoice_id: uuid.UUID, payload: InvoiceCorrection, reason: str = Query(..., min_length=3, max_length=1000),
    principal: dict = Depends(require_roles(Role.organization_admin, Role.finance_operator)),
    db: Session = Depends(get_db),
):
    invoice = get_invoice(db, invoice_id, principal["organization_id"])
    if invoice.status not in (InvoiceStatus.NEEDS_REVIEW, InvoiceStatus.DUPLICATE_SUSPECTED, InvoiceStatus.PROCESSING_FAILED):
        raise HTTPException(409, "Invoice fields are locked outside review")
    data = payload.model_dump(exclude_unset=True)
    before = {}
    for key, value in data.items():
        if hasattr(invoice, key):
            before[key] = getattr(invoice, key)
            setattr(invoice, key, value)
    extraction = dict(invoice.extraction or {})
    extraction["human_corrections"] = {**extraction.get("human_corrections", {}), **json_safe(data)}
    invoice.extraction = extraction
    invoice.validation = validate_fields({**(invoice.extraction or {}), **data}, invoice.organization_id, db)
    severities = {issue.get("severity") for issue in invoice.validation.get("issues", [])}
    invoice.risk_level = "high" if "error" in severities else ("medium" if "warning" in severities else "low")
    invoice.normalized_invoice_number = (invoice.invoice_number or "").strip().upper() or None
    # A correction can invalidate an earlier match; never keep a stale supplier/PO link.
    invoice.supplier_id = uuid.UUID(invoice.validation["supplier_id"]) if invoice.validation.get("supplier_id") else None
    invoice.purchase_order_id = uuid.UUID(invoice.validation["purchase_order_id"]) if invoice.validation.get("purchase_order_id") else None
    audit(db, principal, "invoice.corrected", "invoice", str(invoice.id), before=before, after=data, reason=reason)
    db.commit()
    return invoice_dict(invoice)


@app.post(f"{settings.api_prefix}/invoices/{{invoice_id}}/process", status_code=202)
def retry_processing(invoice_id: uuid.UUID, principal: dict = Depends(require_roles(Role.organization_admin, Role.finance_operator)), db: Session = Depends(get_db)):
    invoice = get_invoice(db, invoice_id, principal["organization_id"])
    if invoice.status not in (InvoiceStatus.UPLOADED, InvoiceStatus.PROCESSING_FAILED):
        raise HTTPException(409, "Only uploaded or failed invoices can be queued")
    queue.enqueue(invoice.id, principal["organization_id"])
    return {"invoice_id": str(invoice.id), "status": invoice.status.value, "queued": True}


@app.get(f"{settings.api_prefix}/invoices/{{invoice_id}}/validation")
def invoice_validation(invoice_id: uuid.UUID, principal: dict = Depends(current_principal), db: Session = Depends(get_db)):
    return get_invoice(db, invoice_id, principal["organization_id"]).validation or {"valid": False, "issues": []}


@app.get(f"{settings.api_prefix}/invoices/{{invoice_id}}/duplicates")
def invoice_duplicates(invoice_id: uuid.UUID, principal: dict = Depends(current_principal), db: Session = Depends(get_db)):
    invoice = get_invoice(db, invoice_id, principal["organization_id"])
    return detect_duplicates(invoice, db)


@app.get(f"{settings.api_prefix}/invoices/{{invoice_id}}/document")
def invoice_document(invoice_id: uuid.UUID, principal: dict = Depends(current_principal), db: Session = Depends(get_db)):
    from fastapi.responses import Response
    invoice = get_invoice(db, invoice_id, principal["organization_id"])
    if not invoice.document:
        raise HTTPException(404, "Document not found")
    try:
        data = documents.get(invoice.document.blob_key)
    except FileNotFoundError:
        raise HTTPException(404, "Document is unavailable")
    return Response(data, media_type=invoice.document.content_type, headers={"Content-Disposition": "inline", "Cache-Control": "private, no-store"})


@app.post(f"{settings.api_prefix}/invoices/{{invoice_id}}/review")
def review_invoice(invoice_id: uuid.UUID, payload: ReviewRequest, principal: dict = Depends(require_roles(Role.organization_admin, Role.finance_operator)), db: Session = Depends(get_db)):
    invoice = get_invoice(db, invoice_id, principal["organization_id"])
    before = {"status": invoice.status.value}
    if payload.decision == "submit_for_approval":
        if invoice.status not in (InvoiceStatus.NEEDS_REVIEW, InvoiceStatus.DUPLICATE_SUSPECTED):
            raise HTTPException(409, "Invoice is not awaiting review")
        if any(issue.get("severity") == "error" for issue in (invoice.validation or {}).get("issues", [])):
            raise HTTPException(409, "Blocking validation issues must be resolved before approval routing")
        transition(invoice, InvoiceStatus.PENDING_APPROVAL)
        db.add(ApprovalTask(organization_id=invoice.organization_id, invoice_id=invoice.id, status="pending"))
    elif payload.decision == "reject":
        if InvoiceStatus.REJECTED not in TRANSITIONS.get(invoice.status, set()):
            raise HTTPException(409, "Invoice cannot be rejected in this state")
        transition(invoice, InvoiceStatus.REJECTED)
    elif payload.decision == "request_changes":
        if invoice.status not in (InvoiceStatus.NEEDS_REVIEW, InvoiceStatus.DUPLICATE_SUSPECTED):
            raise HTTPException(409, "Invoice is not awaiting review")
    audit(db, principal, f"invoice.review.{payload.decision}", "invoice", str(invoice.id), before=before, after={"status": invoice.status.value}, reason=payload.reason)
    db.commit()
    return invoice_dict(invoice)


@app.post(f"{settings.api_prefix}/invoices/{{invoice_id}}/approve")
def approve_invoice(invoice_id: uuid.UUID, payload: ReasonRequest, principal: dict = Depends(require_roles(Role.approver, Role.organization_admin)), db: Session = Depends(get_db)):
    invoice = get_invoice(db, invoice_id, principal["organization_id"])
    if invoice.status != InvoiceStatus.PENDING_APPROVAL:
        raise HTTPException(409, "Invoice has not passed review")
    transition(invoice, InvoiceStatus.APPROVED)
    task = db.scalar(select(ApprovalTask).where(ApprovalTask.organization_id == invoice.organization_id, ApprovalTask.invoice_id == invoice.id, ApprovalTask.status == "pending"))
    if task:
        task.status = "approved"
        task.assigned_user_id = principal["user_id"]
        task.decided_at = datetime.now(timezone.utc)
        task.reason = payload.reason
    audit(db, principal, "invoice.approved", "invoice", str(invoice.id), before={"status": "PENDING_APPROVAL"}, after={"status": "APPROVED"}, reason=payload.reason)
    db.commit()
    return invoice_dict(invoice)


@app.post(f"{settings.api_prefix}/invoices/{{invoice_id}}/reject")
def reject_invoice(invoice_id: uuid.UUID, payload: ReasonRequest, principal: dict = Depends(require_roles(Role.approver, Role.organization_admin)), db: Session = Depends(get_db)):
    invoice = get_invoice(db, invoice_id, principal["organization_id"])
    if InvoiceStatus.REJECTED not in TRANSITIONS.get(invoice.status, set()):
        raise HTTPException(409, "Invoice cannot be rejected in this state")
    before = invoice.status.value
    transition(invoice, InvoiceStatus.REJECTED)
    task = db.scalar(select(ApprovalTask).where(ApprovalTask.organization_id == invoice.organization_id, ApprovalTask.invoice_id == invoice.id, ApprovalTask.status == "pending"))
    if task:
        task.status = "rejected"
        task.assigned_user_id = principal["user_id"]
        task.decided_at = datetime.now(timezone.utc)
        task.reason = payload.reason
    audit(db, principal, "invoice.rejected", "invoice", str(invoice.id), before={"status": before}, after={"status": "REJECTED"}, reason=payload.reason)
    db.commit()
    return invoice_dict(invoice)


@app.post(f"{settings.api_prefix}/invoices/{{invoice_id}}/ready-for-payment")
def ready_for_payment(invoice_id: uuid.UUID, payload: ReasonRequest, principal: dict = Depends(require_roles(Role.organization_admin, Role.finance_operator, Role.approver)), db: Session = Depends(get_db)):
    """Hand an approved invoice to payment operations. This records intent only; it moves no money."""
    invoice = get_invoice(db, invoice_id, principal["organization_id"])
    if invoice.status != InvoiceStatus.APPROVED:
        raise HTTPException(409, "Invoice must be approved before it can be released for payment")
    transition(invoice, InvoiceStatus.READY_FOR_PAYMENT)
    audit(db, principal, "invoice.ready_for_payment", "invoice", str(invoice.id), before={"status": "APPROVED"}, after={"status": "READY_FOR_PAYMENT"}, reason=payload.reason)
    db.commit()
    return invoice_dict(invoice)


@app.post(f"{settings.api_prefix}/invoices/{{invoice_id}}/record-payment")
def record_payment(invoice_id: uuid.UUID, payload: PaymentRecordRequest, principal: dict = Depends(require_roles(Role.organization_admin, Role.finance_operator)), db: Session = Depends(get_db)):
    """Record an externally executed payment reference. This app never initiates or releases funds."""
    invoice = get_invoice(db, invoice_id, principal["organization_id"])
    if invoice.status != InvoiceStatus.READY_FOR_PAYMENT:
        raise HTTPException(409, "Invoice must be ready for payment before a payment can be recorded")
    existing = db.scalar(select(Payment).where(Payment.invoice_id == invoice.id))
    if existing:
        raise HTTPException(409, "A payment record already exists for this invoice")
    payment = Payment(
        organization_id=invoice.organization_id, invoice_id=invoice.id,
        amount=invoice.total_amount or Decimal("0.00"), currency=invoice.currency,
        status="recorded", external_reference=payload.payment_reference,
    )
    db.add(payment)
    transition(invoice, InvoiceStatus.PAID)
    audit(db, principal, "invoice.payment_recorded", "invoice", str(invoice.id),
          before={"status": "READY_FOR_PAYMENT"}, after={"status": "PAID", "payment_reference": payload.payment_reference},
          reason=payload.reason)
    db.commit()
    return {**invoice_dict(invoice), "payment": {"id": str(payment.id), "amount": str(payment.amount), "currency": payment.currency, "reference": payment.external_reference, "status": payment.status}}


@app.get(f"{settings.api_prefix}/suppliers")
def suppliers(q: str | None = None, principal: dict = Depends(current_principal), db: Session = Depends(get_db)):
    query = select(Supplier).where(Supplier.organization_id == principal["organization_id"])
    if q:
        query = query.where(Supplier.name.ilike(f"%{q[:100]}%"))
    return [{"id": str(s.id), "name": s.name, "gstin": s.gstin, "email": s.email, "active": s.active}
            for s in db.scalars(query.order_by(Supplier.name)).all()]


@app.post(f"{settings.api_prefix}/suppliers", status_code=201)
def create_supplier(payload: SupplierCreate, principal: dict = Depends(require_roles(Role.organization_admin, Role.finance_operator)), db: Session = Depends(get_db)):
    supplier = Supplier(organization_id=principal["organization_id"], **payload.model_dump())
    db.add(supplier)
    try:
        db.commit()
    except Exception:
        db.rollback()
        raise HTTPException(409, "Supplier already exists or could not be created")
    return {"id": str(supplier.id), "name": supplier.name, "gstin": supplier.gstin, "email": supplier.email}


@app.get(f"{settings.api_prefix}/purchase-orders")
def purchase_orders(q: str | None = None, principal: dict = Depends(current_principal), db: Session = Depends(get_db)):
    query = select(PurchaseOrder).where(PurchaseOrder.organization_id == principal["organization_id"])
    if q:
        query = query.where(PurchaseOrder.number.ilike(f"%{q[:100]}%"))
    return [{"id": str(po.id), "number": po.number, "supplier_id": str(po.supplier_id), "currency": po.currency,
             "total_amount": str(po.total_amount), "remaining_amount": str(po.remaining_amount), "status": po.status}
            for po in db.scalars(query.order_by(PurchaseOrder.created_at.desc())).all()]


@app.get(f"{settings.api_prefix}/analytics/overview")
def analytics(principal: dict = Depends(current_principal), db: Session = Depends(get_db)):
    base = select(Invoice).where(Invoice.organization_id == principal["organization_id"])
    all_invoices = db.scalars(base).all()
    counts = {s.value: sum(1 for i in all_invoices if i.status == s) for s in InvoiceStatus}
    due_soon = sum(1 for i in all_invoices if i.due_date and date.today() <= i.due_date and (i.due_date - date.today()).days <= 7)
    overdue = sum(1 for i in all_invoices if i.due_date and i.due_date < date.today() and i.status not in (InvoiceStatus.PAID, InvoiceStatus.REJECTED))
    return {"total": len(all_invoices), "by_status": counts,
            "pending_review": counts[InvoiceStatus.NEEDS_REVIEW.value] + counts[InvoiceStatus.DUPLICATE_SUSPECTED.value],
            "due_soon": due_soon, "overdue": overdue,
            "total_amount": str(sum((i.total_amount or Decimal("0")) for i in all_invoices))}


@app.get(f"{settings.api_prefix}/audit-events")
def audit_events(page: int = Query(1, ge=1), page_size: int = Query(50, ge=1, le=100), principal: dict = Depends(current_principal), db: Session = Depends(get_db)):
    q = select(AuditEvent).where(AuditEvent.organization_id == principal["organization_id"]).order_by(AuditEvent.created_at.desc())
    total = db.scalar(select(func.count()).select_from(AuditEvent).where(AuditEvent.organization_id == principal["organization_id"])) or 0
    rows = db.scalars(q.offset((page - 1) * page_size).limit(page_size)).all()
    return {"items": [{"id": str(x.id), "actor_id": str(x.actor_id) if x.actor_id else None, "action": x.action, "entity_type": x.entity_type,
                       "entity_id": x.entity_id, "before": x.before, "after": x.after, "reason": x.reason,
                       "created_at": json_safe(x.created_at)} for x in rows],
            "pagination": {"page": page, "page_size": page_size, "total": total}}
