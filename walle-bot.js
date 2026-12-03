/**
 * Wall-E Interactive Music Companion Bot
 * - Responsive sizing (75x75px desktop, 40x40px tablet, 38x38px mobile)
 * - 2D Physics: gravity, throw momentum, bounce, precise DOM surface landing, and wall-hanging
 * - Pointer drag/throw, click reactions, cursor eye-tracking, keyboard arrow support
 * - Context-aware compliments, humorous 2020s-slang scolds, and clickable catalog recommendations
 */
(function () {
  'use strict';

  const BOT_SIZE_DESKTOP = 75;
  const BOT_SIZE_TABLET = 40;
  const BOT_SIZE_MOBILE = 38;
  const GRAVITY = 1480; // px/s^2
  const STORAGE_PARKED_KEY = 'bd_walle_parked';

  const reducedMotionQuery =
    typeof window.matchMedia === 'function'
      ? window.matchMedia('(prefers-reduced-motion: reduce)')
      : null;

  function prefersReducedMotion() {
    return Boolean(reducedMotionQuery && reducedMotionQuery.matches);
  }

  function clamp(val, min, max) {
    return Math.max(min, Math.min(max, val));
  }

  function randRange(min, max) {
    return min + Math.random() * (max - min);
  }

  function pick(arr) {
    return arr[Math.floor(Math.random() * arr.length)];
  }

  // State shared with app.js
  let catalogRef = [];
  let playTrackCallback = null;
  let liveState = {
    isPlaying: false,
    currentTrack: null
  };

  let isParked = localStorage.getItem(STORAGE_PARKED_KEY) === 'true';

  // DOM refs
  let layerEl = null;
  let botWrap = null;
  let botBtn = null;
  let bubbleEl = null;
  let msgEl = null;
  let suggestBtn = null;
  let sleepBtn = null;
  let wakeBtn = null;
  let liveRegion = null;
  let pupilEls = [];

  // Physics state
  const phys = {
    x: 0,
    y: 0,
    vx: 0,
    vy: 0,
    rot: 0,
    targetRot: 0,
    scaleX: 1,
    scaleY: 1,
    facing: 1, // 1 right, -1 left
    state: 'air', // 'air' | 'ground' | 'wall-left' | 'wall-right' | 'drag'
    surface: null,
    wallDir: 1,
    nextActionAt: 0,
    lastFrame: 0,
    lastSurfaceScan: 0,
    surfaces: []
  };

  // Pointer & drag state
  const pointer = {
    active: false,
    id: null,
    dragging: false,
    startX: 0,
    startY: 0,
    offsetX: 0,
    offsetY: 0,
    lastX: 0,
    lastY: 0,
    lastTime: 0,
    vx: 0,
    vy: 0,
    mouseX: window.innerWidth * 0.5,
    mouseY: window.innerHeight * 0.5
  };

  // Speech & event tracking
  let bubbleTimer = null;
  let bubbleHovering = false;
  let nextAmbientAt = performance.now() + 7000;
  let lastSpeakAt = 0;
  let skipTimestamps = [];
  let suggestedTrack = null;
  let rafId = null;
  let blinkTimer = null;
  let liveClearTimer = null;

  function getViewport() {
    return {
      vw: document.documentElement.clientWidth || window.innerWidth,
      vh: document.documentElement.clientHeight || window.innerHeight
    };
  }

  function getBotSize() {
    if (botWrap && botWrap.offsetWidth > 0) {
      return botWrap.offsetWidth;
    }
    const { vw } = getViewport();
    if (vw <= 480) return BOT_SIZE_MOBILE;
    if (vw <= 768) return BOT_SIZE_TABLET;
    return BOT_SIZE_DESKTOP;
  }

  function isOverlayBlockingPlayerBar() {
    const landing = document.getElementById('landingOverlay');
    const immersive = document.getElementById('immersivePlayerOverlay');
    const landingVisible = landing && !landing.classList.contains('dismissed');
    const immersiveVisible =
      immersive && immersive.classList.contains('active') && immersive.style.display !== 'none';
    return landingVisible || immersiveVisible;
  }

  function isElementActuallyVisible(el) {
    if (!el || !el.isConnected) return false;
    if (el.closest('.landing-overlay.dismissed')) return false;
    const immersive = el.closest('#immersivePlayerOverlay');
    if (immersive && (!immersive.classList.contains('active') || immersive.style.display === 'none')) {
      return false;
    }
    if (el.id === 'playerBar' && isOverlayBlockingPlayerBar()) return false;
    return true;
  }

  function getFloorY() {
    const { vh } = getViewport();
    if (isOverlayBlockingPlayerBar()) return vh;
    const playerBar = document.getElementById('playerBar');
    if (playerBar) {
      const rect = playerBar.getBoundingClientRect();
      if (rect.height > 0 && rect.top > 80 && rect.top <= vh) {
        return rect.top;
      }
    }
    return vh;
  }

  function collectSurfaces() {
    const { vw } = getViewport();
    const floorY = getFloorY();
    const list = [];

    const landing = document.getElementById('landingOverlay');
    const immersive = document.getElementById('immersivePlayerOverlay');
    const landingVisible = landing && !landing.classList.contains('dismissed');
    const immersiveVisible =
      immersive && immersive.classList.contains('active') && immersive.style.display !== 'none';

    let selectors = [];
    if (immersiveVisible) {
      selectors = ['#jewelCaseBox', '.immersive-progress-group'];
    } else if (landingVisible) {
      selectors = [
        '.landing-manifesto-card',
        '.landing-spec-card',
        '.landing-advisory-card',
        '.landing-enter-btn'
      ];
    } else {
      selectors = [
        '.search-box',
        '.section-toolbar',
        '.tracks-table-container',
        '.album-card',
        '.artist-card',
        '.credits-card',
        '.queue-drawer.open'
      ];
    }

    const seen = new Set();
    for (const sel of selectors) {
      const nodes = document.querySelectorAll(sel);
      let count = 0;
      for (const el of nodes) {
        if (count >= 12) break; // keep collision list fast
        if (seen.has(el)) continue;
        seen.add(el);
        const r = el.getBoundingClientRect();
        if (
          r.width >= 38 &&
          r.height >= 16 &&
          r.top >= 46 &&
          r.top <= floorY - 6 &&
          r.right > 10 &&
          r.left < vw - 10
        ) {
          list.push({
            el,
            kind: 'card',
            left: Math.max(0, r.left),
            right: Math.min(vw, r.right),
            top: r.top
          });
          count++;
        }
      }
    }

    // Primary floor / player bar ledge
    list.push({
      el: !isOverlayBlockingPlayerBar() ? document.getElementById('playerBar') : null,
      kind: 'floor',
      left: 0,
      right: vw,
      top: floorY
    });

    // Sort top-to-bottom so landing picks highest crossed ledge
    list.sort((a, b) => a.top - b.top);
    phys.surfaces = list;
  }

  function createBotDOM() {
    if (layerEl) return;

    layerEl = document.createElement('div');
    layerEl.id = 'walleBotLayer';
    layerEl.className = 'walle-bot-layer';
    layerEl.innerHTML = `
      <div id="walleLiveRegion" class="visually-hidden" aria-live="polite"></div>
      <div id="walleBotWrap" class="walle-bot-wrap">
        <button
          type="button"
          id="walleBotBtn"
          class="walle-bot-btn"
          aria-label="Wall-E music bot. Click for music advice, drag to toss, or use arrow keys to move."
          title="Wall-E • Click to chat, drag to throw!"
        >
          <svg class="walle-svg" viewBox="0 0 44 44" width="100%" height="100%" aria-hidden="true">
            <!-- Left & Right Arms -->
            <g class="walle-arm walle-arm-l">
              <rect x="3" y="21" width="5" height="3.2" rx="1.4" fill="#94a3b8" />
              <path d="M2 20.5 L4.5 19 L4.5 25 L2 23.5 Z" fill="#cbd5e1" />
            </g>
            <g class="walle-arm walle-arm-r">
              <rect x="36" y="21" width="5" height="3.2" rx="1.4" fill="#94a3b8" />
              <path d="M42 20.5 L39.5 19 L39.5 25 L42 23.5 Z" fill="#cbd5e1" />
            </g>

            <!-- Neck Stem -->
            <rect x="20" y="13.5" width="4" height="5" rx="1" fill="#64748b" />

            <!-- Binocular Eyes Head -->
            <g class="walle-head">
              <!-- Left Eye -->
              <rect x="8.5" y="4.5" width="12" height="9.5" rx="4" fill="#334155" stroke="#94a3b8" stroke-width="1.2" />
              <circle cx="14.5" cy="9.2" r="3.4" fill="#090d16" />
              <circle class="walle-pupil" data-cx="14.5" data-cy="9.2" cx="14.5" cy="9.2" r="1.65" fill="#38bdf8" />
              <circle cx="13.4" cy="8.1" r="0.65" fill="#ffffff" opacity="0.85" />
              <rect class="walle-lid" x="9" y="5" width="11" height="0" rx="3" fill="#475569" />

              <!-- Right Eye -->
              <rect x="23.5" y="4.5" width="12" height="9.5" rx="4" fill="#334155" stroke="#94a3b8" stroke-width="1.2" />
              <circle cx="29.5" cy="9.2" r="3.4" fill="#090d16" />
              <circle class="walle-pupil" data-cx="29.5" data-cy="9.2" cx="29.5" cy="9.2" r="1.65" fill="#38bdf8" />
              <circle cx="28.4" cy="8.1" r="0.65" fill="#ffffff" opacity="0.85" />
              <rect class="walle-lid" x="24" y="5" width="11" height="0" rx="3" fill="#475569" />
            </g>

            <!-- Boxy Chassis -->
            <rect x="10" y="18" width="24" height="15" rx="3" fill="#f59e0b" stroke="#fbbf24" stroke-width="1" />
            <rect x="12" y="19.5" width="20" height="5.5" rx="1.4" fill="#1e293b" />
            <!-- Chest Indicator / Audio Meter -->
            <rect class="walle-led-1" x="14.5" y="21.2" width="4" height="2" rx="0.8" fill="#38bdf8" />
            <rect class="walle-led-2" x="20" y="21.2" width="4" height="2" rx="0.8" fill="#10b981" />
            <rect class="walle-led-3" x="25.5" y="21.2" width="4" height="2" rx="0.8" fill="#a78bfa" />
            <!-- Subtle Panel Detail -->
            <line x1="13" y1="28.5" x2="31" y2="28.5" stroke="#b45309" stroke-width="1.3" stroke-linecap="round" />

            <!-- Left & Right Tank Treads -->
            <g class="walle-tread">
              <rect x="7" y="31.5" width="9" height="8.5" rx="3.2" fill="#1e293b" stroke="#64748b" stroke-width="1.2" />
              <circle cx="10.2" cy="36.5" r="1.4" fill="#94a3b8" />
              <circle cx="13.5" cy="36.5" r="1.1" fill="#64748b" />

              <rect x="28" y="31.5" width="9" height="8.5" rx="3.2" fill="#1e293b" stroke="#64748b" stroke-width="1.2" />
              <circle cx="30.5" cy="36.5" r="1.1" fill="#64748b" />
              <circle cx="33.8" cy="36.5" r="1.4" fill="#94a3b8" />
            </g>
          </svg>
        </button>
      </div>

      <div id="walleSpeechBubble" class="walle-speech-bubble" role="status" aria-live="polite" style="display: none;">
        <div class="walle-bubble-top">
          <span class="walle-msg" id="walleMsg"></span>
          <button type="button" id="walleSleepBtn" class="walle-sleep-btn" title="Park / Hide Wall-E" aria-label="Park Wall-E bot">✕</button>
        </div>
        <button type="button" id="walleSuggestBtn" class="walle-suggest-btn" style="display: none;"></button>
      </div>

      <button type="button" id="walleWakeBtn" class="walle-wake-btn" title="Wake Wall-E Bot" aria-label="Wake Wall-E Bot" style="display: none;">
        🤖
      </button>
    `;

    document.body.appendChild(layerEl);

    botWrap = document.getElementById('walleBotWrap');
    botBtn = document.getElementById('walleBotBtn');
    bubbleEl = document.getElementById('walleSpeechBubble');
    msgEl = document.getElementById('walleMsg');
    suggestBtn = document.getElementById('walleSuggestBtn');
    sleepBtn = document.getElementById('walleSleepBtn');
    wakeBtn = document.getElementById('walleWakeBtn');
    liveRegion = document.getElementById('walleLiveRegion');
    pupilEls = Array.from(layerEl.querySelectorAll('.walle-pupil'));

    wireInteractions();
  }

  function announceMove(text) {
    if (!liveRegion) return;
    liveRegion.textContent = text;
    if (liveClearTimer) clearTimeout(liveClearTimer);
    liveClearTimer = setTimeout(() => {
      if (liveRegion) liveRegion.textContent = '';
    }, 1000);
  }

  function positionBubble() {
    if (!bubbleEl || bubbleEl.style.display === 'none') return;
    const size = getBotSize();
    const { vw, vh } = getViewport();
    const bw = bubbleEl.offsetWidth || 200;
    const bh = bubbleEl.offsetHeight || 52;
    const gap = 10;

    let left = phys.x + size / 2 - bw / 2;
    let top = phys.y - bh - gap;

    // Flip below bot if near top edge
    if (top < 10) {
      top = phys.y + size + gap;
    }

    // If bot is clinging to left/right wall, place beside it cleanly
    if (phys.state === 'wall-left') {
      left = phys.x + size + gap;
      top = phys.y + size / 2 - bh / 2;
    } else if (phys.state === 'wall-right') {
      left = phys.x - bw - gap;
      top = phys.y + size / 2 - bh / 2;
    }

    left = clamp(left, 10, Math.max(10, vw - bw - 10));
    top = clamp(top, 10, Math.max(10, vh - bh - 10));

    bubbleEl.style.transform = `translate3d(${Math.round(left)}px, ${Math.round(top)}px, 0)`;
  }

  function hideBubble() {
    if (!bubbleEl) return;
    bubbleEl.classList.remove('visible');
    if (bubbleTimer) {
      clearTimeout(bubbleTimer);
      bubbleTimer = null;
    }
    setTimeout(() => {
      if (bubbleEl && !bubbleEl.classList.contains('visible')) {
        bubbleEl.style.display = 'none';
      }
    }, 180);
  }

  function speak(text, options = {}) {
    if (!bubbleEl || !msgEl || isParked) return;
    const now = performance.now();
    if (!options.force && now - lastSpeakAt < 3200) return;
    lastSpeakAt = now;

    msgEl.textContent = text;
    if (options.mood) {
      botWrap.dataset.mood = options.mood;
    } else {
      delete botWrap.dataset.mood;
    }

    if (options.track && suggestBtn) {
      suggestedTrack = options.track;
      suggestBtn.textContent = `▶ ${options.track.title} — ${options.track.artist}`;
      suggestBtn.style.display = 'inline-flex';
    } else if (suggestBtn) {
      suggestedTrack = null;
      suggestBtn.style.display = 'none';
    }

    bubbleEl.style.display = 'flex';
    positionBubble();
    requestAnimationFrame(() => {
      if (bubbleEl) bubbleEl.classList.add('visible');
      positionBubble();
    });

    if (bubbleTimer) clearTimeout(bubbleTimer);
    const durationMs = options.durationMs || (options.track ? 7500 : 5200);
    bubbleTimer = setTimeout(() => {
      if (!bubbleHovering) {
        hideBubble();
        if (botWrap) delete botWrap.dataset.mood;
      }
    }, durationMs);
  }

  function pickSuggestedTrack() {
    if (!catalogRef || catalogRef.length === 0) return null;
    const currId = liveState.currentTrack ? liveState.currentTrack.id : null;
    const pool = catalogRef.filter((t) => t.id !== currId && !t.isLossyTranscode);
    const source = pool.length > 0 ? pool : catalogRef;
    return source[Math.floor(Math.random() * source.length)] || null;
  }

  function speakRandomContextLine(preferSuggestion = false) {
    const t = liveState.currentTrack;

    if (preferSuggestion && catalogRef.length > 0) {
      const sug = pickSuggestedTrack();
      if (sug) {
        const lines = [
          `vibe check: stop sleeping on this absolute GOAT 👀`,
          `bet u forgot how tuff this track is 👇`,
          `iykyk — certified banger straight from the vault 🔥`,
          `no cap, queue this before your taste gets washed:`,
          `my Roman Empire is this song right here, twin:`,
          `drop the mid playlist and let ${sug.artist} cook:`
        ];
        speak(pick(lines), { force: true, track: sug, mood: 'happy' });
        return;
      }
    }

    const roll = Math.random();

    // Compliment current track / taste
    if (liveState.isPlaying && t && roll < 0.48) {
      if (t.isLossyTranscode) {
        speak(
          pick([
            '16-CUT transcode?? caught in 4K bro 💀',
            'lossy audio in a FLAC vault? big yikes, major red flag 🚩',
            'my audiophile sensors are shaking, this cut is mid af 🥀'
          ]),
          { force: true, mood: 'scold' }
        );
      } else {
        speak(
          pick([
            `${t.artist} in lossless FLAC? elite ball knowledge twin 🎸`,
            `icl "${t.title}" literally ate and left no crumbs 🔥`,
            `zero compression, infinite aura. massive W 🔊`,
            `this ain't coworker music, this is pure peak cinema`,
            `${t.artist} understood the assignment, no cap ✨`,
            `1411kbps FLAC enjoyer? massive green flag 💚`,
            `truth nuke: ${t.artist} clears 99% of modern playlists`,
            `it's giving main character flow state rn 🥀🔥`,
            `sheesh this riff hits different in lossless, straight gas`,
            `tuff track fr, my circuits are literally locked in`
          ]),
          { force: true, mood: 'happy' }
        );
      }
      return;
    }

    // Suggest a track
    if (catalogRef.length > 0 && roll < 0.8) {
      const sug = pickSuggestedTrack();
      if (sug) {
        speak(
          pick([
            `stop yapping and listen to this absolute GOAT 👇`,
            `certified canon event detected in the vault:`,
            `rate this pick out of 10, bffr:`,
            `ts slaps unreasonably hard, trust the clanker 🤖`
          ]),
          { force: true, track: sug, mood: 'happy' }
        );
        return;
      }
    }

    // Playful scold / 2020s slang brainrot
    if (!liveState.isPlaying) {
      speak(
        pick([
          '1300+ FLAC tracks & bro is acting like an NPC 🥀',
          'press play unc, my battery is in its flop era 💀',
          'touch grass? nah touch the play button, vibe check failed',
          'silence in a lossless sanctuary?? bffr 😭',
          'delulu is thinking 128kbps mp3 sounds the same as FLAC',
          'stop yapping and spin a lossless track already 💔'
        ]),
        { force: true, mood: 'scold' }
      );
    } else {
      speak(
        pick([
          'uncompressed 1411kbps go brrr, straight bussin 🚀',
          'don’t glaze me, glaze the 1411kbps masters instead 💀',
          'nostalgia-baiting? nah 2000s BD band rock actually slaps 🔥',
          'just a humble clanker living rent-free on ur player bar 🤖',
          'pro tip: throw me at a wall, pure sigma physics'
        ]),
        { force: true }
      );
    }
  }

  function handleBotClick() {
    // Cheerful little hop on click
    if (phys.state === 'ground') {
      phys.vy = -280;
      phys.vx = randRange(-70, 70);
      phys.state = 'air';
      phys.surface = null;
    } else if (phys.state === 'wall-left' || phys.state === 'wall-right') {
      phys.vx = phys.state === 'wall-left' ? 240 : -240;
      phys.vy = -340;
      phys.state = 'air';
    }
    phys.scaleX = 0.88;
    phys.scaleY = 1.16;

    // Alternate between compliments/scolds and real track recommendations
    speakRandomContextLine(Math.random() < 0.45);
  }

  function setParked(parked) {
    isParked = parked;
    localStorage.setItem(STORAGE_PARKED_KEY, String(parked));
    if (parked) {
      hideBubble();
      if (botWrap) botWrap.style.display = 'none';
      if (wakeBtn) wakeBtn.style.display = 'flex';
      if (rafId !== null) {
        cancelAnimationFrame(rafId);
        rafId = null;
      }
    } else {
      if (wakeBtn) wakeBtn.style.display = 'none';
      if (botWrap) botWrap.style.display = 'block';
      collectSurfaces();
      const size = getBotSize();
      const { vw } = getViewport();
      phys.x = clamp(vw - size - 28, 12, Math.max(12, vw - size - 12));
      phys.y = Math.max(40, getFloorY() - size - 80);
      phys.vx = -60;
      phys.vy = 0;
      phys.state = 'air';
      phys.lastFrame = performance.now();
      startLoop();
      setTimeout(() => {
        speak(pick(['i’m back! missed my FLAC vibes 🤖', 'wall-e online. what we spinning?']), {
          force: true,
          mood: 'happy'
        });
      }, 300);
    }
  }

  function wireInteractions() {
    // Pointer drag & throw (per modern pointer-capture pattern)
    botBtn.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      pointer.active = true;
      pointer.id = e.pointerId;
      pointer.dragging = false;
      pointer.startX = e.clientX;
      pointer.startY = e.clientY;
      pointer.offsetX = e.clientX - phys.x;
      pointer.offsetY = e.clientY - phys.y;
      pointer.lastX = e.clientX;
      pointer.lastY = e.clientY;
      pointer.lastTime = performance.now();
      pointer.vx = 0;
      pointer.vy = 0;
      botBtn.setPointerCapture(e.pointerId);
    });

    botBtn.addEventListener('pointermove', (e) => {
      if (!pointer.active || !botBtn.hasPointerCapture(e.pointerId)) return;

      const dxTotal = e.clientX - pointer.startX;
      const dyTotal = e.clientY - pointer.startY;
      if (!pointer.dragging && Math.hypot(dxTotal, dyTotal) > 4) {
        pointer.dragging = true;
        phys.state = 'drag';
        phys.surface = null;
        botBtn.classList.add('dragging');
        botWrap.classList.add('is-grabbed');
        if (Math.random() < 0.65) {
          speak(
            pick([
              'YO PUT ME DOWN, STOP THE FANUM TAX 😭',
              'grabbing a helpless clanker? out of pocket 🤖',
              `bffr i’m literally ${getBotSize()} pixels tall chill 😭`,
              'yo twin unhand me, this is a canon event 💔'
            ]),
            { force: true, mood: 'shocked', durationMs: 2200 }
          );
        }
      }

      if (!pointer.dragging) return;

      const size = getBotSize();
      const { vw, vh } = getViewport();
      const maxX = Math.max(0, vw - size);
      const maxY = Math.max(0, vh - size);
      const nextX = clamp(e.clientX - pointer.offsetX, 0, maxX);
      const nextY = clamp(e.clientY - pointer.offsetY, 0, maxY);

      const now = performance.now();
      const dt = Math.max(0.004, (now - pointer.lastTime) / 1000);
      const instVx = (e.clientX - pointer.lastX) / dt;
      const instVy = (e.clientY - pointer.lastY) / dt;
      pointer.vx = pointer.vx * 0.45 + instVx * 0.55;
      pointer.vy = pointer.vy * 0.45 + instVy * 0.55;
      pointer.lastX = e.clientX;
      pointer.lastY = e.clientY;
      pointer.lastTime = now;

      phys.x = nextX;
      phys.y = nextY;
      phys.rot = clamp(pointer.vx * 0.025, -24, 24);
      renderBotTransform();
      positionBubble();
    });

    function finishPointer(e) {
      if (!pointer.active) return;
      const wasDragging = pointer.dragging;
      pointer.active = false;
      pointer.dragging = false;
      pointer.id = null;
      botBtn.classList.remove('dragging');
      botWrap.classList.remove('is-grabbed');

      if (!wasDragging) {
        handleBotClick();
        return;
      }

      // Release with throw physics!
      const speed = Math.hypot(pointer.vx, pointer.vy);
      phys.vx = clamp(pointer.vx, -1550, 1550);
      phys.vy = clamp(pointer.vy, -1550, 1550);
      phys.state = 'air';
      phys.surface = null;

      if (speed > 760) {
        speak(
          pick([
            'WEEEE— WHY WOULD U YEET ME 😭💀',
            'my gyroscopes are cooked, i’m about to crash out 🥀',
            'L+Ratio + zero rizz for throwing a clanker 🚨',
            'bro really hit a six-seven throw on me 😭'
          ]),
          { force: true, mood: 'shocked' }
        );
      }
    }

    botBtn.addEventListener('pointerup', finishPointer);
    botBtn.addEventListener('lostpointercapture', finishPointer);

    // Keyboard movement accessibility
    botBtn.addEventListener('keydown', (e) => {
      const step = 18;
      const size = getBotSize();
      const { vw, vh } = getViewport();
      const maxX = Math.max(0, vw - size);
      const maxY = Math.max(0, vh - size);
      let dir = null;

      if (e.key === 'ArrowLeft') {
        phys.x = clamp(phys.x - step, 0, maxX);
        phys.facing = -1;
        dir = 'left';
      } else if (e.key === 'ArrowRight') {
        phys.x = clamp(phys.x + step, 0, maxX);
        phys.facing = 1;
        dir = 'right';
      } else if (e.key === 'ArrowUp') {
        phys.y = clamp(phys.y - step, 0, maxY);
        phys.state = 'air';
        phys.vy = 0;
        dir = 'up';
      } else if (e.key === 'ArrowDown') {
        phys.y = clamp(phys.y + step, 0, maxY);
        phys.state = 'air';
        phys.vy = 0;
        dir = 'down';
      } else if (e.key === 'p' || e.key === 'P') {
        e.preventDefault();
        setParked(true);
        return;
      }

      if (dir) {
        e.preventDefault();
        renderBotTransform();
        positionBubble();
        announceMove(`Wall-E moved ${dir}`);
      }
    });

    // Cursor tracking for expressive binocular eyes
    document.addEventListener(
      'pointermove',
      (e) => {
        pointer.mouseX = e.clientX;
        pointer.mouseY = e.clientY;
      },
      { passive: true }
    );

    // Bubble controls
    if (bubbleEl) {
      bubbleEl.addEventListener('mouseenter', () => {
        bubbleHovering = true;
      });
      bubbleEl.addEventListener('mouseleave', () => {
        bubbleHovering = false;
        if (bubbleTimer) clearTimeout(bubbleTimer);
        bubbleTimer = setTimeout(() => {
          hideBubble();
          if (botWrap) delete botWrap.dataset.mood;
        }, 2500);
      });
    }

    if (suggestBtn) {
      suggestBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        if (suggestedTrack && typeof playTrackCallback === 'function') {
          playTrackCallback(suggestedTrack.id);
          speak(`locked in "${suggestedTrack.title}" 🔥 enjoy!`, { force: true, mood: 'happy' });
        }
      });
    }

    if (sleepBtn) {
      sleepBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        setParked(true);
      });
    }

    if (wakeBtn) {
      wakeBtn.addEventListener('click', () => {
        setParked(false);
      });
    }

    // Re-scan surfaces on scroll or resize
    window.addEventListener(
      'resize',
      () => {
        const size = getBotSize();
        const { vw } = getViewport();
        const floorY = getFloorY();
        phys.x = clamp(phys.x, 0, Math.max(0, vw - size));
        phys.y = clamp(phys.y, 0, Math.max(0, floorY - size));
        collectSurfaces();
        renderBotTransform();
        positionBubble();
      },
      { passive: true }
    );

    window.addEventListener(
      'scroll',
      () => {
        phys.lastSurfaceScan = 0;
      },
      { passive: true, capture: true }
    );
  }

  function updateEyeTracking() {
    if (!pupilEls.length) return;
    const size = getBotSize();
    const cx = phys.x + size / 2;
    const cy = phys.y + size * 0.25;
    const dx = pointer.mouseX - cx;
    const dy = pointer.mouseY - cy;
    const dist = Math.hypot(dx, dy) || 1;
    const maxOffset = 1.35;
    // Compensate eye offset for both wall rotation and horizontal facing flip
    const rad = (-phys.rot * Math.PI) / 180;
    const rx = (dx / dist) * maxOffset;
    const ry = (dy / dist) * maxOffset;
    const flipScale = phys.state === 'wall-left' || phys.state === 'wall-right' ? 1 : phys.facing;
    const ox = (rx * Math.cos(rad) - ry * Math.sin(rad)) * flipScale;
    const oy = rx * Math.sin(rad) + ry * Math.cos(rad);

    pupilEls.forEach((p) => {
      const baseCx = parseFloat(p.dataset.cx || '14.5');
      const baseCy = parseFloat(p.dataset.cy || '9.2');
      p.setAttribute('cx', (baseCx + ox).toFixed(2));
      p.setAttribute('cy', (baseCy + oy).toFixed(2));
    });
  }

  function scheduleBlink() {
    if (blinkTimer) clearTimeout(blinkTimer);
    blinkTimer = setTimeout(() => {
      if (botWrap && !isParked && phys.state !== 'drag') {
        botWrap.classList.add('blinking');
        setTimeout(() => {
          if (botWrap) botWrap.classList.remove('blinking');
        }, 140);
      }
      scheduleBlink();
    }, randRange(2600, 5600));
  }

  function renderBotTransform() {
    if (!botWrap) return;
    const flipScale = phys.state === 'wall-left' || phys.state === 'wall-right' ? 1 : phys.facing;
    botWrap.style.transform = `translate3d(${phys.x.toFixed(1)}px, ${phys.y.toFixed(
      1
    )}px, 0) rotate(${phys.rot.toFixed(1)}deg) scale(${(phys.scaleX * flipScale).toFixed(
      3
    )}, ${phys.scaleY.toFixed(3)})`;
  }

  function chooseNextBehavior(now) {
    phys.nextActionAt = now + randRange(2200, 5200);
    const { vw } = getViewport();
    const size = getBotSize();

    if (phys.state === 'ground') {
      const r = Math.random();
      if (r < 0.52) {
        // Patrol left or right along current surface
        const dir = Math.random() < 0.5 ? -1 : 1;
        phys.facing = dir;
        phys.vx = dir * randRange(44, 82);
      } else if (r < 0.78) {
        // Stop & look around
        phys.vx = 0;
      } else {
        // Playful hop toward another surface or wall!
        const dir = phys.x < vw * 0.5 ? 1 : -1;
        phys.facing = Math.random() < 0.7 ? dir : -dir;
        phys.vx = phys.facing * randRange(130, 290);
        phys.vy = -randRange(380, 560);
        phys.state = 'air';
        phys.surface = null;
        phys.scaleX = 0.9;
        phys.scaleY = 1.14;
      }
    } else if (phys.state === 'wall-left' || phys.state === 'wall-right') {
      const r = Math.random();
      if (r < 0.48) {
        // Crawl up or down the wall
        phys.wallDir = Math.random() < 0.5 ? -1 : 1;
        phys.vy = phys.wallDir * randRange(36, 68);
      } else if (r < 0.7) {
        // Hang still on the wall
        phys.vy = 0;
      } else {
        // Kick off the wall back into the screen!
        const jumpDir = phys.state === 'wall-left' ? 1 : -1;
        phys.facing = jumpDir;
        phys.vx = jumpDir * randRange(210, 340);
        phys.vy = -randRange(320, 480);
        phys.state = 'air';
        phys.surface = null;
        phys.scaleX = 0.88;
        phys.scaleY = 1.15;
      }
    }
    // Keep within horizontal bounds if idle
    if (phys.x <= 2 && phys.vx < 0) phys.vx = Math.abs(phys.vx);
    if (phys.x >= vw - size - 2 && phys.vx > 0) phys.vx = -Math.abs(phys.vx);
  }

  function stepPhysics(now) {
    if (isParked) return;

    const dt = Math.min(0.032, Math.max(0.001, (now - phys.lastFrame) / 1000));
    phys.lastFrame = now;

    if (prefersReducedMotion()) {
      // Static gentle rest above playerBar when reduced motion is preferred
      const size = getBotSize();
      const { vw } = getViewport();
      phys.x = clamp(vw - size - 24, 10, Math.max(10, vw - size - 10));
      phys.y = Math.max(40, getFloorY() - size);
      phys.rot = 0;
      phys.vx = 0;
      phys.vy = 0;
      phys.state = 'ground';
      renderBotTransform();
      positionBubble();
      rafId = requestAnimationFrame(stepPhysics);
      return;
    }

    if (now - phys.lastSurfaceScan > 160) {
      collectSurfaces();
      phys.lastSurfaceScan = now;
    }

    const size = getBotSize();
    const { vw } = getViewport();
    const floorY = getFloorY();

    // Recover squash & stretch smoothly back to 1,1
    phys.scaleX += (1 - phys.scaleX) * Math.min(1, dt * 12);
    phys.scaleY += (1 - phys.scaleY) * Math.min(1, dt * 12);

    if (phys.state !== 'drag') {
      if (now >= phys.nextActionAt) {
        chooseNextBehavior(now);
      }

      if (phys.state === 'air') {
        const prevY = phys.y;
        phys.vy += GRAVITY * dt;
        phys.vx *= Math.pow(0.994, dt * 60);

        phys.x += phys.vx * dt;
        phys.y += phys.vy * dt;

        // Subtle air tilt or throw spin
        if (Math.abs(phys.vx) > 650) {
          phys.rot += phys.vx * dt * 0.45;
        } else {
          const targetAirRot = clamp(phys.vx * 0.04, -22, 22);
          phys.rot += (targetAirRot - phys.rot) * Math.min(1, dt * 10);
        }

        if (Math.abs(phys.vx) > 25) {
          phys.facing = phys.vx > 0 ? 1 : -1;
        }

        // Ceiling bounce
        if (phys.y < 0) {
          phys.y = 0;
          phys.vy = Math.abs(phys.vy) * 0.35;
        }

        // Left / Right wall hit -> magnetic wall hang or bounce!
        if (phys.x <= 0) {
          phys.x = 0;
          const hitSpeed = Math.abs(phys.vx);
          if (phys.y < floorY - size - 24 && (hitSpeed > 110 || Math.random() < 0.65)) {
            phys.state = 'wall-left';
            phys.vx = 0;
            phys.vy = clamp(phys.vy * 0.25, -90, 90);
            phys.nextActionAt = now + randRange(2400, 4800);
            phys.scaleX = 1.06;
            phys.scaleY = 0.94;
            if (Math.random() < 0.38) {
              speak(
                pick([
                  'spider-clanker mode locked in 🕷️',
                  'gravity? cap. pure sigma wall-hang 🧲'
                ]),
                { mood: 'happy' }
              );
            }
          } else {
            phys.vx = Math.abs(phys.vx) * 0.55;
          }
        } else if (phys.x >= vw - size) {
          phys.x = vw - size;
          const hitSpeed = Math.abs(phys.vx);
          if (phys.y < floorY - size - 24 && (hitSpeed > 110 || Math.random() < 0.65)) {
            phys.state = 'wall-right';
            phys.vx = 0;
            phys.vy = clamp(phys.vy * 0.25, -90, 90);
            phys.nextActionAt = now + randRange(2400, 4800);
            phys.scaleX = 1.06;
            phys.scaleY = 0.94;
            if (Math.random() < 0.38) {
              speak(
                pick([
                  'who is this diva? just me vibing on the wall ✨',
                  'magnetic treads go brrr, zero skill issue 🧲'
                ]),
                { mood: 'happy' }
              );
            }
          } else {
            phys.vx = -Math.abs(phys.vx) * 0.55;
          }
        }

        // One-way platform landing onto precise DOM surfaces
        if (phys.state === 'air' && phys.vy >= 0) {
          const prevBottom = prevY + size;
          const nextBottom = phys.y + size;
          const centerX = phys.x + size / 2;

          for (const surf of phys.surfaces) {
            if (
              centerX >= surf.left + 4 &&
              centerX <= surf.right - 4 &&
              prevBottom <= surf.top + 8 &&
              nextBottom >= surf.top
            ) {
              phys.y = surf.top - size;
              if (phys.vy > 360) {
                phys.vy = -phys.vy * 0.26;
                phys.vx *= 0.7;
                phys.scaleX = 1.18;
                phys.scaleY = 0.82;
              } else {
                phys.vy = 0;
                phys.vx *= 0.45;
                phys.rot = 0;
                phys.state = 'ground';
                phys.surface = surf;
                phys.scaleX = 1.12;
                phys.scaleY = 0.88;
                phys.nextActionAt = now + randRange(1200, 3200);
              }
              break;
            }
          }
        }

        // Hard floor safety clamp
        if (phys.y + size > floorY) {
          phys.y = floorY - size;
          if (phys.vy > 360) {
            phys.vy = -phys.vy * 0.28;
            phys.vx *= 0.72;
            phys.scaleX = 1.18;
            phys.scaleY = 0.82;
          } else {
            phys.vy = 0;
            phys.vx *= 0.5;
            phys.rot = 0;
            phys.state = 'ground';
            phys.surface = phys.surfaces[phys.surfaces.length - 1] || null;
          }
        }
      } else if (phys.state === 'ground') {
        // Track live surface geometry (so Wall-E rides along when scrolling!)
        let surf = phys.surface;
        if (surf && surf.el) {
          if (!isElementActuallyVisible(surf.el)) {
            surf = null;
          } else {
            const r = surf.el.getBoundingClientRect();
            if (
              r.width < 30 ||
              r.height < 10 ||
              r.top < 40 ||
              (surf.kind !== 'floor' && r.top > floorY - 4)
            ) {
              surf = null;
            } else {
              surf.left = Math.max(0, r.left);
              surf.right = Math.min(vw, r.right);
              surf.top = surf.kind === 'floor' ? floorY : r.top;
              phys.y = surf.top - size;
            }
          }
        } else if (surf && surf.kind === 'floor') {
          surf.left = 0;
          surf.right = vw;
          surf.top = floorY;
          phys.y = floorY - size;
        }

        if (!surf) {
          phys.state = 'air';
          phys.surface = null;
        } else {
          phys.x += phys.vx * dt;
          phys.rot += (0 - phys.rot) * Math.min(1, dt * 14);

          if (Math.abs(phys.vx) > 8) {
            phys.facing = phys.vx > 0 ? 1 : -1;
          }

          const centerX = phys.x + size / 2;

          // Viewport wall contact while patrolling floor -> chance to climb up wall!
          if (phys.x <= 0 && phys.vx < 0) {
            phys.x = 0;
            if (Math.random() < 0.35) {
              phys.state = 'wall-left';
              phys.vx = 0;
              phys.vy = -52;
              phys.surface = null;
              phys.nextActionAt = now + randRange(2500, 4500);
            } else {
              phys.vx = Math.abs(phys.vx);
              phys.facing = 1;
            }
          } else if (phys.x >= vw - size && phys.vx > 0) {
            phys.x = vw - size;
            if (Math.random() < 0.35) {
              phys.state = 'wall-right';
              phys.vx = 0;
              phys.vy = -52;
              phys.surface = null;
              phys.nextActionAt = now + randRange(2500, 4500);
            } else {
              phys.vx = -Math.abs(phys.vx);
              phys.facing = -1;
            }
          } else if (surf.kind === 'card') {
            // Card edge: either turn around or roll off into gravity
            if (centerX < surf.left + 6 && phys.vx < 0) {
              if (Math.random() < 0.65) {
                phys.vx = Math.abs(phys.vx);
                phys.facing = 1;
              } else {
                phys.state = 'air';
                phys.surface = null;
              }
            } else if (centerX > surf.right - 6 && phys.vx > 0) {
              if (Math.random() < 0.65) {
                phys.vx = -Math.abs(phys.vx);
                phys.facing = -1;
              } else {
                phys.state = 'air';
                phys.surface = null;
              }
            }
          }
        }
      } else if (phys.state === 'wall-left' || phys.state === 'wall-right') {
        const targetRot = phys.state === 'wall-left' ? 90 : -90;
        phys.rot += (targetRot - phys.rot) * Math.min(1, dt * 14);
        phys.x = phys.state === 'wall-left' ? 0 : vw - size;

        phys.y += phys.vy * dt;
        const minWallY = 52;
        const maxWallY = Math.max(minWallY, floorY - size - 6);
        if (phys.y <= minWallY) {
          phys.y = minWallY;
          phys.vy = Math.abs(phys.vy) * 0.5;
        } else if (phys.y >= maxWallY) {
          phys.y = maxWallY;
          phys.vy = -Math.abs(phys.vy) * 0.5;
        }
      }
    }

    // Hard viewport containment guard (prevents any out-of-bounds drift)
    if (phys.state !== 'drag') {
      phys.x = clamp(phys.x, 0, Math.max(0, vw - size));
      phys.y = clamp(phys.y, 0, Math.max(0, floorY - size));
    }

    // Tread animation state class
    const isRolling =
      (phys.state === 'ground' && Math.abs(phys.vx) > 10) ||
      ((phys.state === 'wall-left' || phys.state === 'wall-right') && Math.abs(phys.vy) > 10);
    botWrap.classList.toggle('is-rolling', isRolling);
    botWrap.classList.toggle('is-playing-music', Boolean(liveState.isPlaying));

    renderBotTransform();
    updateEyeTracking();
    positionBubble();

    // Ambient chatter every 18-30s
    if (now >= nextAmbientAt) {
      nextAmbientAt = now + randRange(18000, 29000);
      if (!pointer.dragging && (!bubbleEl || bubbleEl.style.display === 'none')) {
        speakRandomContextLine(Math.random() < 0.4);
      }
    }

    rafId = requestAnimationFrame(stepPhysics);
  }

  function startLoop() {
    if (rafId !== null || isParked) return;
    phys.lastFrame = performance.now();
    rafId = requestAnimationFrame(stepPhysics);
  }

  function init() {
    createBotDOM();
    if (isParked) {
      botWrap.style.display = 'none';
      wakeBtn.style.display = 'flex';
      return;
    }

    collectSurfaces();
    const size = getBotSize();
    const { vw } = getViewport();
    phys.x = clamp(vw - size - 32, 12, Math.max(12, vw - size - 12));
    phys.y = Math.max(40, getFloorY() - size - 90);
    phys.vx = -48;
    phys.vy = 0;
    phys.state = 'air';
    phys.nextActionAt = performance.now() + 2600;

    scheduleBlink();
    startLoop();

    // Friendly first hello once settled
    setTimeout(() => {
      if (!isParked) {
        speak(
          pick([
            'beep boop! this clanker passes the vibe check 🤖',
            'wall-e locked in for lossless FLAC duty 🔊'
          ]),
          { force: true, mood: 'happy' }
        );
      }
    }, 1800);
  }

  function notify(eventType, payload = {}) {
    if (eventType === 'track_play' && payload) {
      liveState.isPlaying = true;
      liveState.currentTrack = payload;
      if (!isParked && Math.random() < 0.45) {
        if (payload.isLossyTranscode) {
          speak('16-CUT transcode?? caught in 4K, major red flag 🚩💀', {
            force: true,
            mood: 'scold'
          });
        } else {
          speak(
            pick([
              `${payload.artist} in lossless FLAC? elite ball knowledge 🔥`,
              `icl "${payload.title}" literally ate and left no crumbs`,
              `zero compression, +1000 aura. massive W 🎸`,
              `valid pick twin, ${payload.artist} understood the assignment ✨`
            ]),
            { force: false, mood: 'happy' }
          );
        }
      }
    } else if (eventType === 'track_pause') {
      liveState.isPlaying = false;
      if (!isParked && liveState.currentTrack && Math.random() < 0.4) {
        speak(
          pick([
            `bro paused ${liveState.currentTrack.artist} mid-vibe... -1000 aura 💔`,
            'silence in a FLAC archive?? ts pmo, press play rn 💀',
            'L+Ratio for pausing peak music ngl 🥀'
          ]),
          { force: false, mood: 'scold' }
        );
      }
    } else if (eventType === 'track_resume') {
      liveState.isPlaying = true;
    } else if (eventType === 'track_skip') {
      const now = performance.now();
      skipTimestamps = skipTimestamps.filter((t) => now - t < 8000);
      skipTimestamps.push(now);
      if (!isParked && skipTimestamps.length >= 3) {
        skipTimestamps = [];
        speak(
          pick([
            'skipping songs like TikTok brainrot 😭 let him cook!',
            'bro’s attention span is cooked 💀 skill issue fr',
            'stop rage-baiting my queue and pick a track 🥀'
          ]),
          { force: true, mood: 'scold' }
        );
      }
    } else if (eventType === 'eq_change') {
      if (!isParked && payload.preset) {
        if (payload.preset === 'bassbaba') {
          speak('BASSBABA PRESET?! ts is bussin, my bolts are shaking 🔊', {
            force: true,
            mood: 'happy'
          });
        } else if (payload.preset === 'rock') {
          speak('rock/metal bite enabled — pure gas, tuff riff incoming 🤘', {
            force: true,
            mood: 'happy'
          });
        } else if (payload.preset === 'flat') {
          speak('bit-perfect flat EQ? valid. true lossless purist aura 🧐', {
            force: true,
            mood: 'happy'
          });
        }
      }
    } else if (eventType === 'search_empty') {
      if (!isParked && Math.random() < 0.65) {
        speak(
          pick([
            '0 results?? goofy ahh search query twin 💀',
            'not even my GOAT database knows what u typed, bffr'
          ]),
          { force: false, mood: 'scold' }
        );
      }
    } else if (eventType === 'fullscreen_open') {
      phys.lastSurfaceScan = 0;
      if (!isParked && Math.random() < 0.5) {
        speak(
          pick([
            'full audiophile flow state unlocked ✨',
            'jewel case looking crisp, immaculate drip 💿'
          ]),
          { force: false, mood: 'happy' }
        );
      }
    } else if (eventType === 'layout_change' || eventType === 'view_change') {
      phys.lastSurfaceScan = 0;
    }
  }

  function setCatalog(catalog, onPlayTrack) {
    if (Array.isArray(catalog)) catalogRef = catalog;
    if (typeof onPlayTrack === 'function') playTrackCallback = onPlayTrack;
  }

  window.WalleBot = {
    init,
    notify,
    setCatalog
  };
})();
