import uuid
from decimal import Decimal

from sqlalchemy import create_engine
from sqlalchemy.orm import Session
from sqlalchemy.pool import StaticPool

from app.database import Base
from app.models import Invoice, InvoiceStatus, Organization, Supplier
from app.processing import process_invoice, validate_fields


def make_db():
    engine = create_engine("sqlite://", connect_args={"check_same_thread": False}, poolclass=StaticPool)
    Base.metadata.create_all(engine)
    return Session(engine)


def test_decimal_validation_and_supplier_scoping():
    db = make_db()
    org = Organization(name="A")
    other = Organization(name="B")
    db.add_all([org, other])
    db.flush()
    db.add(Supplier(organization_id=org.id, name="Acme", active=True))
    db.commit()
    result = validate_fields({
        "supplier_name": "Acme", "invoice_number": "INV-1", "invoice_date": "2026-01-01",
        "subtotal": "10.10", "tax_amount": "1.90", "total_amount": "12.00",
    }, org.id, db)
    assert result["valid"] is True
    scoped = validate_fields({
        "supplier_name": "Acme", "invoice_number": "INV-1", "invoice_date": "2026-01-01",
        "subtotal": "10.10", "tax_amount": "1.90", "total_amount": "12.00",
    }, other.id, db)
    assert scoped["supplier_id"] is None
    db.close()


def test_invalid_totals_route_to_review_and_processing_is_idempotent():
    db = make_db()
    org = Organization(name="Tenant")
    db.add(org)
    db.flush()
    invoice = Invoice(
        organization_id=org.id, idempotency_key="upload-0001", status=InvoiceStatus.UPLOADED,
        extraction={"invoice_number": "AB-1", "supplier_name": "Unknown", "invoice_date": "2026-01-01",
                    "subtotal": "12.00", "tax_amount": "1.00", "total_amount": "99.00"},
    )
    db.add(invoice)
    db.commit()
    result = process_invoice(db, invoice.id, org.id)
    assert result.status == InvoiceStatus.NEEDS_REVIEW
    assert any(issue["code"] == "TOTAL_MISMATCH" for issue in result.validation["issues"])
    result_again = process_invoice(db, invoice.id, org.id)
    assert result_again.id == invoice.id
    db.close()


def test_worker_rejects_cross_tenant_lookup():
    db = make_db()
    org = Organization(name="One")
    other = Organization(name="Two")
    db.add_all([org, other])
    db.flush()
    invoice = Invoice(organization_id=org.id, idempotency_key="upload-0002", status=InvoiceStatus.UPLOADED)
    db.add(invoice)
    db.commit()
    try:
        process_invoice(db, invoice.id, other.id)
        assert False, "tenant-crossing lookup must fail"
    except LookupError:
        pass
    db.close()
