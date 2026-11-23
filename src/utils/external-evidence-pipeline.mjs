const SHA256 = /^[a-f0-9]{64}$/i;
const RUN_ID = /^run-[a-zA-Z0-9-]{8,100}$/;

const stages = [
  { id: "vault", name: "Vault sidecar · hash/provenance", status: "QUEUED" },
  { id: "slip", name: "รายการธุรกรรมจาก Run", status: "QUEUED" },
  { id: "chat", name: "สัญญาณข้อความแชท", status: "QUEUED" },
  { id: "dossier", name: "ดัชนีหลักฐานตามผู้รับ", status: "QUEUED" },
  { id: "timeline", name: "Timeline 11 มิติ", status: "QUEUED" },
  { id: "audit", name: "ตรวจที่มาและความครบถ้วน", status: "QUEUED" },
];

function record(value) {
  return value && typeof value === "object" && !Array.isArray(value);
}

function valueOf(field) {
  return field?.status === "NOT_FOUND" || field?.status === "UNCERTAIN" ? null : field?.value ?? null;
}

function textOf(value) {
  return typeof value === "string" ? value : value == null ? "" : String(value);
}

export function validateExternalPipelineInput(run) {
  const errors = [];
  if (!record(run)) return { ok: false, errors: ["RUN_OBJECT_REQUIRED"] };
  if (run.schema_version !== "digital-evidence.timeline-run.v1") errors.push("RUN_SCHEMA_VERSION");
  if (typeof run.run_id !== "string" || !RUN_ID.test(run.run_id)) errors.push("RUN_ID_INVALID");
  if (!Array.isArray(run.sources) || !Array.isArray(run.events) || !Array.isArray(run.chat_messages)) errors.push("RUN_COLLECTIONS_REQUIRED");
  const sourceIds = new Set((Array.isArray(run.sources) ? run.sources : []).map((source) => source?.evidence_id));
  for (const [index, event] of (Array.isArray(run.events) ? run.events : []).entries()) {
    if (!record(event) || !event.event_id || !record(event.source) || !sourceIds.has(event.source.evidence_id)) errors.push(`EVENT_SOURCE_${index}`);
  }
  for (const [index, message] of (Array.isArray(run.chat_messages) ? run.chat_messages : []).entries()) {
    if (!record(message) || !message.message_id || !sourceIds.has(message.source_evidence_id) || typeof message.text !== "string") errors.push(`CHAT_SOURCE_${index}`);
  }
  return { ok: errors.length === 0, errors };
}

function dimension(value, status, provenance, sourceRef = null) {
  return { value: value ?? null, status, provenance, source_ref: sourceRef };
}

function eventTo11Dimensions(event, sequence, relatedMessages) {
  const source = event.source || {};
  const fields = event.fields || {};
  const chatText = relatedMessages.map((message) => message.text).join("\n");
  const hasChat = relatedMessages.length > 0;
  const cue = /คืน|โอนคืน|ยืม|หนี้|เดี๋ยวโอน|ขอเวลา/.test(chatText);
  const sourceRef = {
    evidence_id: source.evidence_id || null,
    file_name: source.file_name || null,
    sha256: SHA256.test(source.sha256 || "") ? source.sha256.toLowerCase() : null,
    page_number: source.page_number ?? null,
    bounds: source.bounds ?? null,
  };
  const amount = valueOf(fields.amount);
  const datetime = event.occurred_at || [valueOf(fields.date), valueOf(fields.time)].filter(Boolean).join(" ") || null;
  return {
    dim_1_event_seq: dimension(sequence, "EXTRACTED", "algorithmic"),
    dim_2_source_reference: dimension(sourceRef, sourceRef.sha256 ? "EXTRACTED" : "PARTIAL", "source_manifest", sourceRef),
    dim_3_chat_context: dimension(hasChat ? chatText : null, hasChat ? "EXTRACTED" : "NOT_FOUND", "raw_ocr", hasChat ? relatedMessages.map((message) => message.message_id) : null),
    dim_4_language_cue: dimension(cue ? "พบคำหรือวลีที่ควรตรวจร่วมกับรายการนี้" : null, cue ? "CANDIDATE" : "NOT_FOUND", "keyword_rule", cue ? relatedMessages.map((message) => message.message_id) : null),
    dim_5_datetime: dimension(datetime, datetime ? "EXTRACTED" : "NOT_FOUND", "raw_ocr", sourceRef),
    dim_6_amount: dimension(amount, amount == null ? "NOT_FOUND" : "EXTRACTED", "raw_ocr", sourceRef),
    dim_7_slip_transaction: dimension(event.kind === "TRANSACTION_CANDIDATE" ? event.fields : null, event.kind === "TRANSACTION_CANDIDATE" ? event.review_status || "REVIEW_REQUIRED" : "NOT_FOUND", "app_candidate", sourceRef),
    dim_8_law_reference: dimension(null, "NOT_ASSESSED", "not_generated"),
    dim_9_chat_slip_link: dimension(cue && event.kind === "TRANSACTION_CANDIDATE" ? { basis: "keyword_and_same_source", message_ids: relatedMessages.map((message) => message.message_id), transaction_id: event.transaction_id || null } : null, cue && event.kind === "TRANSACTION_CANDIDATE" ? "CANDIDATE_REVIEW_REQUIRED" : "NOT_FOUND", "rule_candidate", sourceRef),
    dim_10_counterpoint: dimension(null, "NOT_ASSESSED", "not_generated"),
    dim_11_court_action: dimension(null, "NOT_ASSESSED", "not_generated"),
  };
}

/** New replacement worker output. It does not execute or claim to be the external Python source agents. */
export function runExternalEvidencePipelineReplacement(run) {
  const validation = validateExternalPipelineInput(run);
  if (!validation.ok) throw new TypeError(`Invalid external pipeline run: ${validation.errors.join(",")}`);

  const sources = run.sources.map((source) => ({
    evidence_id: source.evidence_id,
    file_name: source.file_name,
    sha256: SHA256.test(source.sha256 || "") ? source.sha256.toLowerCase() : null,
    category: source.category,
    duplicate_of: source.duplicate_of || null,
    processing_status: source.processing_status,
  }));
  const chatMessages = run.chat_messages.map((message) => ({
    ...message,
    source_sha256: SHA256.test(message.source_sha256 || "") ? message.source_sha256.toLowerCase() : null,
  }));
  const chatBySource = new Map();
  for (const message of chatMessages) {
    const current = chatBySource.get(message.source_evidence_id) || [];
    current.push(message);
    chatBySource.set(message.source_evidence_id, current);
  }

  const vaultRecords = sources.map((source) => ({
    schema_version: "digital-evidence.vault-sidecar.v1",
    run_id: run.run_id,
    evidence_id: source.evidence_id,
    file_name: source.file_name,
    sha256: source.sha256,
    page_num: null,
    text: (chatBySource.get(source.evidence_id) || []).map((message) => message.text).join("\n") || null,
    text_status: (chatBySource.get(source.evidence_id) || []).length ? "EXTRACTED" : "NOT_FOUND",
    provenance: "app_run",
  }));

  const transactions = run.events.filter((event) => event.kind === "TRANSACTION_CANDIDATE").map((event) => ({
    transaction_id: event.transaction_id || event.event_id,
    source_evidence_id: event.source.evidence_id,
    source_sha256: SHA256.test(event.source.sha256 || "") ? event.source.sha256.toLowerCase() : null,
    source_kind: event.source.source_kind || null,
    page_number: event.source.page_number ?? null,
    bounds: event.source.bounds ?? null,
    review_status: event.review_status || "REVIEW_REQUIRED",
    fields: event.fields || {},
  }));

  const cues = [];
  for (const message of chatMessages) {
    const matches = [...message.text.matchAll(/คืน|โอนคืน|ยืม|หนี้|เดี๋ยวโอน|ขอเวลา/g)].map((match) => match[0]);
    if (matches.length) cues.push({
      candidate_id: `${run.run_id}:cue:${message.message_id}`,
      source_evidence_id: message.source_evidence_id,
      source_sha256: message.source_sha256,
      page_number: message.page_number,
      bounds: message.bounds,
      message_id: message.message_id,
      text: message.text,
      matched_terms: [...new Set(matches)],
      status: "CANDIDATE_REVIEW_REQUIRED",
      provenance: "keyword_rule",
    });
  }

  const timeline11d = run.events.map((event, index) => {
    const related = chatBySource.get(event.source.evidence_id) || [];
    return {
      event_id: event.event_id,
      run_id: run.run_id,
      title: event.title,
      status: event.review_status || event.status || "REVIEW_REQUIRED",
      dimensions: eventTo11Dimensions(event, index + 1, related),
    };
  });
  const persons = new Map();
  for (const transaction of transactions) {
    const name = textOf(transaction.fields.receiver_name?.value).trim();
    if (!name) continue;
    const entry = persons.get(name) || { name, transaction_ids: [], evidence_ids: new Set() };
    entry.transaction_ids.push(transaction.transaction_id);
    entry.evidence_ids.add(transaction.source_evidence_id);
    persons.set(name, entry);
  }
  const dossiers = [...persons.values()].map((person) => ({
    person: person.name,
    transaction_ids: person.transaction_ids,
    evidence_ids: [...person.evidence_ids],
    legal_references: [],
    status: "EVIDENCE_INDEX_ONLY",
  }));

  const missingHashes = sources.filter((source) => !source.sha256).map((source) => source.evidence_id);
  const audit = {
    run_id: run.run_id,
    source_count: sources.length,
    source_hashes_present: sources.length - missingHashes.length,
    missing_hash_evidence_ids: missingHashes,
    event_count: run.events.length,
    transaction_count: transactions.length,
    chat_message_count: chatMessages.length,
    chat_cue_count: cues.length,
    timeline_event_count: timeline11d.length,
    provenance_complete: sources.every((source) => source.sha256),
    notes: [
      "Replacement pipeline generated from this Digital Evidence run; it is not the source Python Agent 1-6 implementation.",
      "Legal references, counterarguments, and court actions are not inferred by this replacement output.",
      "Chat-slip matches are candidates for human review and do not change source records or transaction status.",
    ],
  };
  const finalStages = stages.map((stage) => ({ ...stage, status: "COMPLETED", implementation: "replacement" }));
  return {
    schema_version: "digital-evidence.external-pipeline-replacement.v1",
    implementation: "new_replacement_not_original_agents",
    run_id: run.run_id,
    status: missingHashes.length ? "PARTIAL" : "COMPLETED",
    stages: finalStages,
    artifacts: { vault_records: vaultRecords, transactions, chat_cues: cues, dossiers, timeline_11d: timeline11d, audit },
  };
}
