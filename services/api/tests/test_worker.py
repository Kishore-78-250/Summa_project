import uuid

import pytest

from app.worker import process_message


class DummySession:
    def __enter__(self):
        return self

    def __exit__(self, *args):
        return False


@pytest.mark.parametrize("error", [
    LookupError("Invoice not found"),
    ValueError("Invoice is not eligible for processing"),
])
def test_poison_queue_message_is_dropped_without_retry(monkeypatch, error):
    monkeypatch.setattr("app.worker.SessionLocal", lambda: DummySession())

    def fail(db, invoice_id, organization_id):
        raise error

    monkeypatch.setattr("app.worker.process_invoice", fail)
    # Swallowing the error lets the queue mark the message consumed instead of retrying forever.
    process_message({"invoice_id": str(uuid.uuid4()), "organization_id": str(uuid.uuid4())})
