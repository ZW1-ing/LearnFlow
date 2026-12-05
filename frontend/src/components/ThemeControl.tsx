import { Check, Monitor, Moon, Palette, Sun, X } from "lucide-react";
import { useId, useRef, useState } from "react";

import type { ThemePreference } from "../useThemePreference";

interface Props {
  preference: ThemePreference;
  choose: (next: ThemePreference) => void;
}

const choices = [
  { value: "light", label: "浅色", icon: Sun },
  { value: "dark", label: "深色", icon: Moon },
  { value: "system", label: "跟随系统", icon: Monitor },
] as const;

export default function ThemeControl({ preference, choose }: Props) {
  const id = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);

  return (
    <>
      <button
        ref={trigger}
        className="theme-trigger"
        type="button"
        aria-label="主题设置"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls={`${id}-dialog`}
        title="主题设置"
        onClick={() => {
          dialog.current?.showModal();
          setOpen(true);
        }}
      >
        <Palette size={17} aria-hidden="true" />
        <span>主题</span>
      </button>
      <dialog
        ref={dialog}
        id={`${id}-dialog`}
        className="theme-dialog"
        aria-labelledby={`${id}-title`}
        onClick={(event) => {
          if (event.target === event.currentTarget) dialog.current?.close();
        }}
        onClose={() => {
          setOpen(false);
          trigger.current?.focus();
        }}
      >
        <div className="theme-panel">
          <header className="theme-heading">
            <span className="theme-emblem"><Palette size={20} aria-hidden="true" /></span>
            <div>
              <h2 id={`${id}-title`}>主题设置</h2>
              <p>选择你喜欢的界面外观。</p>
            </div>
            <button className="theme-close" type="button" aria-label="关闭主题设置" onClick={() => dialog.current?.close()}>
              <X size={19} aria-hidden="true" />
            </button>
          </header>
          <div className="theme-options" role="radiogroup" aria-label="外观模式">
            {choices.map(({ value, label, icon: Icon }) => (
              <label className="theme-option" key={value}>
                <input type="radio" name={`${id}-theme`} aria-label={label} checked={preference === value} onChange={() => choose(value)} />
                <span className={`theme-mini theme-mini-${value}`} aria-hidden="true"><span><i /><i /><i /></span></span>
                <span className="theme-option-text">
                  <Icon size={15} aria-hidden="true" />
                  {label}
                  {preference === value ? <Check className="theme-selected" size={14} aria-hidden="true" /> : null}
                </span>
              </label>
            ))}
          </div>
          <p className="theme-note">实时切换，设置自动保存在此浏览器。</p>
        </div>
      </dialog>
    </>
  );
}
