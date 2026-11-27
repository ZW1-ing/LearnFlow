export function imageOcrNotice(error: string | null): string {
  if (error === "ocr_empty") {
    return "未识别到可提取的文字，原图已完整保存，仍可查看和下载。需要搜索图片内容时，可补充一条文字笔记。";
  }
  if (error?.startsWith("ocr_unavailable")) {
    return "文字识别暂不可用，原图已完整保存，仍可查看和下载。需要搜索图片内容时，可补充一条文字笔记。";
  }
  return "暂未提取到文字，原图已完整保存，仍可查看和下载。需要搜索图片内容时，可补充一条文字笔记。";
}
