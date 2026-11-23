# Unified Evidence Pipeline Design

สถานะ: **แบบสถาปัตยกรรมเป้าหมาย — ยังไม่ใช่ Runtime ปัจจุบัน**
ขอบเขต: ออกแบบการประสาน Digital Evidence กับ worker ของ pipeline ชวกม.2; เอกสารนี้ไม่ยืนยันว่าการเชื่อมต่อถูกติดตั้งหรือทำงานแล้ว

## ขอบเขต Runtime ปัจจุบัน (Ground Truth)

- **Digital Evidence Runtime:** แอป Next.js/React ทำงานด้วยโค้ดใน checkout นี้ เช่น รับไฟล์และประมวลผลตาม flow ของแอป แสดงผลผู้รับ การ์ด ตาราง และ Timeline ตามความสามารถที่มีในโค้ดปัจจุบัน
- **ชุดเครื่องมือภายนอก:** Agent 1 เป็นฐานข้อมูล Vault `evidence_vault.jsonl` ไม่ใช่ Python worker; Agent 2–6 เป็นสคริปต์ Python แยกจาก Next.js ตามข้อมูลโครงสร้างที่ผู้ใช้ยืนยัน
- **สถานะการเชื่อม:** เอกสารนี้เป็น blueprint เท่านั้น การมีชื่อ Agent, run contract หรือภาพ flow ในเอกสาร ไม่ใช่หลักฐานว่า UI/API ปัจจุบันเรียก Agent เหล่านั้นได้
- **ขอบเขตหลักฐานที่ตรวจ:** จากการค้นโค้ดแอปและสคริปต์ใน checkout นี้ ยังไม่พบ entry point หรือการเรียก Vault/Agent 2–6 เป็น worker ใน runtime ของแอป จึงห้ามสื่อว่าองค์ประกอบภายนอกทำงานอัตโนมัติจากการอัปโหลดหรือปุ่มประมวลผล
- **ข้อจำกัดของข้อสรุป:** ข้อความนี้กล่าวถึง checkout นี้เท่านั้น ไม่ได้ยืนยันว่าไฟล์เครื่องมือภายนอกไม่มีอยู่ในโฟลเดอร์หรือโปรเจกต์อื่น

ชื่อ “External Forensic Audit Suite” ใช้อธิบายบทบาทที่ตั้งใจให้เครื่องมือภายนอกมี ไม่ได้หมายถึงการรับรองโดยหน่วยงานอิสระ การรับรอง ISO/IEC 27037 หรือการรับรองความถูกต้องทางกฎหมาย

## พิกัดเครื่องมือภายนอกที่ตรวจแล้ว

ผู้ใช้ระบุ root ของเครื่องมือไว้ที่ `[external-tools-root]` และระบุหน้าที่/โหมดรันของแต่ละ Agent ดังนี้ การตรวจครั้งนี้ตรวจเฉพาะพาธและไฟล์ตามรายการ ไม่ได้รันสคริปต์:

| รายการ | พาธ | ผลตรวจในเครื่อง | หมายเหตุ |
|---|---|---|---|
| Agent 1 (Vault) | `[external-tools-root]\evidence_vault.jsonl` | พบ, 862 bytes | เป็นฐานข้อมูล JSONL เก็บ Hash และ Text จากสลิปตามที่ผู้ใช้แจ้ง; ไม่ใช่สคริปต์/worker |
| Agent 2 | `[external-tools-root]\agent2_slip_miner.py` | พบ, 15,187 bytes | มี `if __name__ == '__main__'`; ผู้ใช้ยืนยันว่า main ใช้สกัดสลิปและบันทึกผล |
| Agent 2 (extract all slips) | `[external-tools-root]\agent2_extract_all_slips.py` | พบ, 8,177 bytes | ไม่มี main guard ตามที่ผู้ใช้ยืนยัน; สคริปต์ช่วยสกัดสลิป |
| Agent 3 | `[external-tools-root]\agent3_forensic_linguistics_miner.py` | พบ, 45,084 bytes | ไม่มี main guard; ผู้ใช้ยืนยันว่าเป็น top-level procedural สร้างแดชบอร์ดแชท |
| Agent 4 | `[external-tools-root]\agent4_court_indictment_packager.py` | พบ, 103,008 bytes | ไม่มี main guard; ผู้ใช้ยืนยันว่าเป็น top-level procedural สร้างร่างสำนวนและแดชบอร์ด |
| Agent 5 | `[external-tools-root]\agent5_chronological_11d_timeline.py` | พบ, 93,304 bytes | ไม่มี main guard; ผู้ใช้ยืนยันว่าเป็น top-level procedural สร้าง Timeline 11 มิติและคัดลอก artifacts |
| Agent 6 | `[external-tools-root]\agent6_president_supreme_court.py` | พบ, 59,568 bytes | ไม่มี main guard; ผู้ใช้ยืนยันว่าเป็น top-level procedural ตรวจสำนวนและสร้างแดชบอร์ด |

พาธ/ขนาด Vault และสคริปต์ตรวจได้จากไฟล์ในเครื่อง; พฤติกรรมการทำงานและบทบาทข้างต้นเป็นข้อมูลที่ผู้ใช้ยืนยัน โดยตรวจ source เพิ่มได้เพียงว่า Agent 2 ตัวแรกมี main guard และสคริปต์ Agent 3–6 ระบุ output/workspace ใน `EDOK_NUI`. ยังไม่ได้รันสคริปต์ใด จึงไม่ถือเป็นหลักฐาน E2E. สคริปต์ที่ทำงานแบบ top-level อาจมี side effect ระหว่าง import; integration ต้องเรียกใน process แยกและตรวจผลข้างเคียงก่อน.

## เป้าหมาย

**เป้าหมายในอนาคต:** ให้ผู้ใช้อัปโหลดหลักฐานและกดเริ่มประมวลผลเพียงครั้งเดียว งานหนึ่งชุดมี `case_id` และ `run_id` เดียว จากนั้น Digital Evidence และ worker ที่ประสาน Vault กับ Agent 2–6 ทำงานจากบัญชีรายการหลักฐานชุดเดียวกัน แต่คงขอบเขตข้อมูลและหน้าที่ของแต่ละโมดูลไว้ Timeline ใช้ `run_id` เปิดผลและสถานะของทั้งสองส่วน พร้อมย้อนกลับไปยังหลักฐานต้นฉบับได้ เมื่อ implementation และ E2E ยืนยันครบแล้วเท่านั้น จึงเปลี่ยนสถานะเป็นความสามารถที่ใช้งานจริง

## สถาปัตยกรรมที่เลือก

ใช้ orchestrator ฝั่ง Digital Evidence ร่วมกับ worker แยกกระบวนการสำหรับ pipeline ภายนอก

```text
อัปโหลด + เริ่มประมวลผลครั้งเดียว
                  │
       สร้าง case_id / run_id
       สร้าง manifest + SHA-256
          ┌───────┴────────┐
          │                │
Digital Evidence       Pipeline Worker
OCR / QR / Ledger      Vault → Agent 2
ผู้รับ / การ์ด 4 ใบ     Agent 3 → Agent 4
ตาราง / 5 เสาหลัก       Agent 5 → Agent 6
          │                │
          └───────┬────────┘
           ผลแยกส่วน ผูก run_id เดียว
                  │
       Timeline อ่านผลและสถานะงาน
       พร้อมลิงก์กลับ source reference
```

Worker ทำงานแยกจาก Next.js เพื่อไม่รวม runtime และ dependency ของ Python เข้ากับแอปหลัก ใช้ adapter ที่กำหนด input/output ชัดเจน และเรียกเฉพาะสคริปต์ที่อยู่ใน allowlist จากสำเนาทำงานแยก ห้าม import สคริปต์ที่มี side effect การสร้าง PDF/HTML โดยไม่จำเป็น

## ข้อมูลและสัญญาร่วม

ใช้ `EvidencePipelineOutput` และ source-reference types ใน `src/types/evidence-contract.d.ts` เป็นฐานสำหรับผลรายงานรายบุคคล ส่วนงานประมวลผลเพิ่ม envelope แยกต่างหาก:

- `case_id`: รหัสคดี/ชุดหลักฐานที่คงเดิมข้ามการประมวลผล
- `run_id`: รหัสการประมวลผลหนึ่งครั้ง ใช้เชื่อม UI, worker, log และผลลัพธ์
- `input_digest`: fingerprint ของ manifest เพื่อป้องกันการเริ่มงานซ้ำจาก input ชุดเดิมโดยไม่ตั้งใจ
- `evidence_manifest[]`: `evidence_id`, ชื่อไฟล์, MIME, SHA-256, ประเภท chat/slip/document, ข้อมูลหน้า/มิติเมื่อมี และ `duplicate_of` เมื่อซ้ำ
- `digital_evidence_result`: ผล OCR/QR/ledger ของแอปหลัก เก็บแยกจากผลของ worker
- `agent_runs[]`: หมายเลข Agent, สถานะ, เวลาเริ่ม/จบ, output reference, error code และ dependency ที่รอ
- `source_refs[]`: SHA-256, ไฟล์, หน้า, bounds บนภาพต้นฉบับ และสถานะ linked/unverified/missing
- `provenance`: ระบุอย่างน้อย `raw_ocr`, `algorithmic`, `model_generated`, `human_curated` หรือ `unknown`

Contract เดิมสำหรับ `EvidencePipelineOutput` ไม่ถูกเขียนทับในงานนี้ การขยาย schema ให้เพิ่มเวอร์ชันและคงการอ่านข้อมูลเดิมได้ ค่า amount ที่เป็นข้อความ เช่น “ตามยอดสลิป” ห้ามแปลงเป็นตัวเลขหรือรวมยอด; คำนวณได้เฉพาะ `amount_value_baht` ที่มีสถานะตาม contract รองรับ

## การทำงานของหนึ่ง run

1. ปุ่มประมวลผลสร้าง run และ snapshot ของ manifest จากหลักฐานที่ผู้ใช้อัปโหลด แต่ละไฟล์คง SHA-256 และชื่อ/ลำดับเดิม ไฟล์ต้นฉบับเป็น read-only
2. Orchestrator เริ่ม flow Digital Evidence ตามเดิม และสั่ง worker ด้วย manifest เดียวกัน โดยใช้ input digest เพื่อกันการสร้างงานซ้ำ
3. Vault เก็บ Hash/Text ตามรูปแบบที่ระบุ; Agent 2 รับหลักฐานสลิป; Agent 3 รับ transcript กับข้อมูลธุรกรรม; Agent 4 รับบุคคล ธุรกรรม และผล Agent 3; Agent 5 รับ event candidates ที่มี provenance; Agent 6 รับผล Agent 5. วิธี handoff ระหว่างขั้นต้องยืนยันจาก input/output จริงก่อน implement
4. งานที่เสร็จแล้วบันทึกผลแบบ immutable ต่อ `run_id`; งานที่ล้มเหลวเก็บสถานะและ error code โดยไม่ลบผลของ Agent อื่น และเริ่มต่อจากขั้นที่ค้างได้โดยไม่รัน OCR/Agent ที่เสร็จแล้วซ้ำ
5. UI ของแอปหลักอ่านผล Digital Evidence ตามเดิม: ผลตามผู้รับ, การ์ดทั้ง 4, ตารางสรุปหลักฐาน และ 5 เสาหลัก
6. Timeline เปิดอ่าน `run_id` เดียว แสดงสถานะรวมและสถานะราย Agent; รายการเหตุการณ์แสดงข้อมูลจากหลักฐาน ข้อวิเคราะห์ และข้อมูล curated แยกประเภท พร้อมเปิด source reference กลับภาพต้นฉบับเมื่อมีพิกัด

สถานะ run: `queued`, `running`, `partial`, `completed`, `failed`, `cancelled`  
สถานะ Agent: `blocked`, `queued`, `running`, `completed`, `partial`, `failed`, `skipped`

การเปิด Timeline ต้องไม่เริ่ม OCR หรือสร้าง run ใหม่ ทำหน้าที่แสดง/ติดตาม run ที่ปุ่มประมวลผลสร้างไว้เท่านั้น

## ขอบเขตหน้าที่ของระบบ

- Digital Evidence ยังคงเป็นทางรับไฟล์และเจ้าของ OCR/QR/ledger, ผลตามผู้รับ, การ์ดทั้ง 4, ตารางสรุป และ 5 เสาหลัก
- Worker เป้าหมายทำหน้าที่ประสาน Vault กับสคริปต์ Agent 2–6 และผลวิเคราะห์ของ pipeline ภายนอก; Vault เป็น data store ไม่ใช่ worker
- Timeline เป็นหน้าสำรวจผลร่วมและสถานะงาน ไม่เปลี่ยนเจ้าของข้อมูลของโมดูลอื่น
- ไม่ให้ผล worker เขียนทับ OCR หรือ transaction ต้นฉบับใน queue; การ map เป็น candidate ต้องเก็บ source ref และ provenance
- ไม่ยืนยันความสัมพันธ์/จำนวนเงินอัตโนมัติจากเพียงชื่อไฟล์, รายชื่อ hardcoded, หรือ similarity; แสดงเป็นสถานะ/ที่มาของข้อมูลตามจริง

## ข้อเท็จจริงและข้อจำกัดที่สเปกต้องรักษา

เอกสาร `COMPATIBILITY_HANDOFF/PIPELINE_MAP.md`, `DATA_SEMANTICS.md` และ `EVIDENCE_CHECK.md` ระบุชุดงานภายนอกหกส่วน แต่บาง output มาจากข้อมูลเตรียมไว้ เช่น `KNOWN_ACCOUNTS`, `smoking_gun_catalog` และ `EVIDENCE_COUNTS_30.json`; ยังไม่มีการพิสูจน์การไหลอัตโนมัติจาก Vault/OCR ผ่าน Agent 2–5 ไปยังเหตุการณ์ และการค้นที่เรียกว่า Vector ใช้ keyword/regex ตามที่เอกสาร handoff ระบุ ดังนั้น:

- แสดง curated content เป็น `human_curated` ไม่แสดงเป็นผล OCR ของ run ใหม่
- Agent 5 ต้องไม่คัดลอก 30 เหตุการณ์เดิมไปผูกกับหลักฐานใหม่โดยอัตโนมัติ; รับเฉพาะ event candidate ที่มี source refs ครบตามเกณฑ์ หรือคงข้อมูลเดิมเป็น curated artifact แยกส่วน
- หากวันที่/ยอด/พิกัดไม่มีหรือไม่แน่ชัด เก็บเป็น null พร้อม precision/status; ห้ามประมาณหรือเติม
- ถ้าไม่มีข้อมูลเชื่อมจาก OCR ไปยัง event ให้ Timeline แสดงว่าไม่มี candidate และเหตุผลที่ทราบ ไม่สร้างความสัมพันธ์แทน

## เกณฑ์ตรวจรับ

1. อัปโหลดชุดหลักฐานและกดประมวลผลครั้งเดียวแล้วได้ `case_id`/`run_id` เดียวที่ปรากฏใน Digital Evidence และ Timeline
2. Digital Evidence แสดงผลของโมดูลเดิมครบ; การเปิด Timeline ไม่สร้างคำขอ OCR ซ้ำ
3. Timeline แสดงสถานะราย Agent และผลบางส่วนได้ แม้ Agent หนึ่งล้มเหลว; refresh แล้วยังอ่านสถานะ run เดิมได้
4. ทุก event/candidate ที่อ้างหลักฐานต้องย้อนหาไฟล์ต้นฉบับด้วย SHA-256 และหน้า/พิกัดเมื่อมี; missing bounds แสดงสถานะ missing/unverified
5. ทดสอบกรณี chat+slip, Part 2, amount unknown, duplicate Ref, ผู้รับอื่น, curated event และ worker failure/restart
6. เปรียบเทียบผลก่อน/หลังและยืนยันว่า OCR, UI สรุป, Ledger, Legal Signal, IndexedDB เดิม และห้าเสาหลักไม่เสีย regression
7. การทดลอง integration ทำใน working copy ที่แยกจากต้นฉบับและ URL เดิม; ไม่เขียนทับไฟล์หรือข้อมูลใน `[external-tools-root]` ต้นทาง

## ขั้นตอน implementation ที่เสนอ

1. ตรวจ upload persistence และ queue จริงใน Digital Evidence; ยืนยันว่า worker อ่าน snapshot ได้โดยไม่เปิดไฟล์ต้นฉบับให้เว็บอื่น
2. ล็อก run envelope และทำ validator/adapter แบบอ่านอย่างเดียว โดยเริ่มจาก fixture ไม่ใช่ข้อมูลคดีจริง
3. ทำ worker protocol และสถานะ run พร้อมจำลอง queued/partial/failed/resume
4. เชื่อม Vault และ Agent 2–6 ทีละ dependency ใน working copy; แก้ Agent 5 handoff จาก event candidates โดยคง curated rows แยก provenance
5. ทำ Timeline ให้เปิด run เดิมและ source reference; ทดสอบ flow จริงกับสำเนาหลักฐานตัวแทนก่อนค่อยพิจารณา staging

## ยังไม่อยู่ในขอบเขต

- เปลี่ยน logic หรือ UI ของการ์ดทั้ง 4, ตารางสรุป, Legal Signal และ 5 เสาหลัก
- แทนที่ OCR ของ Digital Evidence หรือรวมทุก output ลงเป็น record เดียว
- อ้างว่าการจับคู่/กฎหมาย/คำวิเคราะห์ถูกต้องโดยอัตโนมัติ
- แก้ URL 5500 หรือแก้ไฟล์ต้นฉบับของ pipeline ภายนอก
- ติดตั้ง dependency หรือเปลี่ยน environment/worker service ก่อนมี implementation plan และตรวจ approval gates
