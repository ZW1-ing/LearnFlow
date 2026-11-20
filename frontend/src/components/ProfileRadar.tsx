import type { LearnerProfile } from "../types";

interface Props {
  profile: LearnerProfile;
}

const center = 120;
const radius = 82;

function point(index: number, total: number, ratio: number) {
  const angle = -Math.PI / 2 + (Math.PI * 2 * index) / total;
  return [center + Math.cos(angle) * radius * ratio, center + Math.sin(angle) * radius * ratio];
}

export default function ProfileRadar({ profile }: Props) {
  const entries = Object.entries(profile.dimensions).slice(0, 8);
  if (!entries.length) {
    return <div className="radar-empty">完成画像访谈后生成学习坐标</div>;
  }

  const total = entries.length;
  const polygon = entries
    .map(([, dimension], index) => point(index, total, dimension.confidence).join(","))
    .join(" ");

  return (
    <div className="radar-wrap">
      <svg
        className="radar"
        viewBox="0 0 240 240"
        role="img"
        aria-label="学习者画像雷达图"
      >
        {[0.25, 0.5, 0.75, 1].map((ratio) => (
          <polygon
            key={ratio}
            points={entries
              .map((_, index) => point(index, total, ratio).join(","))
              .join(" ")}
            fill="none"
            stroke="rgba(21,50,74,.12)"
          />
        ))}
        {entries.map(([label], index) => {
          const [x, y] = point(index, total, 1);
          return (
            <g key={label}>
              <line
                x1={center}
                y1={center}
                x2={x}
                y2={y}
                stroke="rgba(21,50,74,.09)"
              />
              <text
                x={point(index, total, 1.18)[0]}
                y={point(index, total, 1.18)[1]}
                textAnchor={x > center + 2 ? "start" : x < center - 2 ? "end" : "middle"}
                dominantBaseline="middle"
                className="radar-label"
              >
                {label}
              </text>
            </g>
          );
        })}
        <polygon
          points={polygon}
          fill="rgba(226,93,63,.18)"
          stroke="#e25d3f"
          strokeWidth="2"
        />
        {entries.map(([, dimension], index) => {
          const [x, y] = point(index, total, dimension.confidence);
          return <circle key={index} cx={x} cy={y} r="3.5" fill="#e25d3f" />;
        })}
      </svg>
    </div>
  );
}
