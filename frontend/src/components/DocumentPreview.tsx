import { AlertCircle, Download, LoaderCircle, RefreshCw } from "lucide-react";
import { useEffect, useState } from "react";

import { fetchDocumentPreview, type DocumentPreviewData } from "../document-preview";
import "./document-preview.css";

interface Props {
  fileUrl: string;
  fileName: string;
  fileAvailable: boolean;
}
interface PreviewState {
  fileUrl: string;
  data: DocumentPreviewData | null;
  error: string | null;
}

export default function DocumentPreview({fileUrl, fileName, fileAvailable}: Props) {
  const [state, setState] = useState<PreviewState>({fileUrl, data: null, error: null});
  const [attempt, setAttempt] = useState(0);
  const [mediaError, setMediaError] = useState(false);
  const [pdfFailed, setPdfFailed] = useState(false);
  const supported = /\.(pdf|docx|pptx)$/i.test(fileName);

  useEffect(() => {
    const controller = new AbortController();
    let current = true;
    setState({fileUrl, data: null, error: null});
    setMediaError(false);
    setPdfFailed(false);
    if (fileAvailable && supported) {
      void fetchDocumentPreview(fileUrl, controller.signal).then((data) => {
        if (current) setState({fileUrl, data, error: null});
      }).catch((error: unknown) => {
        if (current && !controller.signal.aborted) setState({fileUrl, data: null,
          error: error instanceof Error ? error.message : "原内容预览暂时不可用，请下载原始文件。"});
      });
    }
    return () => { current = false; controller.abort(); };
  }, [fileUrl, fileAvailable, supported, attempt]);

  if (!fileAvailable) return <p className="document-preview-feedback" role="alert"><AlertCircle size={18} />原始文件暂不可用，当前仅能查看已提取文字。请重新导入资料以恢复原件。</p>;
  const data = state.fileUrl === fileUrl ? state.data : null;
  const error = state.fileUrl === fileUrl ? state.error : null;
  return <section className="document-preview" aria-label="原内容预览">
    <div className="document-preview-toolbar">
      <h3>原内容预览</h3>
      <a className="secondary-button" href={fileUrl} target="_blank" rel="noreferrer"><Download size={16} />下载原始文件</a>
    </div>
    {!supported ? <p className="document-preview-feedback">此格式暂不支持在线预览，可下载原始文件查看完整内容；下方为提取文字。</p>
      : error ? <div className="document-preview-feedback" role="alert"><p>{error}</p><button className="text-button" type="button" onClick={() => setAttempt((value) => value + 1)}><RefreshCw size={15} />重新加载预览</button></div>
      : !data ? <p className="document-preview-feedback" role="status"><LoaderCircle className="spin" size={18} />正在读取原内容预览…</p>
      : data.kind === "pdf" ? <>
        <p className="document-preview-caption">包含扫描页、图片和原始排版。若浏览器无法展示，请下载原始文件。</p>
        {pdfFailed ? <div className="document-preview-feedback" role="alert"><p>PDF 预览未能加载，请下载原始文件查看。</p><button className="text-button" type="button" onClick={() => setAttempt((value) => value + 1)}><RefreshCw size={15} />重新加载预览</button></div> : <iframe className="document-pdf-frame" title="原始 PDF 预览" src={`${fileUrl}?inline=true`} onError={() => setPdfFailed(true)} />}
      </> : <>
        <p className="document-preview-caption">展示文档中的文字、表格和图片。精确排版与其他嵌入内容请下载原始文件查看。</p>
        {mediaError ? <div className="document-preview-feedback" role="alert"><p>部分图片未能加载，请重试预览或下载原始文件查看。</p><button className="text-button" type="button" onClick={() => setAttempt((value) => value + 1)}><RefreshCw size={15} />重新加载预览</button></div> : null}
        {!data.pages.some((page) => page.blocks.length) ? <p className="document-preview-feedback">未找到可在线展示的内容，请下载原始文件查看。</p> : null}
        {data.pages.map((page, index) => <article className={`document-preview-page ${data.kind}`} key={index}>
          <h4>{page.title}</h4>
          {page.blocks.map((block, blockIndex) => block.type === "paragraph"
            ? <p className="document-preview-paragraph" key={blockIndex}>{block.text}</p>
            : block.type === "image"
              ? <img className="document-preview-image" key={blockIndex} src={`${fileUrl}/preview/media/${block.mediaId}`} alt={block.alt || "文档中的图片"} onError={() => setMediaError(true)} loading="lazy" />
              : <div className="document-preview-table-scroll" key={blockIndex}><table><tbody>{block.rows.map((row, rowIndex) => <tr key={rowIndex}>{row.map((cell, columnIndex) => <td key={columnIndex}>{cell}</td>)}</tr>)}</tbody></table></div>)}
        </article>)}
      </>}
  </section>;
}
