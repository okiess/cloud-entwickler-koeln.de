import { Sky } from './sky.js';
import { sceneAt, clamp } from './timeline.js';

const root = document.documentElement;
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');

/** Document range (in px) of the element that needs the solid fog behind it. */
function measureFog() {
  const element = document.querySelector('[data-fog]');
  if (!element) return null;
  const { top, bottom } = element.getBoundingClientRect();
  return { top: top + window.scrollY, bottom: bottom + window.scrollY };
}

/** Wraps every word in a span so it can brighten while it scrolls into view. */
function splitWords(element) {
  const words = [];
  const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
  const nodes = [];
  while (walker.nextNode()) nodes.push(walker.currentNode);
  for (const node of nodes) {
    const fragment = document.createDocumentFragment();
    for (const part of node.data.split(/(\s+)/)) {
      if (!part.trim()) {
        if (part) fragment.append(' ');
        continue;
      }
      const span = document.createElement('span');
      span.className = 'word';
      span.textContent = part;
      words.push(span);
      fragment.append(span);
    }
    node.replaceWith(fragment);
  }
  return words;
}

function setupWordReveal() {
  const words = [...document.querySelectorAll('[data-words]')].flatMap(splitWords);
  if (!words.length) return;
  const update = () => {
    if (reducedMotion.matches) {
      words.forEach((word) => word.style.removeProperty('opacity'));
      return;
    }
    const height = window.innerHeight;
    const boxes = words.map((word) => word.getBoundingClientRect());
    words.forEach((word, i) => {
      const line = boxes[i].top / height + (boxes[i].left / window.innerWidth) * 0.07;
      word.style.opacity = clamp((0.98 - line) / 0.16, 0.14, 1).toFixed(3);
    });
  };
  window.addEventListener('scroll', update, { passive: true });
  window.addEventListener('resize', update);
  reducedMotion.addEventListener('change', update);
  update();
}

/** Floating controls leave the reading area while scrolling down and return on the way up. */
function setupFloatingControls() {
  const finale = document.querySelector('.finale .cta');
  let last = window.scrollY;
  let finaleVisible = false;
  let goingDown = false;
  const update = () => {
    root.classList.toggle('is-reading', goingDown);
    root.classList.toggle('is-finale', finaleVisible);
  };
  if (finale) {
    new IntersectionObserver(([entry]) => {
      finaleVisible = entry.isIntersecting;
      update();
    }).observe(finale);
  }
  window.addEventListener('scroll', () => {
    const y = window.scrollY;
    if (Math.abs(y - last) < 6) return;
    goingDown = y > last && y > window.innerHeight * 0.2;
    last = y;
    update();
  }, { passive: true });
}

function createMotionToggle(sky) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'motion';
  button.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path class="i-pause" d="M8 6v12M16 6v12"/><path class="i-play" d="M9 6l9 6-9 6z"/></svg>';
  const apply = (paused) => {
    sky.setPaused(paused);
    button.classList.toggle('is-paused', paused);
    button.setAttribute('aria-label', paused ? 'Animation starten' : 'Animation pausieren');
  };
  button.addEventListener('click', () => apply(!sky.paused));
  reducedMotion.addEventListener('change', () => apply(reducedMotion.matches));
  apply(sky.paused);
  document.body.append(button);
}

function setupSky() {
  const canvas = document.querySelector('.sky');
  const hasNight = document.querySelector('[data-night]') !== null;
  let fog = measureFog();
  let pageHeight = root.scrollHeight;

  const sky = new Sky({
    canvas,
    title: document.querySelector('h1'),
    codeArea: document.querySelector('.hero'),
    paused: reducedMotion.matches,
    getScene: () => sceneAt({
      scrollY: window.scrollY, viewport: canvas.clientHeight, pageHeight, fog, hasNight,
    }),
  });

  // Mobile browsers resize while the address bar collapses; the canvas uses lvh and stays untouched then.
  let size = '';
  new ResizeObserver(() => {
    fog = measureFog();
    pageHeight = root.scrollHeight;
    const next = `${canvas.clientWidth}x${canvas.clientHeight}@${window.devicePixelRatio}`;
    if (size && next !== size) sky.resize();
    else sky.refreshTitle();
    size = next;
  }).observe(document.body);
  window.addEventListener('resize', () => {
    const next = `${canvas.clientWidth}x${canvas.clientHeight}@${window.devicePixelRatio}`;
    if (next === size) return;
    size = next;
    fog = measureFog();
    pageHeight = root.scrollHeight;
    sky.resize();
  });

  window.addEventListener('scroll', () => sky.invalidate(), { passive: true });
  window.addEventListener('pointermove', (event) => sky.point(event.clientX, event.clientY), { passive: true });
  window.addEventListener('pointerdown', (event) => sky.point(event.clientX, event.clientY), { passive: true });
  for (const type of ['pointerup', 'pointercancel']) {
    window.addEventListener(type, (event) => {
      if (event.pointerType !== 'mouse') sky.releasePointer();
    });
  }
  root.addEventListener('pointerleave', () => sky.releasePointer());
  canvas.addEventListener('webglcontextlost', () => {
    sky.stop();
    root.classList.remove('has-sky');
  });

  createMotionToggle(sky);
  root.classList.add('has-sky');
}

setupWordReveal();
setupFloatingControls();
document.fonts.load('780 100px "Sky Display"')
  .catch(() => undefined)
  .then(setupSky)
  .catch((error) => console.info('Sky disabled, using the static background.', error));
