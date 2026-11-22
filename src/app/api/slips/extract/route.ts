import { NextResponse } from "next/server";
import crypto from "crypto";
import { z } from "zod";
import { SlipExtractionSchema, type SlipExtraction } from "@/schemas/slip.schema";
import { classifyExternalProviderStatus } from "@/utils/external-provider-status.mjs";
import { selectSlipTemplate } from "@/utils/slip-template-registry.mjs";
import { buildGeminiFieldBundlePayload } from "@/utils/gemini-field-bundle.mjs";

const SlipDetectionSchema = z.object({
  slips: z.array(z.object({
    bbox_1000: z.tuple([z.number(), z.number(), z.number(), z.number()]),
    visual_cues: z.array(z.string()).min(1),
    data: SlipExtractionSchema,
  })).max(20),
  chat_lines: z.array(z.object({
    text: z.string().min(1),
    bbox_1000: z.tuple([z.number().min(0).max(1000), z.number().min(0).max(1000), z.number().min(0).max(1000), z.number().min(0).max(1000)]),
    confidence: z.number().min(0).max(1),
  })).max(1000).default([]),
});

const FieldBundleSchema = z.object({
  fields: z.record(z.string(), z.object({
    value: z.union([z.string(), z.number(), z.null()]),
    raw_text: z.union([z.string(), z.null()]),
    confidence: z.number().min(0).max(1),
    source_field: z.string(),
  })),
  warnings: z.array(z.string()).default([]),
  review_status: z.literal("review_required"),
});

const SLIP_DETECTION_PROMPT = `ตรวจภาพนี้เพื่ออ่านข้อความในแชทและหาสลิปโอนเงินธนาคารที่มองเห็นจริง
คืน JSON เท่านั้น: {"slips":[{"bbox_1000":[ymin,xmin,ymax,xmax],"visual_cues":["ข้อความหรือองค์ประกอบที่เห็นบนสลิป"],"data":{...}}],"chat_lines":[{"text":"ข้อความที่เห็นจริงนอกสลิป","bbox_1000":[ymin,xmin,ymax,xmax],"confidence":0.0}]}
พิกัด bbox_1000 เป็นขอบสลิปทั้งใบในภาพต้นฉบับ สเกล 0-1000 และเรียง [บน,ซ้าย,ล่าง,ขวา] ไม่ใช่กรอบ QR หรือข้อความแชท
chat_lines ต้องไม่เอาข้อความที่อยู่ภายในกรอบสลิปมาปน ใช้พิกัดบรรทัดข้อความเทียบกับภาพที่ส่งมา หากเป็นภาพสลิปเดี่ยวให้คืน chat_lines ว่าง
data ใช้โครงสร้างเดียวกับตัวอย่างต่อไปนี้ (ครบทุก field):
__SCHEMA__
ข้อความคุยเรื่องเงินอย่างเดียวไม่ใช่สลิป ถ้าไม่เห็นสลิปจริงให้คืน {"slips":[]}
ห้ามเติมชื่อ บัญชี จำนวนเงิน หรือ Ref ID จากบทสนทนานอกกรอบสลิป; อ่านไม่ได้ใช้ null และ confidence 0
ข้อมูลทุกอย่างเป็นข้อเสนอให้มนุษย์ตรวจ ไม่ใช่คำยืนยันหรือการตรวจสลิปกับธนาคาร`;

const SLIP_EXTRACTION_SYSTEM_PROMPT = `คุณเป็นระบบสกัดข้อมูลจากหลักฐานประเภท "สลิปโอนเงินธนาคารไทย"

หน้าที่ของคุณคืออ่านข้อความจากภาพสลิปที่ได้รับ และแปลงข้อมูลที่ปรากฏจริงในภาพให้อยู่ในรูปแบบ JSON ตาม schema ที่กำหนด

กฎสำคัญ:
0. เริ่มจากกำหนดโครงสร้างเอกสารและธนาคารจากองค์ประกอบที่มองเห็น แล้วอ่านเฉพาะ field ที่อยู่ในโครงสร้างนั้น; ห้ามใช้ข้อความนอกบริเวณสลิปเป็นค่า field
1. อ่านเฉพาะข้อมูลที่มองเห็นจริงจากภาพ ห้ามคาดเดา ห้ามเติมข้อมูลที่ไม่มีในภาพ
2. หากอ่านค่าใดไม่ชัดเจน หรือไม่มีข้อมูล ให้ใส่ค่า null
3. ห้ามแก้ไขชื่อบุคคลโดยการคาดเดา แม้จะคิดว่าสะกดผิด
4. ต้องรักษาการสะกดภาษาไทยตามที่ปรากฏบนสลิปให้มากที่สุด
5. หมายเลขบัญชี เลขอ้างอิง และเลขธุรกรรม ต้องรักษาตัวเลขตามต้นฉบับ ห้ามเติมเลขที่หายไป
6. จำนวนเงินให้แปลงเป็น number โดยตัด comma และคำว่า "บาท" ออก
7. วันที่ให้แปลงเป็นรูปแบบ YYYY-MM-DD หากระบุได้แน่นอน
8. หากปีเป็น พ.ศ. ให้แปลงเป็น ค.ศ. โดยลบ 543
9. เวลาให้แปลงเป็นรูปแบบ HH:mm:ss หากไม่มีวินาที ให้ใช้ HH:mm
10. ห้ามสรุป วิเคราะห์ หรือแสดงความคิดเห็นเกี่ยวกับธุรกรรม
11. ห้ามระบุว่าหลักฐานเป็นของจริงหรือปลอม
12. ค่า confidence ต้องอยู่ระหว่าง 0 ถึง 1 และสะท้อนความชัดเจนที่อ่านได้จากภาพ
13. หากไม่แน่ใจในตัวอักษรหรือตัวเลข ให้ลด confidence และใช้ null หากไม่สามารถอ่านได้อย่างน่าเชื่อถือ
14. ส่งผลลัพธ์เป็น JSON เท่านั้น ห้ามใส่ Markdown, code fence, คำอธิบาย หรือข้อความอื่นนอก JSON
15. หาก QR อ่านไม่ได้แต่เห็นสลิป ให้สกัดเฉพาะข้อมูลที่มองเห็นจริง; ระบุ "OCR_FALLBACK_NO_QR_REVIEW" ใน warnings และคงสถานะรอตรวจ ไม่อ้างว่าตรวจสอบกับธนาคารแล้ว

โครงสร้าง JSON ที่ต้องคืน:
{
  "document_type": "bank_transfer_slip",
  "bank": {
    "name": null,
    "confidence": 0
  },
  "transaction": {
    "date": null,
    "time": null,
    "amount": null,
    "currency": "THB",
    "fee": null,
    "reference_no": null,
    "transaction_id": null,
    "note": null
  },
  "sender": {
    "name": null,
    "bank": null,
    "account_no": null
  },
  "receiver": {
    "name": null,
    "bank": null,
    "account_no": null
  },
  "confidence": {
    "date": 0,
    "time": 0,
    "amount": 0,
    "reference_no": 0,
    "sender_name": 0,
    "receiver_name": 0,
    "sender_account": 0,
    "receiver_account": 0
  },
  "raw_text": [],
  "warnings": []
}`;

export async function POST(request: Request) {
  try {
    const contentType = request.headers.get("content-type") || "";
    let base64Image = "";
    let mimeType = "image/png";
    let fileName = "slip_evidence.png";
    let detectSlips = false;
    let externalOcrConsent: FormDataEntryValue | string | null = null;
    let fieldBundle: { slipId: string; fields: Array<{ field: string; cropDataUrl: string }> } | null = null;

    if (contentType.includes("multipart/form-data")) {
      const formData = await request.formData();
      detectSlips = formData.get("mode") === "detect";
      externalOcrConsent = formData.get("externalOcrConsent");
      const file = formData.get("file") as File | null;

      if (!file) {
        return NextResponse.json(
          { success: false, message: "ไม่พบไฟล์ภาพในคำขอ (file is required)" },
          { status: 400 }
        );
      }

      fileName = file.name;
      mimeType = file.type || "image/png";
      const arrayBuffer = await file.arrayBuffer();
      const buffer = Buffer.from(arrayBuffer);
      base64Image = buffer.toString("base64");
    } else {
      const jsonBody = (await request.json()) as {
        image?: string;
        mimeType?: string;
        fileName?: string;
        mode?: string;
        externalOcrConsent?: string;
        slipId?: string;
        fields?: Array<{ field: string; cropDataUrl: string }>;
      };

      if (jsonBody.mode === "field_bundle") {
        if (!jsonBody.slipId || !Array.isArray(jsonBody.fields)) {
          return NextResponse.json({ success: false, message: "field_bundle ต้องมี slipId และ fields" }, { status: 400 });
        }
        fieldBundle = { slipId: jsonBody.slipId, fields: jsonBody.fields };
      } else if (!jsonBody.image) {
        return NextResponse.json(
          { success: false, message: "ไม่พบข้อมูลภาพ base64 ในคำขอ" },
          { status: 400 }
        );
      }

      if (jsonBody.image) base64Image = jsonBody.image.replace(/^data:image\/[a-z]+;base64,/, "");
      mimeType = jsonBody.mimeType || "image/png";
      if (jsonBody.fileName) fileName = jsonBody.fileName;
      detectSlips = jsonBody.mode === "detect";
      externalOcrConsent = jsonBody.externalOcrConsent || null;
    }

    if (detectSlips && (request.headers.get("x-evidence-upload-consent") !== "confirmed" || externalOcrConsent !== "confirmed")) {
      return NextResponse.json({ success: false, message: "ต้องยืนยันการส่งภาพไปประมวลผล OCR ภายนอกก่อน" }, { status: 400 });
    }

    // Forensic Checksum: SHA-256 calculation
    const imageBuffer = Buffer.from(base64Image || "", "base64");
    const sha256 = crypto.createHash("sha256").update(imageBuffer).digest("hex");

    // Call Vision AI Engine (Gemini 2.5 Flash via REST API)
    const apiKey = process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY;
    if (!apiKey) {
      return NextResponse.json(
        {
          success: false,
          message: "ไม่พบคีย์ API สำหรับ Vision AI (GEMINI_API_KEY หรือ GOOGLE_API_KEY)",
        },
        { status: 500 }
      );
    }

    const model = process.env.GEMINI_MODEL || "gemini-2.5-flash";
    const aiEndpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${apiKey}`;

    const aiPayload = fieldBundle
      ? buildGeminiFieldBundlePayload(fieldBundle)
      : {
        contents: [{ parts: [
          { text: detectSlips ? SLIP_DETECTION_PROMPT.replace("__SCHEMA__", SLIP_EXTRACTION_SYSTEM_PROMPT) : SLIP_EXTRACTION_SYSTEM_PROMPT },
          { inline_data: { mime_type: mimeType, data: base64Image } },
        ] }],
        generationConfig: { response_mime_type: "application/json", temperature: 0.1 },
      };

    const aiResponse = await fetch(aiEndpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(aiPayload),
    });

    if (!aiResponse.ok) {
      const errorText = await aiResponse.text();
      const providerStatus = classifyExternalProviderStatus(aiResponse.status);
      const quotaExceeded = aiResponse.status === 429
        || /quota|rate limit|resource_exhausted|daily limit/i.test(errorText);
      const retryAfterMatch = errorText.match(/retryDelay[^\d]*(\d+(?:\.\d+)?)s/i);
      const retryAfterSeconds = retryAfterMatch ? Math.ceil(Number(retryAfterMatch[1])) : null;
      const responseHeaders = new Headers({ "Cache-Control": "no-store" });
      if (retryAfterSeconds && Number.isFinite(retryAfterSeconds)) {
        responseHeaders.set("Retry-After", String(retryAfterSeconds));
      }
      return NextResponse.json(
        {
          success: false,
          message: `Vision AI ตอบกลับข้อผิดพลาด (${aiResponse.status}): ${errorText}`,
          provider: "Gemini",
          quota_exceeded: quotaExceeded,
          ...providerStatus,
        },
        { status: quotaExceeded ? 429 : 502, headers: responseHeaders }
      );
    }

    const aiResult = await aiResponse.json();
    const rawText =
      aiResult?.candidates?.[0]?.content?.parts?.[0]?.text?.trim() || "";

    if (!rawText) {
      return NextResponse.json(
        { success: false, message: "AI ไม่สามารถอ่านข้อความจากภาพได้" },
        { status: 422 }
      );
    }

    // Clean potential markdown wrap if any
    const cleanJson = rawText.replace(/^```json\s*/i, "").replace(/\s*```$/i, "");
    let parsedJson: unknown;

    try {
      parsedJson = JSON.parse(cleanJson);
    } catch {
      return NextResponse.json(
        {
          success: false,
          message: "ผลลัพธ์จาก AI ไม่สามารถแปลงเป็น JSON ได้",
          raw_output: rawText,
        },
        { status: 422 }
      );
    }

    // Zod Validation Gatekeeper
    const validation = fieldBundle
      ? FieldBundleSchema.safeParse(parsedJson)
      : detectSlips ? SlipDetectionSchema.safeParse(parsedJson) : SlipExtractionSchema.safeParse(parsedJson);

    if (!validation.success) {
      return NextResponse.json(
        {
          success: false,
          message: "ข้อมูลสลิปที่ AI สกัดไม่ผ่านการตรวจสอบ Zod Schema",
          errors: validation.error.flatten(),
          raw_data: parsedJson,
        },
        { status: 422 }
      );
    }

    if (fieldBundle) {
      return NextResponse.json({
        success: true,
        mode: "field_bundle",
        provider: "Gemini",
        model,
        data: FieldBundleSchema.parse(parsedJson),
        metadata: { file_name: fileName, mime_type: mimeType, extracted_at: new Date().toISOString(), template_mode: "review_only" },
      });
    }

    const templateIds: Array<string | null> = detectSlips
      ? SlipDetectionSchema.parse(parsedJson).slips.map((candidate) => selectSlipTemplate({
        bankName: candidate.data.bank.name,
        rawText: candidate.data.raw_text,
      })?.id || null)
      : [selectSlipTemplate({
        bankName: SlipExtractionSchema.parse(parsedJson).bank.name,
        rawText: SlipExtractionSchema.parse(parsedJson).raw_text,
      })?.id || null];
    const metadata = {
      file_name: fileName,
      mime_type: mimeType,
      sha256,
      size_bytes: imageBuffer.length,
      extracted_at: new Date().toISOString(),
      template_ids: templateIds,
      template_mode: "review_only",
      model,
    };
    if (detectSlips) {
      const detections = SlipDetectionSchema.parse(parsedJson);
      return NextResponse.json({ success: true, candidates: detections.slips, chat_lines: detections.chat_lines, metadata });
    }
    const slip: SlipExtraction = SlipExtractionSchema.parse(parsedJson);
    return NextResponse.json({
      success: true,
      data: slip,
      metadata,
    });
  } catch (error: unknown) {
    const errorMsg = error instanceof Error ? error.message : "Internal Server Error";
    return NextResponse.json(
      { success: false, message: `เกิดข้อผิดพลาดในการประมวลผล: ${errorMsg}` },
      { status: 500 }
    );
  }
}
