// Signature illustrations printed on some pedals (looks.json "illustration").
// Each is a fixed SVG drawn in currentColor (the pedal's accent colour), so no
// data from files ever becomes markup. viewBox 0 0 100 100.

const DARK = 'fill="#000" fill-opacity=".35"';
const S = (w) => `fill="none" stroke="currentColor" stroke-width="${w}" stroke-linecap="round" stroke-linejoin="round"`;

// Five-pointed star centred on (cx, cy).
function star(cx, cy, r) {
  const pts = [];
  for (let i = 0; i < 10; i++) {
    const a = (Math.PI / 5) * i - Math.PI / 2;
    const rr = i % 2 ? r * 0.42 : r;
    pts.push(`${(cx + rr * Math.cos(a)).toFixed(1)},${(cy + rr * Math.sin(a)).toFixed(1)}`);
  }
  return `<polygon points="${pts.join(' ')}"/>`;
}

// Sun rays around (50, 50).
function rays(n, r1, r2, w) {
  let d = '';
  for (let i = 0; i < n; i++) {
    const a = (2 * Math.PI * i) / n;
    const a1 = a - w, a2 = a + w;
    const p = (rr, aa) => `${(50 + rr * Math.cos(aa)).toFixed(1)} ${(50 + rr * Math.sin(aa)).toFixed(1)}`;
    d += `M${p(r1, a1)}L${p(r2, a)}L${p(r1, a2)}z`;
  }
  return `<path d="${d}"/>`;
}

const ART = {
  skull: `<path fill-rule="evenodd" d="M50 8C28 8 14 23 14 43c0 12 6 20 13 25v14c0 4 3 6 6 6h34c3 0 6-2 6-6V68c7-5 13-13 13-25C86 23 72 8 50 8zM25 42a11 11 0 1 0 22 0a11 11 0 1 0-22 0zM53 42a11 11 0 1 0 22 0a11 11 0 1 0-22 0zM50 54l-7 12h14zM37 76h5v12h-5zM47.5 76h5v12h-5zM58 76h5v12h-5z"/>
    <path ${S(3)} d="M22 20l-8-8M78 20l8-8"/>`,
  blueberry: `<path d="M50 32c6-18 26-24 36-16-6 14-24 20-36 16z"/><path ${S(3)} d="M50 32c10-6 20-10 30-14"/>
    <circle cx="34" cy="58" r="19"/><circle cx="66" cy="54" r="20"/><circle cx="50" cy="80" r="16"/>
    ${star(34, 52, 6).replace('<polygon', `<polygon ${DARK}`)}${star(66, 48, 6).replace('<polygon', `<polygon ${DARK}`)}${star(50, 76, 5).replace('<polygon', `<polygon ${DARK}`)}
    <circle cx="27" cy="51" r="4" fill="#fff" fill-opacity=".35"/><circle cx="59" cy="46" r="4" fill="#fff" fill-opacity=".35"/>`,
  smiley: `<circle cx="50" cy="50" r="40" ${S(7)}/><ellipse cx="36" cy="38" rx="5" ry="8"/><ellipse cx="64" cy="38" rx="5" ry="8"/>
    <path ${S(7)} d="M26 56q24 30 48 0"/>`,
  octopus: `<path d="M50 8c-19 0-29 15-29 31 0 10 4 17 10 21h38c6-4 10-11 10-21 0-16-10-31-29-31z"/>
    <circle cx="40" cy="34" r="5" ${DARK}/><circle cx="60" cy="34" r="5" ${DARK}/>
    <g ${S(6)}><path d="M33 60q-14 14-4 32"/><path d="M43 62q-5 16 3 30"/><path d="M57 62q5 16-3 30"/><path d="M67 60q14 14 4 32"/><path d="M27 55q-18 4-21 24"/><path d="M73 55q18 4 21 24"/></g>`,
  plane: `<path d="M50 4c4 0 6 6 6 14v18l38 15v9l-38-7v22l13 9v7l-19-5-19 5v-7l13-9V53L6 60v-9l38-15V18c0-8 2-14 6-14z"/>
    <path ${DARK} d="M46 14h8v10h-8z"/><circle cx="26" cy="49" r="4" ${DARK}/><circle cx="74" cy="49" r="4" ${DARK}/>`,
  spring: `<g ${S(5)}><path d="M50 4v8"/><ellipse cx="50" cy="20" rx="30" ry="7"/><ellipse cx="50" cy="34" rx="30" ry="7"/><ellipse cx="50" cy="48" rx="30" ry="7"/><ellipse cx="50" cy="62" rx="30" ry="7"/><ellipse cx="50" cy="76" rx="30" ry="7"/><path d="M50 84v12"/></g>`,
  cathedral: `<path d="M8 94V52q0-20 16-32 16 12 16 32v42zM40 94V38q0-24 10-34 10 10 10 34v56zM60 94V52q0-20 16-32 16 12 16 32v42z"/>
    <path ${DARK} d="M18 94V60q6-10 12 0v34zM45 94V48q5-12 10 0v46zM70 94V60q6-10 12 0v34z"/><circle cx="50" cy="30" r="5" ${DARK}/>`,
  moon: `<path d="M60 12a36 36 0 1 0 28 60A31 31 0 0 1 60 12z"/>${star(24, 20, 7)}${star(40, 46, 4)}${star(82, 18, 5)}${star(18, 62, 3.5)}`,
  eye: `<path ${S(5)} d="M6 50q44-46 88 0q-44 46-88 0z"/><circle cx="50" cy="50" r="17"/><circle cx="50" cy="50" r="7" ${DARK}/><circle cx="44" cy="44" r="4" fill="#fff" fill-opacity=".5"/>
    <g ${S(3)}><path d="M50 6v10M22 14l6 9M78 14l-6 9M50 94V84M22 86l6-9M78 86l-6-9"/></g>`,
  lips: `<path d="M8 50q20-26 42-12 22-14 42 12-20 32-42 32T8 50z"/><path d="M12 50q38 10 76 0" ${S(4)} stroke="#000" stroke-opacity=".4"/>
    <path d="M30 60q20 8 40 0" ${S(3)} stroke="#fff" stroke-opacity=".35"/>`,
  planet: `<circle cx="50" cy="50" r="25"/><path ${DARK} d="M28 44q22 6 44 0v6q-22 6-44 0z"/><ellipse cx="50" cy="52" rx="46" ry="12" ${S(5)} transform="rotate(-18 50 50)"/>
    ${star(14, 16, 4)}${star(86, 84, 4)}`,
  bat: `<path d="M50 34c-2-5-5-9-5-9l-2 8c-7-5-20-11-38-8 9 4 13 13 11 24 7-7 15-5 19 2 3-7 9-9 15-4 6-5 12-3 15 4 4-7 12-9 19-2-2-11 2-20 11-24-18-3-31 3-38 8l-2-8s-3 4-5 9z"/>
    <circle cx="47" cy="34" r="1.6" fill="#fff" fill-opacity=".7"/><circle cx="53" cy="34" r="1.6" fill="#fff" fill-opacity=".7"/>`,
  tiki: `<path fill-rule="evenodd" d="M28 6h44v72q0 16-22 16T28 78zM34 26h12v12H34zM54 26h12v12H54zM44 46h12l-6 12zM36 66h28v10H36z"/>
    <g ${S(3)} stroke="#000" stroke-opacity=".35"><path d="M32 18h36M40 70v6M50 70v6M60 70v6"/></g>`,
  mouse: `<circle cx="30" cy="30" r="13"/><circle cx="62" cy="28" r="13"/><circle cx="30" cy="30" r="6" ${DARK}/><circle cx="62" cy="28" r="6" ${DARK}/>
    <path d="M46 34c-20 0-30 18-24 36 4 12 18 18 30 16 18-2 26-18 20-34-4-12-14-18-26-18z"/>
    <circle cx="38" cy="54" r="3.5" ${DARK}/><circle cx="58" cy="52" r="3.5" ${DARK}/><circle cx="48" cy="66" r="4" ${DARK}/>
    <path ${S(4)} d="M74 72q20 10 20-14"/><g ${S(2)}><path d="M44 66l-20-4M44 68l-20 6M52 66l20-6M52 68l20 4"/></g>`,
  tear: `<path d="M50 6C38 32 22 46 22 66a28 28 0 0 0 56 0C78 46 62 32 50 6z"/><path d="M36 64a14 14 0 0 0 10 16" ${S(4)} stroke="#fff" stroke-opacity=".45"/>`,
  diamond: `<path d="M22 18h56l18 22-46 52L4 40z"/><g ${S(2.5)} stroke="#000" stroke-opacity=".35"><path d="M4 40h92M22 18l14 22 14-22 14 22 14-22M36 40l14 52 14-52"/></g>
    ${star(86, 10, 6)}${star(10, 14, 4)}`,
  snail: `<path d="M4 88q34-6 72-2l14-10q4-8-4-10l-14 10q-10-4-22-2z"/><circle cx="46" cy="58" r="26"/>
    <path ${S(4)} stroke="#000" stroke-opacity=".35" d="M46 58m-4 0a4 4 0 1 1 8 0a10 10 0 1 1-20 0a16 16 0 1 1 32 0a21 21 0 1 1-42 0"/>
    <g ${S(3)}><path d="M86 68l4-16M80 66l-2-16"/></g><circle cx="90" cy="51" r="3"/><circle cx="78" cy="49" r="3"/>`,
  reverse: `<path ${S(8)} d="M78 34A32 32 0 1 0 82 60"/><path d="M66 22l24-6-4 24z"/><path ${S(5)} d="M40 50h22"/><path d="M42 40l-14 10 14 10z"/>`,
  hourglass: `<path d="M22 6h56v8H22zM22 86h56v8H22z"/><path ${S(5)} d="M28 14c0 20 16 26 16 36S28 66 28 86M72 14c0 20-16 26-16 36s16 16 16 36"/>
    <path d="M36 28h28q-6 12-14 16-8-4-14-16zM32 84q2-16 18-22 16 6 18 22z" fill-opacity=".8"/><path ${S(2)} d="M50 48v14"/>`,
  skyline: `<path d="M4 94V62h12v32zM18 94V46h14v48zM34 94V30h7V16h4V4h2v12h4v14h7v64zM60 94V50h14v44zM76 94V38h12v56zM90 94V66h8v28z"/>
    <path ${DARK} d="M22 52h3v4h-3zM27 52h3v4h-3zM22 62h3v4h-3zM27 70h3v4h-3zM40 38h3v4h-3zM48 38h3v4h-3zM40 50h3v4h-3zM48 62h3v4h-3zM64 56h3v4h-3zM68 68h3v4h-3zM80 46h3v4h-3zM80 60h3v4h-3z"/>`,
  sun: `${rays(14, 30, 46, 0.12)}<circle cx="50" cy="50" r="26"/><circle cx="41" cy="45" r="3.5" ${DARK}/><circle cx="59" cy="45" r="3.5" ${DARK}/>
    <path ${S(3.5)} stroke="#000" stroke-opacity=".35" d="M38 58q12 10 24 0"/>`,
  enso: `<path ${S(10)} d="M74 26A34 34 0 1 0 84 54"/><path ${S(3)} d="M80 40q4 10 2 18"/>`,
  palm: `<circle cx="72" cy="26" r="16" fill-opacity=".5"/><path ${S(6)} d="M44 96q-6-34 8-60"/>
    <path d="M52 36q-22-14-44-2 22-2 44 2zM52 36q-10-22-34-24 18 8 34 24zM52 36q16-20 40-14-20 2-40 14zM52 36q22-4 40 12-20-8-40-12zM52 36q-6 14-22 22 10-12 22-22z"/>
    <path d="M2 96q24-8 48-2t48-2v6H2z" fill-opacity=".6"/>`,
  ghost: `<path fill-rule="evenodd" d="M18 92V46a32 32 0 0 1 64 0v46l-11-9-10 9-11-9-10 9-11-9zM34 40a6 8 0 1 0 12 0a6 8 0 1 0-12 0zM54 40a6 8 0 1 0 12 0a6 8 0 1 0-12 0z"/>
    <path ${S(3)} d="M86 30q8 10 0 22M92 24q12 16 0 34"/>`,
  atom: `<g ${S(4)}><ellipse cx="50" cy="50" rx="44" ry="16"/><ellipse cx="50" cy="50" rx="44" ry="16" transform="rotate(60 50 50)"/><ellipse cx="50" cy="50" rx="44" ry="16" transform="rotate(-60 50 50)"/></g>
    <circle cx="50" cy="50" r="9"/><circle cx="94" cy="50" r="4"/><circle cx="28" cy="12" r="4"/><circle cx="28" cy="88" r="4"/>`,
  rocket: `<path fill-rule="evenodd" d="M50 4c15 12 19 30 17 50l11 15v15l-15-9H37l-15 9V69l11-15C31 34 35 16 50 4zM42 36a8 8 0 1 0 16 0a8 8 0 1 0-16 0z"/>
    <path d="M40 78h20l-10 20z" fill-opacity=".6"/>`,
  infinity: `<path ${S(8)} d="M50 50c-10-15-36-15-36 0s26 15 36 0 36-15 36 0-26 15-36 0z"/><path d="M78 30l14 4-10 10z"/>`,
  neck: `<g transform="rotate(-38 50 50)"><rect x="43" y="-4" width="14" height="80" rx="2"/><path d="M40 72h20l5 26H35z"/>
    <g ${S(1)} stroke="#000" stroke-opacity=".4"><path d="M46 -4v78M49 -4v78M52 -4v78M55 -4v78"/></g>
    <circle cx="36" cy="80" r="3"/><circle cx="64" cy="80" r="3"/><circle cx="36" cy="90" r="3"/><circle cx="64" cy="90" r="3"/></g>`,
  heart: `<path d="M50 88S8 62 8 34c0-14 10-24 22-24 9 0 16 5 20 12 4-7 11-12 20-12 12 0 22 10 22 24 0 28-42 54-42 54z"/>
    <path ${S(4)} stroke="#fff" stroke-opacity=".4" d="M22 30q2-10 12-10"/>`,
  tornado: `<g ${S(6)}><path d="M8 14h84"/><path d="M16 28h66"/><path d="M26 42h50"/><path d="M34 56h34"/><path d="M42 70h20"/><path d="M48 84h8"/></g>`,
  tower: `<path ${S(4)} d="M50 22L32 94M50 22l18 72M38 70h24M42 52h16M35 82l27-12M65 82L38 70M41 52l17 0"/><circle cx="50" cy="20" r="6"/>
    <g ${S(4)}><path d="M34 12q-8 8 0 16M66 12q8 8 0 16M24 4q-16 16 0 32M76 4q16 16 0 32"/></g>`,
};

export const ILLUSTRATIONS = Object.keys(ART);

// The SVG element for an illustration name, or null for an unknown name.
export function makeIllustration(name) {
  if (!Object.hasOwn(ART, name)) return null;
  const template = document.createElement('template');
  template.innerHTML = `<svg class="illo" viewBox="0 0 100 100" aria-hidden="true" focusable="false" fill="currentColor">${ART[name]}</svg>`;
  return template.content.firstElementChild;
}

// A whole SVG file for an illustration in one colour, for drawing it on a
// canvas (the "Save as image" picture, #68). Only #rrggbb colours are used.
export function illustrationSvg(name, colour) {
  if (!Object.hasOwn(ART, name)) return null;
  const c = /^#[0-9a-f]{6}$/i.test(colour ?? '') ? colour : '#ffffff';
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" width="200" height="200" color="${c}" fill="currentColor">${ART[name]}</svg>`;
}
