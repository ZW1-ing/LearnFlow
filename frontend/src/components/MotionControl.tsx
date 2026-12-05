import { Pause, Play } from "lucide-react";

export default function MotionControl({
  className,
  paused,
  onToggle,
}: {
  className: string;
  paused: boolean;
  onToggle: () => void;
}) {
  const label = paused ? "播放动效" : "暂停动效";
  const Icon = paused ? Play : Pause;
  return (
    <button className={`motion-control ${className}`} type="button"
      aria-label={label} title={`${label}（整个工作台）`} onClick={onToggle}>
      <Icon size={16} aria-hidden="true" />
    </button>
  );
}
