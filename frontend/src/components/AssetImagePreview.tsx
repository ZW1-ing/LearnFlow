import { AlertCircle, ArrowLeft, Download, LoaderCircle } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

interface Props {
  title: string;
  fileUrl: string;
  fileName: string;
  onClose: () => void;
}

export default function AssetImagePreview({
  title,
  fileUrl,
  fileName,
  onClose,
}: Props) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const triggerRef = useRef(document.activeElement);
  const downloadRequest = useRef<AbortController | null>(null);
  const [downloading, setDownloading] = useState(false);
  const [downloadError, setDownloadError] = useState(false);
  const [status, setStatus] = useState<"loading" | "ready" | "error">(
    "loading",
  );

  useEffect(() => {
    const dialog = dialogRef.current!;
    const trigger = triggerRef.current;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    dialog.showModal();
    return () => {
      downloadRequest.current?.abort();
      dialog.close();
      document.body.style.overflow = previousOverflow;
      if (trigger instanceof HTMLElement && trigger.isConnected) {
        trigger.focus({ preventScroll: true });
      }
    };
  }, []);

  const download = async () => {
    if (downloadRequest.current) return;
    const controller = new AbortController();
    downloadRequest.current = controller;
    setDownloading(true);
    setDownloadError(false);
    try {
      const response = await fetch(fileUrl, {
        credentials: "include",
        signal: controller.signal,
      });
      if (!response.ok) throw new Error("download_failed");
      const blob = await response.blob();
      if (controller.signal.aborted) return;
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = fileName;
      document.body.append(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1_000);
    } catch {
      if (!controller.signal.aborted) setDownloadError(true);
    } finally {
      if (!controller.signal.aborted) {
        downloadRequest.current = null;
        setDownloading(false);
      }
    }
  };

  return createPortal(
    <dialog
      className="asset-image-viewer"
      ref={dialogRef}
      aria-label="照片预览"
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
    >
      <header className="asset-image-toolbar">
        <button type="button" onClick={onClose} autoFocus>
          <ArrowLeft size={19} />
          返回资料
        </button>
        <strong title={title}>{title}</strong>
        <button
          type="button"
          disabled={downloading}
          onClick={() => void download()}
        >
          {downloading ? (
            <LoaderCircle className="spin" size={18} />
          ) : (
            <Download size={18} />
          )}
          {downloading ? "下载中" : "下载图片"}
        </button>
      </header>
      {downloadError ? (
        <p className="asset-image-feedback" role="alert">
          <AlertCircle size={18} /> 图片下载失败，请稍后重试；你仍可返回资料。
        </p>
      ) : null}
      <div className="asset-image-body">
        {status === "loading" ? (
          <p className="asset-image-feedback" role="status">
            <LoaderCircle className="spin" size={18} /> 正在加载照片
          </p>
        ) : null}
        {status === "error" ? (
          <p className="asset-image-feedback" role="alert">
            <AlertCircle size={18} /> 图片暂时无法加载，请返回资料后重新打开。
          </p>
        ) : null}
        <img
          src={fileUrl}
          alt={title}
          onLoad={() => setStatus("ready")}
          onError={() => setStatus("error")}
        />
      </div>
    </dialog>,
    document.body,
  );
}
