import uuid

from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from app.database import Base, get_db
from app.main import app
from app.models import Invoice, InvoiceStatus, Membership, Organization, Role, User
from app.security import hash_password


def test_login_tenant_scoping_upload_idempotency_and_rbac(monkeypatch):
    engine = create_engine("sqlite://", connect_args={"check_same_thread": False}, poolclass=StaticPool)
    Base.metadata.create_all(engine)
    TestingSession = sessionmaker(bind=engine, expire_on_commit=False)
    with TestingSession() as db:
        org = Organization(name="Tenant A")
        other_org = Organization(name="Tenant B")
        user = User(email="operator@example.test", display_name="Operator", password_hash=hash_password("test-password"))
        db.add_all([org, other_org, user])
        db.flush()
        db.add_all([
            Membership(organization_id=org.id, user_id=user.id, role=Role.finance_operator),
            Membership(organization_id=other_org.id, user_id=user.id, role=Role.finance_operator),
        ])
        db.commit()
        org_id, other_org_id = str(org.id), str(other_org.id)

    def override_db():
        with TestingSession() as db:
            yield db
    app.dependency_overrides[get_db] = override_db
    monkeypatch.setattr("app.main.documents.put", lambda organization_id, document_id, filename, content: ("safe/key.pdf", "a" * 64))
    enqueued = []
    monkeypatch.setattr("app.main.queue.enqueue", lambda invoice_id, organization_id: enqueued.append((invoice_id, organization_id)))
    try:
        with TestClient(app) as client:
            response = client.post("/api/v1/auth/login", json={"email": "operator@example.test", "password": "test-password", "organization_id": org_id})
            assert response.status_code == 200
            token = response.json()["access_token"]
            other_response = client.post("/api/v1/auth/login", json={"email": "operator@example.test", "password": "test-password", "organization_id": other_org_id})
            assert other_response.status_code == 200
            other_token = other_response.json()["access_token"]
            no_auth = client.get("/api/v1/invoices")
            assert no_auth.status_code == 401
            with_auth = client.get("/api/v1/invoices", headers={"Authorization": f"Bearer {token}"})
            assert with_auth.status_code == 200
            headers = {"Authorization": f"Bearer {token}", "Idempotency-Key": "test-upload-0001"}
            invalid = client.post("/api/v1/invoices/upload", headers=headers, files={"file": ("sample.pdf", b"not a pdf", "application/pdf")})
            assert invalid.status_code == 415
            upload = client.post("/api/v1/invoices/upload", headers=headers, files={"file": ("sample.pdf", b"%PDF-1.4 test", "application/pdf")})
            assert upload.status_code == 202
            invoice_id = upload.json()["invoice"]["id"]
            replay = client.post("/api/v1/invoices/upload", headers=headers, files={"file": ("sample.pdf", b"%PDF-1.4 test", "application/pdf")})
            assert replay.status_code == 202
            assert replay.json()["replayed"] is True
            assert replay.json()["invoice"]["id"] == invoice_id
            other_headers = {"Authorization": f"Bearer {other_token}"}
            assert client.get(f"/api/v1/invoices/{invoice_id}", headers=other_headers).status_code == 404
            assert client.post(f"/api/v1/invoices/{invoice_id}/approve", headers=other_headers, json={"reason": "checked"}).status_code == 403
            assert len(enqueued) == 2  # A retry re-enqueues an unprocessed idempotent upload.
    finally:
        app.dependency_overrides.clear()
        Base.metadata.drop_all(engine)
