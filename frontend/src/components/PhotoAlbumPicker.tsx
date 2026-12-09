import { Camera, Check, ImagePlus, LoaderCircle, X } from "lucide-react";
import { useEffect, useState, type ChangeEvent } from "react";

import type { AssetDetail } from "../types";
import "./photo-album.css";

export interface SelectedPhoto {
  id: number;
  file: File;
  title: string;
  status: "pending" | "uploading" | "saved" | "failed";
  asset?: AssetDetail;
  error?: string;
}

function PhotoThumbnail({ file }: { file: File }) {
  const [source, setSource] = useState<string>();
  useEffect(() => {
    if (typeof URL.createObjectURL !== "function") return;
    const url = URL.createObjectURL(file);
    setSource(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);
  return source ? <img src={source} alt="" /> : <ImagePlus aria-hidden="true" />;
}

interface Props {
  photos: SelectedPhoto[];
  disabled: boolean;
  invalid: boolean;
  onChoose: (event: ChangeEvent<HTMLInputElement>) => void;
  onRename: (id: number, title: string) => void;
  onRemove: (id: number) => void;
}

export default function PhotoAlbumPicker({
  photos, disabled, invalid, onChoose, onRename, onRemove,
}: Props) {
  return (
    <div className="capture-photo-picker">
      <div className="capture-photo-sources">
        <label className="capture-dropzone capture-album">
          <ImagePlus size={30} aria-hidden="true" />
          <strong>从手机相册选择</strong>
          <span>可多选照片、截图与课堂板书</span>
          <input type="file" accept="image/*" multiple aria-label="从相册选择图片"
            aria-describedby="capture-image-formats" aria-invalid={invalid}
            disabled={disabled} onChange={onChoose} />
        </label>
        <label className="capture-dropzone capture-camera">
          <Camera size={27} aria-hidden="true" />
          <strong>拍摄照片</strong>
          <span>打开手机相机，随手记录知识</span>
          <input type="file" accept="image/*" capture="environment" aria-label="拍摄照片"
            aria-describedby="capture-image-formats" disabled={disabled} onChange={onChoose} />
        </label>
      </div>
      <p className="capture-photo-hint" id="capture-image-formats">
        选中后可逐张修改名称。支持 PNG、JPG/JPEG、WebP · 每次最多 20 张，每张最多 25 MB。
      </p>
      {photos.length ? (
        <>
          <div className="capture-photo-summary" aria-live="polite">
            已选择 {photos.length} 张 · 已保存 {photos.filter(photo => photo.asset).length} 张
          </div>
          <ul className="capture-photo-list" aria-label="已选择的照片">
            {photos.map((photo, index) => (
              <li key={photo.id} data-status={photo.status}>
                <span className="capture-photo-thumbnail"><PhotoThumbnail file={photo.file} /></span>
                <div className="capture-photo-info">
                  <label className="capture-photo-name">
                    <span>图片名称 {index + 1}</span>
                    <input
                      value={photo.title}
                      aria-label={`图片名称 ${index + 1}`}
                      disabled={disabled || photo.status === "uploading" || photo.status === "saved"}
                      onChange={(event) => onRename(photo.id, event.target.value)}
                      placeholder="输入便于查找的名称"
                    />
                  </label>
                  <small className="capture-photo-detail">
                    原文件：{photo.file.name} · {photo.status === "saved" ? "已存入知识库" :
                      photo.status === "uploading" ? "正在上传并识别文字…" :
                        photo.status === "failed" ? photo.error :
                          `${(photo.file.size / 1024 / 1024).toFixed(1)} MB`}
                  </small>
                </div>
                {photo.status === "saved" ? <Check size={19} aria-label="保存成功" /> :
                  photo.status === "uploading" ? <LoaderCircle className="spin" size={19} aria-hidden="true" /> :
                    <button type="button" className="capture-photo-remove" disabled={disabled}
                      onClick={() => onRemove(photo.id)} aria-label={`移除 ${photo.file.name}`}>
                      <X size={17} aria-hidden="true" />
                    </button>}
              </li>
            ))}
          </ul>
        </>
      ) : null}
    </div>
  );
}
