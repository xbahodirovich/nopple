import gsap from 'gsap';
import { ScrollTrigger } from 'gsap/ScrollTrigger';
import Lenis from 'lenis';
import { t } from '../i18n/index.ts';
import type { Landing3DHandle } from '../landing-3d.ts';
import { INTRO_CONFIG } from './config.ts';

gsap.registerPlugin(ScrollTrigger);

export interface HeroController {
  reveal(mode: 'full' | 'returning' | 'reduced'): void;
  setReducedMotion(reduced: boolean): void;
  destroy(): void;
}

/**
 * Hero & Ongoing Landing Motion Controller:
 * - Letter-by-letter headline reveal + staggered nav/CTA entrance
 * - Lenis smooth scroll synchronized with GSAP ScrollTrigger
 * - Mouse parallax + scroll-linked 3D camera orbit & feature card highlights
 * - Magnetic CTA buttons + custom gold-trail cursor (desktop pointer: fine only)
 */
export function createHeroController(options: {
  scene3d: Landing3DHandle | null;
}): HeroController {
  const heroTitle = document.querySelector<HTMLElement>('#hero-title');
  const navEl = document.querySelector<HTMLElement>('.site-header nav');
  const heroSub = document.querySelector<HTMLElement>('.opening-copy p');
  const heroActions = document.querySelector<HTMLElement>('.hero-actions');
  const heroNote = document.querySelector<HTMLElement>('.opening-note');

  let reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
  let lenis: Lenis | null = null;
  let lenisTicker: ((time: number) => void) | null = null;
  let langObserver: MutationObserver | null = null;
  let cursorCleanup: (() => void) | null = null;
  let magneticCleanups: Array<() => void> = [];
  let parallaxCleanup: (() => void) | null = null;
  const triggers: ScrollTrigger[] = [];

  // Preserve original English lines for live EN/RU/UZ re-splitting without fighting i18n
  const sourceLines = heroTitle
    ? Array.from(heroTitle.querySelectorAll<HTMLElement>('.hero-line')).map(el => el.textContent?.trim() ?? '')
    : [];

  const renderSplitTitle = (animateChars: boolean) => {
    if (!heroTitle) return;
    const lines = sourceLines.length > 0 ? sourceLines.map(line => t(line)) : [heroTitle.textContent ?? ''];
    heroTitle.setAttribute('aria-label', lines.join(' '));

    let wrap = heroTitle.querySelector<HTMLElement>('.hero-chars-wrap');
    if (!wrap) {
      wrap = document.createElement('span');
      wrap.className = 'hero-chars-wrap';
      wrap.dataset.noTranslate = '';
      wrap.setAttribute('aria-hidden', 'true');
      heroTitle.innerHTML = '';
      heroTitle.append(wrap);
    } else {
      wrap.innerHTML = '';
    }

    const charSpans: HTMLElement[] = [];
    lines.forEach((lineText, lineIndex) => {
      if (lineIndex > 0) wrap!.append(document.createElement('br'));
      const lineContainer = document.createElement('span');
      lineContainer.className = lineIndex === 1 ? 'hero-line hero-line-accent' : 'hero-line';

      // Group words so line-wrapping never breaks mid-word
      const words = lineText.split(/(\s+)/);
      for (const token of words) {
        if (/^\s+$/.test(token)) {
          lineContainer.append(document.createTextNode(token));
          continue;
        }
        const wordSpan = document.createElement('span');
        wordSpan.className = 'hero-word';
        for (const ch of Array.from(token)) {
          const chSpan = document.createElement('span');
          chSpan.className = 'hero-char';
          chSpan.textContent = ch;
          wordSpan.append(chSpan);
          charSpans.push(chSpan);
        }
        lineContainer.append(wordSpan);
      }
      wrap!.append(lineContainer);
    });

    if (animateChars && !reducedMotion && charSpans.length > 0) {
      gsap.fromTo(
        charSpans,
        { opacity: 0, y: 16 },
        {
          opacity: 1,
          y: 0,
          duration: 0.55,
          stagger: 0.016,
          ease: 'power3.out',
          clearProps: 'transform',
        },
      );
    }
  };

  // Watch <html lang="..."> so switching EN/RU/UZ re-splits localized text cleanly
  // Guard with currentLang so repeated i18n apply() passes setting the same lang don't loop
  if (heroTitle) {
    let currentLang = document.documentElement.lang;
    langObserver = new MutationObserver(() => {
      const nextLang = document.documentElement.lang;
      if (nextLang === currentLang) return;
      currentLang = nextLang;
      renderSplitTitle(false);
    });
    langObserver.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['lang'],
    });
  }

  const setupLenisAndScrollTriggers = () => {
    triggers.forEach(tr => tr.kill());
    triggers.length = 0;

    if (lenisTicker) {
      gsap.ticker.remove(lenisTicker);
      lenisTicker = null;
    }
    lenis?.destroy();
    lenis = null;

    if (reducedMotion) return;

    lenis = new Lenis({
      duration: 1.05,
      smoothWheel: true,
      wheelMultiplier: 0.95,
    });
    lenis.on('scroll', ScrollTrigger.update);
    lenisTicker = (time: number) => {
      lenis?.raf(time * 1000);
    };
    gsap.ticker.add(lenisTicker);
    gsap.ticker.lagSmoothing(0);

    // Scroll-linked camera orbit across the architectural showcase sections
    const mainEl = document.querySelector<HTMLElement>('main');
    if (mainEl && options.scene3d) {
      triggers.push(
        ScrollTrigger.create({
          trigger: mainEl,
          start: 'top top',
          end: 'bottom bottom',
          onUpdate: self => {
            options.scene3d?.setScrollProgress(self.progress);
          },
        }),
      );
    }

    // Feature cards fade + slide in with stagger + highlight zones on the 3D building
    const cards = Array.from(
      document.querySelectorAll<HTMLElement>(
        '.method-steps article, .workspace-pane, .perspective-board > a',
      ),
    );
    cards.forEach((card, idx) => {
      const highlightIdx = idx % 3;
      const enter = () => options.scene3d?.highlightFeature(highlightIdx);
      const leave = () => options.scene3d?.highlightFeature(null);
      card.addEventListener('pointerenter', enter);
      card.addEventListener('pointerleave', leave);
      card.addEventListener('focusin', enter);
      card.addEventListener('focusout', leave);
    });

    if (cards.length > 0) {
      const batched = ScrollTrigger.batch(cards, {
        start: 'top 90%',
        once: true,
        onEnter: batch => {
          gsap.fromTo(
            batch,
            { opacity: 0.2, y: 18 },
            {
              opacity: 1,
              y: 0,
              duration: 0.55,
              stagger: 0.08,
              ease: 'power3.out',
              clearProps: 'transform,opacity',
            },
          );
        },
      });
      triggers.push(...batched);
    }
  };

  const setupMouseParallax = () => {
    parallaxCleanup?.();
    parallaxCleanup = null;
    if (reducedMotion || !options.scene3d) return;

    const onMove = (e: PointerEvent) => {
      if (e.pointerType !== 'mouse') return;
      const nx = (e.clientX / Math.max(1, window.innerWidth)) * 2 - 1;
      const ny = (e.clientY / Math.max(1, window.innerHeight)) * 2 - 1;
      options.scene3d?.setPointerParallax(nx, ny);
    };
    window.addEventListener('pointermove', onMove, { passive: true });
    parallaxCleanup = () => window.removeEventListener('pointermove', onMove);
  };

  const setupMagneticButtons = () => {
    magneticCleanups.forEach(fn => fn());
    magneticCleanups = [];
    if (reducedMotion || !window.matchMedia('(pointer: fine)').matches) return;

    const buttons = document.querySelectorAll<HTMLElement>('.start-button, .nav-cta');
    buttons.forEach(btn => {
      const xTo = gsap.quickTo(btn, 'x', { duration: 0.32, ease: 'power3.out' });
      const yTo = gsap.quickTo(btn, 'y', { duration: 0.32, ease: 'power3.out' });

      const onMove = (e: PointerEvent) => {
        const rect = btn.getBoundingClientRect();
        const dx = ((e.clientX - (rect.left + rect.width / 2)) / Math.max(1, rect.width)) * 10;
        const dy = ((e.clientY - (rect.top + rect.height / 2)) / Math.max(1, rect.height)) * 8;
        xTo(Math.max(-8, Math.min(8, dx)));
        yTo(Math.max(-6, Math.min(6, dy)));
      };
      const onLeave = () => {
        xTo(0);
        yTo(0);
      };
      btn.addEventListener('pointermove', onMove);
      btn.addEventListener('pointerleave', onLeave);
      magneticCleanups.push(() => {
        btn.removeEventListener('pointermove', onMove);
        btn.removeEventListener('pointerleave', onLeave);
        gsap.set(btn, { clearProps: 'transform' });
      });
    });
  };

  const setupGoldCursorTrail = () => {
    cursorCleanup?.();
    cursorCleanup = null;
    if (reducedMotion || !window.matchMedia('(hover: hover) and (pointer: fine)').matches) return;

    const layer = document.createElement('div');
    layer.className = 'royal-cursor-layer';
    layer.setAttribute('aria-hidden', 'true');

    const dotCount = 6;
    const nodes: HTMLElement[] = [];
    const points = Array.from({ length: dotCount }, () => ({ x: -100, y: -100 }));
    let targetX = -100;
    let targetY = -100;
    let visible = false;
    let rafId = 0;

    for (let i = 0; i < dotCount; i++) {
      const dot = document.createElement('span');
      dot.className = i === 0 ? 'royal-cursor-core' : 'royal-cursor-trail';
      dot.style.opacity = '0';
      layer.append(dot);
      nodes.push(dot);
    }
    document.body.append(layer);

    const renderCursor = () => {
      rafId = 0;
      if (!visible) return;
      points[0].x += (targetX - points[0].x) * 0.45;
      points[0].y += (targetY - points[0].y) * 0.45;
      for (let i = 1; i < dotCount; i++) {
        points[i].x += (points[i - 1].x - points[i].x) * 0.36;
        points[i].y += (points[i - 1].y - points[i].y) * 0.36;
      }
      nodes.forEach((node, i) => {
        const scale = Math.max(0.28, 1 - i * 0.14);
        node.style.transform = `translate3d(${points[i].x}px, ${points[i].y}px, 0) scale(${scale})`;
        node.style.opacity = String(Math.max(0.14, 0.85 - i * 0.13));
      });
      if (Math.abs(targetX - points[dotCount - 1].x) > 0.25 || Math.abs(targetY - points[dotCount - 1].y) > 0.25) {
        rafId = requestAnimationFrame(renderCursor);
      }
    };

    const onMove = (e: PointerEvent) => {
      if (e.pointerType !== 'mouse') return;
      targetX = e.clientX;
      targetY = e.clientY;
      if (!visible) {
        visible = true;
        points.forEach(p => {
          p.x = targetX;
          p.y = targetY;
        });
      }
      if (!rafId) rafId = requestAnimationFrame(renderCursor);
    };

    const onLeave = () => {
      visible = false;
      nodes.forEach(n => {
        n.style.opacity = '0';
      });
    };

    window.addEventListener('pointermove', onMove, { passive: true });
    document.addEventListener('mouseleave', onLeave);

    cursorCleanup = () => {
      cancelAnimationFrame(rafId);
      window.removeEventListener('pointermove', onMove);
      document.removeEventListener('mouseleave', onLeave);
      layer.remove();
    };
  };

  return {
    reveal(mode) {
      if (mode === 'reduced' || reducedMotion) {
        renderSplitTitle(false);
        for (const el of [navEl, heroSub, heroActions, heroNote]) {
          if (el) {
            gsap.killTweensOf(el);
            el.style.opacity = '1';
            el.style.transform = 'none';
          }
        }
        return;
      }

      if (mode === 'returning') {
        renderSplitTitle(false);
        const fadeTargets = [heroTitle, heroSub, heroActions, heroNote].filter(Boolean) as HTMLElement[];
        gsap.fromTo(
          fadeTargets,
          { opacity: 0.25, y: 8 },
          {
            opacity: 1,
            y: 0,
            duration: INTRO_CONFIG.timing.returningDuration,
            stagger: 0.06,
            ease: 'power2.out',
            clearProps: 'transform,opacity',
          },
        );
      } else {
        renderSplitTitle(true);
        const followUps = [navEl, heroSub, heroActions, heroNote].filter(Boolean) as HTMLElement[];
        gsap.fromTo(
          followUps,
          { opacity: 0, y: 14 },
          {
            opacity: 1,
            y: 0,
            duration: 0.62,
            delay: 0.18,
            stagger: 0.08,
            ease: 'power3.out',
            clearProps: 'transform,opacity',
          },
        );
      }

      setupLenisAndScrollTriggers();
      setupMouseParallax();
      setupMagneticButtons();
      setupGoldCursorTrail();
    },

    setReducedMotion(reduced) {
      reducedMotion = reduced;
      if (reduced) {
        triggers.forEach(tr => tr.kill());
        triggers.length = 0;
        if (lenisTicker) {
          gsap.ticker.remove(lenisTicker);
          lenisTicker = null;
        }
        lenis?.destroy();
        lenis = null;
        parallaxCleanup?.();
        parallaxCleanup = null;
        magneticCleanups.forEach(fn => fn());
        magneticCleanups = [];
        cursorCleanup?.();
        cursorCleanup = null;
        for (const el of [heroTitle, navEl, heroSub, heroActions, heroNote]) {
          if (el) {
            gsap.killTweensOf(el);
            el.style.opacity = '1';
            el.style.transform = 'none';
          }
        }
        renderSplitTitle(false);
      } else {
        setupLenisAndScrollTriggers();
        setupMouseParallax();
        setupMagneticButtons();
        setupGoldCursorTrail();
      }
    },

    destroy() {
      langObserver?.disconnect();
      triggers.forEach(tr => tr.kill());
      if (lenisTicker) gsap.ticker.remove(lenisTicker);
      lenis?.destroy();
      parallaxCleanup?.();
      magneticCleanups.forEach(fn => fn());
      cursorCleanup?.();
    },
  };
}
