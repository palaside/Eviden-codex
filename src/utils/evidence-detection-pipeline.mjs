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
