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

  function easeOutCubic(t) {
    return 1 - Math.pow(1 - t, 3);
  }

  function syncCdSpin(cdDiscEl, shouldSpin, options = {}) {
    if (!cdDiscEl) return;

    const anim = ensureSpinAnimation(cdDiscEl);
    if (!anim) {
      cdDiscEl.classList.toggle('paused', !shouldSpin);
      return;
    }

    cdDiscEl.classList.toggle('paused', !shouldSpin);

    if (prefersReducedMotion()) {
      stopRateTween();
      spinState.targetSpin = false;
      spinState.rate = 0;
      anim.playbackRate = 0;
      anim.pause();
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

    if (Math.abs(targetRate - startRate) < 0.005) {
      spinState.rate = targetRate;
      anim.playbackRate = targetRate;
      if (!shouldSpin) anim.pause();
      return;
    }

    const durationSec = shouldSpin ? 0.55 : 0.85;
    const easeBezier = shouldSpin ? [0.22, 1, 0.36, 1] : [0.16, 1, 0.3, 1];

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
        easeOutCubic,
        onUpdate,
        onDone
      );
    }
  }

  window.ImmersiveMotion = {
    animateImmersiveEnter,
    animateImmersiveExit,
    morphLayout,
    syncCdSpin
  };
})();
