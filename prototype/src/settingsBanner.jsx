import { Lake } from "./art";

function Illustration({ scene }) {
  switch (scene) {
    case "account":
      return (
        <>
          <g transform="rotate(11 102 53)">
            <rect x="72" y="15" width="58" height="78" rx="8" fill="#83c0f4" />
            <path d="M83 26h36v55H83z" fill="#ecf9ff" />
            <path d="M91 34h5m8 0h6m-19 9h5m8 0h6" />
          </g>
          <g transform="rotate(-7 65 60)">
            <rect x="24" y="32" width="91" height="62" rx="10" fill="#54cbb3" />
            <rect x="24" y="28" width="91" height="62" rx="10" fill="white" />
            <circle cx="51" cy="59" r="18" fill="#d5f5ef" stroke="none" />
            <circle cx="51" cy="54" r="6" fill="#5bd2bd" />
            <path d="M40 70c1-12 21-12 22 0Z" fill="#5bd2bd" />
            <path d="M78 53h24m-24 9h16" strokeWidth="4" stroke="#84bcb6" />
          </g>
          <circle cx="114" cy="78" r="15" fill="#13ac94" />
          <path d="m107 78 5 5 9-10" stroke="white" strokeWidth="3" />
        </>
      );
    case "pair":
      return (
        <>
          <path d="M39 44C39 4 122 4 122 44" strokeDasharray="4 5" />
          <circle cx="80" cy="17" r="7" fill="#ffda78" />
          {[13, 91].map((x, i) => (
            <g key={x} transform={`translate(${x} ${i ? 39 : 32})`}>
              <rect width="56" height="45" rx="7" fill="white" />
              <rect x="5" y="5" width="46" height="34" rx="4" fill={i ? "#acdafa" : "#87e1cd"} stroke="none" />
              <path d="M-5 45h66q0 8-8 8H3q-8 0-8-8Z" fill="#f8ffff" />
              <path d="M20 19v4m16-4v4m-11 5q3 3 6 0" strokeWidth="3" />
            </g>
          ))}
        </>
      );
    case "memory":
      return (
        <>
          <path d="M23 32q32-6 57 7 25-13 57-7v60q-31-4-57 4-26-8-57-4Z" fill="#4acaba" />
          <path d="M30 24q29-4 50 10 21-14 50-10v59q-27-5-50 9-23-14-50-9Z" fill="white" />
          <path d="M80 34v58" />
          <path d="m43 41 23 4m-23 8 23 4m-23 8 16 3m36-23 22-4m-22 16 22-4m-22 16 12-2" stroke="#9bcfc8" strokeWidth="4" />
          <path d="M97 26V51l7-6 7 3V23Z" fill="#ffd87e" />
        </>
      );
    case "notes":
      return (
        <>
          <g transform="rotate(-8 72 56)">
            <rect x="36" y="11" width="75" height="87" rx="9" fill="#65d4bd" />
            <rect x="42" y="12" width="69" height="81" rx="7" fill="white" />
            <path d="M34 30h12m-12 15h12m-12 15h12m-12 15h12" strokeWidth="4" />
            <path d="M59 34h34M59 48h34M59 62h19" stroke="#94c9c5" strokeWidth="4" />
          </g>
          <g transform="rotate(38 113 60)">
            <path d="M105 31q0-5 5-5h6q5 0 5 5v53l-8 13-8-13Z" fill="#ffda81" />
            <path d="M105 38h16m-16 46h16l-8 13Z" fill="white" />
          </g>
        </>
      );
    case "skills":
      return (
        <>
          {["#5fb6df", "#6cd6c3", "#fff"].map((color, i) => (
            <path key={color} transform={`translate(0 ${-i * 17})`} d="M28 71q-4-3 0-6l48-21q4-2 8 0l48 21q4 3 0 6L84 94q-4 2-8 0Z" fill={color} />
          ))}
          <path d="M80 18q2 12 17 15-15 2-17 15-2-13-17-15 15-3 17-15Z" fill="#ffdc88" />
        </>
      );
    case "tools":
      return (
        <>
          <path d="M60 50V29q0-9 10-9h20q10 0 10 9v21" strokeWidth="9" />
          <path d="m38 62-10-36 9-3 13 37M31 23l-4-12" fill="#ffdc83" strokeWidth="4" />
          <path d="m94 61 21-28q-2-15 13-17l-4 10 7 5 9-7q3 17-14 19l-19 26Z" fill="white" />
          <rect x="30" y="46" width="100" height="48" rx="9" fill="#55cfb4" />
          <rect x="26" y="40" width="108" height="27" rx="8" fill="white" />
          <rect x="72" y="59" width="16" height="18" rx="4" fill="#ffda7a" />
        </>
      );
  }
}

export function SettingsBanner({ scene, className = "", children }) {
  return (
    <div className={"settingsBanner " + className}>
      <div className="settingsLandscape" aria-hidden="true">
        <Lake />
        <svg viewBox="0 0 160 108" fill="none" stroke="#246e70" strokeWidth="2.3" strokeLinecap="round" strokeLinejoin="round">
          <ellipse cx="80" cy="97" rx="58" ry="5" fill="#176b7426" stroke="none" />
          <Illustration scene={scene} />
        </svg>
      </div>
      <div className="settingsCopy">{children}</div>
    </div>
  );
}
