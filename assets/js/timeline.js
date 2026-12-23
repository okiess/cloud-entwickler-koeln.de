/**
 * Pure mapping from scroll position to scene parameters.
 * No DOM or WebGL access in here, so it can be unit tested with `node --test`.
 */

export const clamp = (value, min = 0, max = 1) => Math.min(max, Math.max(min, value));

export const smoothstep = (edge0, edge1, value) => {
  const t = clamp((value - edge0) / (edge1 - edge0));
  return t * t * (3 - 2 * t);
};

const mix = (a, b, t) => a + (b - a) * t;

/** Share of the viewport the billowing fog edge may need to become fully opaque. */
export const FOG_EDGE = 0.55;

/** Cloud deck height relative to the camera for each stage of the page. */
const DECK = { hero: -0.95, inside: 0.6, night: -2.3, outro: -1.8 };

/**
 * @param {object} input
 * @param {number} input.scrollY  current scroll offset in px
 * @param {number} input.viewport viewport height in px
 * @param {number} input.pageHeight full document height in px
 * @param {{top: number, bottom: number} | null} input.fog document range that must sit on solid fog
 * @param {boolean} input.hasNight whether the page continues into the night scene after the fog
 */
export function sceneAt({ scrollY, viewport, pageHeight, fog, hasNight }) {
  if (!fog) {
    return { fogIn: 9, fogOut: 9, nightLine: 9, night: 0, deck: DECK.hero, aurora: 0, covered: false };
  }
  const toScreen = (y) => (y - scrollY) / viewport;

  const fogIn = toScreen(fog.top) - FOG_EDGE;
  const fogOut = hasNight ? toScreen(fog.bottom) : 9;
  const nightLine = hasNight ? toScreen((fog.top + fog.bottom) / 2) : 9;
  const night = hasNight ? smoothstep(0.44, 0.56, 1 - nightLine) : 0;

  // The deck starts to rise with the very first pixel of scroll and swallows the title.
  const enter = 1 - smoothstep(0, Math.max(0.05, fog.top / viewport - FOG_EDGE), fogIn);
  const leave = hasNight ? smoothstep(1, 0.1, fogOut) : 0;
  const maxScroll = Math.max(1, pageHeight - viewport);
  const outro = hasNight ? smoothstep(maxScroll - viewport, maxScroll, scrollY) : 0;

  const dayDeck = mix(DECK.hero, DECK.inside, enter);
  const nightDeck = mix(DECK.night, DECK.outro, outro);

  return {
    fogIn,
    fogOut,
    nightLine,
    night,
    deck: night > 0.5 ? nightDeck : dayDeck,
    aurora: leave * mix(1, 0.75, outro),
    // Nothing but fog is visible, so the expensive cloud pass can be skipped.
    covered: fogIn < -FOG_EDGE && fogOut > 1,
  };
}
