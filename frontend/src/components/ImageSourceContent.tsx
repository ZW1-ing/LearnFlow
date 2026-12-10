interface Props {
  content: string;
  readableContent?: string | null;
  chineseContent?: string | null;
  needsTranslation?: boolean;
  translationState: "idle" | "loading" | "failed";
  onRetryTranslation: () => void;
}

export default function ImageSourceContent({
  content, readableContent, chineseContent, needsTranslation,
  translationState, onRetryTranslation,
}: Props) {
  const awaitingTranslation = Boolean(needsTranslation && !chineseContent);
  const displayContent = chineseContent ?? (needsTranslation ? "" : readableContent ?? "");
  const paragraphs = displayContent
    .split(/\n+/)
    .map((paragraph) => paragraph.replace(/\s+/g, " ").trim())
    .filter(Boolean);

  return (
    <div className="asset-image-copy">
      <div className="asset-reading-heading">
        <h3>整理后的文字</h3>
        {paragraphs.length ? <span>{chineseContent ? "中文译文 · " : ""}{paragraphs.length} 段内容</span> : null}
      </div>
      <section className="asset-readable-text" aria-label="整理后的文字">
        {awaitingTranslation ? (
          <div className="asset-readable-empty" role={translationState === "failed" ? "alert" : "status"}>
            <strong>{translationState === "failed" ? "中文翻译暂不可用" : "正在翻译为中文…"}</strong>
            <span>{translationState === "failed" ? "可重新翻译，或展开下方原始文字核对内容。" : "译文准备好后会自动显示。"}</span>
            {translationState === "failed" ? (
              <button className="secondary-button" type="button" onClick={onRetryTranslation}>重新翻译</button>
            ) : null}
          </div>
        ) : paragraphs.length ? paragraphs.map((paragraph, index) => (
          <p key={index}>{paragraph}</p>
        )) : (
          <div className="asset-readable-empty">
            <strong>暂未整理出可读正文</strong>
            <span>可查看原图，或展开原始识别结果核对内容。</span>
          </div>
        )}
      </section>
      {content.trim() ? (
        <details className="asset-ocr-original">
          <summary>原始识别结果</summary>
          <pre>{content}</pre>
        </details>
      ) : null}
    </div>
  );
}
