export const brand = '<img src="/pengtou.svg" width="48" alt="">';
const icons = {
  mac: '<path fill="currentColor" d="M17.05 12.54c-.03-2.71 2.21-4.03 2.31-4.09a4.94 4.94 0 0 0-3.91-2.12c-1.65-.17-3.25.99-4.08.99-.85 0-2.14-.97-3.53-.94-1.8.03-3.49 1.07-4.41 2.68-1.92 3.31-.49 8.19 1.34 10.86.91 1.3 1.97 2.76 3.36 2.71 1.36-.06 1.87-.87 3.5-.87 1.6 0 2.08.87 3.5.83 1.45-.02 2.37-1.3 3.25-2.62a10.8 10.8 0 0 0 1.49-3.05 4.75 4.75 0 0 1-2.82-4.38ZM14.41 4.58A4.86 4.86 0 0 0 15.55 1a5 5 0 0 0-3.26 1.69 4.6 4.6 0 0 0-1.17 3.45 4.16 4.16 0 0 0 3.29-1.56Z"/>',
  win: '<path fill="currentColor" d="M2 3h9v9H2zm11 0h9v9h-9zM2 14h9v9H2zm11 0h9v9h-9z"/>',
  down: '<path d="M12 3v13m-5-5 5 5 5-5M4 16v5h16v-5"/>',
  globe:
    '<circle cx="12" cy="12" r="9"/><ellipse cx="12" cy="12" rx="4.5" ry="9"/><path d="M3 12h18"/>',
  arrow: '<path d="M4 12h15m-6-6 6 6-6 6"/>',
  check: '<path d="m4 12 5 5L20 6"/>',
  lock: '<rect x="5" y="10" width="14" height="11" rx="3"/><path d="M8 10V7a4 4 0 1 1 8 0v3m-4 4v3"/>',
  message: '<path d="M4 20l1-5a9 9 0 1 1 5 5zM9 10h6m-6 4h3"/>',
  books: '<path d="M5 4v16m4-16v16m4-15 6 14"/>',
};
export const icon = (k) =>
  '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="' +
  (["mac", "win"].includes(k) ? 0 : 1.8) +
  '" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
  icons[k] +
  "</svg>";

// The two robots share a stage, with a separate ground shadow for each jump.
export const robotArt = (mint, blue) => `<svg class="art" viewBox="0 0 610 490" xmlns="http://www.w3.org/2000/svg" aria-hidden="true" focusable="false">
  <defs>
    <radialGradient id="ground">
      <stop stop-color="#056e6b" stop-opacity=".3"/>
      <stop offset=".52" stop-color="#168b84" stop-opacity=".13"/>
      <stop offset="1" stop-color="#50b097" stop-opacity="0"/>
    </radialGradient>
    <radialGradient id="groundBlue">
      <stop stop-color="#1a539d" stop-opacity=".26"/>
      <stop offset=".52" stop-color="#387dcc" stop-opacity=".12"/>
      <stop offset="1" stop-color="#5490e0" stop-opacity="0"/>
    </radialGradient>
    <radialGradient id="citrus" cx=".3" cy=".18" r=".88">
      <stop stop-color="#ffdc8d"/><stop offset=".37" stop-color="#ffab42"/>
      <stop offset=".79" stop-color="#ff8235"/><stop offset="1" stop-color="#f46726"/>
    </radialGradient>
    <radialGradient id="jade" cx=".3" cy=".2" r=".85">
      <stop stop-color="#eefff7"/><stop offset=".44" stop-color="#57eacd"/><stop offset="1" stop-color="#00a38f"/>
    </radialGradient>
    <radialGradient id="azure" cx=".3" cy=".2" r=".85">
      <stop stop-color="#eefaff"/><stop offset=".44" stop-color="#87d1ff"/><stop offset="1" stop-color="#2984ed"/>
    </radialGradient>
    <path id="glint" d="M0-20C2-6 5-3 17 0 5 3 2 6 0 20-2 6-5 3-17 0-5-3-2-6 0-20Z"/>
  </defs>
  <g fill="none" stroke="#84bdb8" stroke-width="1.45" stroke-dasharray="4 8" stroke-linecap="round" opacity=".68">
    <path d="M360 79C471 19 589 38 596 162S442 379 303 403 15 408 25 306Q28 266 68 228"/>
  </g>
  <g>
    <circle cx="29" cy="292" r="8" fill="url(#jade)"/>
    <circle cx="406" cy="58" r="8" fill="url(#azure)"/>
    <circle cx="557" cy="307" r="5" fill="url(#jade)"/>
    <circle cx="259" cy="410" r="5" fill="url(#azure)"/>
  </g>
  <g fill="url(#citrus)">
    <use href="#glint" transform="translate(43 97) scale(.88)"/>
    <use href="#glint" transform="translate(64 77) scale(.38)"/>
    <use href="#glint" transform="translate(559 130) scale(1.08)"/>
    <use href="#glint" transform="translate(579 105) scale(.46)"/>
  </g>
  <ellipse class="land" cx="167" cy="424" rx="130" ry="24" fill="url(#ground)"/>
  <ellipse class="land reply" cx="437" cy="449" rx="122" ry="22" fill="url(#groundBlue)"/>
  <image class="jumper" x="-34" y="17" width="410" height="410" href="${mint}"/>
  <image class="jumper reply" x="242" y="57" width="390" height="390" href="${blue}"/>
  <g class="voice" fill="url(#citrus)">
    <rect x="271" y="62" width="16" height="34" rx="8"/>
    <rect x="296" y="46" width="18" height="66" rx="9"/>
    <rect x="323" y="62" width="16" height="34" rx="8"/>
  </g>
</svg>`;
export const art = robotArt("/mint.webp", "/blue.webp");
