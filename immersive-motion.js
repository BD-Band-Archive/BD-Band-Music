/**
 * Immersive CD Player Motion Controller
 * Powered by Motion (motion.dev) with native Web Animations API fallback.
 * Features:
 *  1. CD Ejection & 3D Jewel Case Entrance / Exit
 *  2. Smooth Layout Morph (Side-by-Side <-> Centered FLIP)
 *  3. Spin Inertia on Play/Pause (PlaybackRate acceleration & coast-down)
 */
(function () {
  'use strict';

  const MOTION_CDN_URL = 'https://cdn.jsdelivr.net/npm/motion@12/+esm';
  let motionApi = null;

  // Preload Motion v12 ESM asynchronously; native WAAPI fallback works immediately until resolved.
  import(MOTION_CDN_URL)
    .then((mod) => {
      if (mod && typeof mod.animate === 'function') {
        motionApi = mod;
      }
    })
    .catch(() => {
      // Offline or blocked CDN: native WAAPI fallback remains active seamlessly.
    });

  const reducedMotionQuery =
    typeof window.matchMedia === 'function'
      ? window.matchMedia('(prefers-reduced-motion: reduce)')
      : null;

  function prefersReducedMotion() {
    return Boolean(reducedMotionQuery && reducedMotionQuery.matches);
  }

  let stageBatch = { cancelled: false, handles: [] };
  let morphBatch = { cancelled: false, handles: [] };
  let rateBatch = { cancelled: false, handle: null };

  function resetBatch(batch) {
    batch.cancelled = true;
    while (batch.handles.length > 0) {
      const h = batch.handles.pop();
      try {
        if (h && typeof h.stop === 'function') h.stop();
        else if (h && typeof h.cancel === 'function') h.cancel();
      } catch (_) {}
    }
    return { cancelled: false, handles: [] };
  }

  function stopRateTween() {
    rateBatch.cancelled = true;
    if (rateBatch.handle) {
      try {
        if (typeof rateBatch.handle.stop === 'function') rateBatch.handle.stop();
        else if (typeof rateBatch.handle.cancel === 'function') rateBatch.handle.cancel();
      } catch (_) {}
      rateBatch.handle = null;
    }
  }

  function whenFinished(ctrl, cb) {
    if (!ctrl) return;
    const promiseLike = ctrl.finished || ctrl;
    if (promiseLike && typeof promiseLike.then === 'function') {
      promiseLike.then(cb, () => {});
    }
  }

  // Native rAF easing fallback for scalar number tweening
  function tweenNumberFallback(from, to, durationMs, easingFn, onUpdate, onComplete) {
    let rafId = null;
    let cancelled = false;
    const start = performance.now();

    function step(now) {
      if (cancelled) return;
      const elapsed = now - start;
      const t = durationMs <= 0 ? 1 : Math.min(1, elapsed / durationMs);
      const val = from + (to - from) * easingFn(t);
      onUpdate(val);
      if (t < 1) {
        rafId = requestAnimationFrame(step);
      } else {
        onUpdate(to);
        if (onComplete) onComplete();
      }
    }

    rafId = requestAnimationFrame(step);
    return {
      stop() {
        cancelled = true;
        if (rafId !== null) cancelAnimationFrame(rafId);
      }
    };
  }

  // Native WAAPI fallback for element keyframe animations
  function animateElementFallback(el, keyframes, opts = {}) {
    if (!el || typeof el.animate !== 'function') {
      return { finished: Promise.resolve(), stop() {} };
    }
    const duration = Math.round((opts.duration || 0.45) * 1000);
    const delay = Math.round((opts.delay || 0) * 1000);
    const easing = opts.cssEasing || 'cubic-bezier(0.22, 1, 0.36, 1)';
    const anim = el.animate(keyframes, {
      duration,
      delay,
      easing,
      fill: 'both'
    });
    return {
      finished: anim.finished.catch(() => {}),
      stop() {
        try {
          anim.cancel();
        } catch (_) {}
      }
    };
  }

  // =========================================================================
  // 1. CD Ejection & 3D Jewel Case Entrance / Exit
  // =========================================================================
  function clearStageInlineStyles(jewelCaseBox, cdWrap, metaStage) {
    if (jewelCaseBox) {
      jewelCaseBox.style.opacity = '';
      jewelCaseBox.style.transform = '';
      const glass = jewelCaseBox.querySelector('.jewel-case-glass');
      if (glass) glass.style.opacity = '';
    }
    if (cdWrap) {
      cdWrap.style.opacity = '';
      cdWrap.style.transform = '';
    }
    if (metaStage) {
      metaStage
        .querySelectorAll('.immersive-info-group, .immersive-progress-group, .immersive-controls-row')
        .forEach((node) => {
          node.style.opacity = '';
          node.style.transform = '';
        });
    }
  }

  function animateImmersiveEnter(els = {}) {
    const { jewelCaseBox, cdWrap, metaStage } = els;
    stageBatch = resetBatch(stageBatch);
    const batch = stageBatch;
    clearStageInlineStyles(jewelCaseBox, cdWrap, metaStage);

    if (prefersReducedMotion()) {
      return;
    }

    const boxWidth = jewelCaseBox ? jewelCaseBox.offsetWidth || 240 : 240;
    const tuckX = -Math.round(boxWidth * 0.48);

    const metaChildren = metaStage
      ? Array.from(
          metaStage.querySelectorAll(
            '.immersive-info-group, .immersive-progress-group, .immersive-controls-row'
          )
        )
      : [];

    // Prime initial hidden states synchronously before first paint to prevent a 1-frame flash.
    if (jewelCaseBox) {
      jewelCaseBox.style.opacity = '0';
      jewelCaseBox.style.transform = 'rotateY(-22deg) rotateX(7deg) scale(0.88) translateY(22px)';
    }
    if (cdWrap) {
      cdWrap.style.opacity = '0';
      cdWrap.style.transform = `translateX(${tuckX}px) scale(0.88) rotate(-32deg)`;
    }
    metaChildren.forEach((node) => {
      node.style.opacity = '0';
      node.style.transform = 'translateY(14px)';
    });

    const glass = jewelCaseBox ? jewelCaseBox.querySelector('.jewel-case-glass') : null;

    if (motionApi) {
      const { animate, stagger } = motionApi;

      if (jewelCaseBox) {
        const ctrl = animate(
          jewelCaseBox,
          {
            opacity: [0, 1],
            rotateY: [-22, 0],
            rotateX: [7, 0],
            scale: [0.88, 1],
            y: [22, 0]
          },
          {
            type: 'spring',
            stiffness: 260,
            damping: 22,
            mass: 0.9
          }
        );
        batch.handles.push(ctrl);
        whenFinished(ctrl, () => {
          if (batch.cancelled) return;
          jewelCaseBox.style.opacity = '';
          jewelCaseBox.style.transform = '';
        });
      }

      if (glass) {
        const ctrl = animate(
          glass,
          { opacity: [0.3, 1] },
          { duration: 0.45, delay: 0.08 }
        );
        batch.handles.push(ctrl);
        whenFinished(ctrl, () => {
          if (batch.cancelled) return;
          glass.style.opacity = '';
        });
      }

      if (cdWrap) {
        const ctrl = animate(
          cdWrap,
          {
            x: [tuckX, 0],
            opacity: [0, 1],
            scale: [0.88, 1],
            rotate: [-32, 0]
          },
          {
            type: 'spring',
            stiffness: 205,
            damping: 19,
            mass: 0.9,
            delay: 0.14
          }
        );
        batch.handles.push(ctrl);
        whenFinished(ctrl, () => {
          if (batch.cancelled) return;
          cdWrap.style.opacity = '';
          cdWrap.style.transform = '';
        });
      }

      if (metaChildren.length > 0) {
        const ctrl = animate(
          metaChildren,
          { opacity: [0, 1], y: [14, 0] },
          {
            type: 'spring',
            stiffness: 300,
            damping: 26,
            delay: stagger(0.05, { startDelay: 0.08 })
          }
        );
        batch.handles.push(ctrl);
        whenFinished(ctrl, () => {
          if (batch.cancelled) return;
          metaChildren.forEach((node) => {
            node.style.opacity = '';
            node.style.transform = '';
          });
        });
      }
      return;
    }

    // Native WAAPI fallback
    if (jewelCaseBox) {
      const h = animateElementFallback(
        jewelCaseBox,
        [
          { opacity: 0, transform: 'rotateY(-22deg) rotateX(7deg) scale(0.88) translateY(22px)' },
          { opacity: 1, transform: 'rotateY(0deg) rotateX(0deg) scale(1) translateY(0px)' }
        ],
        { duration: 0.48, cssEasing: 'cubic-bezier(0.16, 1, 0.3, 1)' }
      );
      batch.handles.push(h);
      whenFinished(h, () => {
        if (batch.cancelled) return;
        h.stop();
        jewelCaseBox.style.opacity = '';
        jewelCaseBox.style.transform = '';
      });
    }

    if (cdWrap) {
      const h = animateElementFallback(
        cdWrap,
        [
          { opacity: 0, transform: `translateX(${tuckX}px) scale(0.88) rotate(-32deg)` },
          { opacity: 1, transform: 'translateX(0px) scale(1) rotate(0deg)' }
        ],
        { duration: 0.56, delay: 0.14, cssEasing: 'cubic-bezier(0.22, 1.15, 0.36, 1)' }
      );
      batch.handles.push(h);
      whenFinished(h, () => {
        if (batch.cancelled) return;
        h.stop();
        cdWrap.style.opacity = '';
        cdWrap.style.transform = '';
      });
    }

    metaChildren.forEach((node, idx) => {
      const h = animateElementFallback(
        node,
        [
          { opacity: 0, transform: 'translateY(14px)' },
          { opacity: 1, transform: 'translateY(0px)' }
        ],
        { duration: 0.4, delay: 0.08 + idx * 0.05, cssEasing: 'cubic-bezier(0.16, 1, 0.3, 1)' }
      );
      batch.handles.push(h);
      whenFinished(h, () => {
        if (batch.cancelled) return;
        h.stop();
        node.style.opacity = '';
        node.style.transform = '';
      });
    });
  }

  function animateImmersiveExit(els = {}) {
    const { jewelCaseBox, cdWrap, metaStage } = els;
    stageBatch = resetBatch(stageBatch);
    const batch = stageBatch;

    if (prefersReducedMotion()) {
      clearStageInlineStyles(jewelCaseBox, cdWrap, metaStage);
      return;
    }

    const boxWidth = jewelCaseBox ? jewelCaseBox.offsetWidth || 240 : 240;
    const tuckX = -Math.round(boxWidth * 0.28);

    if (motionApi) {
      const { animate } = motionApi;
      if (cdWrap) {
        batch.handles.push(
          animate(
            cdWrap,
            { x: tuckX, opacity: 0, scale: 0.92, rotate: -14 },
            { duration: 0.22, ease: [0.4, 0, 1, 1] }
          )
        );
      }
      if (jewelCaseBox) {
        batch.handles.push(
          animate(
            jewelCaseBox,
            { scale: 0.94, rotateY: -10, opacity: 0 },
            { duration: 0.24, ease: [0.4, 0, 1, 1] }
          )
        );
      }
      return;
    }

    if (cdWrap) {
      batch.handles.push(
        animateElementFallback(
          cdWrap,
          [
            { opacity: 1, transform: 'translateX(0px) scale(1) rotate(0deg)' },
            { opacity: 0, transform: `translateX(${tuckX}px) scale(0.92) rotate(-14deg)` }
          ],
          { duration: 0.22, cssEasing: 'ease-in' }
        )
      );
    }
    if (jewelCaseBox) {
      batch.handles.push(
        animateElementFallback(
          jewelCaseBox,
          [
            { opacity: 1, transform: 'scale(1) rotateY(0deg)' },
            { opacity: 0, transform: 'scale(0.94) rotateY(-10deg)' }
          ],
          { duration: 0.24, cssEasing: 'ease-in' }
        )
      );
    }
  }

  // =========================================================================
  // 2. Smooth Layout Morph (Side-by-Side <-> Centered FLIP)
  // =========================================================================
  function isVisibleRect(rect) {
    return Boolean(rect && rect.width > 0.5 && rect.height > 0.5);
  }

  function morphLayout(overlayEl, applyLayoutFn) {
    if (!overlayEl || typeof applyLayoutFn !== 'function') return;

    morphBatch = resetBatch(morphBatch);
    const batch = morphBatch;

    if (
      prefersReducedMotion() ||
      !overlayEl.classList.contains('active') ||
      overlayEl.style.display === 'none'
    ) {
      applyLayoutFn();
      return;
    }

    const discStage = overlayEl.querySelector('.immersive-disc-stage');
    const metaStage = overlayEl.querySelector('.immersive-meta-stage');
    const infoGroup = overlayEl.querySelector('.immersive-info-group');
    const progressGroup = overlayEl.querySelector('.immersive-progress-group');
    const controlsRow = overlayEl.querySelector('.immersive-controls-row');
    const infoItems = infoGroup
      ? Array.from(
          infoGroup.querySelectorAll(
            '.immersive-tag-row, .immersive-title-row, .immersive-song-artist, .immersive-album-row'
          )
        )
      : [];
    const layoutButtons = [
      document.getElementById('immersiveTitleShareBtn'),
      document.getElementById('immersiveSideVolume'),
      document.getElementById('immersiveSoundBtn'),
      document.getElementById('immersiveControlsShareBtn')
    ].filter(Boolean);

    // Clear residual morph transforms before measuring First rects.
    [discStage, metaStage, infoGroup, progressGroup, controlsRow, ...infoItems, ...layoutButtons]
      .filter(Boolean)
      .forEach((el) => {
        el.style.transform = '';
        el.style.opacity = '';
      });

    // FIRST
    const firstDisc = discStage ? discStage.getBoundingClientRect() : null;
    const firstMeta = metaStage ? metaStage.getBoundingClientRect() : null;
    const firstInfo = infoGroup ? infoGroup.getBoundingClientRect() : null;
    const firstProgress = progressGroup ? progressGroup.getBoundingClientRect() : null;
    const firstControls = controlsRow ? controlsRow.getBoundingClientRect() : null;
    const firstInfoItems = infoItems.map((el) => el.getBoundingClientRect());
    const firstButtonsVis = layoutButtons.map((el) => isVisibleRect(el.getBoundingClientRect()));

    // Apply DOM class change synchronously
    applyLayoutFn();

    // LAST
    const lastDisc = discStage ? discStage.getBoundingClientRect() : null;
    const lastMeta = metaStage ? metaStage.getBoundingClientRect() : null;
    const lastInfo = infoGroup ? infoGroup.getBoundingClientRect() : null;
    const lastProgress = progressGroup ? progressGroup.getBoundingClientRect() : null;
    const lastControls = controlsRow ? controlsRow.getBoundingClientRect() : null;
    const lastInfoItems = infoItems.map((el) => el.getBoundingClientRect());
    const lastButtonsVis = layoutButtons.map((el) => isVisibleRect(el.getBoundingClientRect()));

    const springOpts = {
      type: 'spring',
      stiffness: 320,
      damping: 29,
      mass: 0.85
    };

    function runFlipTranslation(el, dx, dy, delay = 0) {
      if (!el || (Math.abs(dx) < 0.75 && Math.abs(dy) < 0.75)) return;

      if (motionApi) {
        const ctrl = motionApi.animate(
          el,
          { x: [dx, 0], y: [dy, 0] },
          { ...springOpts, delay }
        );
        batch.handles.push(ctrl);
        whenFinished(ctrl, () => {
          if (batch.cancelled) return;
          el.style.transform = '';
        });
      } else {
        const h = animateElementFallback(
          el,
          [
            { transform: `translate(${dx}px, ${dy}px)` },
            { transform: 'translate(0px, 0px)' }
          ],
          { duration: 0.42, delay, cssEasing: 'cubic-bezier(0.22, 1, 0.36, 1)' }
        );
        batch.handles.push(h);
        whenFinished(h, () => {
          if (batch.cancelled) return;
          h.stop();
          el.style.transform = '';
        });
      }
    }

    // Disc stage glides smoothly (x/y only so the spinning disc inside keeps spinning uninterrupted)
    if (isVisibleRect(firstDisc) && isVisibleRect(lastDisc)) {
      runFlipTranslation(
        discStage,
        firstDisc.left - lastDisc.left,
        firstDisc.top - lastDisc.top
      );
    }

    // Meta stage + compensated child deltas (prevents double-adding parent translation)
    let metaDx = 0;
    let metaDy = 0;
    if (isVisibleRect(firstMeta) && isVisibleRect(lastMeta)) {
      metaDx = firstMeta.left - lastMeta.left;
      metaDy = firstMeta.top - lastMeta.top;
      runFlipTranslation(metaStage, metaDx, metaDy);
    }

    let infoLocalDx = 0;
    let infoLocalDy = 0;
    if (isVisibleRect(firstInfo) && isVisibleRect(lastInfo)) {
      infoLocalDx = firstInfo.left - lastInfo.left - metaDx;
      infoLocalDy = firstInfo.top - lastInfo.top - metaDy;
      runFlipTranslation(infoGroup, infoLocalDx, infoLocalDy);
    }

    // Individual lines inside infoGroup (center-aligned <-> left-aligned without stretching text)
    infoItems.forEach((el, i) => {
      const f = firstInfoItems[i];
      const l = lastInfoItems[i];
      if (!isVisibleRect(f) || !isVisibleRect(l)) return;
      const dx = f.left - l.left - (metaDx + infoLocalDx);
      const dy = f.top - l.top - (metaDy + infoLocalDy);
      runFlipTranslation(el, dx, dy, i * 0.015);
    });

    if (isVisibleRect(firstProgress) && isVisibleRect(lastProgress)) {
      runFlipTranslation(
        progressGroup,
        firstProgress.left - lastProgress.left - metaDx,
        firstProgress.top - lastProgress.top - metaDy,
        0.02
      );
    }

    if (isVisibleRect(firstControls) && isVisibleRect(lastControls)) {
      runFlipTranslation(
        controlsRow,
        firstControls.left - lastControls.left - metaDx,
        firstControls.top - lastControls.top - metaDy,
        0.03
      );
    }

    // Gentle pop-in for newly revealed layout-specific controls
    layoutButtons.forEach((btn, i) => {
      if (!firstButtonsVis[i] && lastButtonsVis[i]) {
        if (motionApi) {
          const ctrl = motionApi.animate(
            btn,
            { opacity: [0, 1], scale: [0.82, 1] },
            { type: 'spring', stiffness: 360, damping: 24, delay: 0.08 }
          );
          batch.handles.push(ctrl);
          whenFinished(ctrl, () => {
            if (batch.cancelled) return;
            btn.style.opacity = '';
            btn.style.transform = '';
          });
        } else {
          const h = animateElementFallback(
            btn,
            [
              { opacity: 0, transform: 'scale(0.82)' },
              { opacity: 1, transform: 'scale(1)' }
            ],
            { duration: 0.25, delay: 0.08 }
          );
          batch.handles.push(h);
          whenFinished(h, () => {
            if (batch.cancelled) return;
            h.stop();
            btn.style.opacity = '';
            btn.style.transform = '';
          });
        }
      }
    });
  }

  // =========================================================================
  // 3. Spin Inertia on Play / Pause (#immersiveCdDisc)
  // =========================================================================
  const spinState = {
    el: null,
    anim: null,
    rate: 0,
    targetSpin: null
  };

  function ensureSpinAnimation(cdDiscEl) {
    if (!cdDiscEl || typeof cdDiscEl.animate !== 'function') return null;

    if (spinState.el !== cdDiscEl || !spinState.anim) {
      if (spinState.anim) {
        try {
          spinState.anim.cancel();
        } catch (_) {}
      }
      cdDiscEl.classList.add('motion-spin-managed');
      const anim = cdDiscEl.animate(
        [{ transform: 'rotate(0deg)' }, { transform: 'rotate(360deg)' }],
        {
          duration: 7500,
          iterations: Infinity,
          easing: 'linear'
        }
      );
      anim.playbackRate = 0;
      anim.pause();
      spinState.el = cdDiscEl;
      spinState.anim = anim;
      spinState.rate = 0;
    }
    return spinState.anim;
  }

  function easeInOutSine(t) {
    return 0.5 * (1 - Math.cos(Math.PI * t));
  }

  function easeCoastDown(t) {
    // Smooth S-shaped deceleration: gentle release from 1x, long silky glide to 0
    const s = easeInOutSine(t);
    return 0.65 * s + 0.35 * (1 - Math.pow(1 - t, 2.2));
  }

  function syncCdSpin(cdDiscEl, shouldSpin, options = {}) {
    if (!cdDiscEl) return;

    const anim = ensureSpinAnimation(cdDiscEl);
    if (!anim) {
      cdDiscEl.classList.toggle('paused', !shouldSpin);
      return;
    }

    cdDiscEl.classList.toggle('paused', !shouldSpin);

    if (prefersReducedMotion() || options.immediate) {
      stopRateTween();
      spinState.targetSpin = shouldSpin;
      const target = shouldSpin && !prefersReducedMotion() ? 1 : 0;
      spinState.rate = target;
      anim.playbackRate = target;
      if (target > 0) {
        if (anim.playState !== 'running') anim.play();
      } else {
        anim.pause();
      }
      return;
    }

    const forceRamp = Boolean(options.forceRamp);
    if (!forceRamp && spinState.targetSpin === shouldSpin) {
      return;
    }
    spinState.targetSpin = shouldSpin;
    stopRateTween();
    rateBatch = { cancelled: false, handle: null };
    const currentBatch = rateBatch;

    const startRate =
      typeof options.fromRate === 'number'
        ? Math.max(0, Math.min(1, options.fromRate))
        : spinState.rate;
    const targetRate = shouldSpin ? 1 : 0;

    if (shouldSpin && anim.playState !== 'running') {
      anim.playbackRate = startRate;
      anim.play();
    }

    const delta = Math.abs(targetRate - startRate);
    if (delta < 0.005) {
      spinState.rate = targetRate;
      anim.playbackRate = targetRate;
      if (!shouldSpin) anim.pause();
      return;
    }

    // ~2.0s smooth torque spin-up on play, ~2.8s silky inertia coast-down on pause
    const baseDurationSec = shouldSpin ? 2.0 : 2.8;
    const durationSec = Math.max(0.45, baseDurationSec * delta);
    const easeBezier = shouldSpin ? [0.37, 0, 0.35, 1] : [0.32, 0.04, 0.22, 1];

    const onUpdate = (rate) => {
      if (currentBatch.cancelled) return;
      const clamped = Math.max(0, Math.min(1, rate));
      spinState.rate = clamped;
      anim.playbackRate = clamped;
    };

    const onDone = () => {
      if (currentBatch.cancelled) return;
      currentBatch.handle = null;
      spinState.rate = targetRate;
      anim.playbackRate = targetRate;
      if (!shouldSpin && spinState.targetSpin === false) {
        anim.pause();
      }
    };

    if (motionApi) {
      const ctrl = motionApi.animate(startRate, targetRate, {
        duration: durationSec,
        ease: easeBezier,
        onUpdate
      });
      currentBatch.handle = ctrl;
      whenFinished(ctrl, onDone);
    } else {
      currentBatch.handle = tweenNumberFallback(
        startRate,
        targetRate,
        durationSec * 1000,
        shouldSpin ? easeInOutSine : easeCoastDown,
        onUpdate,
        onDone
      );
    }
  }

  // =========================================================================
  // 4. Landing Page: Staggered Hero, Scroll-Triggered Pillars & Curtain
  // =========================================================================
  let landingHeroBatch = { cancelled: false, handles: [] };
  let landingScrollBatch = { cancelled: false, handles: [] };
  let landingCurtainBatch = { cancelled: false, handles: [] };
  let pillarObserver = null;

  function disconnectPillarObserver() {
    if (pillarObserver) {
      try {
        pillarObserver.disconnect();
      } catch (_) {}
      pillarObserver = null;
    }
  }

  function clearLandingInlineStyles(landingOverlay) {
    if (!landingOverlay) return;
    landingOverlay
      .querySelectorAll(
        '.landing-header, .landing-pill-badge, .landing-headline, .landing-manifesto-card, .manifesto-quote-icon, .landing-quote, .landing-gratitude, .landing-curator, .landing-spec-card, .spec-icon-wrap, .landing-advisory-card, .landing-actions'
      )
      .forEach((node) => {
        node.style.opacity = '';
        node.style.transform = '';
      });
  }

  function animateHeroEntrance(landingOverlay) {
    if (!landingOverlay) return;

    landingHeroBatch = resetBatch(landingHeroBatch);
    const batch = landingHeroBatch;

    const header = landingOverlay.querySelector('.landing-header');
    const heroNodes = [
      '.landing-pill-badge',
      '.landing-headline',
      '.landing-manifesto-card'
    ]
      .map((sel) => landingOverlay.querySelector(sel))
      .filter(Boolean);
    const manifestoInner = [
      '.manifesto-quote-icon',
      '.landing-quote',
      '.landing-gratitude',
      '.landing-curator'
    ]
      .map((sel) => landingOverlay.querySelector(sel))
      .filter(Boolean);

    [header, ...heroNodes, ...manifestoInner].filter(Boolean).forEach((el) => {
      el.style.opacity = '';
      el.style.transform = '';
    });

    if (prefersReducedMotion() || landingOverlay.classList.contains('dismissed')) {
      return;
    }

    // Prime initial states synchronously before paint
    if (header) {
      header.style.opacity = '0';
      header.style.transform = 'translateY(-12px)';
    }
    heroNodes.forEach((el) => {
      el.style.opacity = '0';
      el.style.transform = 'translateY(22px) scale(0.985)';
    });
    manifestoInner.forEach((el) => {
      el.style.opacity = '0';
      el.style.transform = 'translateY(12px)';
    });

    if (motionApi) {
      const { animate, stagger } = motionApi;

      if (header) {
        const ctrl = animate(
          header,
          { opacity: [0, 1], y: [-12, 0] },
          { type: 'spring', stiffness: 280, damping: 26 }
        );
        batch.handles.push(ctrl);
        whenFinished(ctrl, () => {
          if (batch.cancelled) return;
          header.style.opacity = '';
          header.style.transform = '';
        });
      }

      if (heroNodes.length > 0) {
        const ctrl = animate(
          heroNodes,
          { opacity: [0, 1], y: [22, 0], scale: [0.985, 1] },
          {
            type: 'spring',
            stiffness: 250,
            damping: 24,
            mass: 0.9,
            delay: stagger(0.085, { startDelay: 0.05 })
          }
        );
        batch.handles.push(ctrl);
        whenFinished(ctrl, () => {
          if (batch.cancelled) return;
          heroNodes.forEach((el) => {
            el.style.opacity = '';
            el.style.transform = '';
          });
        });
      }

      if (manifestoInner.length > 0) {
        const ctrl = animate(
          manifestoInner,
          { opacity: [0, 1], y: [12, 0] },
          {
            type: 'spring',
            stiffness: 280,
            damping: 26,
            delay: stagger(0.055, { startDelay: 0.22 })
          }
        );
        batch.handles.push(ctrl);
        whenFinished(ctrl, () => {
          if (batch.cancelled) return;
          manifestoInner.forEach((el) => {
            el.style.opacity = '';
            el.style.transform = '';
          });
        });
      }
      return;
    }

    // Native WAAPI fallback
    if (header) {
      const h = animateElementFallback(
        header,
        [
          { opacity: 0, transform: 'translateY(-12px)' },
          { opacity: 1, transform: 'translateY(0px)' }
        ],
        { duration: 0.4, cssEasing: 'cubic-bezier(0.16, 1, 0.3, 1)' }
      );
      batch.handles.push(h);
      whenFinished(h, () => {
        if (batch.cancelled) return;
        h.stop();
        header.style.opacity = '';
        header.style.transform = '';
      });
    }

    heroNodes.forEach((el, idx) => {
      const h = animateElementFallback(
        el,
        [
          { opacity: 0, transform: 'translateY(22px) scale(0.985)' },
          { opacity: 1, transform: 'translateY(0px) scale(1)' }
        ],
        { duration: 0.5, delay: 0.05 + idx * 0.085, cssEasing: 'cubic-bezier(0.16, 1, 0.3, 1)' }
      );
      batch.handles.push(h);
      whenFinished(h, () => {
        if (batch.cancelled) return;
        h.stop();
        el.style.opacity = '';
        el.style.transform = '';
      });
    });

    manifestoInner.forEach((el, idx) => {
      const h = animateElementFallback(
        el,
        [
          { opacity: 0, transform: 'translateY(12px)' },
          { opacity: 1, transform: 'translateY(0px)' }
        ],
        { duration: 0.42, delay: 0.22 + idx * 0.055, cssEasing: 'cubic-bezier(0.16, 1, 0.3, 1)' }
      );
      batch.handles.push(h);
      whenFinished(h, () => {
        if (batch.cancelled) return;
        h.stop();
        el.style.opacity = '';
        el.style.transform = '';
      });
    });
  }

  function observeSpecPillars(landingOverlay) {
    if (!landingOverlay) return;

    disconnectPillarObserver();
    landingScrollBatch = resetBatch(landingScrollBatch);
    const batch = landingScrollBatch;

    const specCards = Array.from(landingOverlay.querySelectorAll('.landing-spec-card'));
    const advisoryCard = landingOverlay.querySelector('.landing-advisory-card');
    const actionsEl = landingOverlay.querySelector('.landing-actions');
    const scrollTargets = [...specCards, advisoryCard, actionsEl].filter(Boolean);

    scrollTargets.forEach((el) => {
      el.style.opacity = '';
      el.style.transform = '';
      const icon = el.querySelector('.spec-icon-wrap');
      if (icon) icon.style.transform = '';
    });

    if (
      prefersReducedMotion() ||
      typeof IntersectionObserver !== 'function' ||
      landingOverlay.classList.contains('dismissed')
    ) {
      return;
    }

    // Prime scroll-reveal targets before observation so they emerge smoothly
    specCards.forEach((card) => {
      card.style.opacity = '0';
      card.style.transform = 'translateY(26px) scale(0.96)';
      const icon = card.querySelector('.spec-icon-wrap');
      if (icon) icon.style.transform = 'scale(0.76) rotate(-10deg)';
    });
    if (advisoryCard) {
      advisoryCard.style.opacity = '0';
      advisoryCard.style.transform = 'translateY(22px)';
    }
    if (actionsEl) {
      actionsEl.style.opacity = '0';
      actionsEl.style.transform = 'translateY(18px)';
    }

    const mountedAt = performance.now();
    const revealed = new WeakSet();

    function revealElement(el, delaySec) {
      if (!el || revealed.has(el)) return;
      revealed.add(el);

      const isSpecCard = el.classList.contains('landing-spec-card');
      const icon = isSpecCard ? el.querySelector('.spec-icon-wrap') : null;

      if (motionApi) {
        const { animate } = motionApi;
        const ctrl = animate(
          el,
          isSpecCard
            ? { opacity: [0, 1], y: [26, 0], scale: [0.96, 1] }
            : { opacity: [0, 1], y: [20, 0] },
          {
            type: 'spring',
            stiffness: 255,
            damping: 23,
            mass: 0.9,
            delay: delaySec
          }
        );
        batch.handles.push(ctrl);
        whenFinished(ctrl, () => {
          if (batch.cancelled) return;
          el.style.opacity = '';
          el.style.transform = '';
        });

        if (icon) {
          const iconCtrl = animate(
            icon,
            { scale: [0.76, 1], rotate: [-10, 0] },
            {
              type: 'spring',
              stiffness: 320,
              damping: 20,
              delay: delaySec + 0.08
            }
          );
          batch.handles.push(iconCtrl);
          whenFinished(iconCtrl, () => {
            if (batch.cancelled) return;
            icon.style.transform = '';
          });
        }
      } else {
        const h = animateElementFallback(
          el,
          isSpecCard
            ? [
                { opacity: 0, transform: 'translateY(26px) scale(0.96)' },
                { opacity: 1, transform: 'translateY(0px) scale(1)' }
              ]
            : [
                { opacity: 0, transform: 'translateY(20px)' },
                { opacity: 1, transform: 'translateY(0px)' }
              ],
          { duration: 0.48, delay: delaySec, cssEasing: 'cubic-bezier(0.16, 1, 0.3, 1)' }
        );
        batch.handles.push(h);
        whenFinished(h, () => {
          if (batch.cancelled) return;
          h.stop();
          el.style.opacity = '';
          el.style.transform = '';
        });

        if (icon) {
          const iconH = animateElementFallback(
            icon,
            [
              { transform: 'scale(0.76) rotate(-10deg)' },
              { transform: 'scale(1) rotate(0deg)' }
            ],
            { duration: 0.42, delay: delaySec + 0.08, cssEasing: 'cubic-bezier(0.22, 1.15, 0.36, 1)' }
          );
          batch.handles.push(iconH);
          whenFinished(iconH, () => {
            if (batch.cancelled) return;
            iconH.stop();
            icon.style.transform = '';
          });
        }
      }
    }

    pillarObserver = new IntersectionObserver(
      (entries) => {
        const isInitialPaint = performance.now() - mountedAt < 250;
        const intersectingSpecs = [];

        entries.forEach((entry) => {
          if (!entry.isIntersecting) return;
          const el = entry.target;
          if (pillarObserver) pillarObserver.unobserve(el);

          if (el.classList.contains('landing-spec-card')) {
            intersectingSpecs.push(el);
          } else if (el === advisoryCard) {
            revealElement(el, isInitialPaint ? 0.45 : 0.04);
          } else if (el === actionsEl) {
            revealElement(el, isInitialPaint ? 0.52 : 0.08);
          }
        });

        if (intersectingSpecs.length > 0) {
          // Sort by DOM index so multi-column cards cascade left-to-right
          intersectingSpecs.sort((a, b) => specCards.indexOf(a) - specCards.indexOf(b));
          const baseDelay = isInitialPaint ? 0.28 : 0.03;
          intersectingSpecs.forEach((card, orderIdx) => {
            revealElement(card, baseDelay + orderIdx * 0.09);
          });
        }
      },
      {
        root: landingOverlay,
        threshold: 0.12,
        rootMargin: '0px 0px -20px 0px'
      }
    );

    scrollTargets.forEach((el) => pillarObserver.observe(el));
  }

  function dismissWithCurtain(landingOverlay, appEl, onComplete) {
    if (!landingOverlay) {
      if (onComplete) onComplete();
      return;
    }

    disconnectPillarObserver();
    landingHeroBatch = resetBatch(landingHeroBatch);
    landingScrollBatch = resetBatch(landingScrollBatch);
    landingCurtainBatch = resetBatch(landingCurtainBatch);
    const batch = landingCurtainBatch;

    landingOverlay.style.pointerEvents = 'none';

    if (prefersReducedMotion()) {
      landingOverlay.classList.remove('curtain-animating');
      landingOverlay.classList.add('dismissed');
      landingOverlay.style.pointerEvents = '';
      clearLandingInlineStyles(landingOverlay);
      if (onComplete) onComplete();
      return;
    }

    landingOverlay.classList.add('curtain-animating');

    const finishDismiss = () => {
      if (batch.cancelled) return;
      landingOverlay.classList.add('dismissed');
      landingOverlay.classList.remove('curtain-animating');
      landingOverlay.style.clipPath = '';
      landingOverlay.style.transform = '';
      landingOverlay.style.opacity = '';
      landingOverlay.style.pointerEvents = '';
      clearLandingInlineStyles(landingOverlay);
      if (appEl) {
        appEl.style.transform = '';
        appEl.style.opacity = '';
      }
      if (onComplete) onComplete();
    };

    if (motionApi) {
      const { animate } = motionApi;
      const curtainCtrl = animate(
        landingOverlay,
        {
          clipPath: ['inset(0% 0% 0% 0%)', 'inset(0% 0% 100% 0%)'],
          y: [0, -28],
          opacity: [1, 0.2]
        },
        { duration: 0.52, ease: [0.22, 1, 0.36, 1] }
      );
      batch.handles.push(curtainCtrl);
      whenFinished(curtainCtrl, finishDismiss);

      if (appEl) {
        const appCtrl = animate(
          appEl,
          { scale: [1.025, 1], y: [18, 0], opacity: [0.55, 1] },
          { duration: 0.58, ease: [0.16, 1, 0.3, 1] }
        );
        batch.handles.push(appCtrl);
      }
      return;
    }

    // Native WAAPI fallback
    const curtainH = animateElementFallback(
      landingOverlay,
      [
        { clipPath: 'inset(0% 0% 0% 0%)', transform: 'translateY(0px)', opacity: 1 },
        { clipPath: 'inset(0% 0% 100% 0%)', transform: 'translateY(-28px)', opacity: 0.2 }
      ],
      { duration: 0.52, cssEasing: 'cubic-bezier(0.22, 1, 0.36, 1)' }
    );
    batch.handles.push(curtainH);
    whenFinished(curtainH, () => {
      if (batch.cancelled) return;
      curtainH.stop();
      finishDismiss();
    });

    if (appEl) {
      const appH = animateElementFallback(
        appEl,
        [
          { transform: 'scale(1.025) translateY(18px)', opacity: 0.55 },
          { transform: 'scale(1) translateY(0px)', opacity: 1 }
        ],
        { duration: 0.58, cssEasing: 'cubic-bezier(0.16, 1, 0.3, 1)' }
      );
      batch.handles.push(appH);
      whenFinished(appH, () => {
        if (batch.cancelled) return;
        appH.stop();
        appEl.style.transform = '';
        appEl.style.opacity = '';
      });
    }
  }

  function showWithCurtain(landingOverlay) {
    if (!landingOverlay) return;

    landingCurtainBatch = resetBatch(landingCurtainBatch);
    const batch = landingCurtainBatch;

    landingOverlay.classList.add('curtain-animating');
    landingOverlay.classList.remove('dismissed');
    landingOverlay.scrollTop = 0;
    landingOverlay.style.pointerEvents = '';
    landingOverlay.style.clipPath = '';
    landingOverlay.style.transform = '';
    landingOverlay.style.opacity = '';

    if (prefersReducedMotion()) {
      landingOverlay.classList.remove('curtain-animating');
      clearLandingInlineStyles(landingOverlay);
      return;
    }

    const finishShow = () => {
      if (batch.cancelled) return;
      landingOverlay.classList.remove('curtain-animating');
      landingOverlay.style.clipPath = '';
      landingOverlay.style.transform = '';
      landingOverlay.style.opacity = '';
    };

    if (motionApi) {
      const ctrl = motionApi.animate(
        landingOverlay,
        {
          clipPath: ['inset(0% 0% 100% 0%)', 'inset(0% 0% 0% 0%)'],
          y: [-20, 0],
          opacity: [0.25, 1]
        },
        { duration: 0.44, ease: [0.16, 1, 0.3, 1] }
      );
      batch.handles.push(ctrl);
      whenFinished(ctrl, finishShow);
    } else {
      const h = animateElementFallback(
        landingOverlay,
        [
          { clipPath: 'inset(0% 0% 100% 0%)', transform: 'translateY(-20px)', opacity: 0.25 },
          { clipPath: 'inset(0% 0% 0% 0%)', transform: 'translateY(0px)', opacity: 1 }
        ],
        { duration: 0.44, cssEasing: 'cubic-bezier(0.16, 1, 0.3, 1)' }
      );
      batch.handles.push(h);
      whenFinished(h, () => {
        if (batch.cancelled) return;
        h.stop();
        finishShow();
      });
    }

    animateHeroEntrance(landingOverlay);
    observeSpecPillars(landingOverlay);
  }

  // =========================================================================
  // 5. Catalog Navigation: Spring Tab/Filter Pill, Grid Wave & Gallery Reveal
  // =========================================================================
  const indicatorStateMap = new WeakMap();
  let gridWaveBatch = { cancelled: false, handles: [] };
  let gridScrollObserver = null;
  let galleryBatch = { cancelled: false, handles: [] };
  let galleryObserver = null;
  let lightboxBatch = { cancelled: false, handles: [] };

  function ensurePillIndicator(containerEl) {
    let indicator = containerEl.querySelector(':scope > .spring-pill-indicator');
    if (!indicator) {
      indicator = document.createElement('span');
      indicator.className = 'spring-pill-indicator';
      indicator.setAttribute('aria-hidden', 'true');
      containerEl.prepend(indicator);
    }
    containerEl.classList.add('has-spring-indicator');
    return indicator;
  }

  function syncPillIndicator(containerEl, activeSelector = '.active', options = {}) {
    if (!containerEl) return;
    const indicator = ensurePillIndicator(containerEl);
    const activeEl = containerEl.querySelector(activeSelector);

    if (!activeEl || activeEl.offsetWidth === 0) {
      indicator.style.opacity = '0';
      return;
    }

    const next = {
      x: activeEl.offsetLeft,
      y: activeEl.offsetTop,
      w: activeEl.offsetWidth,
      h: activeEl.offsetHeight
    };

    let state = indicatorStateMap.get(containerEl);
    if (!state) {
      state = { prev: null, ctrl: null, batch: { cancelled: false, handles: [] } };
      indicatorStateMap.set(containerEl, state);
    }

    state.batch = resetBatch(state.batch);
    const batch = state.batch;
    const prev = state.prev;

    const applyDirect = () => {
      indicator.style.opacity = '1';
      indicator.style.width = `${next.w}px`;
      indicator.style.height = `${next.h}px`;
      indicator.style.transform = `translate3d(${next.x}px, ${next.y}px, 0)`;
    };

    if (
      options.immediate ||
      !prev ||
      prefersReducedMotion() ||
      (Math.abs(prev.x - next.x) < 0.5 &&
        Math.abs(prev.y - next.y) < 0.5 &&
        Math.abs(prev.w - next.w) < 0.5)
    ) {
      applyDirect();
      state.prev = next;
      return;
    }

    indicator.style.opacity = '1';

    if (motionApi) {
      const ctrl = motionApi.animate(
        indicator,
        {
          x: [prev.x, next.x],
          y: [prev.y, next.y],
          width: [prev.w, next.w],
          height: [prev.h, next.h]
        },
        {
          type: 'spring',
          stiffness: 420,
          damping: 32,
          mass: 0.85
        }
      );
      batch.handles.push(ctrl);
      whenFinished(ctrl, () => {
        if (batch.cancelled) return;
        applyDirect();
      });
    } else {
      const h = animateElementFallback(
        indicator,
        [
          {
            transform: `translate3d(${prev.x}px, ${prev.y}px, 0)`,
            width: `${prev.w}px`,
            height: `${prev.h}px`
          },
          {
            transform: `translate3d(${next.x}px, ${next.y}px, 0)`,
            width: `${next.w}px`,
            height: `${next.h}px`
          }
        ],
        { duration: 0.3, cssEasing: 'cubic-bezier(0.22, 1.12, 0.36, 1)' }
      );
      batch.handles.push(h);
      whenFinished(h, () => {
        if (batch.cancelled) return;
        h.stop();
        applyDirect();
      });
    }

    state.prev = next;
  }

  function animateGridWave(gridEl, itemSelector) {
    if (!gridEl) return;

    if (gridScrollObserver) {
      try {
        gridScrollObserver.disconnect();
      } catch (_) {}
      gridScrollObserver = null;
    }
    gridWaveBatch = resetBatch(gridWaveBatch);
    const batch = gridWaveBatch;

    const cards = Array.from(gridEl.querySelectorAll(itemSelector));
    if (cards.length === 0 || prefersReducedMotion()) {
      cards.forEach((c) => {
        c.style.opacity = '';
        c.style.transform = '';
      });
      return;
    }

    const INITIAL_CAP = 24;
    const initialCards = cards.slice(0, INITIAL_CAP);
    const deferredCards = cards.slice(INITIAL_CAP);

    // Prime cards synchronously before paint
    cards.forEach((c) => {
      c.style.opacity = '0';
      c.style.transform = 'translateY(18px) scale(0.96)';
    });

    if (motionApi) {
      const { animate, stagger } = motionApi;
      const ctrl = animate(
        initialCards,
        { opacity: [0, 1], y: [18, 0], scale: [0.96, 1] },
        {
          type: 'spring',
          stiffness: 320,
          damping: 26,
          mass: 0.85,
          delay: stagger(0.024, { startDelay: 0.015 })
        }
      );
      batch.handles.push(ctrl);
      whenFinished(ctrl, () => {
        if (batch.cancelled) return;
        initialCards.forEach((c) => {
          c.style.opacity = '';
          c.style.transform = '';
        });
      });
    } else {
      initialCards.forEach((c, idx) => {
        const h = animateElementFallback(
          c,
          [
            { opacity: 0, transform: 'translateY(18px) scale(0.96)' },
            { opacity: 1, transform: 'translateY(0px) scale(1)' }
          ],
          { duration: 0.38, delay: 0.015 + idx * 0.022, cssEasing: 'cubic-bezier(0.16, 1, 0.3, 1)' }
        );
        batch.handles.push(h);
        whenFinished(h, () => {
          if (batch.cancelled) return;
          h.stop();
          c.style.opacity = '';
          c.style.transform = '';
        });
      });
    }

    // Observe cards beyond initial fold so scrolling stays crisp with zero multi-second wait
    if (deferredCards.length > 0 && typeof IntersectionObserver === 'function') {
      gridScrollObserver = new IntersectionObserver(
        (entries) => {
          const entering = entries
            .filter((e) => e.isIntersecting)
            .map((e) => e.target);
          if (entering.length === 0) return;

          entering.forEach((el) => {
            if (gridScrollObserver) gridScrollObserver.unobserve(el);
          });

          if (motionApi) {
            const { animate, stagger } = motionApi;
            const ctrl = animate(
              entering,
              { opacity: [0, 1], y: [14, 0], scale: [0.97, 1] },
              {
                type: 'spring',
                stiffness: 310,
                damping: 26,
                delay: stagger(0.02)
              }
            );
            batch.handles.push(ctrl);
            whenFinished(ctrl, () => {
              if (batch.cancelled) return;
              entering.forEach((c) => {
                c.style.opacity = '';
                c.style.transform = '';
              });
            });
          } else {
            entering.forEach((c, idx) => {
              const h = animateElementFallback(
                c,
                [
                  { opacity: 0, transform: 'translateY(14px) scale(0.97)' },
                  { opacity: 1, transform: 'translateY(0px) scale(1)' }
                ],
                { duration: 0.34, delay: idx * 0.02, cssEasing: 'cubic-bezier(0.16, 1, 0.3, 1)' }
              );
              batch.handles.push(h);
              whenFinished(h, () => {
                if (batch.cancelled) return;
                h.stop();
                c.style.opacity = '';
                c.style.transform = '';
              });
            });
          }
        },
        { rootMargin: '80px 0px', threshold: 0.05 }
      );

      deferredCards.forEach((c) => gridScrollObserver.observe(c));
    } else if (deferredCards.length > 0) {
      deferredCards.forEach((c) => {
        c.style.opacity = '';
        c.style.transform = '';
      });
    }
  }

  function observeGalleryReveal(gallerySection, gridEl) {
    if (!gallerySection || !gridEl) return;

    if (galleryObserver) {
      try {
        galleryObserver.disconnect();
      } catch (_) {}
      galleryObserver = null;
    }
    galleryBatch = resetBatch(galleryBatch);
    const batch = galleryBatch;

    const cards = Array.from(gridEl.querySelectorAll('.album-gallery-card'));
    if (cards.length === 0 || prefersReducedMotion() || typeof IntersectionObserver !== 'function') {
      cards.forEach((c) => {
        c.style.opacity = '';
        c.style.transform = '';
        const thumb = c.querySelector('.gallery-card-thumb');
        if (thumb) thumb.style.transform = '';
      });
      return;
    }

    cards.forEach((c) => {
      c.style.opacity = '0';
      c.style.transform = 'translateY(22px) scale(0.94)';
      const thumb = c.querySelector('.gallery-card-thumb');
      if (thumb) thumb.style.transform = 'scale(1.07)';
    });

    galleryObserver = new IntersectionObserver(
      (entries) => {
        const entering = entries
          .filter((e) => e.isIntersecting)
          .map((e) => e.target)
          .sort((a, b) => cards.indexOf(a) - cards.indexOf(b));
        if (entering.length === 0) return;

        entering.forEach((el) => {
          if (galleryObserver) galleryObserver.unobserve(el);
        });

        entering.forEach((card, orderIdx) => {
          const delay = orderIdx * 0.06;
          const thumb = card.querySelector('.gallery-card-thumb');

          if (motionApi) {
            const { animate } = motionApi;
            const ctrl = animate(
              card,
              { opacity: [0, 1], y: [22, 0], scale: [0.94, 1] },
              { type: 'spring', stiffness: 280, damping: 24, delay }
            );
            batch.handles.push(ctrl);
            whenFinished(ctrl, () => {
              if (batch.cancelled) return;
              card.style.opacity = '';
              card.style.transform = '';
            });

            if (thumb) {
              const tCtrl = animate(
                thumb,
                { scale: [1.07, 1] },
                { duration: 0.48, delay: delay + 0.05, ease: [0.16, 1, 0.3, 1] }
              );
              batch.handles.push(tCtrl);
              whenFinished(tCtrl, () => {
                if (batch.cancelled) return;
                thumb.style.transform = '';
              });
            }
          } else {
            const h = animateElementFallback(
              card,
              [
                { opacity: 0, transform: 'translateY(22px) scale(0.94)' },
                { opacity: 1, transform: 'translateY(0px) scale(1)' }
              ],
              { duration: 0.44, delay, cssEasing: 'cubic-bezier(0.16, 1, 0.3, 1)' }
            );
            batch.handles.push(h);
            whenFinished(h, () => {
              if (batch.cancelled) return;
              h.stop();
              card.style.opacity = '';
              card.style.transform = '';
            });

            if (thumb) {
              const th = animateElementFallback(
                thumb,
                [{ transform: 'scale(1.07)' }, { transform: 'scale(1)' }],
                { duration: 0.44, delay: delay + 0.05, cssEasing: 'cubic-bezier(0.16, 1, 0.3, 1)' }
              );
              batch.handles.push(th);
              whenFinished(th, () => {
                if (batch.cancelled) return;
                th.stop();
                thumb.style.transform = '';
              });
            }
          }
        });
      },
      { threshold: 0.1, rootMargin: '0px 0px -16px 0px' }
    );

    cards.forEach((c) => galleryObserver.observe(c));
  }

  function animateLightboxOpen(modalEl, sourceEl) {
    if (!modalEl) return;
    lightboxBatch = resetBatch(lightboxBatch);
    const batch = lightboxBatch;

    const backdrop = modalEl.querySelector('.lightbox-backdrop');
    const container = modalEl.querySelector('.lightbox-container');

    if (backdrop) backdrop.style.opacity = '';
    if (container) {
      container.style.opacity = '';
      container.style.transform = '';
    }

    if (prefersReducedMotion()) return;

    if (backdrop) {
      if (motionApi) {
        const ctrl = motionApi.animate(backdrop, { opacity: [0, 1] }, { duration: 0.24 });
        batch.handles.push(ctrl);
        whenFinished(ctrl, () => {
          if (!batch.cancelled) backdrop.style.opacity = '';
        });
      } else {
        const h = animateElementFallback(backdrop, [{ opacity: 0 }, { opacity: 1 }], { duration: 0.24 });
        batch.handles.push(h);
        whenFinished(h, () => {
          if (!batch.cancelled) {
            h.stop();
            backdrop.style.opacity = '';
          }
        });
      }
    }

    if (!container) return;

    let dx = 0;
    let dy = 20;
    let startScale = 0.92;

    if (sourceEl && typeof sourceEl.getBoundingClientRect === 'function') {
      const srcRect = sourceEl.getBoundingClientRect();
      const destRect = container.getBoundingClientRect();
      if (srcRect.width > 0 && destRect.width > 0) {
        dx = srcRect.left + srcRect.width / 2 - (destRect.left + destRect.width / 2);
        dy = srcRect.top + srcRect.height / 2 - (destRect.top + destRect.height / 2);
        startScale = Math.max(0.25, Math.min(0.95, srcRect.width / destRect.width));
      }
    }

    if (motionApi) {
      const ctrl = motionApi.animate(
        container,
        { x: [dx, 0], y: [dy, 0], scale: [startScale, 1], opacity: [0.35, 1] },
        { type: 'spring', stiffness: 320, damping: 27, mass: 0.85 }
      );
      batch.handles.push(ctrl);
      whenFinished(ctrl, () => {
        if (!batch.cancelled) {
          container.style.opacity = '';
          container.style.transform = '';
        }
      });
    } else {
      const h = animateElementFallback(
        container,
        [
          { opacity: 0.35, transform: `translate(${dx}px, ${dy}px) scale(${startScale})` },
          { opacity: 1, transform: 'translate(0px, 0px) scale(1)' }
        ],
        { duration: 0.34, cssEasing: 'cubic-bezier(0.16, 1, 0.3, 1)' }
      );
      batch.handles.push(h);
      whenFinished(h, () => {
        if (!batch.cancelled) {
          h.stop();
          container.style.opacity = '';
          container.style.transform = '';
        }
      });
    }
  }

  function animateLightboxClose(modalEl, onDone) {
    if (!modalEl) {
      if (onDone) onDone();
      return;
    }

    lightboxBatch = resetBatch(lightboxBatch);
    const batch = lightboxBatch;

    if (prefersReducedMotion()) {
      if (onDone) onDone();
      return;
    }

    const backdrop = modalEl.querySelector('.lightbox-backdrop');
    const container = modalEl.querySelector('.lightbox-container');

    const finish = () => {
      if (batch.cancelled) return;
      if (backdrop) backdrop.style.opacity = '';
      if (container) {
        container.style.opacity = '';
        container.style.transform = '';
      }
      if (onDone) onDone();
    };

    if (backdrop) {
      if (motionApi) {
        batch.handles.push(motionApi.animate(backdrop, { opacity: 0 }, { duration: 0.18 }));
      } else {
        batch.handles.push(animateElementFallback(backdrop, [{ opacity: 1 }, { opacity: 0 }], { duration: 0.18 }));
      }
    }

    if (container) {
      if (motionApi) {
        const ctrl = motionApi.animate(
          container,
          { opacity: 0, scale: 0.94 },
          { duration: 0.18, ease: [0.4, 0, 1, 1] }
        );
        batch.handles.push(ctrl);
        whenFinished(ctrl, finish);
      } else {
        const h = animateElementFallback(
          container,
          [
            { opacity: 1, transform: 'scale(1)' },
            { opacity: 0, transform: 'scale(0.94)' }
          ],
          { duration: 0.18, cssEasing: 'ease-in' }
        );
        batch.handles.push(h);
        whenFinished(h, () => {
          h.stop();
          finish();
        });
      }
    } else {
      finish();
    }
  }

  // =========================================================================
  // 6. Player Bar, Queue Drawer Cascade & Tactile Transport Controls
  // =========================================================================
  let queueBatch = { cancelled: false, handles: [] };
  let swapBatch = { cancelled: false, handles: [] };
  const transportBatchMap = new WeakMap();

  function animateQueueOpen(queueListEl) {
    if (!queueListEl) return;
    queueBatch = resetBatch(queueBatch);
    const batch = queueBatch;

    const items = Array.from(queueListEl.querySelectorAll('.queue-item')).slice(0, 18);
    if (items.length === 0 || prefersReducedMotion()) {
      items.forEach((el) => {
        el.style.opacity = '';
        el.style.transform = '';
      });
      return;
    }

    items.forEach((el) => {
      el.style.opacity = '0';
      el.style.transform = 'translateX(22px)';
    });

    if (motionApi) {
      const { animate, stagger } = motionApi;
      const ctrl = animate(
        items,
        { opacity: [0, 1], x: [22, 0] },
        {
          type: 'spring',
          stiffness: 340,
          damping: 28,
          mass: 0.85,
          delay: stagger(0.032, { startDelay: 0.08 })
        }
      );
      batch.handles.push(ctrl);
      whenFinished(ctrl, () => {
        if (batch.cancelled) return;
        items.forEach((el) => {
          el.style.opacity = '';
          el.style.transform = '';
        });
      });
    } else {
      items.forEach((el, idx) => {
        const h = animateElementFallback(
          el,
          [
            { opacity: 0, transform: 'translateX(22px)' },
            { opacity: 1, transform: 'translateX(0px)' }
          ],
          { duration: 0.3, delay: 0.08 + idx * 0.03, cssEasing: 'cubic-bezier(0.16, 1, 0.3, 1)' }
        );
        batch.handles.push(h);
        whenFinished(h, () => {
          if (batch.cancelled) return;
          h.stop();
          el.style.opacity = '';
          el.style.transform = '';
        });
      });
    }
  }

  function animateQueueBadgePop(badgeEl) {
    if (!badgeEl || prefersReducedMotion()) return;
    if (motionApi) {
      const ctrl = motionApi.animate(
        badgeEl,
        { scale: [0.7, 1.2, 1] },
        { duration: 0.28, ease: [0.22, 1.25, 0.36, 1] }
      );
      whenFinished(ctrl, () => {
        badgeEl.style.transform = '';
      });
    } else {
      const h = animateElementFallback(
        badgeEl,
        [
          { transform: 'scale(0.7)' },
          { transform: 'scale(1.2)' },
          { transform: 'scale(1)' }
        ],
        { duration: 0.28, cssEasing: 'cubic-bezier(0.22, 1.25, 0.36, 1)' }
      );
      whenFinished(h, () => {
        h.stop();
        badgeEl.style.transform = '';
      });
    }
  }

  function animateQueueItemAdd(queueListEl, badgeEl) {
    animateQueueBadgePop(badgeEl);
    if (!queueListEl || prefersReducedMotion()) return;
    const items = queueListEl.querySelectorAll('.queue-item');
    const last = items[items.length - 1];
    if (!last) return;

    if (motionApi) {
      const ctrl = motionApi.animate(
        last,
        { opacity: [0, 1], x: [18, 0], scale: [0.96, 1] },
        { type: 'spring', stiffness: 360, damping: 26 }
      );
      whenFinished(ctrl, () => {
        last.style.opacity = '';
        last.style.transform = '';
      });
    } else {
      const h = animateElementFallback(
        last,
        [
          { opacity: 0, transform: 'translateX(18px) scale(0.96)' },
          { opacity: 1, transform: 'translateX(0px) scale(1)' }
        ],
        { duration: 0.25, cssEasing: 'cubic-bezier(0.16, 1, 0.3, 1)' }
      );
      whenFinished(h, () => {
        h.stop();
        last.style.opacity = '';
        last.style.transform = '';
      });
    }
  }

  function animateQueueItemRemove(itemEl, onDone) {
    if (!itemEl || prefersReducedMotion()) {
      if (onDone) onDone();
      return;
    }

    itemEl.style.pointerEvents = 'none';
    if (motionApi) {
      const ctrl = motionApi.animate(
        itemEl,
        { opacity: 0, x: 26, scale: 0.94 },
        { duration: 0.16, ease: [0.4, 0, 1, 1] }
      );
      whenFinished(ctrl, () => {
        if (onDone) onDone();
      });
    } else {
      const h = animateElementFallback(
        itemEl,
        [
          { opacity: 1, transform: 'translateX(0px) scale(1)' },
          { opacity: 0, transform: 'translateX(26px) scale(0.94)' }
        ],
        { duration: 0.16, cssEasing: 'ease-in' }
      );
      whenFinished(h, () => {
        h.stop();
        if (onDone) onDone();
      });
    }
  }

  function animateQueueClear(queueListEl, onDone) {
    if (!queueListEl || prefersReducedMotion()) {
      if (onDone) onDone();
      return;
    }

    const items = Array.from(queueListEl.querySelectorAll('.queue-item')).slice(0, 16);
    if (items.length === 0) {
      if (onDone) onDone();
      return;
    }

    queueBatch = resetBatch(queueBatch);
    const batch = queueBatch;

    if (motionApi) {
      const { animate, stagger } = motionApi;
      const ctrl = animate(
        items,
        { opacity: 0, x: 24, scale: 0.96 },
        { duration: 0.16, delay: stagger(0.018), ease: [0.4, 0, 1, 1] }
      );
      batch.handles.push(ctrl);
      whenFinished(ctrl, () => {
        if (!batch.cancelled && onDone) onDone();
      });
    } else {
      let lastHandle = null;
      items.forEach((el, idx) => {
        const h = animateElementFallback(
          el,
          [
            { opacity: 1, transform: 'translateX(0px) scale(1)' },
            { opacity: 0, transform: 'translateX(24px) scale(0.96)' }
          ],
          { duration: 0.16, delay: idx * 0.018, cssEasing: 'ease-in' }
        );
        batch.handles.push(h);
        lastHandle = h;
      });
      whenFinished(lastHandle, () => {
        if (!batch.cancelled && onDone) onDone();
      });
    }
  }

  function pulseTransport(btnEl, kind = 'play') {
    if (!btnEl || prefersReducedMotion()) return;

    let batch = transportBatchMap.get(btnEl);
    if (!batch) {
      batch = { cancelled: false, handles: [] };
    } else {
      batch = resetBatch(batch);
    }
    transportBatchMap.set(btnEl, batch);

    let keyframes;
    let duration = 0.26;
    if (kind === 'prev') {
      keyframes = { x: [0, -6, 0], scale: [1, 0.88, 1] };
    } else if (kind === 'next') {
      keyframes = { x: [0, 6, 0], scale: [1, 0.88, 1] };
    } else if (kind === 'toggle') {
      keyframes = { scale: [1, 0.86, 1.12, 1], rotate: [0, 16, 0] };
      duration = 0.3;
    } else {
      keyframes = { scale: [1, 0.86, 1.08, 1] };
      duration = 0.28;
    }

    if (motionApi) {
      const ctrl = motionApi.animate(btnEl, keyframes, {
        duration,
        ease: [0.22, 1.2, 0.36, 1]
      });
      batch.handles.push(ctrl);
      whenFinished(ctrl, () => {
        if (!batch.cancelled) btnEl.style.transform = '';
      });

      if (kind === 'play') {
        const visibleIcon = Array.from(btnEl.querySelectorAll('svg')).find(
          (svg) => svg.style.display !== 'none'
        );
        if (visibleIcon) {
          const icCtrl = motionApi.animate(
            visibleIcon,
            { scale: [0.72, 1], opacity: [0.65, 1] },
            { duration: 0.22, ease: [0.22, 1.2, 0.36, 1] }
          );
          batch.handles.push(icCtrl);
          whenFinished(icCtrl, () => {
            if (!batch.cancelled) {
              visibleIcon.style.transform = '';
              visibleIcon.style.opacity = '';
            }
          });
        }
      }
    } else {
      const waapiFrames =
        kind === 'prev'
          ? [{ transform: 'translateX(0) scale(1)' }, { transform: 'translateX(-6px) scale(0.88)' }, { transform: 'translateX(0) scale(1)' }]
          : kind === 'next'
          ? [{ transform: 'translateX(0) scale(1)' }, { transform: 'translateX(6px) scale(0.88)' }, { transform: 'translateX(0) scale(1)' }]
          : kind === 'toggle'
          ? [{ transform: 'scale(1) rotate(0deg)' }, { transform: 'scale(0.86) rotate(16deg)' }, { transform: 'scale(1.1) rotate(0deg)' }, { transform: 'scale(1) rotate(0deg)' }]
          : [{ transform: 'scale(1)' }, { transform: 'scale(0.86)' }, { transform: 'scale(1.08)' }, { transform: 'scale(1)' }];

      const h = animateElementFallback(btnEl, waapiFrames, {
        duration,
        cssEasing: 'cubic-bezier(0.22, 1.2, 0.36, 1)'
      });
      batch.handles.push(h);
      whenFinished(h, () => {
        if (!batch.cancelled) {
          h.stop();
          btnEl.style.transform = '';
        }
      });
    }
  }

  function animateTrackSwap(els = {}) {
    const {
      coverWrap,
      titleEl,
      artistEl,
      albumEl,
      badgeEl,
      isImmersiveOpen,
      immersiveOverlay
    } = els;

    swapBatch = resetBatch(swapBatch);
    const batch = swapBatch;

    if (prefersReducedMotion()) return;

    const metaNodes = [titleEl, artistEl, albumEl].filter(Boolean);

    if (motionApi) {
      const { animate, stagger } = motionApi;

      if (coverWrap) {
        const ctrl = animate(
          coverWrap,
          { scale: [0.84, 1.05, 1], opacity: [0.45, 1], rotate: [-4, 0] },
          { duration: 0.36, ease: [0.22, 1.15, 0.36, 1] }
        );
        batch.handles.push(ctrl);
        whenFinished(ctrl, () => {
          if (!batch.cancelled) {
            coverWrap.style.transform = '';
            coverWrap.style.opacity = '';
          }
        });
      }

      if (metaNodes.length > 0) {
        const ctrl = animate(
          metaNodes,
          { opacity: [0, 1], x: [12, 0] },
          {
            type: 'spring',
            stiffness: 340,
            damping: 26,
            delay: stagger(0.035)
          }
        );
        batch.handles.push(ctrl);
        whenFinished(ctrl, () => {
          if (!batch.cancelled) {
            metaNodes.forEach((el) => {
              el.style.opacity = '';
              el.style.transform = '';
            });
          }
        });
      }

      if (badgeEl) {
        const ctrl = animate(
          badgeEl,
          { scale: [0.82, 1.08, 1] },
          { duration: 0.28, delay: 0.05 }
        );
        batch.handles.push(ctrl);
        whenFinished(ctrl, () => {
          if (!batch.cancelled) badgeEl.style.transform = '';
        });
      }

      if (isImmersiveOpen && immersiveOverlay) {
        const immMeta = [
          immersiveOverlay.querySelector('.immersive-song-title'),
          immersiveOverlay.querySelector('.immersive-song-artist'),
          immersiveOverlay.querySelector('.immersive-album-row')
        ].filter(Boolean);
        const jewel = immersiveOverlay.querySelector('#jewelCaseBox');

        if (immMeta.length > 0) {
          const ctrl = animate(
            immMeta,
            { opacity: [0, 1], y: [10, 0] },
            { type: 'spring', stiffness: 300, damping: 25, delay: stagger(0.04) }
          );
          batch.handles.push(ctrl);
          whenFinished(ctrl, () => {
            if (!batch.cancelled) {
              immMeta.forEach((el) => {
                el.style.opacity = '';
                el.style.transform = '';
              });
            }
          });
        }

        if (jewel) {
          const ctrl = animate(
            jewel,
            { rotateY: [-8, 0], scale: [0.97, 1] },
            { type: 'spring', stiffness: 280, damping: 22 }
          );
          batch.handles.push(ctrl);
          whenFinished(ctrl, () => {
            if (!batch.cancelled) jewel.style.transform = '';
          });
        }
      }
      return;
    }

    // Native WAAPI fallback
    if (coverWrap) {
      const h = animateElementFallback(
        coverWrap,
        [
          { opacity: 0.45, transform: 'scale(0.84) rotate(-4deg)' },
          { opacity: 1, transform: 'scale(1.05) rotate(0deg)' },
          { opacity: 1, transform: 'scale(1) rotate(0deg)' }
        ],
        { duration: 0.34, cssEasing: 'cubic-bezier(0.22, 1.15, 0.36, 1)' }
      );
      batch.handles.push(h);
      whenFinished(h, () => {
        if (!batch.cancelled) {
          h.stop();
          coverWrap.style.transform = '';
          coverWrap.style.opacity = '';
        }
      });
    }

    metaNodes.forEach((el, idx) => {
      const h = animateElementFallback(
        el,
        [
          { opacity: 0, transform: 'translateX(12px)' },
          { opacity: 1, transform: 'translateX(0px)' }
        ],
        { duration: 0.28, delay: idx * 0.035, cssEasing: 'cubic-bezier(0.16, 1, 0.3, 1)' }
      );
      batch.handles.push(h);
      whenFinished(h, () => {
        if (!batch.cancelled) {
          h.stop();
          el.style.opacity = '';
          el.style.transform = '';
        }
      });
    });
  }

  window.ImmersiveMotion = {
    animateImmersiveEnter,
    animateImmersiveExit,
    morphLayout,
    syncCdSpin
  };

  window.LandingMotion = {
    animateHeroEntrance,
    observeSpecPillars,
    dismissWithCurtain,
    showWithCurtain,
    disconnectPillarObserver
  };

  window.CatalogMotion = {
    syncPillIndicator,
    animateGridWave,
    observeGalleryReveal,
    animateLightboxOpen,
    animateLightboxClose
  };

  window.PlayerMotion = {
    animateQueueOpen,
    animateQueueBadgePop,
    animateQueueItemAdd,
    animateQueueItemRemove,
    animateQueueClear,
    pulseTransport,
    animateTrackSwap
  };
})();
