"use client";

import { useEffect, useMemo, useState } from "react";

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
type TimelineRun = {
  schema_version: string;
  run_id: string;
  mode: "CHAT" | "SLIP";
  status: string;
  stage: string;
  started_at: string;
  updated_at: string;
  sources: Array<{ evidence_id: string; file_name: string; sha256: string | null; category: string; processing_status: string; duplicate_of: string | null; image_enhancement?: { status: string; engine: string | null; source_sha256: string | null; derived_sha256: string | null; review_only: boolean } | null }>;
  events: TimelineEvent[];
  summary: { source_count: number; duplicate_count: number; transaction_count: number; confirmed_count: number; review_required_count: number };
};

const FIELD_LABELS: Record<string, string> = {
  date: "วันที่", time: "เวลา", sender_name: "ผู้โอน", sender_bank: "ธนาคารต้นทาง",
  sender_account: "บัญชีต้นทาง", amount: "จำนวนเงิน", receiver_bank: "ธนาคารปลายทาง",
  receiver_name: "ผู้รับโอน", receiver_account: "บัญชีผู้รับ", reference_no: "เลขอ้างอิง", memo: "บันทึกช่วยจำ",
};

function statusLabel(status: string) {
  return ({
    QUEUED: "รอประมวลผล", RUNNING: "กำลังประมวลผล", COMPLETED: "ประมวลผลเสร็จ",
    PARTIAL: "เสร็จบางส่วน", FAILED: "ประมวลผลไม่สำเร็จ", INTERRUPTED: "หยุดก่อนเสร็จ",
    REVIEW_REQUIRED: "รอตรวจทาน", CONFIRMED: "ผู้ใช้ยืนยันแล้ว", NOT_FOUND: "ไม่พบข้อมูล",
    READ_ONLY_DUPLICATE: "ไฟล์ซ้ำ · อ่านอย่างเดียว",
  } as Record<string, string>)[status] || status;
}

export default function UnifiedTimelineModal({
  runs,
  initialRunId,
  onClose,
  onOpenSource,
}: {
  runs: TimelineRun[];
  initialRunId: string | null;
  onClose: () => void;
  onOpenSource: (source: TimelineSource) => void;
}) {
  const [selectedRunId, setSelectedRunId] = useState(initialRunId || runs[0]?.run_id || "");
  const selectedRun = useMemo(() => runs.find((run) => run.run_id === selectedRunId) || runs[0] || null, [runs, selectedRunId]);

  useEffect(() => {
    if (initialRunId && runs.some((run) => run.run_id === initialRunId)) setSelectedRunId(initialRunId);
    else if (runs[0]) setSelectedRunId(runs[0].run_id);
  }, [initialRunId, runs]);

  return (
    <div className="fixed inset-0 z-[100] flex items-center justify-center bg-slate-950/80 p-3 sm:p-6" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <section role="dialog" aria-modal="true" aria-labelledby="timeline-title" className="glass-modal flex max-h-[92vh] w-full max-w-5xl flex-col overflow-hidden rounded-2xl border border-cyan-400/40 bg-slate-950 shadow-2xl">
        <header className="flex items-start justify-between gap-4 border-b border-white/10 p-4 sm:p-5">
          <div className="min-w-0">
            <p className="text-xs font-mono uppercase tracking-[0.18em] text-cyan-300">Data-Driven Workflow</p>
            <h2 id="timeline-title" className="mt-1 text-xl font-bold text-white">Timeline · ประวัติการประมวลผล</h2>
            {selectedRun && <p className="mt-1 break-all font-mono text-xs text-slate-400">Run ID: {selectedRun.run_id}</p>}
          </div>
          <button type="button" onClick={onClose} aria-label="ปิด Timeline" className="rounded-lg border border-white/15 px-3 py-2 text-slate-200 hover:bg-white/10">✕</button>
        </header>

        {!selectedRun ? (
          <div className="p-8 text-center text-slate-300" role="status">ยังไม่มีประวัติการประมวลผลที่บันทึกไว้</div>
        ) : (
          <div className="min-h-0 flex-1 overflow-y-auto p-4 sm:p-5">
            {runs.length > 1 && (
              <label className="mb-4 flex flex-wrap items-center gap-3 text-sm text-slate-300">
                เลือก Run
                <select aria-label="เลือก Run ใน Timeline" value={selectedRun.run_id} onChange={(event) => setSelectedRunId(event.target.value)} className="max-w-full rounded-lg border border-white/15 bg-slate-900 px-3 py-2 font-mono text-xs text-white">
                  {runs.map((run) => <option key={run.run_id} value={run.run_id}>{run.run_id} · {statusLabel(run.status)}</option>)}
                </select>
              </label>
            )}

            <div className="grid grid-cols-2 gap-2 md:grid-cols-4">
              {[
                ["โหมด", selectedRun.mode], ["สถานะ", statusLabel(selectedRun.status)],
                ["ไฟล์ต้นทาง", String(selectedRun.summary.source_count)], ["รายการโอน", String(selectedRun.summary.transaction_count)],
              ].map(([label, value]) => <div key={label} className="rounded-xl border border-white/10 bg-slate-900/80 p-3"><div className="text-[11px] text-slate-400">{label}</div><div className="mt-1 break-words text-sm font-semibold text-cyan-200">{value}</div></div>)}
            </div>
            <p className="mt-3 text-xs text-slate-400">ขั้นล่าสุด: {selectedRun.stage} · บันทึกเมื่อ {new Date(selectedRun.updated_at).toLocaleString("th-TH")}</p>

            <div className="relative mt-6 space-y-3 border-l border-cyan-400/40 pl-4 sm:pl-6">
              {selectedRun.events.map((event) => (
                <article key={event.event_id} className="relative rounded-xl border border-white/10 bg-slate-900/80 p-3 sm:p-4">
                  <span className="absolute -left-[22px] top-4 h-2.5 w-2.5 rounded-full border-2 border-cyan-300 bg-slate-950 sm:-left-[30px]" />
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <p className="font-semibold text-white">{event.title}</p>
                      <p className="mt-1 text-[11px] text-slate-400">{event.kind} · {statusLabel(event.status)}{event.occurred_at ? ` · ${event.occurred_at.replace("T", " ")}` : " · ยังไม่มีวันเวลาจากหลักฐาน"}</p>
                    </div>
                    {event.review_status && <span className="rounded-full border border-amber-300/30 bg-amber-400/10 px-2 py-1 text-[10px] text-amber-200">{statusLabel(event.review_status)}</span>}
                  </div>
                  {event.fields && <dl className="mt-3 grid grid-cols-1 gap-x-4 gap-y-1 border-t border-white/10 pt-3 text-xs sm:grid-cols-2 lg:grid-cols-3">
                    {Object.entries(event.fields).map(([key, value]) => <div key={key} className="flex min-w-0 gap-2"><dt className="shrink-0 text-slate-400">{FIELD_LABELS[key] || key}:</dt><dd className={value.status === "NOT_FOUND" ? "text-slate-500" : "break-all text-slate-100"}>{value.status === "NOT_FOUND" ? "ไม่พบในผลสกัด" : value.value}</dd></div>)}
                  </dl>}
                  {event.details?.message && <p className="mt-2 text-xs text-rose-300">{event.details.message}</p>}
                  <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-white/10 pt-3 text-[11px]">
                    <div className="min-w-0 text-slate-400"><span className="text-slate-200">ต้นฉบับ:</span> {event.source.file_name} · SHA-256 {event.source.sha256 ? `${event.source.sha256.slice(0, 16)}…` : "ไม่มี hash"}{event.source.page_number ? ` · หน้า ${event.source.page_number}` : ""}{event.source.bounds ? ` · กรอบ x${event.source.bounds.x}, y${event.source.bounds.y}, ${event.source.bounds.width}×${event.source.bounds.height}` : ""}{event.source.image_enhancement?.engine ? ` · ภาพช่วยอ่าน ${event.source.image_enhancement.engine}${event.source.image_enhancement.review_only ? " · review-only" : ""}` : ""}</div>
                    <button type="button" onClick={() => onOpenSource(event.source)} className="shrink-0 rounded-lg border border-cyan-300/30 px-3 py-1.5 text-cyan-200 hover:bg-cyan-400/10">เปิดภาพต้นฉบับ</button>
                  </div>
                </article>
              ))}
            </div>
            {selectedRun.events.length === 0 && <p className="mt-6 rounded-xl border border-dashed border-white/15 p-5 text-center text-sm text-slate-400">Run นี้ยังไม่มีเหตุการณ์ที่สกัดได้ รายการที่ไม่พบยังคงแสดงสถานะ NOT_FOUND</p>}
          </div>
        )}
      </section>
    </div>
  );
}
