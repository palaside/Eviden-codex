"""Export the separate Vector Evidence report as JSON without importing its PDF generator.

Run this on the producer machine. The Next.js consumer only reads the JSON result.
"""

import argparse
import ast
import hashlib
import json
from datetime import datetime, timezone
from pathlib import Path


def load_counts(path: Path):
    tree = ast.parse(path.read_text(encoding="utf-8"), filename=str(path))
    for node in tree.body:
        if isinstance(node, ast.Assign) and any(
            isinstance(target, ast.Name) and target.id == "counts" for target in node.targets
        ):
            counts = ast.literal_eval(node.value)
            if not isinstance(counts, list):
                raise ValueError("counts must be a list")
            return counts
    raise ValueError("counts assignment not found")


def resolve_inside(root: Path, relative: str):
    candidate = (root / relative).resolve()
    if not candidate.is_relative_to(root.resolve()):
        raise ValueError(f"source path escapes root: {relative}")
    return candidate


def sha256(path: Path):
    digest = hashlib.sha256()
    with path.open("rb") as source:
        for chunk in iter(lambda: source.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def amount_fields(value):
    text = str(value or "").strip()
    if "ตามยอดสลิป" in text or not text:
        return None, "unknown"
    # The producer's amount is manually authored; a numeric string is not verification.
    try:
        numeric = float(text.replace(",", "").replace("บาท", "").strip())
    except ValueError:
        return None, "unknown"
    return numeric if numeric > 0 else None, "review_required"


def datetime_precision(value):
    text = str(value or "")
    if not text:
        return "unknown"
    if any(term in text for term in ("ต้นปี", "ปลายปี", "กลางปี", "ช่วง")):
        return "period"
    if any(term in text for term in ("เวลา", "น.")):
        return "minute"
    return "day"


def make_pages(index, event_id, has_p2):
    stem = f"{index:02d}"
    parts = (1, 2) if has_p2 else (1,)
    return [
        {
            "event_id": event_id,
            "part": part,
            "responsive_html": f"COUNT_{stem}{'_P' + str(part) if has_p2 else ''}_RESPONSIVE.html",
            "vector_svg": f"VECTOR_COUNT_{stem}{'_P' + str(part) if has_p2 else ''}.svg",
        }
        for part in parts
    ]


def export(counts_path: Path, source_root: Path, artifact_root: Path, case_id: str):
    counts = load_counts(counts_path)
    output_counts = []
    pages = []
    for index, item in enumerate(counts, 1):
        required = ("person", "count_no", "count_title", "ref", "img_p1", "has_p2")
        if any(key not in item for key in required):
            raise ValueError(f"count {index} missing required field")
        ref = str(item["ref"])
        original = resolve_inside(source_root, ref)
        source_exists = original.is_file()
        event_id = hashlib.sha256(
            f"{item['person']}|{item['count_no']}|{ref}".encode("utf-8")
        ).hexdigest()[:20]
        amount_value, amount_status = amount_fields(item.get("amount"))
        has_p2 = bool(item["has_p2"])
        result = {
            "event_id": event_id,
            "person": item["person"],
            "count_no": item["count_no"],
            "count_title": item["count_title"],
            "ref": ref,
            "chat": item.get("chat") or None,
            "chat_status": "unverified" if item.get("chat") else "unavailable",
            "analysis": item.get("analysis") or None,
            "datetime": item.get("datetime") or None,
            "datetime_precision": datetime_precision(item.get("datetime")),
            "amount": item.get("amount") or None,
            "amount_value_baht": amount_value,
            "amount_status": amount_status,
            "slip": item.get("slip") or None,
            "codex_laws": item.get("codex_laws") or [],
            "smoking_gun": item.get("smoking_gun") or None,
            "counter": item.get("counter") or None,
            "court_action": item.get("court_action") or None,
            "source_refs": [{
                "kind": "document",
                "file_name": ref,
                "sha256": sha256(original) if source_exists else None,
                "page_number": None,
                "bounds": None,
                "status": "linked" if source_exists else "missing",
            }],
            "img_p1": item["img_p1"],
            "has_p2": has_p2,
        }
        if has_p2:
            result["img_p2"] = item["img_p2"]
            result["p2_desc"] = item.get("p2_desc") or None
        output_counts.append(result)
        pages.extend(make_pages(index, event_id, has_p2))

    ids = [item["event_id"] for item in output_counts]
    if len(ids) != len(set(ids)):
        raise ValueError("duplicate event_id")
    for number, page in enumerate(pages, 1):
        page["page_no"] = number
        for key in ("responsive_html", "vector_svg"):
            if not (artifact_root / page[key]).is_file():
                raise FileNotFoundError(artifact_root / page[key])
    dashboard = artifact_root / "VECTOR_EVIDENCE_DASHBOARD.html"
    master = artifact_root / "MASTER_VECTOR_EVIDENCE_STRIP.svg"
    return {
        "schema_version": "digital-evidence.dossier.v1",
        "generated_at": datetime.now(timezone.utc).isoformat(),
        "case_id": case_id,
        "counts": output_counts,
        "dashboard_url": dashboard.name if dashboard.is_file() else None,
        "master_strip_svg": master.name if master.is_file() else None,
        "pages": pages,
    }


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--counts", type=Path, required=True)
    parser.add_argument("--source-root", type=Path, required=True)
    parser.add_argument("--artifact-root", type=Path, required=True)
    parser.add_argument("--case-id", required=True)
    parser.add_argument("--output", type=Path)
    args = parser.parse_args()
    result = export(args.counts, args.source_root, args.artifact_root, args.case_id)
    if args.output:
        args.output.write_text(json.dumps(result, ensure_ascii=False, indent=2), encoding="utf-8")
    print(json.dumps({
        "events": len(result["counts"]),
        "pages": len(result["pages"]),
        "linked_sources": sum(c["source_refs"][0]["status"] == "linked" for c in result["counts"]),
        "unknown_amounts": sum(c["amount_status"] == "unknown" for c in result["counts"]),
        "output": str(args.output) if args.output else None,
    }, ensure_ascii=False))


if __name__ == "__main__":
    main()
