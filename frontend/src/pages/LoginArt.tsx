/**
 * Bild für die Anmeldeseite: Lochwand mit Ringschlüssel und Hammer, die sanft
 * am Haken pendeln, darunter die Werkbank mit Bildschirm und Kisten.
 * Rein dekorativ; bei „Bewegung reduzieren“ steht alles still (CSS).
 */

const HOLE_X = [64, 86, 108, 130, 152, 174, 196, 218, 240, 262, 284, 306];
const HOLE_Y = [34, 56, 78, 100, 122, 144, 166];

const SPANNER_PARTS = [
  <circle key="ring" cx="138" cy="42" r="13" />,
  <path key="shaft" d="M131 53 H145 L143.5 138 H132.5 Z" />,
  <path
    key="jaw"
    d="M122 146 Q122 136 131 136 H145 Q154 136 154 146 V163 Q154 168 149 168 H145 V152 H131 V168 H127 Q122 168 122 163 Z"
  />,
];

const HAMMER_HANDLE = "M215.5 60 H228.5 L230.5 172 Q230.5 180 222 180 Q213.5 180 213.5 172 Z";
const HAMMER_HEAD = "M200 40 H244 V62 H200 Z";
const HAMMER_CLAW = "M201 42 Q186 41 175 29 L170 35 Q180 51 201 60 Z";

export function LoginArt() {
  return (
    <svg className="login-art" viewBox="0 0 360 330" aria-hidden="true" focusable="false">
      <defs>
        <linearGradient id="login-metal" x1="0" y1="0" x2="1" y2="0">
          <stop offset="0" stopColor="#ffffff" />
          <stop offset=".45" stopColor="#d5dae2" />
          <stop offset="1" stopColor="#8a93a3" />
        </linearGradient>
        <linearGradient id="login-metal-v" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#ffffff" />
          <stop offset=".5" stopColor="#d5dae2" />
          <stop offset="1" stopColor="#8a93a3" />
        </linearGradient>
        <linearGradient id="login-wood" x1="0" y1="0" x2="1" y2="0">
          <stop offset="0" stopColor="#f7c26b" />
          <stop offset=".55" stopColor="#f2a33a" />
          <stop offset="1" stopColor="#c9821f" />
        </linearGradient>
      </defs>

      {/* Lochwand */}
      <rect
        x="34"
        y="8"
        width="292"
        height="186"
        rx="16"
        fill="#1e2f52"
        stroke="#33456b"
        strokeWidth="2"
      />
      <g fill="#33456b">
        {HOLE_Y.flatMap((y) =>
          HOLE_X.map((x) => <circle key={`${x}-${y}`} cx={x} cy={y} r="2.2" />),
        )}
      </g>
      <circle cx="208" cy="67" r="4.5" fill="#4a5b80" />
      <circle cx="236" cy="67" r="4.5" fill="#4a5b80" />

      {/* Ringschlüssel */}
      <g className="login-tool" style={{ transformOrigin: "138px 42px" }}>
        <g fill="#0b1222" opacity=".35" transform="translate(5 7)">
          {SPANNER_PARTS}
        </g>
        <g fill="url(#login-metal)" stroke="#6b7484" strokeWidth="1">
          {SPANNER_PARTS}
        </g>
        <circle cx="138" cy="42" r="6.5" fill="#1e2f52" stroke="#6b7484" strokeWidth="1" />
        <rect x="136.6" y="64" width="2.8" height="62" rx="1.4" fill="#8a93a3" opacity=".7" />
        <path
          d="M134 56 L133.6 134"
          stroke="#ffffff"
          strokeWidth="1.6"
          strokeLinecap="round"
          opacity=".8"
        />
      </g>
      <circle cx="138" cy="42" r="3.6" fill="#4a5b80" />

      {/* Hammer */}
      <g className="login-tool login-tool-2" style={{ transformOrigin: "222px 64px" }}>
        <g fill="#0b1222" opacity=".35" transform="translate(5 7)">
          <path d={HAMMER_HANDLE} />
          <path d={HAMMER_HEAD} />
          <rect x="242" y="36" width="14" height="30" rx="4" />
          <path d={HAMMER_CLAW} />
        </g>
        <path d={HAMMER_HANDLE} fill="url(#login-wood)" stroke="#b26a00" strokeWidth="1" />
        <path
          d="M219 70 Q220 110 218.5 138 M224.5 72 Q226 104 225 132"
          stroke="#b26a00"
          strokeWidth="1"
          fill="none"
          opacity=".45"
        />
        <rect x="212.5" y="140" width="19" height="40" rx="7" fill="#33456b" />
        <path
          d="M214 148 H230 M214 156 H230 M214 164 H230 M214 172 H230"
          stroke="#1e2f52"
          strokeWidth="2"
        />
        <path d={HAMMER_HEAD} fill="url(#login-metal-v)" stroke="#6b7484" strokeWidth="1" />
        <rect
          x="242"
          y="36"
          width="14"
          height="30"
          rx="4"
          fill="url(#login-metal-v)"
          stroke="#6b7484"
          strokeWidth="1"
        />
        <path d={HAMMER_CLAW} fill="url(#login-metal-v)" stroke="#6b7484" strokeWidth="1" />
        <path
          d="M199 51 Q186 48 177 38"
          stroke="#1e2f52"
          strokeWidth="2.4"
          fill="none"
          strokeLinecap="round"
        />
        <path
          d="M204 44 H240"
          stroke="#ffffff"
          strokeWidth="1.6"
          strokeLinecap="round"
          opacity=".85"
        />
      </g>

      {/* Kisten und Bildschirm auf der Werkbank */}
      <rect
        x="56"
        y="148"
        width="54"
        height="34"
        rx="4"
        fill="#14213d"
        stroke="#4a5b80"
        strokeWidth="2"
      />
      <path
        d="M66 158h22M66 166h30M66 174h14"
        stroke="#4a5b80"
        strokeWidth="3"
        strokeLinecap="round"
      />
      <rect
        x="268"
        y="150"
        width="40"
        height="32"
        rx="6"
        fill="#14213d"
        stroke="#4a5b80"
        strokeWidth="2"
      />
      <circle cx="288" cy="166" r="7" fill="none" stroke="#f2a33a" strokeWidth="3" />

      {/* Werkbank */}
      <rect x="10" y="200" width="340" height="22" rx="6" fill="#f2a33a" />
      <rect x="10" y="214" width="340" height="8" rx="3" fill="#c9821f" />
      <rect x="36" y="222" width="16" height="104" rx="3" fill="#c3cbda" />
      <rect x="308" y="222" width="16" height="104" rx="3" fill="#c3cbda" />
      <rect
        x="74"
        y="246"
        width="96"
        height="44"
        rx="6"
        fill="none"
        stroke="#c3cbda"
        strokeWidth="4"
      />
      <rect
        x="190"
        y="246"
        width="96"
        height="44"
        rx="6"
        fill="none"
        stroke="#c3cbda"
        strokeWidth="4"
      />
      <path d="M112 268h20M228 268h20" stroke="#c3cbda" strokeWidth="4" strokeLinecap="round" />
      <rect x="146" y="164" width="86" height="34" rx="4" fill="#33456b" />
      <rect x="152" y="169" width="74" height="24" rx="2" fill="#0f182c" />
      <path d="M158 177h30M158 184h46" stroke="#6f9cf0" strokeWidth="3" strokeLinecap="round" />
      <path d="M136 198h106l-8 4h-90z" fill="#4a5b80" />
    </svg>
  );
}
