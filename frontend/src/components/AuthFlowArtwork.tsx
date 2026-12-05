import { useId } from "react";

export function AuthFlowArtwork({ className }: { className?: string }) {
  const id = useId().replace(/:/g, "");
  const ref = (name: string) => `${id}-${name}`;
  const fill = (name: string) => `url(#${ref(name)})`;

  return (
    <svg
      className={className}
      viewBox="0 0 660 320"
      width="660"
      height="320"
      aria-hidden="true"
      focusable="false"
      xmlns="http://www.w3.org/2000/svg"
    >
      <defs>
        <linearGradient id={ref("paper-left")} x2="1" y2="1">
          <stop stopColor="#fff3d6" /><stop offset="0.56" stopColor="#eadabb" /><stop offset="1" stopColor="#ad9d80" />
        </linearGradient>
        <linearGradient id={ref("paper-right")} x1="0" y1="1" x2="1" y2="0">
          <stop stopColor="#bead8d" /><stop offset="0.43" stopColor="#f0e3c7" /><stop offset="1" stopColor="#fff3d9" />
        </linearGradient>
        <linearGradient id={ref("page-edge")} x2="0" y2="1">
          <stop stopColor="#b9ab88" /><stop offset="1" stopColor="#5c5949" />
        </linearGradient>
        <radialGradient id={ref("pool")}>
          <stop stopColor="#657e81" stopOpacity=".27" /><stop offset="1" stopColor="#657e81" stopOpacity="0" />
        </radialGradient>
        <pattern id={ref("grid")} width="21" height="21" patternUnits="userSpaceOnUse">
          <path d="M21 0H0V21" fill="none" stroke="#98b0be" strokeOpacity=".095" strokeWidth=".75" />
        </pattern>
        <pattern id={ref("grain")} width="7" height="7" patternUnits="userSpaceOnUse">
          <path d="M.5 1.5h1m3 3h1m-3 2h1" stroke="#5b5041" strokeOpacity=".13" strokeWidth=".55" />
        </pattern>
        <clipPath id={ref("pages")}>
          <path d="M202 75C247 83 289 101 316 119C353 94 394 79 445 64L469 181C421 196 375 214 338 237C307 215 269 203 225 194Z" />
        </clipPath>
      </defs>

      <ellipse cx="333" cy="176" rx="307" ry="142" fill={fill("pool")} />
      <path d="M54 57H594V254H54Z" fill={fill("grid")} opacity=".72" />
      <path d="M37 239 320 287 621 213M84 254 320 295 578 231M148 254l26 5m2 0 12 2m5 1 6 1" fill="none" stroke="#829aa8" strokeOpacity=".22" />
      <path d="M57 74V59h15M587 57h15v15M556 252v15h-15M104 268H89v-15" fill="none" stroke="#adc4cf" strokeOpacity=".36" />
      <path d="M150 63v12m-6-6h12m337-20v12m-6-6h12M108 222v8m-4-4h8" fill="none" stroke="#b3d3d8" strokeOpacity=".42" />

      {/* Thin routing lines sit behind the paper. */}
      <path d="M43 170H136L158 193H220M111 146H147L171 171H225M465 151H488L515 123H576M489 151L518 177H559L583 198H615" fill="none" stroke="#a0efb9" strokeOpacity=".12" strokeWidth="8" />
      <path d="M43 170H136L158 193H220M111 146H147L171 171H225M465 151H488L515 123H576" fill="none" stroke="#a9efbd" strokeOpacity=".74" strokeWidth="1.25" strokeLinejoin="round" />
      <path d="M489 151L518 177H559L583 198H615M532 122V98L555 75H595M537 177V206L519 224H492" fill="none" stroke="#bcadf9" strokeOpacity=".75" strokeWidth="1.25" strokeLinejoin="round" />
      <path d="M75 117V98l14-14h35M46 182h32m72 20 8 8h31M570 143h32l15-15h17M513 237h-47" fill="none" stroke="#7bc6c4" strokeOpacity=".5" strokeWidth="1" />
      <circle cx="43" cy="170" r="3" fill="#a9efbd" />
      <circle cx="158" cy="193" r="3" fill="#a9efbd" />
      <circle cx="515" cy="123" r="3" fill="#a9efbd" />
      <circle cx="537" cy="177" r="3" fill="#c5b3ff" />
      <path d="M180 171l-7-4v8zm307-20-7-4v8z" fill="#a9efbd" />

      <g transform="translate(65 111) rotate(-10)">
        <path d="M0 0h28l13 13v45H0Z" fill="#0d181f" stroke="#57928a" />
        <path d="M28 0v13h13M8 43h18" fill="none" stroke="#72c2b6" strokeOpacity=".6" />
      </g>
      <g transform="translate(85 122) rotate(7)">
        <path d="M0 0h27l14 14v45H0Z" fill="#203638" stroke="#a9efbd" strokeWidth="1.2" />
        <path d="M27 0v14h14" fill="#659f84" stroke="#a9efbd" strokeWidth="1.2" />
        <path d="M8 26h24M8 33h17M8 40h22M8 47h11" stroke="#a9efbd" strokeOpacity=".64" strokeWidth="1.2" />
      </g>

      {/* Offset covers, page edges, and broad folded surfaces. */}
      <path d="M196 109C243 111 284 127 316 145C359 121 407 105 452 85L496 200 346 268 211 229Z" fill="#080e15" opacity=".67" />
      <path d="M198 80 315 120 448 66 480 194 340 255 220 211Z" fill="#3e5149" stroke="#74867a" strokeWidth="1.5" />
      <path d="M200 77 319 119 448 65 476 188 339 250 223 207Z" fill={fill("page-edge")} stroke="#d0bd9c" strokeWidth="1.3" />
      <path d="M225 202 339 244 473 185M225 205 339 247 474 188" fill="none" stroke="#f1deba" strokeOpacity=".39" strokeWidth=".8" />
      <path d="M202 75C247 83 289 101 316 119L338 237C307 215 269 203 225 194Z" fill={fill("paper-left")} stroke="#e5cca0" strokeWidth="1.2" />
      <path d="M316 119C353 94 394 79 445 64L469 181C421 196 375 214 338 237Z" fill={fill("paper-right")} stroke="#efdfbb" strokeWidth="1.2" />
      <path d="M140 59H493V249H140Z" clipPath={fill("pages")} fill={fill("grain")} opacity=".72" />
      <path d="M212 86C248 94 280 106 307 122M325 122C360 100 399 86 438 75" fill="none" stroke="#fff5dc" strokeOpacity=".77" strokeWidth="1.1" />
      <path d="M316 119 338 237" stroke="#786947" strokeWidth="1.1" strokeOpacity=".68" />
      <path d="M321 117 341 232" stroke="#fff4d8" strokeWidth="2" strokeOpacity=".62" />

      <g transform="matrix(1 .36 .2 1 218 106)" fill="none" stroke="#75674e" strokeOpacity=".69">
        <path d="M1 0h67v31H1ZM1 23h67M10 22l14-12 11 8 9-5 17 9M4 43h59M4 49h65M4 55h50M4 63h64M4 69h47" strokeWidth="1" />
        <circle cx="52" cy="8" r="2" fill="#75674e" stroke="none" />
      </g>
      <g transform="matrix(1 -.36 .18 1 345 127)" fill="none" strokeWidth="1.15">
        <path d="M0 0h92v61H0ZM8 8h5M8 8v5M83 54h-5m5 0v-5" stroke="#8c7957" strokeOpacity=".45" />
        <path d="M14 40h19l12-15h12l10-10h12M45 25l12 15h22" stroke="#647a61" />
        <path d="m45 21 4 4-4 4-4-4zM77 12h6v6h-6zM77 37h6v6h-6z" fill="#93a27e" stroke="#647a61" />
        <path d="M7 68h72M7 74h49" stroke="#8c7957" strokeOpacity=".62" />
      </g>
      <path d="m417 192 10-4 4 26-6-3-5 6z" fill="#779b78" stroke="#bbd2aa" strokeWidth=".7" />

      {/* Faceted nodes echo the geometry on the right page. */}
      <g fill="#302a48" stroke="#c7b8fc" strokeWidth="1.15" strokeLinejoin="round">
        <path d="m580 106 17 7v19l-17 8-17-8v-19z" />
        <path d="m596 63 12 5v13l-12 6-12-6V68zM611 186l13 6v13l-13 6-13-6v-13zM490 214l10 5v10l-10 5-10-5v-10z" />
        <path d="M563 113l17 8 17-8m-17 8v19m4-72 12 6 12-6m-12 6v13m2 105 13 6 13-6m-13 6v13" strokeOpacity=".66" />
      </g>
      <path d="m580 109 11 5-11 5-11-5zM611 189l8 4-8 4-8-4z" fill="#a991e2" opacity=".68" />
      <path d="M601 148h14m-7-7v14M548 60h7m-3.5-3.5v7M630 173h6m-3-3v6" stroke="#bcb0e9" strokeOpacity=".5" />
      <circle cx="634" cy="128" r="2.5" fill="#7dc9c9" />
    </svg>
  );
}

export default AuthFlowArtwork;
