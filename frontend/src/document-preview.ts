export type DocumentBlock =
  | {type: "paragraph"; text: string}
  | {type: "table"; rows: string[][]}
  | {type: "image"; mediaId: string; alt: string};
export interface DocumentPreviewData {
  kind: "pdf" | "docx" | "pptx";
  pages: {title: string; blocks: DocumentBlock[]}[];
}

const messages: Record<string, string> = {
  file_not_found: "原始文件暂不可用，请重新导入资料。",
  preview_unsupported: "此格式暂不支持在线预览，请下载原始文件查看完整内容。",
  preview_too_large: "资料超出在线预览范围，请下载原始文件查看完整内容。",
  unsafe_document: "此资料无法安全预览，请下载原始文件查看。",
  invalid_document: "资料预览解析失败，请下载原始文件查看完整内容。",
};

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function validatePreview(value: unknown): DocumentPreviewData {
  const invalid = () => { throw new Error("资料预览格式异常，请下载原始文件查看。"); };
  if (!record(value) || !["pdf", "docx", "pptx"].includes(String(value.kind)) || !Array.isArray(value.pages) || value.pages.length > 200) return invalid();
  let blocks = 0;
  for (const page of value.pages) {
    if (!record(page) || typeof page.title !== "string" || !Array.isArray(page.blocks)) return invalid();
    for (const block of page.blocks) {
      blocks += 1;
      if (blocks > 4_000 || !record(block)) return invalid();
      if (block.type === "paragraph") {
        if (typeof block.text !== "string") return invalid();
      } else if (block.type === "image") {
        if (typeof block.mediaId !== "string" || !/^[a-f0-9]{24}$/.test(block.mediaId) || typeof block.alt !== "string") return invalid();
      } else if (block.type === "table") {
        if (!Array.isArray(block.rows) || !block.rows.every((row: unknown) => Array.isArray(row) && row.every((cell: unknown) => typeof cell === "string"))) return invalid();
      } else return invalid();
    }
  }
  return value as unknown as DocumentPreviewData;
}

export async function fetchDocumentPreview(fileUrl: string, signal: AbortSignal): Promise<DocumentPreviewData> {
  const response = await fetch(`${fileUrl}/preview`, {credentials: "include", signal});
  if (!response.ok) {
    const body = await response.json().catch(() => ({}));
    const message = record(body) && typeof body.detail === "string" ? messages[body.detail] : undefined;
    throw new Error(message ?? "原内容预览暂时不可用，请重试或下载原始文件。");
  }
  const text = await response.text();
  if (text.length > 2 * 1024 * 1024) throw new Error(messages.preview_too_large);
  return validatePreview(JSON.parse(text));
}
