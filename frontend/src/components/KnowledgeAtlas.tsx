import { useId } from "react";

const frontOrbit = "M87 248c39 40 150 12 238-36 66-35 117-81 119-112";

export default function KnowledgeAtlas() {
  const id = useId();
  const paint = (name: string) => `${id}-${name}`;

  return (
    <svg className="knowledge-atlas" viewBox="0 0 500 350" fill="none"
      aria-hidden="true" focusable="false">
      <defs>
        <pattern id={paint("grid")} width="24" height="24" patternUnits="userSpaceOnUse">
          <path d="M24 0H0V24" stroke="#9dd5bd" strokeOpacity=".14" />
        </pattern>
        <radialGradient id={paint("fade")}>
          <stop stopColor="white" />
          <stop offset=".88" stopColor="white" stopOpacity=".45" />
          <stop offset="1" stopColor="white" stopOpacity="0" />
        </radialGradient>
        <mask id={paint("grid-mask")}>
          <ellipse cx="262" cy="172" rx="231" ry="165" fill={`url(#${paint("fade")})`} />
        </mask>
        <linearGradient id={paint("cover")} x1="181" y1="70" x2="360" y2="253" gradientUnits="userSpaceOnUse">
          <stop stopColor="#a5ead1" />
          <stop offset=".48" stopColor="#559b86" />
          <stop offset="1" stopColor="#2e655f" />
        </linearGradient>
        <linearGradient id={paint("page")} x1="210" y1="111" x2="335" y2="253" gradientUnits="userSpaceOnUse">
          <stop stopColor="#213e3e" />
          <stop offset="1" stopColor="#142a2d" />
        </linearGradient>
        <linearGradient id={paint("orbit")} x1="65" y1="254" x2="444" y2="114" gradientUnits="userSpaceOnUse">
          <stop stopColor="#437468" stopOpacity=".2" />
          <stop offset=".54" stopColor="#91d6b7" />
          <stop offset="1" stopColor="#437468" stopOpacity=".5" />
        </linearGradient>
        <radialGradient id={paint("halo")}>
          <stop stopColor="#82edb3" stopOpacity=".25" />
          <stop offset="1" stopColor="#82edb3" stopOpacity="0" />
        </radialGradient>
      </defs>
      <path d="M25 12h461v320H25z" fill={`url(#${paint("grid")})`} mask={`url(#${paint("grid-mask")})`} />
      <ellipse className="atlas-halo" cx="275" cy="171" rx="164" ry="119" fill={`url(#${paint("halo")})`} />
      <g stroke="#497d72" strokeWidth="1">
        <ellipse cx="266" cy="181" rx="190" ry="92" transform="rotate(-23 266 181)" />
        <ellipse cx="266" cy="181" rx="152" ry="75" transform="rotate(24 266 181)" strokeDasharray="3 7" opacity=".65" />
        <circle cx="266" cy="181" r="125" strokeDasharray="2 7" opacity=".65" />
        <path d="M73 168h53l31 38h36M359 115h38l31-28h35M334 250h53l19 26h43" strokeDasharray="3 5" />
      </g>
      <g className="atlas-core">
        <path d="m187 123 78-45 93 55v96l-82 48-89-52z" fill="#12282a" stroke="#528d7d" strokeWidth="1.2" />
        <path d="m187 210 89 53 82-48v14l-82 48-89-52z" fill="#244747" stroke="#528d7d" />
        <path d="m198 199 78 47 71-42v12l-71 42-78-47z" fill="#7db8a5" />
        <path d="m187 124 80-45 91 54-82 48z" fill={`url(#${paint("cover")})`} stroke="#aae5ce" strokeWidth="1.2" />
        <path d="M187 124v77l89 53v-73z" fill="#2f615d" stroke="#75b8a6" strokeWidth="1.2" />
        <path d="m276 181 82-48v72l-82 49z" fill={`url(#${paint("page")})`} stroke="#75b8a6" strokeWidth="1.2" />
        <path d="m204 148 26 15v9l-26-15zm0 18 42 25m-42-14 42 25m-42-14 22 13m63 4 54-32m-54 44 54-32" stroke="#8fcbbb" strokeLinecap="round" opacity=".75" />
        <path d="m240 124 18-10 21 12-19 11zm18-10 20-12 21 13-20 11m-19 11 19 12 21-12-21-11" stroke="#163e3b" strokeWidth="1.7" strokeLinejoin="round" />
      </g>
      <path d={frontOrbit} stroke={`url(#${paint("orbit")})`} strokeWidth="1.2" />
      <g className="atlas-orbit-light" strokeLinecap="round">
        <path d={frontOrbit} pathLength="100" stroke="#a5f5c8" strokeWidth="6" strokeDasharray="10 90" opacity=".16" />
        <path d={frontOrbit} pathLength="100" stroke="#a5f5c8" strokeWidth="2" strokeDasharray="10 90" opacity=".72" />
        <path d={frontOrbit} pathLength="100" stroke="#e0ffea" strokeWidth="4" strokeDasharray=".2 99.8" strokeDashoffset="-10" />
      </g>
      <g transform="translate(98 102)">
        <rect width="47" height="47" rx="11" fill="#1b343b" stroke="#5e958b" />
        <path d="M14 15h8l4 5h8v13H14z" stroke="#a4e0cc" strokeWidth="1.5" strokeLinejoin="round" />
        <path d="M14 23h20" stroke="#a4e0cc" strokeWidth="1.5" />
      </g>
      <g transform="translate(399 75)">
        <rect width="45" height="45" rx="11" fill="#22383f" stroke="#6a9a93" />
        <path d="M17 13h9l4 4v15H17zm4 10h5m-5 4h5m0-14v5h4" stroke="#bfe9d8" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
      </g>
      <g transform="translate(354 246)">
        <rect width="47" height="47" rx="11" fill="#1a3339" stroke="#60978a" />
        <path d="m23.5 13 2.8 7.7 7.7 2.8-7.7 2.8-2.8 7.7-2.8-7.7-7.7-2.8 7.7-2.8z" stroke="#aaf2bd" strokeWidth="1.4" strokeLinejoin="round" />
      </g>
      <g fill="#aaf2bd">
        <circle cx="87" cy="248" r="3" /><circle cx="151" cy="221" r="2" opacity=".7" />
        <circle cx="444" cy="100" r="3" /><circle cx="271" cy="290" r="2" />
        <circle cx="298" cy="61" r="3" opacity=".7" /><circle cx="445" cy="208" r="2" opacity=".7" />
      </g>
    </svg>
  );
}
