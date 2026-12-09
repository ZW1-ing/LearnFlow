import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";

export default function SafeSourceContent({content}: {content: string}) {
  return <div className="document-source-markdown"><ReactMarkdown remarkPlugins={[remarkGfm]} skipHtml components={{
    a: ({href, children}) => {
      const safe = href && /^https?:\/\//i.test(href);
      return safe ? <a href={href} target="_blank" rel="noopener noreferrer">{children}</a> : <span>{children}</span>;
    },
    img: ({alt}) => <span className="document-preview-caption">{alt ? `图片：${alt}（请在原始资料中查看）` : "请在原始资料中查看图片"}</span>,
  }}>{content}</ReactMarkdown></div>;
}
