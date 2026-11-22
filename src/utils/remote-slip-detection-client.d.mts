import type { SlipExtraction } from "@/schemas/slip.schema";

export interface RemoteSlipDetectionCandidate {
  bbox_1000: [number, number, number, number];
  visual_cues: string[];
  data: SlipExtraction;
}

export interface RemoteChatOcrLine {
  text: string;
  bbox_1000: [number, number, number, number];
  confidence: number;
}

export interface RemoteSlipDetectionResult {
  success: true;
  provider: "Gemini" | "OpenTyphoon typhoon-ocr";
  candidates: RemoteSlipDetectionCandidate[];
  chat_lines: RemoteChatOcrLine[];
  metadata: { sha256: string; [key: string]: unknown };
}

export function detectSlipsWithFallback(file: File, options?: { fetchImpl?: typeof fetch }): Promise<RemoteSlipDetectionResult>;
export function excludeSlipTextLines(chatLines: RemoteChatOcrLine[], slips: RemoteSlipDetectionCandidate[]): RemoteChatOcrLine[];
