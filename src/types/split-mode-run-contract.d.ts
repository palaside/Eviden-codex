export type SplitMode = "CHAT" | "SLIP";
export type SplitModeEngine = "GEMINI" | "TYPHOON";
export type SplitModeFieldStatus = "EXTRACTED" | "NOT_FOUND" | "UNCERTAIN" | "CONFLICT" | "HUMAN_CONFIRMED";
export type SplitModeFileStatus = "COMPLETED" | "PARTIAL" | "FAILED" | "NOT_FOUND" | "READ_ONLY_DUPLICATE";
export type SplitModeDetectionStatus = "FOUND" | "NOT_FOUND" | "UNRESOLVED" | "NOT_RUN";

export interface SplitModeBounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface SplitModeEvidenceFile {
  evidence_id: string;
  file_name: string;
  mime_type: "image/png" | "image/jpeg" | "image/webp";
  sha256: string;
  width?: number;
  height?: number;
  /** Null for the representative file; duplicate files point to an earlier representative. */
  duplicate_of: string | null;
}

export interface SplitModeRunRequest {
  schema_version: "digital-evidence.split-mode.v1";
  run_id: string;
  selected_mode: SplitMode;
  engine_policy: "AUTO_GEMINI_OR_TYPHOON";
  files: SplitModeEvidenceFile[];
}

export interface SplitModeFieldValue {
  value: string | null;
  status: SplitModeFieldStatus;
  source_bounds?: SplitModeBounds;
}

export interface SplitModeTransaction {
  transaction_id: string;
  source_kind: "STANDALONE_SLIP" | "EMBEDDED_SLIP_IN_CHAT";
  source_evidence_id: string;
  source_sha256: string;
  page_number: number | null;
  bounds: SplitModeBounds;
  fields: Record<
    | "sender_prefix" | "sender_name" | "sender_bank" | "sender_account"
    | "receiver_prefix" | "receiver_name" | "receiver_bank" | "receiver_account"
    | "amount" | "datetime" | "reference_id" | "memo",
    SplitModeFieldValue
  >;
  review_status: "CANDIDATE" | "REVIEW_REQUIRED" | "CONFIRMED" | "REJECTED";
}

export interface SplitModeRunResult {
  schema_version: "digital-evidence.split-mode.v1";
  run_id: string;
  files: Array<{ evidence_id: string; status: SplitModeFileStatus; engine: SplitModeEngine | null; detection_status: SplitModeDetectionStatus }>;
  duplicate_notices: Array<{
    master_evidence_id: string;
    duplicate_evidence_ids: string[];
    /** Displayed in upload order; duplicates remain visible but are not processed. */
    file_names: string[];
  }>;
  chat_messages: Array<{
    message_id: string;
    source_evidence_id: string;
    source_sha256: string;
    page_number: number;
    bounds: SplitModeBounds;
    text: string;
    status: "EXTRACTED" | "UNCERTAIN";
  }>;
  transactions: SplitModeTransaction[];
  links: Array<{
    message_id: string;
    transaction_id: string;
    basis: string[];
    status: "CANDIDATE" | "HUMAN_REVIEWED" | "REJECTED";
  }>;
}
