#!/usr/bin/env python3
"""Run the legacy Python evidence agents against one Run in a disposable workspace.

The source scripts are copied byte-for-byte first, then only hard-coded path
constants in the copies are redirected into the per-run sandbox. App Run data
is transformed into the legacy input files; originals and source project data
are never written by this bridge.
"""

from __future__ import annotations

import base64
import hashlib
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import traceback
from pathlib import Path

RUN_ID_RE = re.compile(r"^run-[A-Za-z0-9-]{8,100}$")
SHA256_RE = re.compile(r"^[a-fA-F0-9]{64}$")
AGENT_FILES = {
    "agent2": "agent2_slip_miner.py",
    "agent3": "agent3_forensic_linguistics_miner.py",
    "agent4": "agent4_court_indictment_packager.py",
    "agent5": "agent5_chronological_11d_timeline.py",
    "agent6": "agent6_president_supreme_court.py",
}
MAX_SOURCE_IMAGE_BYTES = 18 * 1024 * 1024
MAX_TOTAL_IMAGE_BYTES = 24 * 1024 * 1024


def sha256_bytes(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def clean_unicode(value: object) -> object:
    if isinstance(value, str):
        return value.encode("utf-8", errors="replace").decode("utf-8")
    if isinstance(value, list):
        return [clean_unicode(item) for item in value]
    if isinstance(value, dict):
        return {clean_unicode(key): clean_unicode(item) for key, item in value.items()}
    return value


def write_json(path: Path, value: object) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(value, ensure_ascii=False, indent=2), encoding="utf-8")


def text_value(field: object) -> str:
    if isinstance(field, dict):
        if field.get("status") in ("NOT_FOUND", "UNCERTAIN"):
            return ""
        value = field.get("value")
        return "" if value is None else str(value)
    return "" if field is None else str(field)


def validate_run(run: object) -> tuple[dict, list[str]]:
    errors: list[str] = []
    if not isinstance(run, dict):
        return {}, ["RUN_OBJECT_REQUIRED"]
    if run.get("schema_version") != "digital-evidence.timeline-run.v1":
        errors.append("RUN_SCHEMA_VERSION")
    run_id = run.get("run_id")
    if not isinstance(run_id, str) or not RUN_ID_RE.fullmatch(run_id):
        errors.append("RUN_ID_INVALID")
    sources = run.get("sources")
    events = run.get("events")
    messages = run.get("chat_messages")
    if not isinstance(sources, list) or not isinstance(events, list) or not isinstance(messages, list):
        errors.append("RUN_COLLECTIONS_REQUIRED")
        return run, errors
    source_ids = {s.get("evidence_id") for s in sources if isinstance(s, dict)}
    for index, event in enumerate(events):
        if not isinstance(event, dict) or not isinstance(event.get("source"), dict):
            errors.append(f"EVENT_INVALID_{index}")
        elif event["source"].get("evidence_id") not in source_ids:
            errors.append(f"EVENT_SOURCE_UNKNOWN_{index}")
    for index, message in enumerate(messages):
        if not isinstance(message, dict) or message.get("source_evidence_id") not in source_ids or not isinstance(message.get("text"), str):
            errors.append(f"CHAT_MESSAGE_INVALID_{index}")
    return run, errors


def map_transactions(run: dict) -> list[dict]:
    records = []
    for event in run.get("events", []):
        if not isinstance(event, dict) or event.get("kind") != "TRANSACTION_CANDIDATE":
            continue
        fields = event.get("fields") or {}
        source = event.get("source") or {}
        records.append({
            "transaction_id": event.get("transaction_id") or event.get("event_id"),
            "file": source.get("file_name") or "unknown",
            "path": None,
            "has_slip": True,
            "recipient": text_value(fields.get("receiver_name")) or "ไม่พบชื่อผู้รับ",
            "amount": text_value(fields.get("amount")) or "-",
            "ref_no": text_value(fields.get("reference_no")) or "-",
            "bank": text_value(fields.get("receiver_bank")) or "ไม่ระบุธนาคาร",
            "target_account": text_value(fields.get("receiver_account")) or "-",
            "datetime": " ".join(filter(None, [text_value(fields.get("date")), text_value(fields.get("time"))])) or event.get("occurred_at") or "-",
            "memo": text_value(fields.get("memo")) or "-",
            "full_snippet": None,
            "source_evidence_id": source.get("evidence_id"),
            "source_sha256": source.get("sha256"),
            "source_page": source.get("page_number"),
            "source_bounds": source.get("bounds"),
            "review_status": event.get("review_status") or "REVIEW_REQUIRED",
        })
    return records


def map_people(transactions: list[dict]) -> list[dict]:
    people: dict[str, dict] = {}
    for transaction in transactions:
        name = transaction.get("recipient") or ""
        if not name or name == "ไม่พบชื่อผู้รับ":
            continue
        person = people.setdefault(name, {
            "id": f"person-{len(people) + 1}", "name": name,
            "slips_count": 0, "total_amount": 0.0, "total_amount_formatted": "0.00 บาท",
            "accounts": [], "banks": [], "sample_files": [],
        })
        person["slips_count"] += 1
        try:
            person["total_amount"] += float(str(transaction.get("amount", "")).replace(",", "").replace(" บาท", ""))
        except ValueError:
            pass
        for key, out_key in (("target_account", "accounts"), ("bank", "banks"), ("file", "sample_files")):
            value = transaction.get(key)
            if value and value not in ("-", "ไม่ระบุธนาคาร") and value not in person[out_key]:
                person[out_key].append(value)
    for person in people.values():
        person["total_amount_formatted"] = f"{person['total_amount']:,.2f} บาท"
    return list(people.values())


def map_counts(run: dict, transactions: list[dict]) -> list[dict]:
    messages_by_source: dict[str, list[dict]] = {}
    for message in run.get("chat_messages", []):
        messages_by_source.setdefault(message.get("source_evidence_id"), []).append(message)
    counts = []
    for index, event in enumerate(run.get("events", []), start=1):
        if not isinstance(event, dict) or event.get("kind") != "TRANSACTION_CANDIDATE":
            continue
        source = event.get("source") or {}
        fields = event.get("fields") or {}
        related = messages_by_source.get(source.get("evidence_id"), [])
        transaction = next((item for item in transactions if item.get("source_evidence_id") == source.get("evidence_id")), {})
        counts.append({
            "person": transaction.get("recipient") or "",
            "person_role": "ยังไม่ระบุ",
            "count_title": event.get("title") or f"รายการ {len(counts) + 1}",
            "count_no": f"รายการ {len(counts) + 1}",
            "ref": source.get("file_name") or "",
            "chat": "\n".join(m.get("text", "") for m in related),
            "analysis": "",
            "datetime": event.get("occurred_at") or "",
            "amount": text_value(fields.get("amount")),
            "slip": "",
            "codex_laws": [],
            "smoking_gun": "",
            "counter": "",
            "court_action": "",
            "img_p1": source.get("file_name") or "",
            "has_p2": False,
            "source_evidence_id": source.get("evidence_id"),
            "source_sha256": source.get("sha256"),
            "source_page": source.get("page_number"),
            "source_bounds": source.get("bounds"),
            "review_status": event.get("review_status") or "REVIEW_REQUIRED",
        })
    return counts


def map_run_timeline(run: dict) -> list[dict]:
    messages_by_source: dict[str, list[dict]] = {}
    for message in run.get("chat_messages", []):
        messages_by_source.setdefault(message.get("source_evidence_id"), []).append(message)
    output = []
    for index, event in enumerate(run.get("events", []), start=1):
        if not isinstance(event, dict) or event.get("kind") != "TRANSACTION_CANDIDATE":
            continue
        source = event.get("source") or {}
        fields = event.get("fields") or {}
        amount_field = fields.get("amount") if isinstance(fields.get("amount"), dict) else {}
        reference = {"evidence_id": source.get("evidence_id"), "file_name": source.get("file_name"), "sha256": source.get("sha256"), "page_number": source.get("page_number"), "bounds": source.get("bounds")}
        related = messages_by_source.get(source.get("evidence_id"), [])
        dims = {
            "dim_1_event_seq": {"value": event.get("sequence", index), "status": "EXTRACTED", "provenance": "run_event"},
            "dim_2_source_reference": {"value": reference, "status": "EXTRACTED" if reference["sha256"] else "PARTIAL", "provenance": "run_source"},
            "dim_3_chat_context": {"value": [m.get("text", "") for m in related] or None, "status": "EXTRACTED" if related else "NOT_FOUND", "provenance": "run_chat_ocr"},
            "dim_4_analysis": {"value": None, "status": "NOT_ASSESSED", "provenance": "not_generated"},
            "dim_5_datetime": {"value": event.get("occurred_at") or None, "status": "EXTRACTED" if event.get("occurred_at") else "NOT_FOUND", "provenance": "run_ocr"},
            "dim_6_amount": {"value": text_value(amount_field) or None, "status": amount_field.get("status", "NOT_FOUND"), "provenance": "run_ocr"},
            "dim_7_slip_transaction": {"value": fields, "status": event.get("review_status") or "REVIEW_REQUIRED", "provenance": "run_transaction_candidate"},
            "dim_8_law_reference": {"value": None, "status": "NOT_ASSESSED", "provenance": "not_generated"},
            "dim_9_chat_slip_link": {"value": None, "status": "NOT_ASSESSED", "provenance": "not_generated"},
            "dim_10_counterpoint": {"value": None, "status": "NOT_ASSESSED", "provenance": "not_generated"},
            "dim_11_court_action": {"value": None, "status": "NOT_ASSESSED", "provenance": "not_generated"},
        }
        output.append({"run_id": run["run_id"], "event_id": event.get("event_id"), "title": event.get("title"), "status": event.get("review_status") or "REVIEW_REQUIRED", "source": reference, "dimensions": dims})
    return output


def make_legacy_copy(source: Path, target: Path, replacements: list[tuple[str, str]]) -> dict:
    raw = source.read_bytes()
    source_hash = sha256_bytes(raw)
    text = raw.decode("utf-8-sig")
    for variable, new in replacements:
        pattern = rf"(?m)^(\s*{re.escape(variable)}\s*=\s*r?)(['\"])[^'\"]*\2\s*$"
        text, count = re.subn(pattern, lambda match: f"{match.group(1)}{match.group(2)}{new}{match.group(2)}", text)
        if count > 1:
            raise ValueError(f"LEGACY_PATH_VARIABLE_DUPLICATED:{variable}")
    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_text(text, encoding="utf-8")
    return {"source_file": source.name, "source_sha256": source_hash, "sandbox_copy_sha256": sha256_bytes(target.read_bytes())}


def run_script(script: Path, cwd: Path) -> tuple[bool, str]:
    try:
        child_env = {**os.environ, "PYTHONIOENCODING": "utf-8", "PYTHONUTF8": "1"}
        result = subprocess.run([sys.executable, str(script)], cwd=str(cwd), env=child_env, capture_output=True, text=True, encoding="utf-8", errors="replace", timeout=90, check=False)
    except subprocess.TimeoutExpired:
        return False, "AGENT_TIMEOUT"
    except Exception as error:  # noqa: BLE001 - report per-agent failure and continue safely
        return False, f"AGENT_START_FAILED:{type(error).__name__}"
    if result.returncode != 0:
        detail = (result.stderr or result.stdout).strip().replace("\r", " ").replace("\n", " ")[:600]
        return False, f"AGENT_EXIT_{result.returncode}:{detail}"
    return True, (result.stdout.strip().splitlines()[-1] if result.stdout.strip() else "COMPLETED")[:400]


def main() -> int:
    try:
        incoming = json.load(sys.stdin)
        clean_input = clean_unicode(incoming)
        run, errors = validate_run(clean_input.get("run") if isinstance(clean_input, dict) else None)
        if errors:
            json.dump({"error": "RUN_INVALID", "details": errors}, sys.stdout, ensure_ascii=False)
            return 2

        root_value = os.environ.get("EVIDENCE_AGENT_ROOT", "")
        if not root_value.strip():
            json.dump({"error": "AGENT_ROOT_NOT_CONFIGURED"}, sys.stdout, ensure_ascii=False)
            return 3
        agent_root = Path(root_value).resolve()
        missing = [name for name in AGENT_FILES.values() if not (agent_root / name).is_file()]
        if missing:
            json.dump({"error": "AGENT_SOURCE_MISSING", "missing": missing}, sys.stdout, ensure_ascii=False)
            return 3

        run_id = run["run_id"]
        source_by_id = {source["evidence_id"]: source for source in run.get("sources", []) if isinstance(source, dict) and source.get("evidence_id")}
        transaction_source_ids = {
            event.get("source", {}).get("evidence_id")
            for event in run.get("events", [])
            if isinstance(event, dict) and event.get("kind") == "TRANSACTION_CANDIDATE" and isinstance(event.get("source"), dict)
        }
        source_images = incoming.get("source_images", []) if isinstance(incoming, dict) else []
        if not isinstance(source_images, list):
            source_images = []
        accepted_images: list[tuple[dict, bytes]] = []
        total_image_bytes = 0
        for item in source_images:
            if not isinstance(item, dict) or item.get("evidence_id") not in transaction_source_ids or item.get("evidence_id") not in source_by_id:
                continue
            if not isinstance(item.get("content_base64"), str):
                continue
            try:
                image = base64.b64decode(item["content_base64"], validate=True)
            except Exception:
                continue
            if len(image) == 0 or len(image) > MAX_SOURCE_IMAGE_BYTES:
                continue
            total_image_bytes += len(image)
            if total_image_bytes > MAX_TOTAL_IMAGE_BYTES:
                accepted_images = []
                break
            accepted_images.append((item, image))

        with tempfile.TemporaryDirectory(prefix="digital-evidence-agent-run-") as temp_name:
            sandbox = Path(temp_name)
            edok = sandbox / "EDOK_NUI"
            vector = edok / "VECTOR_EVIDENCE"
            artifact = sandbox / "artifacts"
            slip_dir = sandbox / "slips"
            for folder in (edok, vector, artifact, slip_dir):
                folder.mkdir(parents=True, exist_ok=True)
            (vector / "VECTOR_EVIDENCE_DASHBOARD.html").write_text("<!doctype html><html><body></body></html>", encoding="utf-8")

            for index, (item, image) in enumerate(accepted_images, start=1):
                safe_name = re.sub(r"[^A-Za-z0-9._-]", "_", Path(str(item.get("file_name") or f"source-{index}.png")).name)[:100]
                (slip_dir / f"{index:04d}-{safe_name}").write_bytes(image)

            transactions = map_transactions(run)
            people = map_people(transactions)
            counts = map_counts(run, transactions)
            transcript_lines = []
            for message in run.get("chat_messages", []):
                time = str(message.get("time") or "")
                clock = time if re.fullmatch(r"\d{1,2}:\d{2}", time) else ""
                sender = str(message.get("sender") or "")
                text = str(message.get("text") or "").replace("\r", " ").replace("\n", " ")
                file_name = str(message.get("file_name") or "")
                transcript_lines.append(f"* [{clock}] **{sender}: {text}** *(ไฟล์: `{file_name}`)*")
            (edok / "MASTER_TRANSCRIPT_CHRONOLOGICAL.md").write_text("\n".join(transcript_lines), encoding="utf-8")
            write_json(edok / "BENEFICIARY_TRANSACTION_RECORDS.json", transactions)
            write_json(edok / "BENEFICIARY_ALL_RECIPIENTS.json", people)
            write_json(edok / "ALL_DISCOVERED_INDIVIDUALS.json", people)
            write_json(edok / "EVIDENCE_COUNTS_30.json", counts)
            write_json(edok / "RUN_SOURCE_MAP.json", {"run_id": run_id, "sources": run.get("sources", []), "events": run.get("events", [])})

            vault_path = sandbox / "evidence_vault.jsonl"
            with vault_path.open("w", encoding="utf-8", newline="\n") as vault:
                messages_by_source: dict[str, list[str]] = {}
                for message in run.get("chat_messages", []):
                    messages_by_source.setdefault(message.get("source_evidence_id"), []).append(str(message.get("text") or ""))
                for source in run.get("sources", []):
                    record = {
                        "schema_version": "digital-evidence.vault-sidecar.v1",
                        "run_id": run_id,
                        "evidence_id": source.get("evidence_id"),
                        "file_name": source.get("file_name"),
                        "sha256": source.get("sha256") if SHA256_RE.fullmatch(str(source.get("sha256") or "")) else None,
                        "page_num": None,
                        "text": "\n".join(messages_by_source.get(source.get("evidence_id"), [])) or None,
                        "text_status": "EXTRACTED" if messages_by_source.get(source.get("evidence_id")) else "NOT_FOUND",
                        "provenance": "digital_evidence_run",
                    }
                    vault.write(json.dumps(record, ensure_ascii=False) + "\n")

            old_edok = str(edok)
            old_root = str(sandbox)
            old_artifact = str(artifact)
            old_slip = str(slip_dir)
            replacements = [
                ("WORKSPACE_DIR", old_edok),
                ("BASE_DIR", old_root),
                ("ARTIFACT_DIR", old_artifact),
                ("SLIP_DIR", old_slip),
            ]
            source_hashes = {}
            statuses = []
            stages = [
                {"agent_id": "agent1_vault", "name": "Vault sidecar จาก Run", "status": "COMPLETED", "run_id": run_id, "source_file": "evidence_vault.jsonl", "records": len(run.get("sources", []))},
            ]
            for agent_id, file_name in AGENT_FILES.items():
                original = agent_root / file_name
                sandbox_script = sandbox / "agents" / file_name
                source_hashes[agent_id] = make_legacy_copy(original, sandbox_script, replacements)
                if agent_id == "agent3":
                    write_json(edok / "AGENT3_INPUT_SOURCE_MAP.json", {"run_id": run_id, "messages": run.get("chat_messages", [])})
                if agent_id == "agent4":
                    write_json(edok / "ALL_DISCOVERED_INDIVIDUALS.json", people)
                ok, detail = run_script(sandbox_script, sandbox)
                statuses.append({"agent_id": agent_id, "status": "COMPLETED" if ok else "FAILED", "detail": detail})
                stages.append({"agent_id": agent_id, "name": file_name, "status": "COMPLETED" if ok else "FAILED", "run_id": run_id, "source_sha256": source_hashes[agent_id]["source_sha256"], "sandbox_copy_sha256": source_hashes[agent_id]["sandbox_copy_sha256"], "detail": detail})
                if agent_id == "agent2":
                    records_path = edok / "BENEFICIARY_TRANSACTION_RECORDS.json"
                    if records_path.exists():
                        shutil.copy2(records_path, edok / "AGENT2_IMAGE_CROSSCHECK_RECORDS.json")
                    # Downstream scripts must consume the app Run, not Agent 2's
                    # independent OCR guesses; retain the cross-check separately.
                    write_json(records_path, transactions)
                if agent_id == "agent3":
                    # Agent 3 uses case-specific canned catalogues; preserve its
                    # transcript-derived signals, but discard canned smoking guns.
                    evidence_path = edok / "FORENSIC_CHAT_EVIDENCE_DATA.json"
                    if evidence_path.exists():
                        try:
                            evidence_data = json.loads(evidence_path.read_text(encoding="utf-8"))
                            evidence = evidence_data.get("evidence", {})
                            if isinstance(evidence, dict):
                                evidence["smoking_guns"] = []
                                evidence_data["summary_counts"] = {key: len(value) for key, value in evidence.items() if isinstance(value, list)}
                                write_json(evidence_path, evidence_data)
                        except (json.JSONDecodeError, OSError):
                            pass
                if agent_id == "agent5":
                    # Agent 5 hardcodes case-specific legal claims and defendants.
                    # Agent outputs are retained only as sandbox manifests; the
                    # app-facing timeline is projected from the validated Run.
                    pass

            manifests = []
            for file in sorted(p for p in edok.rglob("*") if p.is_file()):
                if file.name.endswith((".json", ".jsonl", ".md")) and not file.name.endswith("_DASHBOARD.html"):
                    data = file.read_bytes()
                    manifests.append({"file_name": file.relative_to(sandbox).as_posix(), "size_bytes": len(data), "sha256": sha256_bytes(data)})

            result = {
                "schema_version": "digital-evidence.python-agent-run.v1",
                "implementation": "original_agents_isolated_copy",
                "run_id": run_id,
                "status": "COMPLETED" if all(stage["status"] == "COMPLETED" for stage in stages) else "PARTIAL",
                "sandboxed": True,
                "source_images_processed_by_agent2": len(accepted_images),
                "source_hashes": source_hashes,
                "stages": stages,
                "artifacts": {
                    "vault_records": len(run.get("sources", [])),
                    "transactions": transactions,
                    "people_index": people,
                    "timeline_11d": map_run_timeline(run),
                    "legacy_output_manifest": manifests,
                },
                "notes": [
                    "Agent 1 is the Run-derived evidence_vault.jsonl sidecar; no original Agent 1 Python script exists.",
                    "Original source scripts were copied and only their fixed input/output paths were redirected into a disposable per-Run workspace.",
                    "Agent 2's local OCR output is retained as a cross-check; downstream Run data remains authoritative and unchanged.",
                    "Legacy Agent 3-6 contain case-specific static names, allegations, and legal wording; their generated dashboards are isolated and not exported by this bridge.",
                ],
            }
            json.dump(result, sys.stdout, ensure_ascii=False, separators=(",", ":"))
            return 0
    except Exception as error:  # noqa: BLE001 - bridge boundary returns structured errors
        detail = traceback.format_exc(limit=5).encode("utf-8", errors="replace").decode("utf-8")[:1800]
        json.dump({"error": "PYTHON_AGENT_RUNNER_FAILED", "detail": detail}, sys.stdout, ensure_ascii=True)
        return 1


if __name__ == "__main__":
    if hasattr(sys.stdout, "reconfigure"):
        sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    raise SystemExit(main())
