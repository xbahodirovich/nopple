import '@fontsource/cormorant-garamond/400.css';
import '@fontsource/cormorant-garamond/500.css';
import '@fontsource/cormorant-garamond/600.css';
import { initLanguage } from './i18n/index.ts';
import './claude-tokens.css';
import './landing.css';
import { mountLanding3D, type Landing3DMode } from './landing-3d.ts';
import { createHeroController } from './landing-intro/Hero.ts';

document.querySelector('#year')!.textContent = String(new Date().getFullYear());
initLanguage();

const motion = matchMedia('(prefers-reduced-motion: reduce)');
const targets = Array.from(
  document.querySelectorAll<HTMLElement>(
    '.method-heading,.method-steps article,.perspective-copy,.perspective-board,.closing-card',
  ),
);
const photograph = document.querySelector<HTMLElement>('.inspiration-frame img')!;
const visual = document.querySelector<HTMLElement>('.inspiration-visual')!;
const hero = document.querySelector<HTMLElement>('.opening-copy')!;
const headline = document.querySelector<HTMLElement>('.perspective-copy h2')!;
const orbit = document.querySelector<HTMLElement>('.hero-orbit')!;
const stageFrame = document.querySelector<HTMLElement>('.inspiration-frame')!;
const stageCanvas = document.querySelector<HTMLCanvasElement>('#landing-3d-canvas');

const scene3d =
  stageCanvas && stageFrame
    ? mountLanding3D(stageFrame, {
        canvas: stageCanvas,
        fallback: photograph,
        reducedMotion: motion.matches,
      })
    : null;

const heroController = createHeroController({ scene3d });
heroController.reveal(motion.matches ? 'reduced' : 'full');

document.querySelector('#replay-intro')?.addEventListener('click', () => {
  stageFrame.scrollIntoView({ behavior: motion.matches ? 'auto' : 'smooth', block: 'center' });
  scene3d?.replayBuild();
});

document.querySelectorAll<HTMLButtonElement>('[data-landing-mode]').forEach(btn => {
  btn.addEventListener('click', () => {
    const mode = btn.dataset.landingMode as Landing3DMode;
    scene3d?.setMode(mode);
    document
      .querySelectorAll<HTMLButtonElement>('[data-landing-mode]')
      .forEach(b => b.setAttribute('aria-pressed', String(b === btn)));
  });
});

let observer: IntersectionObserver | undefined;
let frame = 0;

function updatePhoto() {
  frame = 0;
  if (motion.matches) return;
  const rect = stageFrame.getBoundingClientRect();
  const progress = Math.max(-1, Math.min(1, (innerHeight / 2 - (rect.top + rect.height / 2)) / innerHeight));
  photograph.style.transform = `translateY(${progress * 28}px) scale(1.08)`;
  const entry = Math.max(0, Math.min(1, (innerHeight - rect.top) / (innerHeight * 0.8)));
  const mobile = innerWidth < 641;
  visual.style.transform = `translateY(${(1 - entry) * (mobile ? 14 : 28)}px) scale(${(mobile ? 0.98 : 0.96) + entry * (mobile ? 0.02 : 0.04)})`;
  orbit.style.transform = 'none';
  const travel = Math.min(48, Math.max(0, scrollY) * 0.08);
  hero.style.transform = `translateY(${-travel}px)`;
  const h = headline.getBoundingClientRect();
  const reveal = Math.max(0, Math.min(1, (innerHeight - h.top) / innerHeight));
  headline.style.transform = `translateY(${(1 - reveal) * (mobile ? 10 : 18)}px)`;
}

function onScroll() {
  if (!motion.matches && !frame) frame = requestAnimationFrame(updatePhoto);
}

function configure() {
  observer?.disconnect();
  scene3d?.setReducedMotion(motion.matches);
  heroController.setReducedMotion(motion.matches);
  for (const el of targets) {
    el.classList.remove('reveal-wait');
    el.getAnimations().forEach(a => a.cancel());
  }
  if (motion.matches) {
    cancelAnimationFrame(frame);
    frame = 0;
    for (const el of [photograph, visual, hero, headline, orbit]) el.style.transform = 'none';
    return;
  }
  observer = new IntersectionObserver(
    entries => {
      for (const entry of entries) {
        if (entry.isIntersecting) {
          const el = entry.target as HTMLElement;
          el.classList.remove('reveal-wait');
          el.animate(
            [
              { opacity: 0.3, transform: 'translateY(16px)' },
              { opacity: 1, transform: 'translateY(0)' },
            ],
            {
              duration: 500,
              delay: Math.max(0, targets.indexOf(el) % 3) * 50,
              easing: 'cubic-bezier(0.23, 1, 0.32, 1)',
            },
          );
          observer!.unobserve(el);
        }
      }
    },
    { threshold: 0.12 },
  );
  for (const el of targets) {
    if (el.getBoundingClientRect().top > innerHeight) {
      el.classList.add('reveal-wait');
      observer.observe(el);
    }
  }
  onScroll();
}

configure();
motion.addEventListener('change', configure);
window.addEventListener('scroll', onScroll, { passive: true });
window.addEventListener('resize', onScroll);
window.addEventListener(
  'pagehide',
  () => {
    observer?.disconnect();
    cancelAnimationFrame(frame);
    heroController.destroy();
    scene3d?.destroy();
    motion.removeEventListener('change', configure);
    window.removeEventListener('scroll', onScroll);
    window.removeEventListener('resize', onScroll);
  },
  { once: true },
);
