/**
 * @param {Array<{id: string, isDuplicate?: boolean, file: File}>} items
 * @param {(file: File) => Promise<import("./detect-image-type").DetectResult>} detectImageType
 * @param {"CHAT" | "SLIP" | undefined} selectedMode
 * @returns {Promise<Array<[string, import("./detect-image-type").DetectResult]>>}
 */
export async function classifyUniqueEvidenceItems(items, detectImageType, selectedMode) {
  return Promise.all(items
    .filter((item) => !item.isDuplicate)
    .map(async (item) => {
      const detected = await detectImageType(item.file);
      return [item.id, selectedMode ? { ...detected, category: selectedMode } : detected];
    }));
}

export function getModeProcessingNotice(mode) {
  if (mode === "CHAT") {
    return "โหมดแชท: ระบบอ่านข้อความและตรวจหาสลิปในภาพด้วย Gemini; หาก Gemini ใช้ไม่ได้จะลอง OpenTyphoon typhoon-ocr · ผลสกัดเป็นรายการรอตรวจ";
  }
  if (mode === "SLIP") {
    return "โหมดสลิป: ระบบอ่านเฉพาะสลิปที่อัปโหลดด้วย Gemini; หาก Gemini ใช้ไม่ได้จะลอง OpenTyphoon typhoon-ocr · ผลสกัดเป็นรายการรอตรวจ";
  }
  throw new TypeError("Evidence mode must be CHAT or SLIP.");
}
