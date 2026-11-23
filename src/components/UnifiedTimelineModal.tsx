"use client";

import { useEffect, useMemo, useRef, useState } from "react";

type TimelineField = { value: string | null; status: string };
type TimelineSource = {
  evidence_id: string;
  file_name: string;
  sha256: string | null;
  page_number: number | null;
  bounds: { x: number; y: number; width: number; height: number } | null;
  source_kind?: string;
  image_enhancement?: { status: string; engine: string | null; source_sha256: string | null; derived_sha256: string | null; review_only: boolean } | null;
};
type TimelineEvent = {
  event_id: string;
  transaction_id?: string;
  kind: string;
  title: string;
  status: string;
  occurred_at?: string | null;
  detection_status?: string;
  review_status?: string;
  fields?: Record<string, TimelineField>;
  source: TimelineSource;
  details?: { duplicate_of?: string | null; message?: string | null };
};
type TimelineMessage = {
  message_id: string;
  source_evidence_id: string;
  file_name: string;
  source_sha256: string | null;
  page_number: number | null;
  bounds: { x: number; y: number; width: number; height: number } | null;
  text: string;
  status: string;
};
type TimelineRun = {
  schema_version: string;
  run_id: string;
  mode: "CHAT" | "SLIP";
  status: string;
  stage: string;
  started_at: string;
  updated_at: string;
  sources: Array<{ evidence_id: string; file_name: string; sha256: string | null; category: string; processing_status: string; duplicate_of: string | null; sequence: number; page_count: number | null; image_enhancement?: { status: string; engine: string | null; source_sha256: string | null; derived_sha256: string | null; review_only: boolean } | null }>;
  chat_messages?: TimelineMessage[];
  events: TimelineEvent[];
  summary: { source_count: number; duplicate_count: number; transaction_count: number; confirmed_count: number; review_required_count: number };
  external_pipeline?: {
    implementation?: string;
    status?: string;
    stages?: Array<{ id: string; name: string; status: string }>;
    artifacts?: { audit?: { source_count: number; event_count: number; transaction_count: number; chat_message_count: number; chat_cue_count: number; provenance_complete: boolean; notes: string[] }; timeline_11d?: Array<{ title: string; dimensions: Record<string, { value: unknown; status: string }> }> } | null;
    python_agents?: { status?: string; sandboxed?: boolean; source_images_processed_by_agent2?: number; stages?: Array<{ agent_id: string; name: string; status: string; run_id: string; source_sha256?: string; detail?: string }>; artifacts?: { transactions?: unknown[]; people_index?: unknown[]; timeline_11d?: Array<{ title: string; status: string; dimensions: Record<string, { value: unknown; status: string }> }>; legacy_output_manifest?: unknown[] }; notes?: string[] };
    skill_hooks?: { status?: string; invocation_count?: number; run_id?: string; trigger?: string; invocations?: Array<{ skill_id: string; skill_source: string; run_id: string; trigger: string; status: string; output_id: string; evidence_ids: string[]; input: Record<string, number>; artifacts: Record<string, unknown>; notes: string[] }> };
    error?: string;
  } | null;
};
type TimelineEvidenceItem = {
  id: string;
  file: { name: string };
  previewUrl: string;
  meta?: { sha256?: string };
  category: string;
  status: string;
  isDuplicate?: boolean;
  duplicateOfRef?: string;
  stitchedIntoItemId?: string;
  chatSlices?: string[];
  chatStreamPageNumbers?: number[];
  chatSliceGeometry?: Array<{ sliceIndex: number; startY: number; endY: number; streamPageCount?: number }>;
  chatSourceSegments?: Array<{ sourceItemId: string; sourceFileName: string; sourceSha256: string; streamStartY: number; streamEndY: number }>;
};

type StreamNode = {
  key: string;
  order: number;
  title: string;
  status: string;
  sourceIds: string[];
  pageNumber: number | null;
  preview: string | null;
  previewKind: "stitched_slice" | "original" | "none";
  messages: TimelineMessage[];
  events: TimelineEvent[];
};

function statusLabel(status: string) {
  return ({
    QUEUED: "รอประมวลผล", RUNNING: "กำลังประมวลผล", COMPLETED: "ประมวลผลเสร็จ",
    PARTIAL: "เสร็จบางส่วน", FAILED: "ประมวลผลไม่สำเร็จ", INTERRUPTED: "หยุดก่อนเสร็จ",
    REVIEW_REQUIRED: "รอตรวจทาน", CONFIRMED: "ผู้ใช้ยืนยันแล้ว", NOT_FOUND: "ไม่พบข้อมูล",
    READ_ONLY_DUPLICATE: "ไฟล์ซ้ำ · อ่านอย่างเดียว", EXTRACTED: "อ่านข้อความแล้ว", UNCERTAIN: "อ่านข้อความไม่ชัด",
  } as Record<string, string>)[status] || status;
}

function buildStreamNodes(run: TimelineRun, evidenceItems: TimelineEvidenceItem[]): StreamNode[] {
  const itemById = new Map(evidenceItems.map((item) => [item.id, item]));
  const sourceItem = (source: TimelineRun["sources"][number]) => {
    const item = itemById.get(source.evidence_id);
    if (!item) return undefined;
    const runHash = source.sha256?.toLowerCase() || null;
    const itemHash = item.meta?.sha256?.toLowerCase() || null;
    return runHash === itemHash ? item : undefined;
  };
  const renderedSourceIds = new Set<string>();
  const messages = run.chat_messages || [];
  const nodes: StreamNode[] = [];

  for (const source of [...run.sources].sort((a, b) => a.sequence - b.sequence)) {
    const item = sourceItem(source);
    if (source.processing_status === "READ_ONLY_DUPLICATE" || item?.isDuplicate) {
      nodes.push({
        key: `${source.evidence_id}:duplicate`, order: source.sequence * 10000,
        title: source.file_name, status: "READ_ONLY_DUPLICATE", sourceIds: [source.evidence_id],
        pageNumber: null, preview: item?.previewUrl || null, previewKind: item?.previewUrl ? "original" : "none",
        messages: [], events: run.events.filter((event) => event.source.evidence_id === source.evidence_id),
      });
      renderedSourceIds.add(source.evidence_id);
      continue;
    }

    if (source.category === "CHAT" && item?.category === "CHAT" && !item.stitchedIntoItemId && item.chatSlices?.length) {
      for (const [sliceIndex, image] of item.chatSlices.entries()) {
        const geometry = item.chatSliceGeometry?.[sliceIndex];
        const intersectingSources = geometry && item.chatSourceSegments?.length
          ? item.chatSourceSegments.filter((segment) => segment.streamStartY < geometry.endY && segment.streamEndY > geometry.startY).map((segment) => segment.sourceItemId)
          : [source.evidence_id];
        const sourceIds = [...new Set(intersectingSources.length ? intersectingSources : [source.evidence_id])];
        sourceIds.forEach((id) => renderedSourceIds.add(id));
        const pageNumber = item.chatStreamPageNumbers?.[sliceIndex] ?? sliceIndex + 1;
        const pageMessages = messages.filter((message) => message.page_number === pageNumber && sourceIds.includes(message.source_evidence_id));
        const pageEvents = run.events.filter((event) => sourceIds.includes(event.source.evidence_id)
          && (event.source.page_number === pageNumber || (event.source.page_number == null && sliceIndex === 0)));
        nodes.push({
          key: `${run.run_id}:stream-page:${pageNumber}`, order: source.sequence * 10000 + pageNumber,
          title: `หน้าแถบแชท ${pageNumber}${geometry?.streamPageCount || source.page_count ? ` / ${geometry?.streamPageCount || source.page_count}` : ""}`,
          status: pageEvents.some((event) => event.status === "FAILED") ? "FAILED" : pageEvents.length ? "REVIEW_REQUIRED" : "EXTRACTED",
          sourceIds, pageNumber, preview: image, previewKind: "stitched_slice", messages: pageMessages, events: pageEvents,
        });
      }
      continue;
    }

    if (item?.stitchedIntoItemId) continue;
    const sourceEvents = run.events.filter((event) => event.source.evidence_id === source.evidence_id);
    const sourceMessages = messages.filter((message) => message.source_evidence_id === source.evidence_id);
    nodes.push({
      key: `${source.evidence_id}:source`, order: source.sequence * 10000,
      title: source.file_name, status: sourceEvents.find((event) => event.review_status)?.review_status || sourceEvents[0]?.status || source.processing_status,
      sourceIds: [source.evidence_id], pageNumber: null, preview: item?.previewUrl || null,
      previewKind: item?.previewUrl ? "original" : "none", messages: sourceMessages, events: sourceEvents,
    });
    renderedSourceIds.add(source.evidence_id);
  }

  for (const source of run.sources) {
    if (renderedSourceIds.has(source.evidence_id)) continue;
    const item = sourceItem(source);
    const sourceEvents = run.events.filter((event) => event.source.evidence_id === source.evidence_id);
    nodes.push({
      key: `${source.evidence_id}:source-fallback`, order: source.sequence * 10000,
      title: source.file_name, status: source.processing_status,
      sourceIds: [source.evidence_id], pageNumber: null, preview: item?.previewUrl || null,
      previewKind: item?.previewUrl ? "original" : "none",
      messages: messages.filter((message) => message.source_evidence_id === source.evidence_id), events: sourceEvents,
    });
  }

  return nodes.sort((a, b) => run.mode === "CHAT"
    ? (a.pageNumber ?? Number.MAX_SAFE_INTEGER) - (b.pageNumber ?? Number.MAX_SAFE_INTEGER) || a.order - b.order
    : a.order - b.order);
}

export default function UnifiedTimelineModal({
  runs,
  initialRunId,
  onSelectRunId,
  evidenceItems,
  onClose,
}: {
  runs: TimelineRun[];
  initialRunId: string | null;
  onSelectRunId: (runId: string) => void;
  evidenceItems: TimelineEvidenceItem[];
  onClose: () => void;
  onOpenSource: (source: TimelineSource) => void;
}) {
  const [selectedRunId, setSelectedRunId] = useState(initialRunId || runs[0]?.run_id || "");
  const [viewerReady, setViewerReady] = useState(false);
  const viewerRef = useRef<HTMLIFrameElement>(null);
  const selectedRun = useMemo(() => runs.find((run) => run.run_id === selectedRunId) || runs[0] || null, [runs, selectedRunId]);
  const nodes = useMemo(() => selectedRun ? buildStreamNodes(selectedRun, evidenceItems) : [], [selectedRun, evidenceItems]);

  useEffect(() => {
    if (initialRunId && runs.some((run) => run.run_id === initialRunId)) setSelectedRunId(initialRunId);
    else if (runs[0]) setSelectedRunId(runs[0].run_id);
  }, [initialRunId, runs]);
  useEffect(() => {
    if (!viewerReady || !selectedRun || !viewerRef.current?.contentWindow) return;
    viewerRef.current.contentWindow.postMessage({
      type: "digital-evidence:timeline-run",
      version: 1,
      run: {
        runId: selectedRun.run_id,
        mode: selectedRun.mode,
        status: selectedRun.status,
        sourceCount: selectedRun.summary.source_count,
        eventCount: selectedRun.events.length,
        transactionCount: selectedRun.summary.transaction_count,
        messageCount: selectedRun.chat_messages?.length || 0,
        duplicateCount: selectedRun.summary.duplicate_count,
        nodes: nodes.map((node) => ({
          key: node.key,
          title: node.title,
          status: node.status,
          sourceIds: node.sourceIds,
          pageNumber: node.pageNumber,
          preview: node.preview,
          previewKind: node.previewKind,
          messages: node.messages.map((message) => ({ text: message.text, file_name: message.file_name, page_number: message.page_number, status: message.status })),
          events: node.events.map((event) => ({
            title: event.title,
            kind: event.kind,
            status: event.status,
            review_status: event.review_status,
            occurred_at: event.occurred_at,
            fields: event.fields,
            source: event.source,
          })),
        })),
      },
    }, window.location.origin);
  }, [viewerReady, selectedRun, nodes]);

  return (
    <div className="fixed inset-0 z-[100] flex items-center justify-center bg-slate-950/90 p-2 sm:p-4" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <section role="dialog" aria-modal="true" aria-labelledby="timeline-title" className="flex max-h-[96vh] w-full max-w-[1500px] flex-col overflow-hidden rounded-xl border border-sky-400/30 bg-[#090d16] text-slate-100 shadow-2xl">
        <header className="shrink-0 border-b border-slate-700 bg-[#070b14] px-4 py-3 shadow-lg sm:px-6">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0">
              <p className="font-mono text-[10px] uppercase tracking-[0.18em] text-sky-300">Master SSOT · Single Run Data</p>
              <h2 id="timeline-title" className="mt-1 text-lg font-bold text-white sm:text-xl">Timeline · แถบหลักฐานจากงานประมวลผล</h2>
              {selectedRun && <p className="mt-1 break-all font-mono text-[11px] text-slate-400">Run ID: {selectedRun.run_id} · {selectedRun.mode} · {statusLabel(selectedRun.status)}</p>}
            </div>
            <button type="button" onClick={onClose} aria-label="ปิด Timeline" className="rounded-md border border-white/15 px-3 py-1.5 text-slate-200 hover:border-sky-400/60 hover:bg-sky-400/10">ปิด ✕</button>
          </div>
          {runs.length > 1 && selectedRun && <label className="mt-3 flex flex-wrap items-center gap-2 text-xs text-slate-300">เลือกงาน
            <select aria-label="เลือก Run ใน Timeline" value={selectedRun.run_id} onChange={(event) => { setSelectedRunId(event.target.value); onSelectRunId(event.target.value); }} className="max-w-full rounded-md border border-slate-600 bg-slate-900 px-2.5 py-1.5 font-mono text-xs text-white">
              {runs.map((run) => <option key={run.run_id} value={run.run_id}>{run.run_id} · {statusLabel(run.status)}</option>)}
            </select>
          </label>}
        </header>
        {selectedRun?.external_pipeline && <details className="shrink-0 border-b border-slate-800 bg-slate-900/80 px-3 py-2.5 sm:px-5">
          <summary className="cursor-pointer text-xs font-semibold text-cyan-200">ผลวิเคราะห์ต่อจาก Run นี้ · {statusLabel(selectedRun.external_pipeline.status || "NOT_FOUND")}
            {selectedRun.external_pipeline.implementation === "new_replacement_not_original_agents" && <span className="ml-2 text-[10px] font-normal text-slate-400">Replacement worker · ไม่ใช่ Agent Python ต้นฉบับ</span>}
          </summary>
          {selectedRun.external_pipeline.error && <p className="mt-2 text-xs text-rose-300">{selectedRun.external_pipeline.error}</p>}
          {selectedRun.external_pipeline.python_agents && <div className="mt-2 rounded border border-cyan-900/70 bg-slate-950/70 p-2">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[10px]">
              <strong className="text-cyan-200">สคริปต์ Python ต้นฉบับ · สำเนารันแยก</strong>
              <span className="text-slate-300">สถานะ {statusLabel(selectedRun.external_pipeline.python_agents.status || "NOT_FOUND")}</span>
              <span className="text-slate-400">ภาพที่ Agent 2 ตรวจ {selectedRun.external_pipeline.python_agents.source_images_processed_by_agent2 || 0}</span>
              <span className="font-mono text-slate-500">Run {selectedRun.run_id}</span>
            </div>
            {selectedRun.external_pipeline.python_agents.stages?.length ? <div className="mt-2 grid gap-1 sm:grid-cols-2 lg:grid-cols-3">
              {selectedRun.external_pipeline.python_agents.stages.map((stage) => <div key={stage.agent_id} className="rounded border border-slate-800 px-2 py-1 text-[10px]">
                <span className="text-slate-200">{stage.agent_id.replaceAll("_", " ")} · {stage.name}</span>
                <span className="ml-2 text-cyan-200">{statusLabel(stage.status)}</span>
              </div>)}
            </div> : null}
            {selectedRun.external_pipeline.python_agents.notes?.map((note, index) => <p key={index} className="mt-1 text-[9px] leading-relaxed text-slate-500">{note}</p>)}
          </div>}
          {selectedRun.external_pipeline.skill_hooks && <div className="mt-2 rounded border border-violet-900/70 bg-slate-950/70 p-2">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[10px]">
              <strong className="text-violet-200">Skill Hooks ที่แอปเรียกจาก Run นี้</strong>
              <span className="text-slate-300">{selectedRun.external_pipeline.skill_hooks.invocation_count || 0} รายการ · {statusLabel(selectedRun.external_pipeline.skill_hooks.status || "NOT_FOUND")}</span>
              <span className="font-mono text-slate-500">Trigger {selectedRun.external_pipeline.skill_hooks.trigger || "NOT_FOUND"} · Run {selectedRun.run_id}</span>
            </div>
            {selectedRun.external_pipeline.skill_hooks.invocations?.length ? <div className="mt-2 grid gap-1 sm:grid-cols-2 lg:grid-cols-3">
              {selectedRun.external_pipeline.skill_hooks.invocations.map((hook) => <details key={hook.output_id} className="min-w-0 rounded border border-slate-800 px-2 py-1.5 text-[10px]">
                <summary className="cursor-pointer break-words text-slate-200">{hook.skill_id} <span className="ml-1 text-violet-200">{statusLabel(hook.status)}</span></summary>
                <div className="mt-1 space-y-1 break-words text-slate-400">
                  <p>Trigger: <span className="font-mono">{hook.trigger}</span></p>
                  <p>Output: <span className="font-mono">{hook.output_id}</span></p>
                  <p>หลักฐานอ้างอิง: {hook.evidence_ids.length} · Input: {hook.input.source_count} แหล่ง / {hook.input.event_count} เหตุการณ์ / {hook.input.chat_message_count} ข้อความ</p>
                  <p>Skill: <span className="font-mono">{hook.skill_source}</span></p>
                  <pre className="max-h-36 overflow-auto whitespace-pre-wrap break-words rounded bg-black/30 p-1.5 text-[9px] text-slate-300">{JSON.stringify(hook.artifacts, null, 2).slice(0, 5000)}</pre>
                  {hook.notes.map((note, index) => <p key={index} className="text-amber-200/80">{note}</p>)}
                </div>
              </details>)}</div> : <p className="mt-1 text-[10px] text-amber-200">Run นี้ไม่มีบันทึกการเรียก Hook</p>}
          </div>}
          {selectedRun.external_pipeline.stages?.length ? <div className="mt-2 grid gap-1.5 sm:grid-cols-2 lg:grid-cols-3">
            {selectedRun.external_pipeline.stages.map((stage) => <div key={stage.id} className="rounded border border-slate-700 bg-slate-950/70 px-2 py-1.5 text-[10px]"><span className="text-slate-200">{stage.name}</span><span className="ml-2 text-emerald-300">{statusLabel(stage.status)}</span></div>)}
          </div> : null}
          {selectedRun.external_pipeline.artifacts?.audit && <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 font-mono text-[10px] text-slate-400">
            <span>หลักฐาน {selectedRun.external_pipeline.artifacts.audit.source_count}</span><span>เหตุการณ์ {selectedRun.external_pipeline.artifacts.audit.event_count}</span><span>ธุรกรรม {selectedRun.external_pipeline.artifacts.audit.transaction_count}</span><span>ข้อความ {selectedRun.external_pipeline.artifacts.audit.chat_message_count}</span><span>คำค้นพบ {selectedRun.external_pipeline.artifacts.audit.chat_cue_count}</span>
          </div>}
          {selectedRun.external_pipeline.artifacts?.timeline_11d?.length ? <div className="mt-2 grid gap-2 md:grid-cols-2">
            {selectedRun.external_pipeline.artifacts.timeline_11d.map((event, index) => <details key={`${selectedRun.run_id}:11d:${index}`} className="rounded border border-slate-700 bg-slate-950/60 p-2">
              <summary className="cursor-pointer text-[11px] text-slate-200">{event.title}</summary>
              <dl className="mt-2 grid gap-1 sm:grid-cols-2">{Object.entries(event.dimensions).map(([key, dimension]) => <div key={key} className="min-w-0 border-t border-slate-800 pt-1"><dt className="text-[9px] text-slate-500">{key.replace(/^dim_\d+_/, "").replaceAll("_", " ")} · {statusLabel(dimension.status)}</dt><dd className="break-words text-[10px] text-slate-300">{dimension.value == null ? "ไม่มีข้อมูลในผล worker นี้" : typeof dimension.value === "string" ? dimension.value : JSON.stringify(dimension.value)}</dd></div>)}</dl>
            </details>)}
          </div> : null}
        </details>}
        {!selectedRun ? <div className="p-10 text-center text-slate-400" role="status">ยังไม่มี Run ที่บันทึกไว้</div> : <div className="min-h-0 flex-1 overflow-hidden">
          <iframe ref={viewerRef} title={`MASTER SSOT Timeline · ${selectedRun.run_id}`} src="/MASTER_SSOT_STITCH_VIEWER_RUN_TEMPLATE/MASTER_SSOT_STITCH_VIEWER_RUN.html" onLoad={() => setViewerReady(true)} className="h-full min-h-[65vh] w-full border-0 bg-[#090d16]" referrerPolicy="same-origin" />
        </div>}
      </section>
    </div>
  );
}
