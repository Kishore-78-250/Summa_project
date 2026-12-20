import logging
import time
from uuid import UUID

from sqlalchemy import select

from app.database import SessionLocal
from app.models import Invoice, InvoiceStatus
from app.processing import process_invoice
from app.services import queue

logging.basicConfig(level=logging.INFO)
logger = logging.getLogger("invoice-worker")


def process_message(message: dict) -> None:
    invoice_id, organization_id = UUID(message["invoice_id"]), UUID(message["organization_id"])
    try:
        with SessionLocal() as db:
            process_invoice(db, invoice_id, organization_id)
    except LookupError:
        # Poison message: the invoice is not in this database (often API and worker
        # pointing at different DATABASE_URLs). Retrying cannot fix it.
        logger.warning(
            "Dropping queue message for invoice %s: not found in this database. "
            "Check that the API and worker use the same DATABASE_URL.", invoice_id,
        )
        return
    except ValueError as error:
        logger.warning("Dropping queue message for invoice %s: %s", invoice_id, error)
        return
    except Exception:
        with SessionLocal() as db:
            invoice = db.scalar(select(Invoice).where(Invoice.id == invoice_id, Invoice.organization_id == organization_id))
            if invoice and invoice.status in (InvoiceStatus.UPLOADED, InvoiceStatus.PROCESSING_FAILED):
                invoice.status = InvoiceStatus.PROCESSING_FAILED
                db.commit()
        raise
    logger.info("Processed invoice %s", invoice_id)


def run_once() -> bool:
    try:
        return queue.consume_one(process_message)
    except Exception:
        logger.exception("Invoice processing failed")
    return True


if __name__ == "__main__":
    while True:
        if not run_once():
            time.sleep(2)
