import { useId } from "react";
import brand from "../../brand/pengtou.svg";

export function Logo() {
  return <img className="ptLogo" width="44" height="35" src={brand} alt="" />;
}

export function Lake() {
  const id = useId().replace(/:/g, "");
  return (
    <svg viewBox="0 0 800 224" preserveAspectRatio="none" aria-hidden="true">
      <defs>
        <linearGradient id={id + "water"} x2="0" y2="1">
          <stop stopColor="#e3faf0" />
          <stop offset="1" stopColor="#94ded6" />
        </linearGradient>
        <path id={id + "pine"} d="M0 0l-6 19 3-1-6 14 4-1-7 15h24L5 31l4 1-6-14 3 1z" />
      </defs>
      <path fill="white" opacity=".72" d="M0 64q16-2 25 1c9-13 19-15 33-5 15-1 17 5 45 7H0zm566-22q20-1 31-7 17-13 34 2 18-1 36 5zm135 36q13-1 25-7 11-6 21 0 21-24 53-12v19z" />
      <path stroke="#518d90" strokeWidth="1.6" strokeLinecap="round" fill="none" d="M82 38q7-2 11 4 1-7 9-9m4 19q5-2 9 2 2-5 7-6m-58 4q4-1 7 2 1-4 5-5" />
      <path fill="#bce5df" d="M0 106Q44 88 70 102T132 109Q175 79 207 96L420 155 604 116Q646 95 676 103T740 92Q775 76 800 86V170H0z" />
      <path fill="#91d4cd" d="M0 94Q31 92 63 111C126 149 133 104 210 128L414 163 618 128C673 111 686 144 759 112Q781 102 800 101V168H0z" />
      <path fill="#68bdb6" d="M0 118C76 120 96 163 244 161L590 159C693 154 736 123 800 125V170H0z" />
      <path fill={"url(#" + id + "water)"} d="M0 162h800v62H0z" />
      <path stroke="#fff" strokeLinecap="round" strokeWidth="2" opacity=".78" d="M72 178h82m14 0h11m-60 14h55m22 14h64m39 7h44m143-12h44m59-11h62m-23-17h81m-47 6h20" />
      {[false, true].map((right) => (
        <g key={String(right)} transform={right ? "translate(800 0) scale(-1 1)" : undefined}>
          <g fill="#499f98">
            <path d="M0 134Q48 145 84 162L138 169H0z" />
            {[8, 21, 29, 44, 56, 66, 78, 86, 96].map((x, i) => (
              <use key={x} href={"#" + id + "pine"} transform={`translate(${x} ${142 + x / 4}) scale(${0.9 - x / 140 + (i % 3) * 0.12}) translate(0 -45)`} />
            ))}
          </g>
          <g fill="#257f7c" transform={right ? "translate(0 -6) scale(1.25 1.03)" : undefined}>
            <path d="M0 164Q44 177 77 197Q93 207 171 224H0z" />
            {[[0, 178, 1.5], [15, 179, 1], [30, 188, 1.4], [46, 194, .78], [58, 196, .6], [78, 208, .85], [90, 211, .5]].map(([x, y, s]) => (
              <use key={x} href={"#" + id + "pine"} transform={`translate(${x} ${y}) scale(${s}) translate(0 -45)`} />
            ))}
          </g>
        </g>
      ))}
    </svg>
  );
}

const palettes = [
  ["#d9e8ff", "#22283d", "#ffcfac", "#4a80e7"],
  ["#ffdfcc", "#512e2f", "#ffceaa", "#ee7854"],
  ["#e1ddfa", "#312e43", "#f3bf9b", "#8673d6"],
  ["#c9eee9", "#332825", "#f4c39d", "#008c83"],
  ["#fce9b7", "#473739", "#ffd6b4", "#e9903d"],
  ["#eeddf2", "#362836", "#f2bc9c", "#a566ac"],
  ["#dae4ef", "#272935", "#f9cfad", "#303f6b"],
];
export function Face({ id = 0, size = 36 }) {
  let [bg, hair, skin, shirt] = palettes[id % 7],
    long = [1, 3, 5].includes(id),
    glasses = [0, 2, 6].includes(id);
  return (
    <svg
      viewBox="0 0 64 64"
      width={size}
      height={size}
      style={{
        borderRadius: "50%",
        background: bg,
        flex: "none",
        display: "block",
      }}
      aria-hidden="true"
    >
      {long && (
        <path
          fill={hair}
          d="M13 50Q7 49 12 36C13 22 10 6 32 6s20 19 21 31q5 13-1 15z"
        />
      )}
      {id === 3 && <circle cx="43" cy="10" r="9" fill={hair} />}
      <path d="M5 68Q8 48 32 48T59 68" fill={shirt} />
      <path d="M19 51Q32 70 45 51L32 48" fill="#fff" opacity=".94" />
      <path d="M26 43v9q6 8 12 0v-9" fill={skin} />
      <path d="M26 46v4q7 4 12-2v-4" fill="#c86c4c" opacity=".36" />
      <g fill={skin}>
        <ellipse cx="15" cy="33" rx="4" ry="5" />
        <ellipse cx="49" cy="33" rx="4" ry="5" />
        <rect x="15.5" y="10" width="33" height="39" rx="16" />
      </g>
      <path
        fill={hair}
        d={
          long
            ? "M14 33Q9 7 31 7Q53 6 50 34Q44 27 42 17Q32 25 19 25L16 35Z"
            : id === 2 || id === 4
            ? "M14 32Q10 16 16 14L14 8Q19 10 24 8T40 6Q52 9 49 32L44 23L23 21L19 19L17 30Z"
            : "M14 32Q6 15 19 11Q29 0 44 9Q54 14 49 32L44 25L43 17Q35 24 28 22L32 18Q28 23 20 22L17 32Z"
        }
      />
      <g fill="none" stroke={hair} strokeWidth="1.5" strokeLinecap="round">
        <path d="M21 28q3-2 6-1m10 0q3-1 6 1M29 41q3 3 6-.5" />
        {glasses && (
          <g strokeWidth="1.8">
            <rect x="18" y="29" rx="4" width="12" height="9" />
            <rect x="34" y="29" rx="4" width="12" height="9" />
            <path d="M30 32h4M15 30l3 2m28 0 3-2" />
          </g>
        )}
      </g>
      <ellipse cx="24.5" cy="33.2" rx="1.4" ry="2" fill={hair} />
      <ellipse cx="39.5" cy="33.2" rx="1.4" ry="2" fill={hair} />
      <path d="M32 34l-1 3h2" stroke="#d98566" fill="none" />
      <path
        d="M20 39h4m16 0h4"
        stroke="#f79073"
        strokeWidth="2.5"
        opacity=".55"
        strokeLinecap="round"
      />
    </svg>
  );
}
export function Bot({ warm = false, size = 90 }) {
  const u = useId().replace(/:/g, ""),
    url = (i) => "url(#" + u + i + ")";
  const [light, mid, dark, eye, shine] = warm
    ? ["#ffdfac", "#ff9759", "#d9542e", "#ffaf61", "#fff2e4"]
    : ["#b7dcff", "#6099fa", "#2c54c6", "#65deff", "#e8f6ff"];
  return (
    <svg
      width={size}
      height={size * 0.9}
      viewBox="-7 -1 124 112"
      aria-hidden="true"
      style={{ overflow: "visible" }}
    >
      <defs>
        <radialGradient id={u + "body"} cx=".36" cy=".18" r=".84">
          <stop stopColor={shine} />
          <stop offset=".34" stopColor={light} />
          <stop offset=".75" stopColor={mid} />
          <stop offset="1" stopColor={dark} />
        </radialGradient>
        <linearGradient id={u + "gl"} x2=".15" y2="1">
          <stop stopColor="white" />
          <stop offset=".52" stopColor={light} />
          <stop offset="1" stopColor={mid} />
        </linearGradient>
        <radialGradient id={u + "screen"} cy="1" r="1">
          <stop stopColor={warm ? "#63332e" : "#193377"} />
          <stop offset=".7" stopColor={warm ? "#34212a" : "#101e45"} />
          <stop offset="1" stopColor={warm ? "#532f36" : "#2e4978"} />
        </radialGradient>
        <radialGradient id={u + "sh"}>
          <stop stopColor={dark} stopOpacity=".27" />
          <stop offset="1" stopColor={mid} stopOpacity="0" />
        </radialGradient>
      </defs>
      <ellipse fill={url("sh")} cx="56" cy="102" rx="52" ry="7" />
      <g transform={warm ? "translate(111 0) scale(-1 1)" : ""}>
        <path
          d="M50 27L43 11"
          stroke={dark}
          strokeWidth="4"
          strokeLinecap="round"
        />
        <circle cx="42" cy="10" r="7.3" fill={url("body")} />
        <circle cx="40.5" cy="7" r="2" fill="white" opacity=".8" />
        <rect x="29" y="66" width="55" height="33" rx="16" fill={url("body")} />
        <path
          d="M36 78Q54 92 77 77L73 89Q67 98 48 95Q39 94 36 78"
          fill={url("gl")}
        />
        <circle cx="59" cy="90" r="3.7" fill={dark} opacity=".74" />
        <g fill={url("body")}>
          <ellipse
            cx="26"
            cy="86"
            rx="9"
            ry="14"
            transform="rotate(32 26 86)"
          />
          <ellipse
            cx="85"
            cy="85"
            rx="9"
            ry="13"
            transform="rotate(-31 85 85)"
          />
          <rect x="90" y="39" width="15" height="27" rx="7" />
          <rect x="10" y="19" width="89" height="64" rx="29" />
        </g>
        <rect x="5" y="39" width="16" height="27" rx="8" fill={url("body")} />
        <path
          d="M26 32Q32 23 49 23"
          fill="none"
          stroke="#fff"
          strokeWidth="3.1"
          opacity=".74"
          strokeLinecap="round"
        />
        <rect x="26" y="32" width="70" height="45" rx="21" fill={url("gl")} />
        <rect
          x="28"
          y="33"
          width="66"
          height="40"
          rx="19"
          fill={url("screen")}
        />
        <path
          d="M34 47Q39 33 57 37"
          stroke="white"
          opacity=".21"
          strokeWidth="2"
          fill="none"
          strokeLinecap="round"
        />
        <g fill={eye}>
          <rect x="47" y="46" width="7" height="14" rx="3.5" />
          <rect x="74" y="46" width="7" height="14" rx="3.5" />
        </g>
        <path
          d="M61 58q3 4 6 0"
          stroke={eye}
          strokeLinecap="round"
          strokeWidth="2.5"
          fill="none"
        />
        <path
          d="M49.5 49v5M76.5 49v5"
          stroke="#fff"
          opacity=".72"
          strokeWidth="2"
          strokeLinecap="round"
        />
      </g>
    </svg>
  );
}
export function Pair({ item, tool }) {
  return (
    <div className="pair">
      <div className="robot">
        <Bot />
        <strong>我的 {tool}</strong>
      </div>
      <div className="bridge">
        <svg preserveAspectRatio="none" viewBox="0 0 240 64">
          <path
            d="M1 40 Q60 -3 120 32T239 24"
            stroke="#6fbdbb"
            fill="none"
            strokeWidth="1.6"
            strokeDasharray="4 5"
          />
          <path
            d="M1 25Q60 67 120 32T239 40"
            stroke="#8ba7d6"
            opacity=".65"
            fill="none"
            strokeWidth="1.6"
            strokeDasharray="3 5"
          />
        </svg>
        <div className="signal">
          {[7, 16, 26, 14, 21, 10, 6].map((v, i) => (
            <i key={i} style={{ height: v, animationDelay: i * -0.22 + "s" }} />
          ))}
        </div>
      </div>
      <div className="robot">
        <Bot warm />
        <strong>
          {item.name}的 {item.model}
        </strong>
      </div>
    </div>
  );
}
