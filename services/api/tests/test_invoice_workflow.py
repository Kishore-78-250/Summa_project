from fastapi.testclient import TestClient
from sqlalchemy import create_engine, select
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from app.database import Base, get_db
from app.main import app
from app.models import AuditEvent, Membership, Organization, Payment, Role, Supplier, User
from app.processing import process_invoice
from app.security import hash_password


def test_full_workflow_from_upload_to_recorded_payment(monkeypatch):
    engine = create_engine("sqlite://", connect_args={"check_same_thread": False}, poolclass=StaticPool)
    Base.metadata.create_all(engine)
    TestingSession = sessionmaker(bind=engine, expire_on_commit=False)
    with TestingSession() as db:
        org = Organization(name="Workflow Tenant")
        user = User(email="admin@example.test", display_name="Admin", password_hash=hash_password("test-password"))
        db.add_all([org, user])
        db.flush()
        db.add(Membership(organization_id=org.id, user_id=user.id, role=Role.organization_admin))
        db.add(Supplier(organization_id=org.id, name="Acme Office Supplies", gstin="29ABCDE1234F1Z5"))
        db.commit()
        org_id = org.id

    def override_db():
        with TestingSession() as db:
            yield db

    app.dependency_overrides[get_db] = override_db
    monkeypatch.setattr("app.main.bootstrap_local", lambda: None)
    monkeypatch.setattr("app.main.documents.put", lambda organization_id, document_id, filename, content: ("safe/key.pdf", "a" * 64))
    monkeypatch.setattr("app.main.queue.enqueue", lambda invoice_id, organization_id: None)
    try:
        with TestClient(app) as client:
            login = client.post("/api/v1/auth/login", json={"email": "admin@example.test", "password": "test-password"})
            assert login.status_code == 200
            auth = {"Authorization": f"Bearer {login.json()['access_token']}"}

            upload = client.post(
                "/api/v1/invoices/upload", headers={**auth, "Idempotency-Key": "workflow-0001"},
                files={"file": ("invoice.pdf", b"%PDF-1.4 workflow smoke", "application/pdf")},
            )
            assert upload.status_code == 202
            invoice_id = upload.json()["invoice"]["id"]

            # The worker is a separate process; run its entry point against the same database.
            with TestingSession() as db:
                processed = process_invoice(db, __import__("uuid").UUID(invoice_id), org_id)
                assert processed.status.value == "NEEDS_REVIEW"

            correction = client.patch(
                f"/api/v1/invoices/{invoice_id}?reason=Verified against source document", headers=auth,
                json={
                    "invoice_number": "INV-WF-1", "supplier_name": "Acme Office Supplies",
                    "invoice_date": "2026-12-01", "due_date": "2026-12-31", "gstin": "29ABCDE1234F1Z5",
                    "currency": "INR", "subtotal": "10000.00", "tax_amount": "1800.00", "total_amount": "11800.00",
                },
            )
            assert correction.status_code == 200
            assert correction.json()["validation"]["valid"] is True

            review = client.post(f"/api/v1/invoices/{invoice_id}/review", headers=auth,
                                 json={"decision": "submit_for_approval", "reason": "Evidence reviewed"})
            assert review.status_code == 200
            assert review.json()["status"] == "PENDING_APPROVAL"

            approve = client.post(f"/api/v1/invoices/{invoice_id}/approve", headers=auth, json={"reason": "Approved per policy"})
            assert approve.status_code == 200
            assert approve.json()["status"] == "APPROVED"

            ready = client.post(f"/api/v1/invoices/{invoice_id}/ready-for-payment", headers=auth, json={"reason": "Released to payment run"})
            assert ready.status_code == 200
            assert ready.json()["status"] == "READY_FOR_PAYMENT"

            paid = client.post(f"/api/v1/invoices/{invoice_id}/record-payment", headers=auth,
                               json={"reason": "Bank transfer confirmed", "payment_reference": "UTR-123456"})
            assert paid.status_code == 200
            assert paid.json()["status"] == "PAID"
            assert paid.json()["payment"]["reference"] == "UTR-123456"

            replay = client.post(f"/api/v1/invoices/{invoice_id}/record-payment", headers=auth,
                                 json={"reason": "Duplicate attempt", "payment_reference": "UTR-123456"})
            assert replay.status_code == 409
    finally:
        app.dependency_overrides.clear()

    with TestingSession() as db:
        assert len(db.scalars(select(Payment)).all()) == 1
        actions = {e.action for e in db.scalars(select(AuditEvent)).all()}
        assert {"invoice.uploaded", "invoice.processed", "invoice.corrected", "invoice.review.submit_for_approval",
                "invoice.approved", "invoice.ready_for_payment", "invoice.payment_recorded"} <= actions
        Base.metadata.drop_all(engine)
