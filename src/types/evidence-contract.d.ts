/** Contract for an optional, separately generated individual evidence dossier.
 * This declares data shape only; it does not certify evidence or legal conclusions.
 */
export interface EvidenceSourceReference {
  kind: "chat" | "slip" | "document";
  file_name: string;
  sha256: string | null;
  page_number: number | null;
  bounds: { x: number; y: number; width: number; height: number } | null;
  status: "linked" | "unverified" | "missing";
}

export interface EvidenceCountManifest {
  /** Stable within a case; count_no alone is not unique across people. */
  event_id: string;
  person: string;
  count_no: string;
  count_title: string;
  /** Legacy report reference; source_refs holds the checkable provenance. */
  ref: string;
  chat: string | null;
  chat_status: "exact_transcription" | "unverified" | "unavailable";
  analysis: string | null;
  datetime: string | null;
  datetime_precision: "minute" | "day" | "period" | "unknown";
  /** Display text from the producer. Never parse this to calculate totals. */
  amount: string | null;
  amount_value_baht: number | null;
  amount_status: "verified" | "review_required" | "unknown";
  slip: string | null;
  /** Candidate references for counsel, not findings of guilt. */
  codex_laws: string[];
  smoking_gun: string | null;
  counter: string | null;
  court_action: string | null;
  source_refs: EvidenceSourceReference[];
  img_p1: string | null;
  has_p2: boolean;
  img_p2?: string | null;
  p2_desc?: string | null;
}

export interface EvidencePipelineOutput {
  schema_version: "digital-evidence.dossier.v1";
  generated_at: string;
  case_id: string;
  counts: EvidenceCountManifest[];
  dashboard_url: string | null;
  master_strip_svg: string | null;
  pages: Array<{
    page_no: number;
    event_id: string;
    part: 1 | 2;
    responsive_html: string;
    vector_svg: string;
  }>;
}
