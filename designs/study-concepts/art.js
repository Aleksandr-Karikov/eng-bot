// Рисунки собираются из векторных примитивов и работают без сети.
const repeat = (count, draw) => Array.from({ length: count }, (_, i) => draw(i)).join("");
const art = (box, body, cls = "") =>
  `<svg class="${cls}" viewBox="0 0 ${box}" aria-hidden="true" focusable="false">${body}</svg>`;

function clockArt(key) {
  const hatch = `url(#hatch-${key})`;
  const bell = `
    <path d="M92 65l13 16m-17-12 13 14" stroke-width="4"/>
    <path d="M59 83a38 38 0 0 1 61-45Z" fill="var(--paper)" stroke-width="2.5"/>
    <path d="M59 83a38 38 0 0 1 61-45Z" fill="${hatch}"/>
    <path d="M79 65q-3-24 23-32-37-4-43 50Z" fill="currentColor"/>
    <path d="M54 86l70-51" stroke-width="5"/>
    <path d="M63 74q0-30 30-38" stroke="var(--paper)" stroke-width="2"/>
    <path d="M71 38l-5-7 11-8 5 8Z" fill="currentColor"/>
    <path d="M79 178l-14 40q0 4 7 3l28-28" fill="currentColor"/> `;
  return art("300 252", `
    <defs>
      <pattern id="hatch-${key}" width="3" height="3" patternUnits="userSpaceOnUse" patternTransform="rotate(32)">
        <path d="M0 0V3" stroke="currentColor" stroke-width="1.6"/>
      </pattern>
    </defs>
    <circle cx="158" cy="128" r="104" fill="var(--wash)"/>
    ${repeat(16, i=>`<ellipse cx="145" cy="${221+i*.82}" rx="${103*Math.sin(Math.PI*(i+1)/17)}" ry=".44" fill="currentColor" opacity=".8"/>`)}
    <g fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" transform="rotate(-8 150 142)">
      <path d="M135 57V26q0-22 15-22t15 22v31m-35-16h40m-20 1v18" stroke-width="3"/>
      ${bell}<g transform="translate(300 0) scale(-1 1)">${bell}</g>
      <circle cx="144" cy="131" r="85" fill="currentColor"/>
      <circle cx="146" cy="130" r="82" stroke="var(--paper)" stroke-width="1.8"/>
      <circle cx="154" cy="131" r="83" fill="var(--paper)" stroke-width="3"/>
      <circle cx="154" cy="131" r="80" fill="${hatch}"/>
      <circle cx="154" cy="131" r="74" fill="var(--paper)" stroke-width="3"/>
      <circle cx="154" cy="131" r="70"/>
      ${repeat(60, i=>`<path d="M154 64v${i%5?4:8}" transform="rotate(${i*6} 154 131)" stroke-width="${i%5?1.1:2.9}"/>`)}
      ${repeat(12,i=>`<text fill="currentColor" stroke="none" text-anchor="middle" x="${154+48*Math.sin(Math.PI*i/6)}" y="${137-48*Math.cos(Math.PI*i/6)}" font-family="Georgia,serif" font-size="18" font-weight="bold">${i||12}</text>`)}
      <path d="M154 131l-28-21m28 21 41-24" stroke-width="6"/>
      <path d="M146 130h16m-8 8v-15" stroke-width="2"/>
      <circle cx="154" cy="131" r="5" fill="var(--paper)" stroke-width="3"/>
      <path d="M148 119l31 65" stroke-width="1.8"/>
      <path d="M36 97l-20-4m22-9L9 67m37 8L24 50m225 33 23-20m-16 30 33-9m-29 19 23 3" stroke-width="2.6"/>
    </g>`, "clock");
}

// Десять групп штрихов соответствуют десяти заданиям.
function dial(value, goal = 10) {
  const ratio = Math.min(1, value/goal);
  return `<div class="dial">${art("260 260", `
    ${repeat(120, i=>{
      const active = i < ratio*120;
      const color = active ? `color-mix(in srgb,var(--start),var(--accent) ${Math.round(i/120*100)}%)` : "var(--track)";
      return `<path d="M130 8v${i%12===0?32:22}" stroke="${color}" stroke-width="3.3" stroke-linecap="round" transform="rotate(${i*3} 130 130)"/>`;
    })}
    ${repeat(10,i=>`<circle cx="130" cy="48" r="1.5" transform="rotate(${i*36} 130 130)" fill="var(--muted)"/>`)}`)}
    <div><b>${value}<small>/${goal}</small></b><span>Цель на день</span></div></div>`;
}

function skyline(layer) {
  const width = [13,26,48][layer], step = [4,7,10][layer];
  return repeat(Math.ceil(420/width),i=>{
    const height = 18 + ((i*137+layer*93)%71) + (i===1 || i===12?34:0);
    const y = 224+layer*29-height, x = i*width;
    return `<g transform="translate(${x} ${y})">
      <path d="M0 0h${width+1}v${height+12}H0Z M5 1v-5h7v5"/>
      ${i%3===0?`<path d="M6 0v-19h1V0Z"/>`:""}
      ${repeat(Math.floor(height/step),r=>repeat(Math.floor(width/step)-1,c=>
        (r*31+c*17+i*29)%7<3 ? "" :
        `<rect x="${c*step+4}" y="${r*step+5}" width="${step*.6}" height="${step*.48}" fill="${(r+i+c)%5===0?"#ffe19f":"#ffc997"}" opacity="${.28+((r+c*i)%4)*.17}"/>`))}
    </g>`;
  });
}

function city(key) {
  return art("400 338", `
    <defs>
      <linearGradient id="sky-${key}" x2="0" y2="1">
        <stop stop-color="#6558ba"/><stop offset=".34" stop-color="#f58686"/>
        <stop offset=".58" stop-color="#ffbf76"/><stop offset=".84" stop-color="#ff7c54"/>
      </linearGradient>
      <linearGradient id="desk-${key}"><stop stop-color="#722f56"/><stop offset=".63" stop-color="#fc885d"/><stop offset="1" stop-color="#ad495d"/></linearGradient>
    </defs>
    <path fill="url(#sky-${key})" d="M0 0h400v338H0z"/>
    <circle cx="274" cy="128" r="57" fill="#ffe5a0"/>
    <g fill="#ffd7a3" opacity=".68">
      <path d="M0 99q35-2 57-10t50-3l62 4-70 2-57 9H0zm197 29 38-6h44l-7 3-33 4zm95-26 46-5 24-9 38-2v12l-53 4zM45 134l33-6h48l13 5z"/>
      <path d="M73 80 255 20 89 78z"/>
    </g>
    <path stroke="#5d3b63" stroke-width="1.8" fill="none" d="M140 107q8-2 10 5 1-7 9-8m18-14q5 1 8 5 2-7 9-8m-71 36q6-1 8 4 2-5 7-5"/>
    <g fill="#cf666e">${skyline(0)}</g>
    <g fill="#8a4b78">${skyline(1)}
      <path d="M76 229V127h6v-11h7V99h7V73h2v26h6v17h6v11h7v102Z"/>
      <path d="M82 187v-54m7 54v-67m7 67v-82m7 82v-57" stroke="#f59b83" stroke-width="2"/>
    </g>
    <g fill="#513967">${skyline(2)}</g>
    <path d="M0 264h400v21H0zM51 0h12v277H51zM347 0h9v277h-9z" fill="#30264e"/>
    <path fill="url(#desk-${key})" d="M0 276h400v62H0z"/>
    <path fill="#412345" d="M0 304 152 283l118 29-127 26H0zm207 34 125-38h56l-93 38z"/>
    <g fill="#211e40">
      <path d="M42 266Q6 240 3 202q35 8 39 64m4 0q1-57 34-65-5 44-34 65m-5-9Q8 179 36 165q23 34 5 92M32 265q-20-35-43-31 13 26 43 31m16 0q28-35 45-23-8 17-45 23"/>
      <path d="M8 256h69l-10 45H19z"/>
      <path d="M0 331h400v7H0zM281 207h-3l-17 86 55-2Z"/>
    </g>
    <path fill="#272048" stroke="#ffab70" stroke-width="2" d="m125 291-18-102q-1-8 8-8h151q7 0 8 8l17 102Z"/>
    <path fill="#43356b" d="m133 283-16-93h148l16 93z"/>
    <path fill="#211e40" d="M124 291h168l-38 25H75v-6z"/>
    <path fill="#995575" d="M124 291h168l-38 19H75z"/>
    ${repeat(4,r=>`<path d="M${130-r*6} ${294+r*3}h139" stroke="#302045" stroke-dasharray="7 2" stroke-width="2"/>`)}
    <path fill="#ffb38c" d="M121 190h144l1 7H122z"/>
    <g stroke="#c0aaff" stroke-width="3" stroke-linecap="round">
      <path d="M139 211h59m-58 6h99m-98 6h81m-80 6h36m-34 12h92m-91 6h72m-71 6h90m-89 6h37"/>
      <path stroke="#ffb483" d="M204 211h34m-54 18h39m1 18h23m-57 12h42"/>
    </g>
    <path d="M350 262c38-19 35 33 1 24" fill="none" stroke="#282044" stroke-width="7"/>
    <path d="M305 255h54l-5 38q-3 13-38 7-6-1-6-6z" fill="#282044"/>
    <ellipse cx="332" cy="255" rx="27" ry="5" fill="#ffb981"/><ellipse cx="332" cy="256" rx="23" ry="3" fill="#492241"/>
    <path d="M324 246c-16-17 12-20-4-34m16 35c-11-8 6-16 0-23" stroke="#ffdfa1" opacity=".66" stroke-width="2" fill="none"/>`, "city");
}
function cueArt(index,key) {
  if (index===0) return clockArt(key);
  const object = index===1 ? `<g transform="rotate(-10 150 126)">
    <rect x="71" y="52" width="160" height="158" rx="9" fill="currentColor"/>
    <rect x="63" y="44" width="160" height="158" rx="9" stroke="currentColor" stroke-width="4" fill="var(--paper)"/>
    <path d="M66 81H220M103 32v26m80-26v26" stroke="currentColor" stroke-width="8" stroke-linecap="round"/>
    ${repeat(20,i=>`<circle cx="${89+i%5*27}" cy="${104+Math.floor(i/5)*24}" r="6" fill="currentColor"/>`)}
    <circle cx="170" cy="152" r="15" stroke="currentColor" stroke-width="2.5" fill="none"/></g>`
    : `<path d="m43 128 206-84-83 167-29-58-45 33 12-45z" fill="var(--paper)" stroke="currentColor" stroke-width="4"/>
    <path d="m92 186 12-45L249 44l-112 109z" fill="currentColor"/>
    <path d="M115 154 249 44l-83 167" fill="none" stroke="currentColor" stroke-width="2"/>
    <path d="m63 160-42 14m136 27-66 37" stroke="currentColor" stroke-width="3"/>`;
  return art("300 252", `<circle fill="var(--wash)" cx="150" cy="126" r="105"/>${object}`, "clock");
}
