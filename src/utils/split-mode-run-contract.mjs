const SCHEMA_VERSION = "digital-evidence.split-mode.v1";
const MODES = new Set(["CHAT", "SLIP"]);
const MIME_TYPES = new Set(["image/png", "image/jpeg", "image/webp"]);
const FILE_STATUSES = new Set(["COMPLETED", "PARTIAL", "FAILED", "NOT_FOUND", "READ_ONLY_DUPLICATE"]);
const DETECTION_STATUSES = new Set(["FOUND", "NOT_FOUND", "UNRESOLVED", "NOT_RUN"]);
const ENGINES = new Set(["GEMINI", "TYPHOON"]);
const FIELD_STATUSES = new Set(["EXTRACTED", "NOT_FOUND", "UNCERTAIN", "CONFLICT", "HUMAN_CONFIRMED"]);
const FIELD_NAMES = [
  "sender_prefix", "sender_name", "sender_bank", "sender_account",
  "receiver_prefix", "receiver_name", "receiver_bank", "receiver_account",
  "amount", "datetime", "reference_id", "memo",
];
const MAX_SAFE_SATANG = BigInt(Number.MAX_SAFE_INTEGER);
const SHA256 = /^[a-f0-9]{64}$/i;

function isRecord(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function issue(errors, code, path, message, fallback = "REVIEW_REQUIRED") {
  errors.push({ code, path, message, fallback });
}

function validBounds(bounds, file, path, errors) {
  if (!isRecord(bounds)) {
    issue(errors, "BOUNDS_REQUIRED", path, "Source bounds must be an object.");
    return;
  }
  const { x, y, width, height } = bounds;
  if (![x, y, width, height].every(Number.isFinite) || x < 0 || y < 0 || width <= 0 || height <= 0) {
    issue(errors, "BOUNDS_INVALID", path, "Bounds must use finite non-negative coordinates and positive dimensions.");
    return;
  }
  if (file.width != null && file.height != null && (x + width > file.width || y + height > file.height)) {
    issue(errors, "BOUNDS_OUT_OF_SOURCE", path, "Bounds exceed the original evidence dimensions.");
  }
}

function validateRequest(request) {
  const errors = [];
  if (!isRecord(request)) return { ok: false, errors: [{ code: "REQUEST_TYPE", path: "$", message: "Request must be an object.", fallback: "REVIEW_REQUIRED" }] };
  if (request.schema_version !== SCHEMA_VERSION) issue(errors, "SCHEMA_VERSION", "schema_version", `Expected ${SCHEMA_VERSION}.`);
  if (typeof request.run_id !== "string" || request.run_id.trim() === "") issue(errors, "RUN_ID", "run_id", "run_id is required.");
  if (!MODES.has(request.selected_mode)) issue(errors, "MODE_INVALID", "selected_mode", "Select CHAT or SLIP before processing.");
  if (request.engine_policy !== "AUTO_GEMINI_OR_TYPHOON") issue(errors, "ENGINE_POLICY", "engine_policy", "The run must declare the approved automatic engine policy.");
  if (!Array.isArray(request.files) || request.files.length === 0) {
    issue(errors, "FILES_REQUIRED", "files", "At least one evidence file is required.");
    return { ok: false, errors };
  }

  const ids = new Set();
  const positions = new Map();
  for (const [index, file] of request.files.entries()) {
    const path = `files[${index}]`;
    if (!isRecord(file)) {
      issue(errors, "FILE_TYPE", path, "Evidence file entry must be an object.");
      continue;
    }
    if (typeof file.evidence_id !== "string" || !file.evidence_id.trim()) issue(errors, "EVIDENCE_ID", `${path}.evidence_id`, "evidence_id is required.");
    else if (ids.has(file.evidence_id)) issue(errors, "EVIDENCE_ID_DUPLICATE", `${path}.evidence_id`, "evidence_id must be unique.");
    else { ids.add(file.evidence_id); positions.set(file.evidence_id, index); }
    if (typeof file.file_name !== "string" || !file.file_name.trim() || /[\\/]/.test(file.file_name)) issue(errors, "FILE_NAME", `${path}.file_name`, "Use a display filename, not a path.");
    if (!MIME_TYPES.has(file.mime_type)) issue(errors, "MIME_UNSUPPORTED", `${path}.mime_type`, "Only PNG, JPEG, and WEBP images are accepted.");
    if (typeof file.sha256 !== "string" || !SHA256.test(file.sha256)) issue(errors, "SHA256_INVALID", `${path}.sha256`, "sha256 must contain 64 hexadecimal characters.");
    for (const dimension of ["width", "height"]) {
      if (file[dimension] != null && (!Number.isSafeInteger(file[dimension]) || file[dimension] <= 0)) {
        issue(errors, "DIMENSION_INVALID", `${path}.${dimension}`, `${dimension} must be a positive safe integer when present.`);
      }
    }
    if (file.duplicate_of != null && (typeof file.duplicate_of !== "string" || !file.duplicate_of.trim())) {
      issue(errors, "DUPLICATE_REFERENCE", `${path}.duplicate_of`, "duplicate_of must be null or a valid evidence_id.");
    }
  }

  for (const [index, file] of request.files.entries()) {
    if (!isRecord(file) || file.duplicate_of == null) continue;
    const masterIndex = positions.get(file.duplicate_of);
    if (masterIndex == null || masterIndex >= index) {
      issue(errors, "DUPLICATE_MASTER_INVALID", `files[${index}].duplicate_of`, "A duplicate must reference an earlier representative file.");
      continue;
    }
    const master = request.files[masterIndex];
    if (master.duplicate_of != null || master.sha256?.toLowerCase() !== file.sha256?.toLowerCase()) {
      issue(errors, "DUPLICATE_MASTER_MISMATCH", `files[${index}].duplicate_of`, "A duplicate must point directly to an earlier representative with the same SHA-256.");
    }
  }
  return { ok: errors.length === 0, errors };
}

export function validateSplitModeRequest(request) {
  return validateRequest(request);
}

export function validateSplitModeResult(request, result) {
  const requestResult = validateRequest(request);
  if (!requestResult.ok) return { ok: false, errors: requestResult.errors };
  const errors = [];
  if (!isRecord(result)) return { ok: false, errors: [{ code: "RESULT_TYPE", path: "$", message: "Result must be an object.", fallback: "REVIEW_REQUIRED" }] };
  if (result.schema_version !== SCHEMA_VERSION) issue(errors, "SCHEMA_VERSION", "schema_version", `Expected ${SCHEMA_VERSION}.`);
  if (result.run_id !== request.run_id) issue(errors, "RUN_ID_MISMATCH", "run_id", "Result must belong to the submitted run.");
  if (!Array.isArray(result.files)) issue(errors, "RESULT_FILES", "files", "files must be an array.");

  const sourceById = new Map(request.files.map((file) => [file.evidence_id, file]));
  const resultFiles = Array.isArray(result.files) ? result.files : [];
  const resultsById = new Map();
  for (const [index, entry] of resultFiles.entries()) {
    const path = `files[${index}]`;
    if (!isRecord(entry) || typeof entry.evidence_id !== "string") {
      issue(errors, "RESULT_FILE_TYPE", path, "Result file requires evidence_id.");
      continue;
    }
    if (resultsById.has(entry.evidence_id)) issue(errors, "RESULT_FILE_DUPLICATE", `${path}.evidence_id`, "Each evidence_id must appear once in result files.");
    resultsById.set(entry.evidence_id, entry);
    if (!sourceById.has(entry.evidence_id)) issue(errors, "RESULT_FILE_UNKNOWN", `${path}.evidence_id`, "Result refers to an unknown evidence file.");
    if (!FILE_STATUSES.has(entry.status)) issue(errors, "FILE_STATUS", `${path}.status`, "Unknown file status.");
    if (!DETECTION_STATUSES.has(entry.detection_status)) issue(errors, "DETECTION_STATUS", `${path}.detection_status`, "Each file must record whether a slip was found, not found, unresolved, or not run.");
    if (entry.status === "READ_ONLY_DUPLICATE") {
      if (entry.engine !== null) issue(errors, "DUPLICATE_ENGINE", `${path}.engine`, "Read-only duplicates must not invoke an engine.");
      if (entry.detection_status !== "NOT_RUN") issue(errors, "DUPLICATE_DETECTION", `${path}.detection_status`, "Read-only duplicates must not be scanned.");
    } else if (!ENGINES.has(entry.engine)) {
      issue(errors, "ENGINE_REQUIRED", `${path}.engine`, "Every processed unique file must record GEMINI or TYPHOON.");
    }
    if (entry.status === "FAILED" && entry.detection_status !== "NOT_RUN" && entry.detection_status !== "UNRESOLVED") issue(errors, "FAILED_DETECTION_STATUS", `${path}.detection_status`, "Failed files must record NOT_RUN or UNRESOLVED detection.");
  }
  for (const file of request.files) {
    const entry = resultsById.get(file.evidence_id);
    if (!entry) issue(errors, "RESULT_FILE_MISSING", `files.${file.evidence_id}`, "Every uploaded occurrence needs a result status.");
    else if (file.duplicate_of != null && entry.status !== "READ_ONLY_DUPLICATE") issue(errors, "DUPLICATE_PROCESSED", `files.${file.evidence_id}.status`, "Duplicate occurrences are read-only and must not be processed.");
    else if (file.duplicate_of == null && entry.status === "READ_ONLY_DUPLICATE") issue(errors, "UNIQUE_MARKED_DUPLICATE", `files.${file.evidence_id}.status`, "A representative file cannot be marked as a duplicate.");
  }

  const duplicateGroups = new Map();
  for (const file of request.files) {
    if (file.duplicate_of == null) continue;
    const group = duplicateGroups.get(file.duplicate_of) || [];
    group.push(file);
    duplicateGroups.set(file.duplicate_of, group);
  }
  if (!Array.isArray(result.duplicate_notices)) issue(errors, "DUPLICATE_NOTICES_TYPE", "duplicate_notices", "duplicate_notices must be an array.");
  const notices = Array.isArray(result.duplicate_notices) ? result.duplicate_notices : [];
  if (notices.length !== duplicateGroups.size) issue(errors, "DUPLICATE_NOTICE_COUNT", "duplicate_notices", "Every duplicate group must have one visible filename notice.");
  const noticeMasters = new Set();
  for (const [index, notice] of notices.entries()) {
    const path = `duplicate_notices[${index}]`;
    if (!isRecord(notice)) { issue(errors, "DUPLICATE_NOTICE_TYPE", path, "Duplicate notice must be an object."); continue; }
    const group = duplicateGroups.get(notice.master_evidence_id);
    if (!group || noticeMasters.has(notice.master_evidence_id)) {
      issue(errors, "DUPLICATE_NOTICE_MASTER", `${path}.master_evidence_id`, "Duplicate notice must name each existing representative once.");
      continue;
    }
    noticeMasters.add(notice.master_evidence_id);
    const master = sourceById.get(notice.master_evidence_id);
    const expectedIds = group.map((file) => file.evidence_id);
    const expectedNames = [master.file_name, ...group.map((file) => file.file_name)];
    if (!Array.isArray(notice.duplicate_evidence_ids) || notice.duplicate_evidence_ids.length !== expectedIds.length || notice.duplicate_evidence_ids.some((id, itemIndex) => id !== expectedIds[itemIndex])) {
      issue(errors, "DUPLICATE_NOTICE_MEMBERS", `${path}.duplicate_evidence_ids`, "Duplicate notice must preserve each duplicate occurrence in upload order.");
    }
    if (!Array.isArray(notice.file_names) || notice.file_names.length !== expectedNames.length || notice.file_names.some((name, itemIndex) => name !== expectedNames[itemIndex])) {
      issue(errors, "DUPLICATE_NOTICE_NAMES", `${path}.file_names`, "Duplicate notice must display the representative and duplicate filenames in upload order.");
    }
  }

  if (!Array.isArray(result.chat_messages)) issue(errors, "CHAT_MESSAGES_TYPE", "chat_messages", "chat_messages must be an array.");
  const messages = Array.isArray(result.chat_messages) ? result.chat_messages : [];
  if (request.selected_mode === "SLIP" && messages.length > 0) issue(errors, "MODE_CONTAMINATION", "chat_messages", "SLIP mode cannot emit chat-message records.");
  const messageIds = new Set();
  for (const [index, message] of messages.entries()) {
    const path = `chat_messages[${index}]`;
    if (!isRecord(message)) { issue(errors, "MESSAGE_TYPE", path, "Chat message must be an object."); continue; }
    if (typeof message.message_id !== "string" || !message.message_id.trim() || messageIds.has(message.message_id)) issue(errors, "MESSAGE_ID", `${path}.message_id`, "message_id must be non-empty and unique.");
    messageIds.add(message.message_id);
    const source = sourceById.get(message.source_evidence_id);
    if (request.selected_mode !== "CHAT") issue(errors, "MODE_CONTAMINATION", path, "Chat-message records are only allowed in CHAT mode.");
    if (!source || source.duplicate_of != null) issue(errors, "MESSAGE_SOURCE", `${path}.source_evidence_id`, "Chat text must reference a processed CHAT source file.");
    else {
      if (message.source_sha256?.toLowerCase() !== source.sha256.toLowerCase()) issue(errors, "SOURCE_HASH_MISMATCH", `${path}.source_sha256`, "Message source hash does not match the original file.");
      validBounds(message.bounds, source, `${path}.bounds`, errors);
    }
    if (!Number.isSafeInteger(message.page_number) || message.page_number < 1) issue(errors, "PAGE_INVALID", `${path}.page_number`, "Chat page number must be a positive integer.");
    if (typeof message.text !== "string" || !message.text.trim()) issue(errors, "MESSAGE_TEXT", `${path}.text`, "Extracted chat text must be non-empty.");
    if (message.status !== "EXTRACTED" && message.status !== "UNCERTAIN") issue(errors, "MESSAGE_STATUS", `${path}.status`, "Chat text must be EXTRACTED or UNCERTAIN.");
  }

  if (!Array.isArray(result.transactions)) issue(errors, "TRANSACTIONS_TYPE", "transactions", "transactions must be an array.");
  const transactions = Array.isArray(result.transactions) ? result.transactions : [];
  const transactionIds = new Set();
  const transactionSources = new Set();
  for (const [index, transaction] of transactions.entries()) {
    const path = `transactions[${index}]`;
    if (!isRecord(transaction)) { issue(errors, "TRANSACTION_TYPE", path, "Transaction must be an object."); continue; }
    if (typeof transaction.transaction_id !== "string" || !transaction.transaction_id.trim() || transactionIds.has(transaction.transaction_id)) issue(errors, "TRANSACTION_ID", `${path}.transaction_id`, "transaction_id must be non-empty and unique.");
    transactionIds.add(transaction.transaction_id);
    const expectedKind = request.selected_mode === "SLIP" ? "STANDALONE_SLIP" : "EMBEDDED_SLIP_IN_CHAT";
    if (transaction.source_kind !== expectedKind) issue(errors, "MODE_CONTAMINATION", `${path}.source_kind`, `Expected ${expectedKind} for ${request.selected_mode} mode.`);
    const source = sourceById.get(transaction.source_evidence_id);
    transactionSources.add(transaction.source_evidence_id);
    if (!source || source.duplicate_of != null) issue(errors, "TRANSACTION_SOURCE", `${path}.source_evidence_id`, "Transaction must reference a unique processed source file.");
    else {
      if (transaction.source_sha256?.toLowerCase() !== source.sha256.toLowerCase()) issue(errors, "SOURCE_HASH_MISMATCH", `${path}.source_sha256`, "Transaction source hash does not match the original file.");
      validBounds(transaction.bounds, source, `${path}.bounds`, errors);
    }
    if (request.selected_mode === "CHAT" && (!Number.isSafeInteger(transaction.page_number) || transaction.page_number < 1)) issue(errors, "PAGE_INVALID", `${path}.page_number`, "An embedded slip must include its chat page number.");
    if (request.selected_mode === "SLIP" && transaction.page_number !== null) issue(errors, "PAGE_INVALID", `${path}.page_number`, "A standalone slip must use a null page number.");
    if (!isRecord(transaction.fields)) { issue(errors, "FIELDS_TYPE", `${path}.fields`, "fields must be an object."); continue; }
    for (const fieldName of FIELD_NAMES) {
      const fieldPath = `${path}.fields.${fieldName}`;
      const field = transaction.fields[fieldName];
      if (!isRecord(field)) { issue(errors, "FIELD_REQUIRED", fieldPath, "Every canonical field requires value and status."); continue; }
      if (!FIELD_STATUSES.has(field.status)) issue(errors, "FIELD_STATUS", `${fieldPath}.status`, "Unknown field status.");
      if (field.status === "NOT_FOUND" && field.value !== null) issue(errors, "NOT_FOUND_VALUE", `${fieldPath}.value`, "NOT_FOUND fields must use a null value.");
      if (field.status !== "NOT_FOUND" && (typeof field.value !== "string" || field.value.length === 0)) issue(errors, "FIELD_VALUE", `${fieldPath}.value`, "Non-NOT_FOUND fields require a non-empty string.");
      if (fieldName === "amount" && typeof field.value === "string" && /^\d+(?:\.\d{1,2})?$/.test(field.value)) {
        const [whole, fraction = ""] = field.value.split(".");
        const satang = BigInt(whole) * 100n + BigInt(fraction.padEnd(2, "0"));
        if (satang > MAX_SAFE_SATANG) issue(errors, "AMOUNT_OVERFLOW", `${fieldPath}.value`, "Amount exceeds the safe integer range in satang; lock the value for review.");
      } else if (fieldName === "amount" && field.status !== "NOT_FOUND" && typeof field.value === "string") {
        issue(errors, "AMOUNT_FORMAT", `${fieldPath}.value`, "Amount must be a non-negative decimal with at most two fractional digits.");
      }
      if (field.source_bounds && source) validBounds(field.source_bounds, source, `${fieldPath}.source_bounds`, errors);
    }
    if (transaction.review_status !== "CANDIDATE" && transaction.review_status !== "REVIEW_REQUIRED" && transaction.review_status !== "CONFIRMED" && transaction.review_status !== "REJECTED") {
      issue(errors, "REVIEW_STATUS", `${path}.review_status`, "Unknown review status.");
    }
  }

  for (const entry of resultFiles) {
    if (entry?.detection_status === "FOUND" && !transactionSources.has(entry.evidence_id)) issue(errors, "FOUND_TRANSACTION_MISSING", `files.${entry.evidence_id}.detection_status`, "FOUND requires at least one transaction record sourced from the file.");
    if (entry?.detection_status === "NOT_FOUND" && transactionSources.has(entry.evidence_id)) issue(errors, "NOT_FOUND_TRANSACTION_PRESENT", `files.${entry.evidence_id}.detection_status`, "NOT_FOUND cannot coexist with a transaction record from the same file.");
  }

  if (!Array.isArray(result.links)) issue(errors, "LINKS_TYPE", "links", "links must be an array.");
  const links = Array.isArray(result.links) ? result.links : [];
  for (const [index, link] of links.entries()) {
    const path = `links[${index}]`;
    if (!isRecord(link)) { issue(errors, "LINK_TYPE", path, "Link candidate must be an object."); continue; }
    if (!messageIds.has(link.message_id) || !transactionIds.has(link.transaction_id)) issue(errors, "LINK_REFERENCE", path, "Link must reference an existing message and transaction in this result.");
    if (!Array.isArray(link.basis) || link.basis.length === 0 || link.basis.some((basis) => typeof basis !== "string" || !basis.trim())) issue(errors, "LINK_BASIS", `${path}.basis`, "Link candidate must state at least one reason.");
    if (!["CANDIDATE", "HUMAN_REVIEWED", "REJECTED"].includes(link.status)) issue(errors, "LINK_STATUS", `${path}.status`, "Unknown link status.");
  }
  return { ok: errors.length === 0, errors };
}

export function createContractEventLogger(sink) {
  if (typeof sink !== "function") throw new TypeError("A structured event sink is required.");
  return ({ run_id, stage, outcome, evidence_id = null, code = null }) => {
    if (typeof run_id !== "string" || !run_id.trim() || typeof stage !== "string" || !stage.trim()) throw new TypeError("run_id and stage are required for contract events.");
    const event = {
      event: "split_mode.contract_boundary",
      timestamp: new Date().toISOString(),
      run_id,
      stage,
      outcome: ["PASS", "FAIL", "LOCKED"].includes(outcome) ? outcome : "FAIL",
      evidence_id: typeof evidence_id === "string" ? evidence_id : null,
      code: typeof code === "string" ? code : null,
    };
    sink(event);
    return event;
  };
}

export function interceptSplitModeResult(request, result, logger) {
  const validation = validateSplitModeResult(request, result);
  if (typeof logger === "function") {
    logger({
      run_id: request?.run_id,
      stage: "RESULT_CONTRACT_VALIDATION",
      outcome: validation.ok ? "PASS" : "LOCKED",
      evidence_id: null,
      code: validation.errors[0]?.code || null,
    });
  }
  return validation.ok
    ? { state: "ACCEPTED", value: result, errors: [], fallback: null }
    : { state: "LOCKED", value: null, errors: validation.errors, fallback: "REVIEW_REQUIRED" };
}

export const splitModeContractConstants = Object.freeze({ schemaVersion: SCHEMA_VERSION, fieldNames: [...FIELD_NAMES] });
