import { validateExternalPipelineInput } from "./external-evidence-pipeline.mjs";

const SKILL_IDS = [
  "amlc-asset-freezing-gateway",
  "chronological-11d-timeline",
  "forensic-dedup-optimizer",
  "forensic-flow-lens",
  "fraud-beneficiary-network",
  "individual-court-indictment",
  "killer-cross-examination",
  "master-strip-chunk-scanner",
  "Per_Diem_Pattern",
  "supplementary-court-motion",
  "vector-chat-rag-deepdive",
];

export const APP_SKILL_HOOK_REGISTRY = SKILL_IDS.map((skillId) => ({
  skill_id: skillId,
  skill_source: `skills/${skillId}/SKILL.md`,
  trigger: "RUN_PIPELINE_FINALIZED",
  handler_id: `handle:${skillId}`,
}));

const MISSING = new Set(["NOT_FOUND", "UNCERTAIN"]);
const safeString = (value) => typeof value === "string" ? value.trim() : value == null ? "" : String(value).trim();
const fieldValue = (fields, name) => {
  const field = fields?.[name];
  return MISSING.has(field?.status) ? null : field?.value ?? null;
};
const transactionEvents = (run) => run.events.filter((event) => event.kind === "TRANSACTION_CANDIDATE");
const refOf = (event) => ({
  event_id: event.event_id,
  transaction_id: event.transaction_id || event.event_id,
  evidence_id: event.source.evidence_id,
  file_name: event.source.file_name || null,
  sha256: event.source.sha256 || null,
  page_number: event.source.page_number ?? null,
  bounds: event.source.bounds ?? null,
});

function groupDuplicates(values, keyOf) {
  const groups = new Map();
  for (const value of values) {
    const key = keyOf(value);
    if (!key) continue;
    const list = groups.get(key) || [];
    list.push(value);
    groups.set(key, list);
  }
  return [...groups.entries()]
    .filter(([, list]) => list.length > 1)
    .map(([key, list]) => ({ key, occurrences: list }));
}

function buildLexicalIndex(messages) {
  const terms = new Map();
  for (const message of messages) {
    const tokens = [...new Set(message.text.toLocaleLowerCase().match(/[\p{L}\p{N}]+/gu) || [])];
    for (const token of tokens) {
      const rows = terms.get(token) || [];
      rows.push({ message_id: message.message_id, evidence_id: message.source_evidence_id, page_number: message.page_number, bounds: message.bounds });
      terms.set(token, rows);
    }
  }
  return [...terms.entries()].sort(([a], [b]) => a.localeCompare(b, "th")).map(([term, occurrences]) => ({ term, occurrences }));
}

function buildFlowLineage(run) {
  const nodes = [
    ...run.sources.map((source) => ({ node_type: "SOURCE", id: source.evidence_id, sha256: source.sha256 || null, status: source.processing_status })),
    ...run.chat_messages.map((message) => ({ node_type: "CHAT_OCR", id: message.message_id, evidence_id: message.source_evidence_id, page_number: message.page_number, bounds: message.bounds, status: message.status })),
    ...run.events.map((event) => ({ node_type: event.kind, id: event.event_id, evidence_id: event.source.evidence_id, transaction_id: event.transaction_id || null, page_number: event.source.page_number, bounds: event.source.bounds, status: event.review_status || event.status })),
  ];
  return nodes;
}

function buildBeneficiaryNetwork(events) {
  const people = new Map();
  const edges = events.map((event) => {
    const name = safeString(fieldValue(event.fields, "receiver_name"));
    const personKey = name || `unknown:${event.event_id}`;
    if (!people.has(personKey)) people.set(personKey, { id: personKey, name: name || null, name_status: name ? "EXTRACTED" : "NOT_FOUND", roles: ["TRANSACTION_RECIPIENT_CANDIDATE"], transaction_ids: [] });
    people.get(personKey).transaction_ids.push(event.transaction_id || event.event_id);
    return {
      id: `${event.event_id}:recipient-edge`,
      from: safeString(fieldValue(event.fields, "sender_name")) || null,
      to: personKey,
      transaction_id: event.transaction_id || event.event_id,
      amount: fieldValue(event.fields, "amount"),
      status: event.review_status || "REVIEW_REQUIRED",
      evidence: refOf(event),
    };
  });
  return { nodes: [...people.values()], edges, inference_status: "FACT_LINKS_ONLY_NO_FRAUD_ROLE_INFERRED" };
}

function buildReviewQuestions(events) {
  const labels = { amount: "จำนวนเงิน", occurred_at: "วันเวลา", receiver_name: "ชื่อผู้รับโอน", reference_no: "เลขอ้างอิง" };
  return events.flatMap((event) => Object.entries(labels)
    .filter(([key]) => key === "occurred_at" ? !event.occurred_at : fieldValue(event.fields, key) == null)
    .map(([key, label]) => ({
      question_id: `${event.event_id}:missing:${key}`,
      transaction_id: event.transaction_id || event.event_id,
      question: `หลักฐานต้นทางของรายการนี้ระบุ${label}ไว้ที่ใด หรือยังไม่พบข้อมูลส่วนนี้?`,
      basis: "FIELD_NOT_FOUND_IN_RUN",
      status: "REVIEW_PROMPT",
      evidence: refOf(event),
    })));
}

function invokeSkill(skillId, run, context) {
  const events = transactionEvents(run);
  const evidenceIds = new Set();
  let status = "COMPLETED";
  let artifacts;
  let notes = [];

  if (skillId === "amlc-asset-freezing-gateway") {
    artifacts = {
      output_kind: "ASSET_TRACE_CANDIDATE_INDEX",
      transfer_candidates: events.map((event) => ({ ...refOf(event), amount: fieldValue(event.fields, "amount"), receiver: fieldValue(event.fields, "receiver_name"), review_status: event.review_status || "REVIEW_REQUIRED" })),
      legal_or_freezing_decision: "NOT_ASSESSED",
    };
    notes = ["จัดทำดัชนีรายการที่มีใน Run เท่านั้น ไม่ได้สั่งอายัดทรัพย์หรือวินิจฉัยข้อกฎหมาย"];
  } else if (skillId === "chronological-11d-timeline") {
    const timeline = Array.isArray(context.timeline11d) ? context.timeline11d : [];
    artifacts = { timeline_event_count: timeline.length, timeline_event_ids: timeline.map((event) => event.event_id), output_reference: "external_pipeline.artifacts.timeline_11d", source_run_id: run.run_id };
    if (!timeline.length && events.length) status = "PARTIAL";
    if (status === "PARTIAL") notes.push("ไม่มีผล Timeline 11 มิติจากตัวสร้าง Run ใน hook context");
  } else if (skillId === "forensic-dedup-optimizer") {
    const hashGroups = groupDuplicates(run.sources, (source) => source.sha256?.toLowerCase() || null);
    const refGroups = groupDuplicates(events, (event) => safeString(fieldValue(event.fields, "reference_no")).toLowerCase() || null);
    artifacts = {
      exact_hash_duplicate_groups: hashGroups.map((group) => ({ sha256: group.key, evidence_ids: group.occurrences.map((item) => item.evidence_id), file_names: group.occurrences.map((item) => item.file_name) })),
      reference_duplicate_groups: refGroups.map((group) => ({ reference_no: group.key, transactions: group.occurrences.map(refOf) })),
      action: "READ_ONLY_REPORT_NO_RECORDS_REMOVED",
    };
  } else if (skillId === "forensic-flow-lens") {
    artifacts = { lineage: buildFlowLineage(run), edges: run.events.map((event) => ({ from: event.source.evidence_id, to: event.event_id, relation: "SOURCE_SUPPORTS_EVENT" })) };
  } else if (skillId === "fraud-beneficiary-network") {
    artifacts = buildBeneficiaryNetwork(events);
    notes = ["แสดงความเชื่อมโยงของรายการกับผู้รับตามข้อมูลใน Run ไม่สรุปว่าบุคคลเป็นผู้กระทำผิดหรือบัญชีม้า"];
  } else if (skillId === "individual-court-indictment") {
    const byPerson = new Map();
    for (const event of events) {
      const person = safeString(fieldValue(event.fields, "receiver_name")) || "NOT_FOUND";
      const row = byPerson.get(person) || { person, transaction_refs: [], evidence_ids: [] };
      row.transaction_refs.push(refOf(event));
      if (!row.evidence_ids.includes(event.source.evidence_id)) row.evidence_ids.push(event.source.evidence_id);
      byPerson.set(person, row);
    }
    artifacts = { output_kind: "EVIDENCE_INDEX_ONLY", people: [...byPerson.values()].map((person) => ({ ...person, transaction_refs: person.transaction_refs.map((ref) => ref.event_id) })), legal_findings: "NOT_ASSESSED" };
    notes = ["สร้างสารบัญข้อเท็จจริงและที่มา ไม่ร่างข้อกล่าวหาหรือข้อสรุปความผิด"];
  } else if (skillId === "killer-cross-examination") {
    artifacts = { review_questions: buildReviewQuestions(events), question_style: "NEUTRAL_SOURCE_CHECK_ONLY", guilt_finding: "NOT_ASSESSED" };
    if (artifacts.review_questions.length) status = "PARTIAL";
    notes = ["คำถามสร้างจากช่องข้อมูลที่ยังไม่พบใน Run ไม่ได้ตั้งสมมติฐานว่าบุคคลกระทำผิด"];
  } else if (skillId === "master-strip-chunk-scanner") {
    const pages = new Map();
    for (const message of run.chat_messages) {
      const key = `${message.source_evidence_id}:${message.page_number ?? "unknown"}`;
      const page = pages.get(key) || { evidence_id: message.source_evidence_id, file_name: message.file_name, page_number: message.page_number, message_ids: [] };
      page.message_ids.push(message.message_id);
      pages.set(key, page);
    }
    artifacts = { chat_pages: [...pages.values()].sort((a, b) => (a.page_number ?? Number.MAX_SAFE_INTEGER) - (b.page_number ?? Number.MAX_SAFE_INTEGER)), source_images_stitched: false, note: "จัดกลุ่มข้อความ OCR ตามหน้า/พิกัดจาก Run; ไม่สร้างหรือแก้ภาพ Master Strip" };
  } else if (skillId === "Per_Diem_Pattern") {
    const perDiemEvents = events.filter((event) => event.source.document_type === "PER_DIEM" || event.fields?.document_type?.value === "PER_DIEM");
    if (!perDiemEvents.length) status = "NOT_APPLICABLE";
    artifacts = { applicable_event_ids: perDiemEvents.map((event) => event.event_id), layout_validation: perDiemEvents.length ? "NOT_IMPLEMENTED" : "NOT_APPLICABLE" };
    notes = ["จะทำงานเมื่อ Run ระบุ document_type=PER_DIEM เท่านั้น"];
  } else if (skillId === "supplementary-court-motion") {
    artifacts = { output_kind: "SUPPLEMENTAL_EVIDENCE_INDEX", source_count: run.sources.length, entries: run.sources.map((source) => ({ evidence_id: source.evidence_id, file_name: source.file_name, sha256: source.sha256 || null, status: source.processing_status })), comparison_status: "NOT_PERFORMED_NO_BASELINE_RUN" };
    notes = ["ทำดัชนีหลักฐานจาก Run นี้ ยังไม่ได้เปรียบเทียบกับ Run ก่อนหน้าหรือร่างคำร้อง"];
  } else if (skillId === "vector-chat-rag-deepdive") {
    artifacts = { retrieval_mode: "LEXICAL_INDEX_ONLY", vector_embeddings: "NOT_IMPLEMENTED", index: buildLexicalIndex(run.chat_messages).map(({ term, occurrences }) => ({ term, message_ids: occurrences.map((entry) => entry.message_id) })) };
    status = "PARTIAL";
    notes = ["สร้างดัชนีค้นคำตรงจากข้อความ OCR พร้อมพิกัด ไม่ได้รัน Vector Embeddings หรือ Semantic RAG"];
  }

  if (!artifacts) throw new Error(`APP_SKILL_HANDLER_MISSING:${skillId}`);
  for (const source of run.sources) {
    if (skillId === "chronological-11d-timeline" || skillId === "supplementary-court-motion") evidenceIds.add(source.evidence_id);
  }
  for (const event of events) {
    if (["amlc-asset-freezing-gateway", "forensic-dedup-optimizer", "forensic-flow-lens", "fraud-beneficiary-network", "individual-court-indictment", "killer-cross-examination"].includes(skillId)) evidenceIds.add(event.source.evidence_id);
  }
  if (skillId === "master-strip-chunk-scanner" || skillId === "vector-chat-rag-deepdive") for (const message of run.chat_messages) evidenceIds.add(message.source_evidence_id);
  if (skillId === "Per_Diem_Pattern") for (const event of artifacts.applicable_event_ids.map((id) => events.find((candidate) => candidate.event_id === id)).filter(Boolean)) evidenceIds.add(event.source.evidence_id);

  return {
    skill_id: skillId,
    skill_source: `skills/${skillId}/SKILL.md`,
    run_id: run.run_id,
    trigger: "RUN_PIPELINE_FINALIZED",
    status,
    output_id: `${run.run_id}:skill:${skillId}`,
    evidence_ids: [...evidenceIds],
    input: { source_count: run.sources.length, event_count: run.events.length, chat_message_count: run.chat_messages.length },
    artifacts,
    notes,
  };
}

/** Invoke all registered app skill adapters against one immutable, validated Run. */
export function runAppSkillHooks(run, context = {}) {
  const validation = validateExternalPipelineInput(run);
  if (!validation.ok) throw new TypeError(`Invalid skill hook run: ${validation.errors.join(",")}`);
  const invocations = SKILL_IDS.map((skillId) => invokeSkill(skillId, run, context));
  return {
    schema_version: "digital-evidence.app-skill-hooks.v1",
    run_id: run.run_id,
    trigger: "RUN_PIPELINE_FINALIZED",
    status: invocations.some((hook) => hook.status === "PARTIAL") ? "PARTIAL" : "COMPLETED",
    invocation_count: invocations.length,
    invocations,
    summary: invocations.map(({ skill_id, status, output_id }) => ({ skill_id, status, output_id })),
  };
}

