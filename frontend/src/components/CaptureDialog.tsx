import {
  AlertCircle,
  Camera,
  Check,
  FileUp,
  Info,
  LoaderCircle,
  NotebookPen,
  Plus,
  X,
} from "lucide-react";
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ChangeEvent } from "react";

import { knowledgeApi } from "../api";
import { imageOcrNotice } from "../knowledge-feedback";
import type { AssetDetail, Course } from "../types";
import PhotoAlbumPicker, { type SelectedPhoto } from "./PhotoAlbumPicker";

type CaptureMode = "file" | "image" | "note";

const DOCUMENT_EXTENSIONS = [".pdf", ".pptx", ".docx", ".md", ".txt"];
const IMAGE_EXTENSIONS = [".png", ".jpg", ".jpeg", ".webp"];
const MATERIAL_EXTENSIONS = [...DOCUMENT_EXTENSIONS, ...IMAGE_EXTENSIONS];
const MAX_UPLOAD_MB = 25;
const MAX_UPLOAD_BYTES = MAX_UPLOAD_MB * 1024 * 1024;
const DOCUMENT_FORMATS = "PDF、PPTX、DOCX、Markdown、TXT";
const IMAGE_FORMATS = "PNG、JPG/JPEG、WebP";
const MATERIAL_ACCEPT = [...MATERIAL_EXTENSIONS, "image/png", "image/jpeg", "image/webp"].join(",");
const EMPTY_UPLOAD_ERROR = "这个文件是空的，请选择有内容的文件。";
const UPLOAD_SIZE_ERROR = `单个文件最多 ${MAX_UPLOAD_MB} MB，请压缩后重试。`;

interface Props {
  active?: boolean;
  opener?: HTMLElement | null;
  courses: Course[];
  coursesLoading?: boolean;
  coursesError?: string | null;
  initialCourseId?: string;
  onRetryCourses?: () => void;
  onCreateCourse?: () => void;
  onClose: () => void;
  onCreated: (asset: AssetDetail) => void;
  onViewAsset?: (assetId: string) => void;
}

function parseTags(value: string): string[] {
  return value
    .split(/[,，]/)
    .map((item) => item.trim())
    .filter(Boolean);
}

function filenameStem(name: string): string {
  const dot = name.lastIndexOf(".");
  return dot > 0 ? name.slice(0, dot) : name;
}

function messageFor(caught: unknown): string {
  if (!(caught instanceof Error)) return "保存失败，请稍后重试";
  switch (caught.message) {
    case "file_too_large": return UPLOAD_SIZE_ERROR;
    case "empty_file": return EMPTY_UPLOAD_ERROR;
    case "unsupported_file_type": return `此格式暂不支持。请选择 ${IMAGE_FORMATS} 或 ${DOCUMENT_FORMATS}。`;
    case "workspace_quota_exceeded": return "知识空间容量不足，请清理不需要的资料后重试。";
    case "invalid_file_content": return "无法读取这个文件，请检查文件是否损坏，或重新导出后再上传。";
    default: return caught.message;
  }
}

export default function CaptureDialog({
  active = true,
  opener,
  courses,
  coursesLoading = false,
  coursesError = null,
  initialCourseId,
  onRetryCourses,
  onCreateCourse,
  onClose,
  onCreated,
  onViewAsset,
}: Props) {
  const [mode, setMode] = useState<CaptureMode>("file");
  const [courseId, setCourseId] = useState(
    initialCourseId ?? courses[0]?.id ?? "",
  );
  const [title, setTitle] = useState("");
  const [content, setContent] = useState("");
  const [tags, setTags] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [photos, setPhotos] = useState<SelectedPhoto[]>([]);
  const photoSequence = useRef(0);
  const uploadController = useRef<AbortController | null>(null);
  const mounted = useRef(true);
  const [selectionError, setSelectionError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const saving = useRef(false);
  const dialogRef = useRef<HTMLElement>(null);
  const resultRef = useRef<HTMLDivElement>(null);
  const folderRef = useRef<HTMLSelectElement>(null);
  const [savedAssets, setSavedAssets] = useState<AssetDetail[]>([]);
  const savedAsset = savedAssets[0] ?? null;
  const incompleteAsset = savedAssets.find(asset => asset.status !== "ready");
  const unsavedPhotos = photos.filter(photo => !photo.asset);
  const hasSavedPhotos = photos.some(photo => photo.asset);
  const [feedback, setFeedback] = useState<{
    kind: "error";
    message: string;
  } | null>(null);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      uploadController.current?.abort();
    };
  }, []);

  useLayoutEffect(() => {
    if (!active) return;
    const returnFocus = opener ?? document.activeElement;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = previousOverflow;
      if (returnFocus instanceof HTMLElement && returnFocus.isConnected) {
        returnFocus.focus({ preventScroll: true });
      }
    };
  }, [active, opener]);

  useLayoutEffect(() => {
    if (!active) return;
    if (savedAsset) resultRef.current?.focus();
    else if (folderRef.current && !folderRef.current.disabled) folderRef.current.focus();
    else dialogRef.current?.focus();
  }, [active, savedAsset]);

  useEffect(() => {
    if (!active) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      const dialog = dialogRef.current;
      if (!dialog) return;
      if (event.key === "Escape") {
        if (!saving.current) {
          event.preventDefault();
          onClose();
        }
        return;
      }
      if (event.key !== "Tab") return;
      const controls = Array.from(dialog.querySelectorAll<HTMLElement>(
        "button, input, select, textarea, a[href]",
      )).filter((control) => !control.matches(":disabled") && control.tabIndex >= 0);
      if (!controls.length) {
        event.preventDefault();
        dialog.focus();
        return;
      }
      const first = controls[0];
      const last = controls[controls.length - 1];
      const activeElement = document.activeElement;
      if (!controls.some((control) => control === activeElement) ||
        (event.shiftKey ? activeElement === first : activeElement === last)) {
        event.preventDefault();
        (event.shiftKey ? last : first).focus();
      }
    };
    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [active, onClose]);

  const selectedCourse = useMemo(
    () => courses.find((course) => course.id === courseId) ?? null,
    [courseId, courses],
  );

  useEffect(() => {
    // The capture dialog can open before the first folder request resolves.
    // Keep an explicit selection if it disappears so the user can pick again.
    if (!courseId && courses[0]) setCourseId(courses[0].id);
  }, [courseId, courses]);

  useEffect(() => {
    if (initialCourseId) setCourseId(initialCourseId);
  }, [initialCourseId]);

  const canSubmit =
    Boolean(selectedCourse) &&
    !busy &&
    !savedAsset &&
    (mode === "note"
      ? Boolean(title.trim() && content.trim())
      : mode === "file"
        ? Boolean(file)
        : unsavedPhotos.length > 0);

  const changeMode = (nextMode: CaptureMode) => {
    if (saving.current) return;
    setMode(nextMode);
    setSelectionError(null);
    setFeedback(null);
  };

  const chooseFile = (event: ChangeEvent<HTMLInputElement>) => {
    const input = event.currentTarget;
    const selected = input.files?.[0] ?? null;
    setSelectionError(null);
    setFeedback(null);
    if (!selected) {
      setFile(null);
      return;
    }

    const dot = selected.name.lastIndexOf(".");
    const extension = dot > 0 ? selected.name.slice(dot).toLowerCase() : "";
    const allowed = MATERIAL_EXTENSIONS;
    const supported = `${DOCUMENT_FORMATS}、${IMAGE_FORMATS}`;
    const message = !allowed.includes(extension)
      ? `此格式暂不支持。请选择 ${supported}。`
      : selected.size === 0
        ? EMPTY_UPLOAD_ERROR
        : selected.size > MAX_UPLOAD_BYTES
          ? UPLOAD_SIZE_ERROR
          : null;
    if (message) {
      input.value = "";
      setFile(null);
      setSelectionError(message);
      return;
    }
    setFile(selected);
  };

  const choosePhotos = (event: ChangeEvent<HTMLInputElement>) => {
    const selected = Array.from(event.currentTarget.files ?? []);
    event.currentTarget.value = "";
    if (!selected.length || saving.current) return;
    const next = [...photos];
    const errors: string[] = [];
    for (const chosen of selected) {
      const extension = chosen.name.slice(chosen.name.lastIndexOf(".")).toLowerCase();
      const error = !IMAGE_EXTENSIONS.includes(extension)
        ? `请选择 ${IMAGE_FORMATS}；HEIC/HEIF 照片请先在相册中导出为 JPG。`
        : chosen.size === 0 ? EMPTY_UPLOAD_ERROR : chosen.size > MAX_UPLOAD_BYTES ? UPLOAD_SIZE_ERROR : null;
      if (error) { errors.push(`${chosen.name}：${error}`); continue; }
      if (next.some(photo => photo.file.name === chosen.name && photo.file.size === chosen.size &&
        photo.file.lastModified === chosen.lastModified && photo.file.type === chosen.type)) continue;
      if (next.length >= 20) { errors.push("每次最多添加 20 张照片，请分批保存。"); break; }
      next.push({
        id: ++photoSequence.current,
        file: chosen,
        title: filenameStem(chosen.name),
        status: "pending",
      });
    }
    setPhotos(next);
    setSelectionError(errors.join(" ") || null);
    setFeedback(null);
  };

  const removePhoto = (id: number) => {
    if (saving.current) return;
    const remaining = photos.filter(photo => photo.id !== id);
    setPhotos(remaining);
    setFeedback(null);
    if (remaining.length && remaining.every(photo => photo.asset)) {
      setSavedAssets(remaining.flatMap(photo => photo.asset ? [photo.asset] : []));
    }
  };

  const renamePhoto = (id: number, title: string) => {
    if (saving.current) return;
    setPhotos(current => current.map(photo => photo.id === id
      ? { ...photo, title } : photo));
  };

  const continueAdding = () => {
    setTitle("");
    setContent("");
    setTags("");
    setFile(null);
    setPhotos([]);
    setSelectionError(null);
    setFeedback(null);
    setSavedAssets([]);
  };

  const submit = async () => {
    if (!canSubmit || saving.current) return;
    saving.current = true;
    setBusy(true);
    setFeedback(null);
    try {
      if (mode === "image") {
        const controller = new AbortController();
        uploadController.current = controller;
        const completed = photos.flatMap(photo => photo.asset ? [photo.asset] : []);
        let failures = 0;
        for (const photo of unsavedPhotos) {
          if (!mounted.current || controller.signal.aborted) return;
          setPhotos(current => current.map(item => item.id === photo.id
            ? { ...item, status: "uploading", error: undefined } : item));
          try {
            const created = await knowledgeApi.uploadAsset(courseId, photo.file, {
              title: photo.title.trim() ||
                filenameStem(photo.file.name),
              tags: parseTags(tags),
            }, controller.signal);
            if (!mounted.current || controller.signal.aborted) return;
            completed.push(created);
            setPhotos(current => current.map(item => item.id === photo.id
              ? { ...item, status: "saved", asset: created, error: undefined } : item));
            onCreated(created);
          } catch (caught) {
            if (!mounted.current || controller.signal.aborted) return;
            failures += 1;
            setPhotos(current => current.map(item => item.id === photo.id
              ? { ...item, status: "failed", error: messageFor(caught) } : item));
          }
        }
        if (!failures) setSavedAssets(completed);
        else setFeedback({ kind: "error", message: `已保存 ${completed.length} 张，${failures} 张未保存。可以重试未保存的图片。` });
        return;
      }
      let asset: AssetDetail;
      if (mode === "note") {
        asset = await knowledgeApi.createNote(courseId, {
          title: title.trim(),
          content: content.trim(),
          tags: parseTags(tags),
        });
      } else {
        const chosenFile = file;
        if (!chosenFile) return;
        asset = await knowledgeApi.uploadAsset(courseId, chosenFile, {
          title: title.trim(),
          tags: parseTags(tags),
        });
      }

      if (!mounted.current) return;
      setSavedAssets([asset]);
      onCreated(asset);
    } catch (caught) {
      setFeedback({ kind: "error", message: messageFor(caught) });
    } finally {
      saving.current = false;
      uploadController.current = null;
      if (mounted.current) setBusy(false);
    }
  };

  return (
    <div className="capture-backdrop" role="presentation" hidden={!active}>
      <section
        className="capture-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="capture-title"
        aria-busy={busy}
        ref={dialogRef}
        tabIndex={-1}
      >
        <header className="capture-header">
          <div className="capture-header-main">
            <span className="capture-header-icon" aria-hidden="true"><Plus size={25} /></span>
            <div>
              <span className="eyebrow">QUICK CAPTURE</span>
              <h2 id="capture-title">添加知识</h2>
              <p>
                {savedAsset
                  ? "资料已存入你的知识文件夹，可继续添加或打开查看。"
                  : "把文件、课堂照片或临时想法收进知识文件夹。"}
              </p>
            </div>
          </div>
          <button
            className="capture-close"
            aria-label="关闭添加知识"
            onClick={onClose}
            type="button"
            disabled={busy}
          >
            <X size={19} />
          </button>
        </header>

        {savedAsset ? (
          <>
            <div className="capture-body capture-result-body">
              <div
                className="capture-result"
                role="status"
                tabIndex={-1}
                ref={resultRef}
                aria-describedby={incompleteAsset ? "capture-result-note" : undefined}
              >
                <span className="capture-result-check">
                  <Check size={28} aria-hidden="true" />
                </span>
                <h3>
                  {savedAssets.length > 1 ? `${savedAssets.length} 张图片已保存` : savedAsset.kind === "image"
                    ? "图片已保存"
                    : savedAsset.kind === "note"
                      ? "笔记已保存"
                      : "文件已保存"}
                </h3>
                {savedAssets.length === 1 ? <strong className="capture-result-title">{savedAsset.title}</strong> : (
                  <ul className="capture-saved-photos">
                    {savedAssets.map(asset => <li key={asset.id}><strong>{asset.title}</strong>
                      {onViewAsset ? <button className="text-button" type="button"
                        aria-label={`查看 ${asset.title}`} onClick={() => onViewAsset(asset.id)}>查看资料</button> : null}
                    </li>)}
                  </ul>
                )}
                <p>已保存到 <strong>{savedAsset.courseTitle}</strong></p>
                {!incompleteAsset ? (
                  <p>已入库，提取 {savedAssets.reduce((total, asset) => total + asset.knowledgeCount, 0)} 个知识片段</p>
                ) : null}
              </div>
              {incompleteAsset ? (
                <div className="capture-result-note">
                  <Info size={18} aria-hidden="true" />
                  <p id="capture-result-note">
                    {incompleteAsset.status === "ready_image_only"
                      ? imageOcrNotice(incompleteAsset.error)
                      : incompleteAsset.status === "processing"
                        ? "资料内容正在处理，请稍后在知识库查看提取结果。"
                        : "原文件已保存，但内容解析失败，暂不能用于搜索和智能学习。可查看原文件，或换一种格式重新添加。"}
                  </p>
                </div>
              ) : null}
            </div>
            <footer className="capture-actions capture-result-actions">
              <button className="text-button" type="button" onClick={continueAdding}>继续添加</button>
              {onViewAsset && savedAssets.length === 1 ? (
                <button className="secondary-button" type="button" onClick={() => onViewAsset(savedAsset.id)}>查看资料</button>
              ) : null}
              <button className="primary-button" type="button" onClick={onClose}>完成</button>
            </footer>
          </>
        ) : (
          <>
            <div className="capture-body">
              <fieldset className="capture-form" disabled={busy}>
                <div className="capture-tabs" role="tablist" aria-label="知识添加方式">
                <button
                  role="tab"
                  aria-selected={mode === "file"}
                  disabled={hasSavedPhotos}
                  onClick={() => changeMode("file")}
                  type="button"
                >
                  <FileUp size={17} />
                  上传文件
                </button>
                <button
                  role="tab"
                  aria-selected={mode === "image"}
                  onClick={() => changeMode("image")}
                  type="button"
                >
                  <Camera size={17} />
                  拍照/图片
                </button>
                <button
                  role="tab"
                  aria-selected={mode === "note"}
                  disabled={hasSavedPhotos}
                  onClick={() => changeMode("note")}
                  type="button"
                >
                  <NotebookPen size={17} />
                  快速笔记
                </button>
                </div>

                <div className="capture-course-row">
                <label>
                  存放文件夹
                  <select
                    ref={folderRef}
                    value={selectedCourse?.id ?? ""}
                    onChange={(event) => setCourseId(event.target.value)}
                    disabled={!courses.length || (mode === "image" && hasSavedPhotos)}
                  >
                    {!selectedCourse ? <option value="" disabled>
                      {courses.length ? "请选择文件夹" : coursesLoading ? "正在加载文件夹…" :
                        coursesError ? "文件夹加载失败" : "请先创建文件夹"}
                    </option> : null}
                    {courses.map((course) => (
                      <option value={course.id} key={course.id}>
                        {course.title}
                      </option>
                    ))}
                  </select>
                </label>
                {selectedCourse ? (
                  <p>
                    将保存到 <strong>{selectedCourse.title}</strong>
                  </p>
                ) : !coursesLoading && !courses.length && coursesError && onRetryCourses ? (
                  <button className="secondary-button" type="button" onClick={onRetryCourses}>
                    重新加载文件夹
                  </button>
                ) : !coursesLoading && !courses.length && onCreateCourse ? (
                  <button className="secondary-button" type="button" onClick={onCreateCourse}>
                    新建知识文件夹
                  </button>
                ) : null}
                </div>

                {mode === "file" ? (
                <label className="capture-dropzone">
                  <FileUp size={30} aria-hidden="true" />
                  <strong>{file ? file.name : "选择文件或图片"}</strong>
                  <span id="capture-file-formats">
                    {DOCUMENT_FORMATS}、{IMAGE_FORMATS} · 单个文件最多 {MAX_UPLOAD_MB} MB
                  </span>
                  <input
                    aria-label="选择资料文件"
                    aria-describedby={selectionError ? "capture-file-formats capture-selection-error" : "capture-file-formats"}
                    aria-invalid={Boolean(selectionError)}
                    type="file"
                    accept={MATERIAL_ACCEPT}
                    onChange={(event) => chooseFile(event)}
                  />
                </label>
                ) : null}

                {mode === "image" ? (
                <PhotoAlbumPicker photos={photos} disabled={busy} invalid={Boolean(selectionError)}
                  onChoose={choosePhotos}
                  onRename={renamePhoto}
                  onRemove={removePhoto} />
                ) : null}

                {selectionError ? (
                <div className="capture-feedback error" id="capture-selection-error" role="alert">
                  <AlertCircle size={18} aria-hidden="true" />
                  {selectionError}
                </div>
                ) : null}

                <div className={`capture-fields${mode === "image" ? " capture-image-fields" : ""}`}>
                {mode !== "image" ? <label>
                  资料标题
                  <input
                    value={title}
                    onChange={(event) => setTitle(event.target.value)}
                    placeholder={mode === "note" ? "例如：课堂重点" : "留空则使用文件名"}
                  />
                </label> : null}
                <label>
                  标签
                  <input
                    value={tags}
                    onChange={(event) => setTags(event.target.value)}
                    placeholder="例如：图论, 课堂笔记"
                  />
                </label>
                {mode === "note" ? (
                  <label className="capture-note-content">
                    资料内容
                    <textarea
                      value={content}
                      onChange={(event) => setContent(event.target.value)}
                      placeholder="记录概念、问题、老师强调的重点或你的理解"
                      rows={6}
                    />
                  </label>
                ) : null}
                </div>

                {feedback ? (
                <div
                  className={`capture-feedback ${feedback.kind}`}
                  role="alert"
                >
                  <AlertCircle size={18} />
                  {feedback.message}
                </div>
                ) : null}
              </fieldset>
            </div>

            <footer className="capture-actions">
              <button
                className="text-button"
                onClick={onClose}
                type="button"
                disabled={busy}
              >
                取消
              </button>
              <button
                className="primary-button"
                disabled={!canSubmit}
                onClick={() => void submit()}
                type="button"
              >
                {busy ? <LoaderCircle className="spin" size={17} /> : null}
                {busy
                  ? "正在保存"
                  : mode === "note"
                    ? "保存笔记"
                    : mode === "image"
                      ? `${photos.some(photo => photo.status === "failed") ? "重试未保存的图片" : "保存图片"}${photos.length > 1 ? `（${unsavedPhotos.length} 张）` : ""}`
                      : "开始上传"}
              </button>
            </footer>
          </>
        )}
      </section>
    </div>
  );
}
