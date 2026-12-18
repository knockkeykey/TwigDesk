// The folder sprouts new branches as the user explores the extension.
export function QuestGarden({ level, bonus }: { level: number; bonus: boolean }) {
  return <svg className="quest-garden" viewBox="0 0 480 210" aria-hidden="true">
    <defs>
      <linearGradient id="folder" x2="0.18" y2="1">
        <stop stopColor="#58baff" /><stop offset="1" stopColor="#2374e9" />
      </linearGradient>
      <linearGradient id="leaf" x2=".3" y2="1">
        <stop stopColor="#9ce367" /><stop offset="1" stopColor="#20ae80" />
      </linearGradient>
      <g id="pine"><path fill="currentColor" d="M0 0q-3 0-3-5v-10h6v10Q3 0 0 0M-15-13Q-4-55 0-55T15-13Q0-9-15-13Z"/></g>
      <g id="star"><path d="M0-11Q2-2 10 0Q2 2 0 11Q-2 2-10 0Q-2-2 0-11" fill="#ffc43c" stroke="#ffcd52" strokeWidth="2" strokeLinejoin="round"/></g>
      <g id="sprig">
        <path d="M0 0Q-31 2-37-27Q-5-31 0 0" fill="url(#leaf)" />
        <path d="M0 0Q-9-11-23-18" fill="none" stroke="#179b79" strokeWidth="2.6" strokeLinecap="round"/>
      </g>
      <g id="page">
        <rect y="3" width="61" height="46" rx="8" fill="#376db6" opacity=".15"/>
        <rect width="61" height="46" rx="8" fill="#fff" stroke="#a3cdf8" strokeWidth="1.6"/>
        <path d="M1 13V8Q1 1 8 1H53Q60 1 60 8V13" fill="#d7ecff"/>
        <circle cx="8" cy="7" r="2" fill="#569cff"/><circle cx="15" cy="7" r="2" fill="#87baff"/>
        <rect x="8" y="20" width="13" height="17" rx="4" fill="currentColor"/>
        <path d="M28 24H51M28 32H42" stroke="#bdd9f8" strokeWidth="4" strokeLinecap="round"/>
      </g>
      <g id="flower">
        <path d="M0 0v13l6-5" stroke="#3caa87" strokeWidth="2.5" fill="none" strokeLinecap="round"/>
        <path d="M0-3C-7-11-11 2-4 2C-8 10 6 10 4 2C13 1 6-10 0-3" fill="white"/>
        <circle r="3" fill="#ffb827"/>
      </g>
    </defs>
    <g className="quest-hills">
      <circle cx="415" cy="47" r="22" fill="#ffdb7a"/>
      <path d="M363 69q0-11 13-11c5-25 37-24 40-3q20-3 20 14M67 71q0-9 11-9c4-19 26-19 29-2q17-2 17 11" fill="#fff" opacity=".85"/>
      <path d="M0 186Q128 91 207 139T370 124T500 98V220H0" fill="#aad8fa"/>
      <path d="M0 201Q98 124 208 156T498 129V220H0" fill="#a7e5d9"/>
      <g color="#72c9bb">
        <use href="#pine" transform="translate(121 169) scale(.82)"/><use href="#pine" transform="translate(94 172) scale(.56)"/>
        <use href="#pine" transform="translate(445 160) scale(1.24)"/><use href="#pine" transform="translate(416 155) scale(.8)"/>
      </g>
      <path d="M0 205Q179 135 306 164T500 150V220H0" fill="#89d9ac"/>
      <path d="M0 215Q105 181 203 191T430 172Q470 161 502 162V220H0" fill="#61c6a0"/>
      <ellipse cx="274" cy="185" rx="101" ry="9" fill="#238682" opacity=".27"/>
      <use href="#flower" x="148" y="165"/><use href="#flower" x="396" y="178"/>
      <use href="#flower" transform="translate(380 188) scale(.65)"/>
    </g>
    <g fill="none" stroke="#348977" strokeWidth="7" strokeLinecap="round">
      <path d="M270 127V66M270 115Q234 113 207 84M270 102Q304 101 336 71"/>
    </g>
    <use href="#sprig" transform="translate(270 73) scale(1.36)"/>
    <use href="#sprig" transform="translate(270 65) scale(-1.52 1.52)"/>
    <use href="#sprig" transform="translate(235 106) rotate(-32) scale(.8)"/>
    <use href="#sprig" transform="translate(300 95) rotate(35) scale(-.8 .8)"/>
    <use href="#page" color="#ffb958" transform="translate(161 55) rotate(-12 30 23)"/>
    <use href="#page" color="#7aabff" transform="translate(316 42) rotate(11 30 23)"/>
    {level >= 2 && <g>
      <use href="#sprig" transform="translate(262 92) rotate(26) scale(.85)"/>
      <use href="#sprig" transform="translate(278 85) rotate(-18) scale(-.88 .88)"/>
    </g>}
    {level >= 3 && <g>
      <use href="#sprig" transform="translate(222 153) rotate(-12) scale(1.37)"/>
      <use href="#sprig" transform="translate(318 151) rotate(12) scale(-1.45 1.45)"/>
    </g>}
    <path d="M217 164v-43q0-12 12-12h24l11 10h47q11 0 11 11v34" fill="#185ac2"/>
    <rect x="226" y="122" width="87" height="39" rx="5" fill="#fff" transform="rotate(-4 269 142)"/>
    <path d="M211 143q-2-11 10-11h97q12 0 10 11l-6 32q-2 10-13 10h-79q-11 0-13-10Z" fill="url(#folder)" stroke="#2278ea" strokeWidth="2"/>
    <path d="M219 135h100" stroke="#8fdbff" strokeWidth="3" strokeLinecap="round"/>
    <g stroke="#123775" strokeWidth="4" strokeLinecap="round" fill="none">
      <path d="M251 153v5m37-5v5M263 160q6 9 13 0"/>
      <path d="M240 163h5m49 0h5" stroke="#ffb9a6"/>
    </g>
    <use href="#star" x="147" y="105"/><use href="#star" x="385" y="102"/>
    <use href="#star" transform="translate(208 27) scale(.6)"/>
    {level >= 4 && <path d="M244 11l15 7 11-15 11 15 15-7-5 20h-42Z" fill="#ffcf49" stroke="#ffa81f" strokeWidth="2" strokeLinejoin="round"/>}
    {bonus && <g><use href="#star" x="335" y="130"/><use href="#star" x="354" y="112"/><use href="#star" x="195" y="146"/></g>}
  </svg>;
}
