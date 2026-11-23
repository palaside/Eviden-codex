const ALLOWED_MODES = new Set(["CHAT", "SLIP"]);
const ALLOWED_STATUSES = new Set(["QUEUED", "RUNNING", "COMPLETED", "PARTIAL", "FAILED", "INTERRUPTED"]);

/** @param {{ queueSaved?: boolean, queue?: Array<{ isDuplicate?: boolean, status?: string }>, failedOcrPageCount?: number, failedQrPageCount?: number, preparationFailureCount?: number }} options
 * @returns {"COMPLETED" | "PARTIAL"}
 */
export function resolveEvidenceTimelineFinalStatus({
  queueSaved,
  queue = [],
  failedOcrPageCount = 0,
  failedQrPageCount = 0,
  preparationFailureCount = 0,
} = {}) {
  const failedItem = queue.some((item) => !item?.isDuplicate && item?.status === "error");
  const failedStage = [failedOcrPageCount, failedQrPageCount, preparationFailureCount]
    .some((count) => Number.isFinite(count) && count > 0);
  return queueSaved === true && !failedItem && !failedStage ? "COMPLETED" : "PARTIAL";
}

function field(value, kind = "text") {
  if (value == null || value === "") return { value: null, status: "NOT_FOUND" };
  if (kind === "amount") {
    const amount = Number(value);
    if (!Number.isFinite(amount) || amount < 0) return { value: null, status: "NOT_FOUND" };
    return { value: amount.toFixed(2), status: "EXTRACTED" };
  }
  return { value: String(value), status: "EXTRACTED" };
}

function getRecords(item) {
  if (item.category === "CHAT") {
    return (Array.isArray(item.embeddedSlips) ? item.embeddedSlips : []).map((record) => ({
      id: record.id,
      data: record.data,
      pageNumber: record.chatPageNumber ?? null,
      bounds: record.sourceBounds ?? record.candidateBounds ?? null,
      sourceSha256: record.sourceSha256 ?? item.meta?.sha256 ?? null,
      confirmed: record.isConfirmed === true,
      duplicate: record.isDuplicate === true,
      sourceKind: "EMBEDDED_SLIP_IN_CHAT",
    }));
  }
  if (item.category === "SLIP" && item.data) return [{
    id: item.id,
    data: item.data,
    pageNumber: null,
    bounds: item.sourceBounds ?? null,
    sourceSha256: item.meta?.sha256 ?? null,
    confirmed: item.isConfirmed === true,
    duplicate: item.isDuplicate === true,
    sourceKind: "STANDALONE_SLIP",
  }];
  return [];
}

/** @param {{ runId: string, mode: "CHAT" | "SLIP", stage: string, status: "QUEUED" | "RUNNING" | "COMPLETED" | "PARTIAL" | "FAILED" | "INTERRUPTED", startedAt: string, updatedAt: string, queue: any[], externalPipeline?: any }} options */
export function createEvidenceTimelineRun({ runId, mode, stage, status, startedAt, updatedAt, queue, externalPipeline = null }) {
  if (typeof runId !== "string" || !/^run-[a-zA-Z0-9-]{8,100}$/.test(runId)) throw new TypeError("Invalid timeline run_id.");
  if (!ALLOWED_MODES.has(mode)) throw new TypeError("Invalid timeline mode.");
  if (typeof stage !== "string" || !stage.trim()) throw new TypeError("Timeline stage is required.");
  if (!ALLOWED_STATUSES.has(status)) throw new TypeError("Invalid timeline run status.");
  if (!Array.isArray(queue)) throw new TypeError("Timeline queue must be an array.");

  const runQueue = queue.filter((item) => item?.processingRunId === runId);
  const sources = runQueue.map((item, index) => ({
    evidence_id: String(item.id),
    file_name: String(item.file?.name || "unknown"),
    file_size: Number.isFinite(item.file?.size) ? item.file.size : null,
    sha256: /^[a-f0-9]{64}$/i.test(item.meta?.sha256 || "") ? item.meta.sha256.toLowerCase() : null,
    category: item.category === "CHAT" || item.category === "SLIP" ? item.category : "NOT_FOUND",
    item_status: String(item.status || "NOT_FOUND").toUpperCase(),
    processing_status: item.isDuplicate ? "READ_ONLY_DUPLICATE" : String(item.status || "NOT_FOUND").toUpperCase(),
    duplicate_of: item.isDuplicate ? item.duplicateOfRef || null : null,
    page_count: item.category === "CHAT" ? (Array.isArray(item.chatSlices) ? item.chatSlices.length : null) : 1,
    image_enhancement: item.enhancementArtifact ? {
      status: item.enhancementArtifact.status || "NOT_FOUND",
      engine: item.enhancementArtifact.engine || null,
      source_sha256: item.enhancementArtifact.sourceSha256 || null,
      derived_sha256: item.enhancementArtifact.derivedSha256 || null,
      review_only: item.enhancementArtifact.reviewOnly === true,
    } : null,
    sequence: index + 1,
  }));
  const sourceById = new Map(runQueue.map((item) => [item.id, item]));
  const events = [];
  const chatMessages = runQueue.flatMap((item) => {
    if (item.category !== "CHAT" || !Array.isArray(item.chatEvidenceLayers)) return [];
    return item.chatEvidenceLayers.flatMap((page) => (page.layer2 || []).flatMap((line, lineIndex) => {
      if (typeof line.text !== "string" || !line.text.trim()) return [];
      const refs = Array.isArray(line.sourceReferences) ? line.sourceReferences : [];
      const sourceRef = refs.find((ref) => ref.sourceItemId === item.id) || refs[0] || {};
      const sourceId = sourceRef.sourceItemId || item.id;
      const sourceItem = sourceById.get(sourceId) || item;
      return [{
        message_id: `${runId}:chat:${item.id}:${page.pageNumber || 1}:${lineIndex + 1}`,
        source_evidence_id: String(sourceId),
        file_name: sourceRef.fileName || sourceItem.file?.name || item.file?.name || "unknown",
        source_sha256: sourceRef.sha256 || sourceItem.meta?.sha256 || null,
        page_number: page.pageNumber || null,
        bounds: sourceRef.bounds || line.bounds || null,
        text: line.text,
        status: line.confidence != null && line.confidence < 0.5 ? "UNCERTAIN" : "EXTRACTED",
        provenance: "raw_ocr",
      }];
    }));
  });

  for (const [sourceIndex, item] of runQueue.entries()) {
    const source = sources[sourceIndex];
    if (item.isDuplicate) {
      events.push({
        event_id: `${runId}:duplicate:${item.id}`,
        kind: "DUPLICATE_FILE",
        title: "พบไฟล์ซ้ำ — เก็บไว้อ่านอย่างเดียว",
        status: "READ_ONLY_DUPLICATE",
        sequence: sourceIndex + 1,
        source: { evidence_id: source.evidence_id, file_name: source.file_name, sha256: source.sha256, page_number: null, bounds: null, image_enhancement: source.image_enhancement },
        details: { duplicate_of: source.duplicate_of },
      });
      continue;
    }

    const records = getRecords(item).filter((record) => !record.duplicate);
    if (records.length === 0) {
      events.push({
        event_id: `${runId}:detection:${item.id}`,
        kind: item.status === "error" ? "PROCESSING_ERROR" : "SLIP_DETECTION",
        title: item.status === "error" ? "ประมวลผลไฟล์ไม่สำเร็จ" : "ผลตรวจหาสลิป",
        status: item.status === "error" ? "FAILED" : item.status === "done" ? "NOT_FOUND" : "REVIEW_REQUIRED",
        detection_status: item.status === "done" ? "NOT_FOUND" : "REVIEW_REQUIRED",
        sequence: sourceIndex + 1,
        source: { evidence_id: source.evidence_id, file_name: source.file_name, sha256: source.sha256, page_number: null, bounds: null, image_enhancement: source.image_enhancement },
        details: { message: item.error || null, warnings: Array.isArray(item.processingWarnings) ? item.processingWarnings : [] },
      });
    }

    for (const [recordIndex, record] of records.entries()) {
      const data = record.data || {};
      const transaction = data.transaction || {};
      const sender = data.sender || {};
      const receiver = data.receiver || {};
      const sourceId = item.category === "CHAT" ? (record.sourceItemId || item.id) : item.id;
      const referencedItem = sourceById.get(sourceId) || item;
      const sourceHash = record.sourceSha256 || referencedItem.meta?.sha256 || null;
      events.push({
        event_id: `${runId}:transaction:${record.id || `${item.id}-${recordIndex + 1}`}`,
        transaction_id: record.id || `${item.id}-${recordIndex + 1}`,
        kind: "TRANSACTION_CANDIDATE",
        title: receiver.name || "รายการโอน — ยังไม่พบชื่อผู้รับ",
        status: record.confirmed ? "CONFIRMED" : "REVIEW_REQUIRED",
        review_status: record.confirmed ? "CONFIRMED" : "REVIEW_REQUIRED",
        sequence: sourceIndex * 1000 + recordIndex + 1,
        occurred_at: transaction.date && transaction.time ? `${transaction.date}T${transaction.time}` : null,
        date_status: transaction.date ? "EXTRACTED" : "NOT_FOUND",
        fields: {
          date: field(transaction.date),
          time: field(transaction.time),
          sender_name: field(sender.name),
          sender_bank: field(sender.bank || data.bank?.name),
          sender_account: field(sender.account_no),
          amount: field(transaction.amount, "amount"),
          receiver_bank: field(receiver.bank),
          receiver_name: field(receiver.name),
          receiver_account: field(receiver.account_no),
          reference_no: field(transaction.reference_no),
          memo: field(transaction.note),
        },
        source: {
          evidence_id: sourceId,
          file_name: referencedItem.file?.name || source.file_name,
          sha256: /^[a-f0-9]{64}$/i.test(sourceHash || "") ? sourceHash.toLowerCase() : null,
          page_number: record.pageNumber,
          bounds: record.bounds || null,
          source_kind: record.sourceKind,
          image_enhancement: referencedItem.enhancementArtifact ? {
            status: referencedItem.enhancementArtifact.status || "NOT_FOUND",
            engine: referencedItem.enhancementArtifact.engine || null,
            source_sha256: referencedItem.enhancementArtifact.sourceSha256 || null,
            derived_sha256: referencedItem.enhancementArtifact.derivedSha256 || null,
            review_only: referencedItem.enhancementArtifact.reviewOnly === true,
          } : null,
        },
      });
    }
  }

  return {
    schema_version: "digital-evidence.timeline-run.v1",
    run_id: runId,
    mode,
    status,
    stage,
    started_at: startedAt,
    updated_at: updatedAt,
    sources,
    chat_messages: chatMessages,
    events: events.sort((a, b) => a.sequence - b.sequence),
    summary: {
      source_count: sources.length,
      duplicate_count: sources.filter((source) => source.processing_status === "READ_ONLY_DUPLICATE").length,
      transaction_count: events.filter((event) => event.kind === "TRANSACTION_CANDIDATE").length,
      confirmed_count: events.filter((event) => event.review_status === "CONFIRMED").length,
      review_required_count: events.filter((event) => event.review_status === "REVIEW_REQUIRED").length,
    },
    external_pipeline: externalPipeline,
  };
}

export function validateEvidenceTimelineRun(run) {
  const errors = [];
  if (!run || run.schema_version !== "digital-evidence.timeline-run.v1") errors.push("SCHEMA_VERSION");
  if (typeof run?.run_id !== "string" || !/^run-[a-zA-Z0-9-]{8,100}$/.test(run.run_id)) errors.push("RUN_ID");
  if (!ALLOWED_MODES.has(run?.mode)) errors.push("MODE");
  if (!ALLOWED_STATUSES.has(run?.status)) errors.push("STATUS");
  if (!Array.isArray(run?.sources) || !Array.isArray(run?.events)) errors.push("COLLECTIONS");
  const sourceIds = new Set((run?.sources || []).map((source) => source.evidence_id));
  for (const source of run?.sources || []) {
    if (source.image_enhancement) {
      if (source.image_enhancement.source_sha256 && source.sha256 && source.image_enhancement.source_sha256.toLowerCase() !== source.sha256.toLowerCase()) errors.push("ENHANCEMENT_SOURCE_HASH_MISMATCH");
      if (source.image_enhancement.derived_sha256 && !/^[a-f0-9]{64}$/i.test(source.image_enhancement.derived_sha256)) errors.push("ENHANCEMENT_DERIVED_HASH");
      if (source.image_enhancement.review_only !== true) errors.push("ENHANCEMENT_REVIEW_ONLY");
    }
  }
  for (const event of run?.events || []) {
    if (!event.source || !sourceIds.has(event.source.evidence_id)) errors.push("SOURCE_REFERENCE");
    if (event.kind === "TRANSACTION_CANDIDATE") {
      for (const value of Object.values(event.fields || {})) {
        if (value?.status === "NOT_FOUND" && value.value !== null) errors.push("NOT_FOUND_VALUE");
      }
      if (!event.source.sha256) errors.push("SOURCE_HASH");
    }
  }
  return { ok: errors.length === 0, errors: [...new Set(errors)] };
}
