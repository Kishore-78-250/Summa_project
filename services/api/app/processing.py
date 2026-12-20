import re
from difflib import SequenceMatcher
from decimal import Decimal, InvalidOperation, ROUND_HALF_UP
from datetime import date
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models import AuditEvent, ApprovalTask, DuplicateCandidate, Invoice, InvoiceExtraction, InvoiceStatus, PurchaseOrder, RiskAssessment, Supplier, ValidationResult
from app.extraction import extract_invoice
from app.services import documents

GSTIN_PATTERN = re.compile(r"^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$")
TRANSITIONS = {
    InvoiceStatus.UPLOADED: {InvoiceStatus.PROCESSING, InvoiceStatus.CANCELLED},
    InvoiceStatus.PROCESSING: {InvoiceStatus.NEEDS_REVIEW, InvoiceStatus.PENDING_APPROVAL, InvoiceStatus.DUPLICATE_SUSPECTED, InvoiceStatus.PROCESSING_FAILED},
    InvoiceStatus.PROCESSING_FAILED: {InvoiceStatus.PROCESSING, InvoiceStatus.CANCELLED},
    InvoiceStatus.NEEDS_REVIEW: {InvoiceStatus.PENDING_APPROVAL, InvoiceStatus.REJECTED, InvoiceStatus.CANCELLED},
    InvoiceStatus.DUPLICATE_SUSPECTED: {InvoiceStatus.PENDING_APPROVAL, InvoiceStatus.REJECTED, InvoiceStatus.CANCELLED},
    InvoiceStatus.PENDING_APPROVAL: {InvoiceStatus.APPROVED, InvoiceStatus.REJECTED},
    InvoiceStatus.APPROVED: {InvoiceStatus.READY_FOR_PAYMENT},
    InvoiceStatus.READY_FOR_PAYMENT: {InvoiceStatus.PAID},
}


def transition(invoice: Invoice, new_status: InvoiceStatus) -> None:
    if new_status not in TRANSITIONS.get(invoice.status, set()):
        raise ValueError(f"Invalid invoice transition: {invoice.status.value} -> {new_status.value}")
    invoice.status = new_status


def money(value: str | Decimal | None) -> Decimal | None:
    if value is None:
        return None
    try:
        return Decimal(str(value)).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)
    except InvalidOperation:
        return None


def validate_fields(fields: dict, organization_id: UUID, db: Session) -> dict:
    issues: list[dict] = []
    supplier = None
    supplier_name = fields.get("supplier_name")
    if supplier_name:
        supplier = db.scalar(select(Supplier).where(
            Supplier.organization_id == organization_id,
            Supplier.name.ilike(supplier_name),
            Supplier.active.is_(True),
        ))
    if not supplier:
        issues.append({"code": "SUPPLIER_UNMATCHED", "severity": "warning", "message": "Supplier must be matched or reviewed"})
    gstin = fields.get("gstin")
    if gstin and not GSTIN_PATTERN.fullmatch(gstin.upper()):
        issues.append({"code": "GSTIN_FORMAT_INVALID", "severity": "error", "message": "GSTIN format is invalid; format check is not compliance verification"})
    subtotal, tax, total = (money(fields.get(k)) for k in ("subtotal", "tax_amount", "total_amount"))
    if None in (subtotal, tax, total):
        issues.append({"code": "TOTALS_MISSING", "severity": "error", "message": "Subtotal, tax, and total are required"})
    elif subtotal + tax != total:
        issues.append({"code": "TOTAL_MISMATCH", "severity": "error", "message": "Subtotal plus tax does not equal total"})
    for required in ("invoice_number", "invoice_date", "supplier_name"):
        if not fields.get(required):
            issues.append({"code": "FIELD_MISSING", "field": required, "severity": "error", "message": f"{required} is required"})
    currency = fields.get("currency")
    if currency and not re.fullmatch(r"[A-Z]{3}", currency.upper()):
        issues.append({"code": "CURRENCY_INVALID", "severity": "error", "message": "Currency must be a three-letter ISO code"})
    purchase_order_id = None
    po_number = fields.get("purchase_order_number")
    if po_number:
        po = db.scalar(select(PurchaseOrder).where(
            PurchaseOrder.organization_id == organization_id,
            PurchaseOrder.number.ilike(po_number),
        ))
        if not po:
            issues.append({"code": "PO_UNMATCHED", "severity": "error", "message": "Purchase order could not be matched"})
        else:
            purchase_order_id = str(po.id)
            if supplier and po.supplier_id != supplier.id:
                issues.append({"code": "PO_SUPPLIER_MISMATCH", "severity": "error", "message": "Purchase order supplier does not match invoice supplier"})
            if total is not None and po.remaining_amount < total:
                issues.append({"code": "PO_VALUE_EXCEEDED", "severity": "error", "message": "Invoice total exceeds remaining purchase order value"})
    return {"valid": not any(i["severity"] == "error" for i in issues), "issues": issues,
            "supplier_id": str(supplier.id) if supplier else None, "purchase_order_id": purchase_order_id}


def detect_duplicates(invoice: Invoice, db: Session, persist: bool = False) -> list[dict]:
    candidates = db.scalars(select(Invoice).where(
        Invoice.organization_id == invoice.organization_id,
        Invoice.id != invoice.id,
    )).all()
    found = []
    for other in candidates:
        reasons = []
        score = Decimal("0")
        if invoice.document and other.document and invoice.document.sha256 == other.document.sha256:
            reasons.append("exact_document_hash")
            score = Decimal("1")
        if invoice.normalized_invoice_number and invoice.normalized_invoice_number == other.normalized_invoice_number:
            reasons.append("same_invoice_number")
            score = max(score, Decimal("0.95"))
        elif invoice.normalized_invoice_number and other.normalized_invoice_number:
            similarity = SequenceMatcher(None, invoice.normalized_invoice_number, other.normalized_invoice_number).ratio()
            if similarity >= 0.82:
                reasons.append("similar_invoice_number")
                score = max(score, Decimal(str(round(similarity, 4))))
        if invoice.supplier_id and invoice.supplier_id == other.supplier_id and invoice.total_amount and invoice.total_amount == other.total_amount:
            reasons.append("same_supplier_and_amount")
            score = max(score, Decimal("0.72"))
        if reasons:
            exact_document = bool(invoice.document and other.document and invoice.document.sha256 == other.document.sha256)
            candidate_supplier = db.scalar(select(Supplier).where(Supplier.id == other.supplier_id)) if other.supplier_id else None
            found.append({
                "invoice_id": str(other.id),
                "invoice_number": other.invoice_number,
                "supplier_name": candidate_supplier.name if candidate_supplier else other.supplier_name,
                "invoice_amount": str(other.total_amount) if other.total_amount is not None else None,
                "invoice_date": other.invoice_date.isoformat() if other.invoice_date else None,
                "document_similarity": "1.0000" if exact_document else "0.0000",
                "score": str(score),
                "reasons": reasons,
                "classification": "exact" if exact_document or score >= Decimal("0.95") else "potential",
            })
            exists = db.scalar(select(DuplicateCandidate).where(
                DuplicateCandidate.organization_id == invoice.organization_id,
                DuplicateCandidate.invoice_id == invoice.id,
                DuplicateCandidate.candidate_invoice_id == other.id,
            ))
            if persist and not exists:
                db.add(DuplicateCandidate(
                organization_id=invoice.organization_id,
                invoice_id=invoice.id,
                candidate_invoice_id=other.id,
                score=score,
                reasons=reasons,
                ))
    return found


def process_invoice(db: Session, invoice_id: UUID, organization_id: UUID) -> Invoice:
    invoice = db.scalar(select(Invoice).where(Invoice.id == invoice_id, Invoice.organization_id == organization_id))
    if not invoice:
        raise LookupError("Invoice not found")
    if invoice.status in (InvoiceStatus.NEEDS_REVIEW, InvoiceStatus.PENDING_APPROVAL, InvoiceStatus.DUPLICATE_SUSPECTED):
        return invoice
    if invoice.status not in (InvoiceStatus.UPLOADED, InvoiceStatus.PROCESSING_FAILED):
        raise ValueError("Invoice is not eligible for processing")
    transition(invoice, InvoiceStatus.PROCESSING)
    # Unknown values remain null; local extraction only consumes labelled text.
    fields = invoice.extraction or {}
    ocr_issue = None
    if invoice.document and not fields.get("human_corrections"):
        try:
            fields, _ = extract_invoice(
                documents.get(invoice.document.blob_key),
                invoice.document.filename,
                invoice.document.content_type,
            )
            invoice.extraction = fields
        except Exception:
            ocr_issue = {"code": "OCR_UNAVAILABLE", "severity": "warning", "message": "OCR or text extraction is unavailable for this document; human review is required"}
            fields = {}
    validation = validate_fields(fields, organization_id, db)
    if ocr_issue:
        validation["issues"].append(ocr_issue)
    invoice.validation = validation
    invoice.invoice_number = fields.get("invoice_number")
    invoice.supplier_name = fields.get("supplier_name")
    invoice.invoice_date = date.fromisoformat(fields["invoice_date"]) if fields.get("invoice_date") else None
    invoice.due_date = date.fromisoformat(fields["due_date"]) if fields.get("due_date") else None
    invoice.subtotal = money(fields.get("subtotal"))
    invoice.tax_amount = money(fields.get("tax_amount"))
    invoice.total_amount = money(fields.get("total_amount"))
    invoice.currency = fields.get("currency") or invoice.currency
    invoice.gstin = fields.get("gstin")
    if validation["purchase_order_id"]:
        invoice.purchase_order_id = UUID(validation["purchase_order_id"])
    if fields.get("extractor_provider") or fields.get("raw_ocr_text"):
        db.add(InvoiceExtraction(
            organization_id=organization_id,
            invoice_id=invoice.id,
            provider=fields.get("extractor_provider") or fields.get("ocr_provider") or "local",
            model_version=fields.get("extractor_version"),
            raw_ocr_text=fields.get("raw_ocr_text"),
            raw_output={k: v for k, v in fields.items() if k != "raw_ocr_text"},
            confidence=fields.get("field_confidence", {}),
            corrections=fields.get("human_corrections", {}),
        ))
    if validation["supplier_id"]:
        invoice.supplier_id = UUID(validation["supplier_id"])
    invoice.normalized_invoice_number = (fields.get("invoice_number") or "").strip().upper() or None
    db.add(ValidationResult(organization_id=organization_id, invoice_id=invoice.id, result=validation))
    duplicates = detect_duplicates(invoice, db, persist=True)
    if duplicates:
        transition(invoice, InvoiceStatus.DUPLICATE_SUSPECTED)
    elif validation["valid"] and not any(i["severity"] == "warning" for i in validation["issues"]):
        transition(invoice, InvoiceStatus.PENDING_APPROVAL)
        db.add(ApprovalTask(organization_id=organization_id, invoice_id=invoice.id, status="pending"))
    else:
        transition(invoice, InvoiceStatus.NEEDS_REVIEW)
    risk_flags = [issue["code"] for issue in validation["issues"]]
    if invoice.total_amount is not None and invoice.total_amount >= Decimal("1000000"):
        risk_flags.append("UNUSUALLY_HIGH_AMOUNT")
    if invoice.total_amount is not None and invoice.total_amount == invoice.total_amount.quantize(Decimal("1000")):
        risk_flags.append("ROUNDED_AMOUNT")
    invoice.risk_level = "high" if any(i["severity"] == "error" for i in validation["issues"]) else ("medium" if duplicates or risk_flags else "low")
    db.add(RiskAssessment(
        organization_id=organization_id,
        invoice_id=invoice.id,
        risk_level=invoice.risk_level,
        flags=risk_flags,
    ))
    db.add(AuditEvent(
        organization_id=organization_id,
        actor_id=None,  # Worker actor is a system identity; no user impersonation.
        action="invoice.processed",
        entity_type="invoice",
        entity_id=str(invoice.id),
        before={},
        after={"status": invoice.status.value, "validation": validation},
    ))
    db.commit()
    db.refresh(invoice)
    return invoice
