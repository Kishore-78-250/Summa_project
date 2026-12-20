import hashlib
import json
import mimetypes
from pathlib import Path
from uuid import UUID

from app.config import get_settings

SIGNATURES = {
    ".pdf": (b"%PDF-", {"application/pdf"}),
    ".png": (b"\x89PNG\r\n\x1a\n", {"image/png"}),
    ".jpg": (b"\xff\xd8\xff", {"image/jpeg", "image/jpg"}),
    ".jpeg": (b"\xff\xd8\xff", {"image/jpeg", "image/jpg"}),
}


class DocumentStore:
    """Private local store by default; Azure Blob is activated by explicit configuration."""

    def put(self, organization_id: UUID, document_id: UUID, filename: str, content: bytes) -> tuple[str, str]:
        settings = get_settings()
        key = f"{organization_id}/{document_id}/{Path(filename).name}"
        digest = hashlib.sha256(content).hexdigest()
        if settings.blob_mode == "azure":
            from azure.storage.blob import BlobServiceClient, ContentSettings
            client = BlobServiceClient.from_connection_string(settings.azure_storage_connection_string)
            container = client.get_container_client("invoice-documents")
            try:
                container.create_container()
            except Exception:
                pass
            container.upload_blob(key, content, overwrite=False, content_settings=ContentSettings(content_type=mimetypes.guess_type(filename)[0]))
        else:
            target = Path(settings.blob_local_path) / key
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_bytes(content)
        return key, digest

    def signed_url(self, key: str) -> str:
        # Local mode deliberately returns an API route, never a filesystem path.
        return f"/api/v1/documents/{key}"

    def get(self, key: str) -> bytes:
        settings = get_settings()
        if settings.blob_mode == "azure":
            from azure.storage.blob import BlobServiceClient
            client = BlobServiceClient.from_connection_string(settings.azure_storage_connection_string)
            return client.get_blob_client("invoice-documents", key).download_blob().readall()
        path = (Path(settings.blob_local_path) / key).resolve()
        root = Path(settings.blob_local_path).resolve()
        if root not in path.parents:
            raise ValueError("Invalid document key")
        return path.read_bytes()


class ProcessingQueue:
    def enqueue(self, invoice_id: UUID, organization_id: UUID) -> None:
        settings = get_settings()
        message = {"invoice_id": str(invoice_id), "organization_id": str(organization_id)}
        if settings.queue_mode == "azure":
            from azure.servicebus import ServiceBusClient, ServiceBusMessage
            with ServiceBusClient.from_connection_string(settings.azure_service_bus_connection_string) as client:
                with client.get_queue_sender(settings.service_bus_queue) as sender:
                    sender.send_messages(ServiceBusMessage(json.dumps(message)))
            return
        path = Path("./data/queue")
        path.mkdir(parents=True, exist_ok=True)
        marker = path / f"{invoice_id}.json"
        if not marker.exists():
            marker.write_text(json.dumps(message), encoding="utf-8")

    def receive_one(self) -> dict | None:
        settings = get_settings()
        if settings.queue_mode == "azure":
            raise RuntimeError("Azure queue messages must be consumed with consume_one(handler)")
        path = Path("./data/queue")
        if not path.exists():
            return None
        files = sorted(path.glob("*.json"))
        if not files:
            return None
        file = files[0]
        payload = json.loads(file.read_text(encoding="utf-8"))
        file.unlink(missing_ok=True)
        return payload

    def consume_one(self, handler) -> bool:
        settings = get_settings()
        if settings.queue_mode == "azure":
            from azure.servicebus import ServiceBusClient
            with ServiceBusClient.from_connection_string(settings.azure_service_bus_connection_string) as client:
                with client.get_queue_receiver(settings.service_bus_queue, max_wait_time=5) as receiver:
                    messages = receiver.receive_messages(max_message_count=1, max_wait_time=5)
                    if not messages:
                        return False
                    message = messages[0]
                    try:
                        handler(json.loads(str(message)))
                        receiver.complete_message(message)
                    except Exception:
                        receiver.abandon_message(message)
                        raise
                    return True
        path = Path("./data/queue")
        path.mkdir(parents=True, exist_ok=True)
        files = sorted(path.glob("*.json"))
        if not files:
            return False
        file = files[0]
        payload = json.loads(file.read_text(encoding="utf-8"))
        file.unlink(missing_ok=True)
        try:
            handler(payload)
        except Exception:
            attempts = int(payload.get("attempt", 0)) + 1
            if attempts < 3:
                payload["attempt"] = attempts
                (path / f"{payload['invoice_id']}.json").write_text(json.dumps(payload), encoding="utf-8")
            else:
                dead = path / "dead-letter"
                dead.mkdir(parents=True, exist_ok=True)
                (dead / f"{payload['invoice_id']}.json").write_text(json.dumps(payload), encoding="utf-8")
            raise
        return True


def validate_upload(filename: str, content_type: str, content: bytes) -> str:
    suffix = Path(filename).suffix.lower()
    expected = SIGNATURES.get(suffix)
    if not expected or content_type not in expected[1] or not content.startswith(expected[0]):
        raise ValueError("Only valid PDF, JPEG, and PNG documents are accepted")
    if not content:
        raise ValueError("Empty file")
    return content_type


documents = DocumentStore()
queue = ProcessingQueue()
