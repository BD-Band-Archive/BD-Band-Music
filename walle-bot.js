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
  let audioProbeFn = null;
  let liveState = {
    isPlaying: false,
    currentTrack: null
  };

  let isParked = localStorage.getItem(STORAGE_PARKED_KEY) === 'true';
  let isNapping = false;
  let lastActiveAt = performance.now();
  const NAP_IDLE_MS = 45000;
  let beatEnergy = 0;
  let prevRawBass = 0;
  let lastBeatBounceAt = 0;
  let tremorUntil = 0;
  let lastBassQuipAt = 0;
  let startledTimer = null;
  let hardThrowTimes = [];
  let throwStreak = 0;
  let zeroGUntil = 0;
  let chaseUntil = 0;
  let wallHangTimes = [];
  let lastRowHoverAt = 0;
  let lastCdWatchAt = 0;

  // DOM refs
  let layerEl = null;
  let botWrap = null;
  let botBtn = null;
  let wandBtn = null;
  let headEl = null;
  let ledEls = [];
  let bubbleEl = null;
  let msgEl = null;
  let suggestBtn = null;
  let sleepBtn = null;
  let wakeBtn = null;
  let liveRegion = null;
  let pupilEls = [];
  let suppressNextTrackPlaySpeak = false;
  let lastLoreText = '';
  let humTimer = null;
  let nextHumAt = performance.now() + randRange(28000, 52000);
  let lastHumLine = '';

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

  function isEqOpen() {
    const eqModal = document.getElementById('eqModal');
    return Boolean(eqModal && eqModal.style.display === 'flex');
  }

  function isOverlayBlockingPlayerBar() {
    const landing = document.getElementById('landingOverlay');
    const immersive = document.getElementById('immersivePlayerOverlay');
    const landingVisible = landing && !landing.classList.contains('dismissed');
    const immersiveVisible =
      immersive && immersive.classList.contains('active') && immersive.style.display !== 'none';
    return landingVisible || immersiveVisible || isEqOpen();
  }

  function isElementActuallyVisible(el) {
    if (!el || !el.isConnected) return false;
    if (el.closest('.landing-overlay.dismissed')) return false;
    const eq = el.closest('#eqModal');
    if (eq && eq.style.display !== 'flex') return false;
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
    if (isEqOpen()) {
      selectors = ['.eq-panel'];
    } else if (immersiveVisible) {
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
        <div class="walle-zzz" aria-hidden="true"><span>z</span><span>Z</span><span>z</span></div>
        <div class="walle-hum-notes" aria-hidden="true"><span>♪</span><span>♫</span><span>♪</span></div>
        <div class="walle-alert-pop" aria-hidden="true">❗</div>
        <button
          type="button"
          id="walleBotBtn"
          class="walle-bot-btn"
          aria-label="Wall-E music bot. Click for music advice, drag to toss, or use arrow keys to move."
          title="Wall-E • Click to chat, drag to throw, touch wand for Vibe Me!"
        >
          <svg class="walle-svg" viewBox="0 0 44 44" width="100%" height="100%" aria-hidden="true">
            <defs>
              <linearGradient id="walleWandStickGrad" x1="0%" y1="100%" x2="100%" y2="0%">
                <stop offset="0%" stop-color="#6b4226" />
                <stop offset="78%" stop-color="#a855f7" />
                <stop offset="100%" stop-color="#fde047" />
              </linearGradient>
              <radialGradient id="walleWandGlowGrad" cx="50%" cy="50%" r="50%">
                <stop offset="0%" stop-color="#fef08a" stop-opacity="0.95" />
                <stop offset="55%" stop-color="#a855f7" stop-opacity="0.45" />
                <stop offset="100%" stop-color="#38bdf8" stop-opacity="0" />
              </radialGradient>
            </defs>

            <!-- Left Arm -->
            <g class="walle-arm walle-arm-l">
              <rect x="3" y="21" width="5" height="3.2" rx="1.4" fill="#94a3b8" />
              <path d="M2 20.5 L4.5 19 L4.5 25 L2 23.5 Z" fill="#cbd5e1" />
            </g>
            <!-- Right Arm holding Magic Vibe Wand -->
            <g class="walle-arm walle-arm-r">
              <rect x="36" y="21" width="4.5" height="3.2" rx="1.4" fill="#94a3b8" />
              <g class="walle-wand">
                <circle class="walle-wand-halo" cx="49.5" cy="9" r="5.5" fill="url(#walleWandGlowGrad)" />
                <line x1="38.8" y1="25.2" x2="49.2" y2="9.4" stroke="url(#walleWandStickGrad)" stroke-width="2" stroke-linecap="round" />
                <line x1="47.2" y1="12.5" x2="49.2" y2="9.4" stroke="#facc15" stroke-width="2.2" stroke-linecap="round" />
                <!-- 4-point Star Tip -->
                <path class="walle-wand-star" d="M49.5 4.3 L50.8 7.7 L54.2 9 L50.8 10.3 L49.5 13.7 L48.2 10.3 L44.8 9 L48.2 7.7 Z" fill="#fde047" stroke="#f59e0b" stroke-width="0.45" />
                <!-- Magic Sparkles -->
                <circle class="walle-wand-spark s1" cx="44.8" cy="6.2" r="0.9" fill="#38bdf8" />
                <circle class="walle-wand-spark s2" cx="53.6" cy="13.2" r="0.85" fill="#e879f9" />
                <circle class="walle-wand-spark s3" cx="52.8" cy="5.4" r="0.7" fill="#ffffff" />
              </g>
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

            <!-- Soft-Landing Hover Thrusters -->
            <g class="walle-thrusters">
              <polygon points="9,40 14,40 11.5,45.5" fill="#38bdf8" />
              <polygon points="10.2,40 12.8,40 11.5,43.5" fill="#e0f2fe" />
              <polygon points="30,40 35,40 32.5,45.5" fill="#38bdf8" />
              <polygon points="31.2,40 33.8,40 32.5,43.5" fill="#e0f2fe" />
            </g>
          </svg>
        </button>
        <button
          type="button"
          id="walleWandBtn"
          class="walle-wand-btn"
          aria-label="Magic Vibe Wand. Touch to play a random lossless gem."
          title="Magic Vibe Wand ✨ Touch for a random lossless gem!"
        ></button>
      </div>

      <div id="walleSpeechBubble" class="walle-speech-bubble" role="status" aria-live="polite" style="display: none;">
        <div class="walle-bubble-top">
          <span class="walle-msg" id="walleMsg"></span>
          <button type="button" id="walleSleepBtn" class="walle-sleep-btn" title="Park / Hide Wall-E" aria-label="Park Wall-E bot">✕</button>
        </div>
        <div class="walle-bubble-actions">
          <button type="button" id="walleSuggestBtn" class="walle-suggest-btn" style="display: none;"></button>
        </div>
      </div>

      <button type="button" id="walleWakeBtn" class="walle-wake-btn" title="Wake Wall-E Bot" aria-label="Wake Wall-E Bot" style="display: none;">
        🤖
      </button>
    `;

    document.body.appendChild(layerEl);

    botWrap = document.getElementById('walleBotWrap');
    botBtn = document.getElementById('walleBotBtn');
    wandBtn = document.getElementById('walleWandBtn');
    headEl = layerEl.querySelector('.walle-head');
    ledEls = Array.from(layerEl.querySelectorAll('.walle-led-1, .walle-led-2, .walle-led-3'));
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

  // =========================================================================
  // BD Band Culture: Deep-Cut Fun Facts & Bangla Band Brainrot Lore
  // =========================================================================
  const BD_GENERAL_LORE = [
    'Miles lore: Shafin Ahmed sang "Firiye Dao" with a severe cold — planned to re-record, kept the raspy scratch take instead 🎙️🔥',
    'AB tone myth: Ayub Bachchu’s 90s "Sei Tumi" sustain came from pushing modest Dhaka studio solid-state amps & stock pedals to redline ⚡🎸',
    'One-take chaos: early Warfaze ("Bose Achi Eka") had no pitch correction — miss a cue at min 5 & the tape rewound to 0:00 📼💀',
    'Literary rock: Artcell’s 16-min "Oniket Prantor" weaves direct nods to Jibanananda Das’s "Banalata Sen" 📖🔥',
    'Campus jam trap: 1 guy starts 16-min "Oniket Prantor" on a detuned acoustic, loses steam by min 6, & mumbles the solo 😭🎸',
    'Underground tape lore: Black, Cryptic Fate & Aurthohin blew up on dubbed TDK cassettes in Elephant Road & New Market — often miscredited by hand 📼',
    '"Boka Manush" syndrome: every Dhaka guy with a 3,500 BDT Science Lab acoustic playing on a 2 AM rooftop staring at the ceiling fan 🥀',
    'Comment-section war: 2012 Tahsan/Habib/Black heartbreak nostalgia vs Gen-Z "bhai ki chilo eta" slowed+reverb rain edits 😭💔',
    'Bassbaba Sumon lore: survived multiple near-death health battles & returned with a 5-string bass — literal unkillable anime final boss 🎸👑',
    'Delulu check: thinking Black’s "Uthshober Por" came out 5 years ago (it was 2003). Jon Kabir refuses to age while we have back pain 💀',
    'Dhaka Monsoon Trigger: 1 drop of rain forces 40% of the city to queue Artcell, Meghdal, or Shironamhin under a rickshaw hood 🌧️🎶',
    '2000s Underground lore: Rockstrata, Metal Maze & Powersurge melted Dhaka studio amps long before lossless FLAC existed 🤘🔥',
    'Stoic Bliss & Fuad lore: had every Nokia 3310 & Sony Ericsson Walkman phone in Dhaka on an absolute chokehold 📱🔊',
    'Dhaka audiophile truth nuke: physical CD rippers on Soulseek, Telegram & TBD literally saved Bangla rock from disc rot 💿✨',
    'Mixed album factory: Isha Khan Duray & G-Series bundled 10–12 bands onto Charpotro & Agontuk, launching Artcell, Black & Nemesis overnight 💿🔥',
    'RCC, TSC & IEB gig lore: 5 bands sharing 1 beat-up drum kit, 2 borrowed pedals & a duct-taped bass amp like relay batons 🥁⚡',
    'Artcell Onno Shomoy lore: Ershad & Lincoln tracked 2002 takes on razor-thin studio budgets after basement gigs — raw analog perfection 🎸📼',
    'Black split lore: after Amar Prithibi & Uthshober Por, Tahsan, Tony & Jahan exited — Jon Kabir & Miraz rebuilt from scratch on Abar (2008) 🎸🔥',
    'Extreme metal lore: Metal Maze, Severe Dementia & Powersurge moshed so hard at Drockstars that organizers threatened to cut the breaker 🤘⚡',
    'Soundcheck brainrot: "Brother, ekta distorted tone den" -> 15 mins dialing a Metal Zone MT-2 beehive tone before the engineer mutes u anyway 🐝🎛️',
    'Artcell litmus test: citing "Oniket Prantor" = casual; citing "Chile Kothar Shepai" or "Opomrityu" = certified 2000s veteran 🧠🔥',
    'Bootleg notebook lore: memorizing wrong lyrics to Black’s "Amra", Cryptic Fate’s "Cholo Bangladesh" & Nemesis’s "Kobe" in Farmgate coaching centers 📓😭',
    '2000s G-Series art: low-res Photoshop grunge textures, brooding Dhanmondi rooftop B&W band photos & Papyrus/gothic fonts 🎨💀',
    '"2003-er Agontuk 2 shunle bujhten" — 38-year-old corporate bankers in faded black band tees under every modern indie track 💼🤘'
  ];

  const BD_ARTIST_LORE = [
    {
      match: /artcell|oniket|dhushor|onno shomoy|chile kothar|opomrityu/i,
      facts: [
        'Artcell lore: 16-min "Oniket Prantor" weaves direct nods to Jibanananda Das’s "Banalata Sen" — literal prog-rock poetry 📖🔥',
        'Every campus jam has 1 guy attempting all 16 mins of "Oniket Prantor" on a detuned acoustic & mumbling the solo at min 6 😭',
        'Dhaka Monsoon Trigger: 1 drop of rain = instant "Dhushor Shomoy" queue under a rickshaw hood 🌧️🎸',
        'Onno Shomoy lore: Ershad & Lincoln tracked 2002 parts on razor-thin budgets after basement gigs — raw, sacred analog perfection 🎸📼',
        'Artcell litmus test: citing "Oniket Prantor" = casual; citing "Chile Kothar Shepai" or "Opomrityu" = certified 2000s veteran 🧠🔥'
      ]
    },
    {
      match: /ayub bachchu|lrb|sei tumi|cholo bodle/i,
      facts: [
        'AB tone myth: fans hunted boutique amps for "Sei Tumi" — he really just clipped local Dhaka solid-state amps past redline 🎸⚡',
        'Ayub Bachchu studio lore: stock distortion pedals pushed to their clipping limits = pure 90s Dhaka analog magic 🔥'
      ]
    },
    {
      match: /warfaze|bose achi|obak|pothchola|jibondhara/i,
      facts: [
        'Warfaze one-take chaos: Babna & Tipu had to nail 7-min takes on "Bose Achi Eka" — miss 1 cue at min 5 & tape rewound to 0:00 📼',
        'No pitch-correction, no DAW comping — early Warfaze albums were pure analog studio endurance tests 🤘🔥'
      ]
    },
    {
      match: /black|jon kabir|uthshober|amar prithibi|\bamra\b/i,
      facts: [
        'Collective delulu: thinking Black’s "Uthshober Por" dropped 5 years ago (it was 2003) while Jon Kabir refuses to age 💀🥀',
        'Black lore: from Elephant Road TDK cassettes to 2012 YouTube heartbreak edits — zero skips on "Amar Prithibi" 🔥',
        'Black split lore: after Amar Prithibi & Uthshober Por, Tahsan, Tony & Jahan exited — Jon Kabir & Miraz rebuilt the sound on Abar (2008) 🎸🔥',
        'Bootleg notebook lore: whole generations sang wrong lyrics to Black’s "Amra" from spiral notebooks passed around Farmgate 📓😭'
      ]
    },
    {
      match: /aurthohin|bassbaba|sumon|aushomapto|trimatrik/i,
      facts: [
        'Bassbaba Sumon lore: survived multiple near-death battles & returned with a 5-string bass — unkillable anime final boss aura 🎸👑',
        'Aurthohin trivia: "Aushomapto" & "Trimatrik" still rattle subwoofers across Dhaka 20+ years later 🔊'
      ]
    },
    {
      match: /cryptic fate|arbovirus|vibe|powersurge|metal maze|severe dementia|rockstart|rockstrat|scarecrow|subconscious|cholo bangladesh/i,
      facts: [
        '2000s Dhaka metal lore: Cryptic Fate, Powersurge & Metal Maze were out here melting local amps on pure passion 🤘⚡',
        'Arbovirus "64min53sec" & Vibe "Chena Jogot": literal canon events in Bangladeshi underground rock 🔥',
        'Extreme metal lore: Metal Maze, Severe Dementia & Powersurge moshed so hard at Drockstars that venues threatened to cut the breaker ⚡🤘',
        'RCC & IEB gig lore: 5 bands sharing 1 beat-up drum kit, 2 borrowed pedals & a duct-taped bass amp like relay batons 🥁',
        'Soundcheck ritual: "Brother, ekta distorted tone den" -> dialing an MT-2 beehive pedal for 15 mins before the engineer mutes u anyway 🐝🎛️'
      ]
    },
    {
      match: /ashes|boka manush/i,
      facts: [
        '"Boka Manush" syndrome: buying a 3,500 BDT acoustic at Science Lab & playing on a 2 AM Dhaka rooftop staring at the ceiling fan 😭🎸'
      ]
    },
    {
      match: /tahsan|habib|meghdal|shironamhin|arnob/i,
      facts: [
        'Dhaka Monsoon Trigger: 1 raindrop = 40% of the city queuing Meghdal, Shironamhin, or Arnob under a rickshaw hood 🌧️',
        'Comment-section lore: 2012 Tahsan & Habib nostalgia clashing with Gen-Z "bhai ki chilo eta" rain-loop edits 💔😭'
      ]
    },
    {
      match: /agontuk|charpotro|anushilon|projonmo|lokayot|bonno|din bodol|jhalmuri|poizon green|nemesis|\bkobe\b/i,
      facts: [
        'Mixed album factory: Isha Khan Duray & G-Series bundled 10–12 bands onto Charpotro & Agontuk, launching Artcell, Black, Nemesis & Poizon Green overnight 💿🔥',
        'Underground cassette lore: Agontuk & mixed album bootlegs in Elephant Road had hand-written tracklists with hilariously wrong band names 📼💀',
        'Bootleg notebook lore: memorizing completely wrong lyrics to Cryptic Fate’s "Cholo Bangladesh" & Nemesis’s "Kobe" from Bailey Road spiral notebooks 📓😭',
        'G-Series art aesthetic: 2002–2007 CD booklets with low-res Photoshop grunge textures, Dhanmondi rooftop B&W shots & Papyrus fonts 🎨💀',
        '"2003-er Agontuk 2 shunle bujhten" — 38-year-old corporate bankers in faded black band tees under every modern indie track 💼🤘'
      ]
    },
    {
      match: /miles|firiye\s*dao|nei obhimaan/i,
      facts: [
        'Miles lore: Shafin Ahmed sang "Firiye Dao" with a severe cold — planned to re-record, kept the raspy scratch take instead 🎙️🔥'
      ]
    },
    {
      match: /stoic bliss|fuad|abar jigay/i,
      facts: [
        'Stoic Bliss & Fuad lore: had every Nokia 3310 & Sony Ericsson Walkman phone in Dhaka on an absolute chokehold 📱🔊'
      ]
    },
    {
      match: /james|nagar baul|azam khan/i,
      facts: [
        '90s Guru & Nagar Baul lore: cassette decks and open-air Dhaka concerts distorted to oblivion on pure crowd energy 🎸🔥'
      ]
    }
  ];

  let usedLoreSet = new Set();

  function pickNonRepeating(facts) {
    if (!facts || facts.length === 0) return null;
    const candidates = facts.length > 1 ? facts.filter((f) => f !== lastLoreText) : facts;
    const chosen = pick(candidates);
    lastLoreText = chosen;
    return chosen;
  }

  function getMatchingArtistLore(track, options = {}) {
    if (!track) return null;
    const hay = `${track.artist || ''} ${track.album || ''} ${track.title || ''}`;
    const matchingGroups = BD_ARTIST_LORE.filter((group) => group.match.test(hay));
    if (matchingGroups.length === 0) return null;

    for (const group of matchingGroups) {
      const freshArtist = group.facts.filter((f) => !usedLoreSet.has(f));
      if (freshArtist.length > 0) {
        const chosen = pickNonRepeating(freshArtist);
        usedLoreSet.add(chosen);
        return { text: chosen, isFresh: true };
      }
    }

    if (options.allowRepeat) {
      const allFacts = matchingGroups.flatMap((group) => group.facts);
      const chosen = pickNonRepeating(allFacts);
      return { text: chosen, isFresh: false };
    }

    return null;
  }

  function getLoreFact(track = liveState.currentTrack) {
    const matched = getMatchingArtistLore(track, { allowRepeat: false });
    if (matched && Math.random() < 0.78) {
      return matched.text;
    }

    let pool = BD_GENERAL_LORE.filter((f) => !usedLoreSet.has(f));
    if (pool.length === 0) {
      usedLoreSet.clear();
      pool = BD_GENERAL_LORE;
    }
    const chosen = pickNonRepeating(pool);
    usedLoreSet.add(chosen);
    return chosen;
  }

  function speakRandomContextLine(preferSuggestion = false) {
    const t = liveState.currentTrack;

    // 32% chance to drop a BD Band deep-cut fun fact / lore!
    if (!preferSuggestion && Math.random() < 0.34) {
      speak(getLoreFact(t), { force: true, mood: 'happy', durationMs: 8500 });
      return;
    }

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

  function markActive() {
    lastActiveAt = performance.now();
  }

  function enterNapMode() {
    if (isNapping || isParked || !botWrap) return;
    isNapping = true;
    phys.vx = 0;
    phys.vy = 0;
    if (humTimer) {
      clearTimeout(humTimer);
      humTimer = null;
    }
    botWrap.classList.remove('is-humming');
    botWrap.classList.add('is-napping');
    if (headEl) headEl.style.transform = '';
    ledEls.forEach((led) => {
      led.style.opacity = '';
      led.style.transform = '';
    });
    speak(
      pick([
        'battery at 1%... no FLAC detected, entering nap mode 🪫💤',
        'low battery unc... wake me when the bass drops 💤'
      ]),
      { force: true }
    );
  }

  function wakeFromNap(startle = true) {
    markActive();
    if (!isNapping || !botWrap) return;
    isNapping = false;
    botWrap.classList.remove('is-napping');

    if (startle && !prefersReducedMotion()) {
      botWrap.classList.add('is-startled');
      if (startledTimer) clearTimeout(startledTimer);
      startledTimer = setTimeout(() => {
        if (botWrap) botWrap.classList.remove('is-startled');
      }, 900);

      if (phys.state === 'ground') {
        phys.vy = -250;
        phys.state = 'air';
        phys.surface = null;
      }
      phys.scaleX = 0.86;
      phys.scaleY = 1.18;

      speak(
        pick([
          '❗ WHOA— WE BACK?! locked in!! 🔥',
          '*reboots at 100%* aura restored ⚡',
          'i wasn’t sleeping, i was buffering 💀'
        ]),
        { force: true, mood: 'happy' }
      );
    }
  }

  function handleBotClick() {
    if (isNapping) {
      wakeFromNap(true);
      return;
    }
    markActive();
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
      if (humTimer) {
        clearTimeout(humTimer);
        humTimer = null;
      }
      if (botWrap) {
        botWrap.classList.remove('is-humming');
        botWrap.style.display = 'none';
      }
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
        if (isNapping) wakeFromNap(false);
        markActive();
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
        const now = performance.now();
        throwStreak += 1;
        hardThrowTimes = hardThrowTimes.filter((t) => now - t < 12000);
        hardThrowTimes.push(now);

        if (hardThrowTimes.length >= 3 && !prefersReducedMotion()) {
          // 3 hard throws in 12s -> Zero-G DVD-Logo Mode!
          hardThrowTimes = [];
          phys.state = 'zero-g';
          zeroGUntil = now + 6500;
          phys.vx = (phys.vx >= 0 ? 1 : -1) * clamp(Math.abs(phys.vx) * 0.35, 190, 290);
          phys.vy = (phys.vy >= 0 ? 1 : -1) * clamp(Math.abs(phys.vy) * 0.35, 170, 260);
          speak('MY GRAVITY MODULE IS COOKED!! 🚀💀', {
            force: true,
            mood: 'shocked',
            durationMs: 4200
          });
        } else if (throwStreak > 0 && throwStreak % 5 === 0) {
          speak(`${throwStreak}x yeet survival streak — built different 🤖🔥`, {
            force: true,
            mood: 'shocked'
          });
        } else {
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
        if (isNapping) wakeFromNap(false);
        markActive();
        renderBotTransform();
        positionBubble();
        announceMove(`Wall-E moved ${dir}`);
      }
    });

    // Cursor tracking + Laser-Chase trigger
    document.addEventListener(
      'pointermove',
      (e) => {
        pointer.mouseX = e.clientX;
        pointer.mouseY = e.clientY;

        if (!e.shiftKey || isParked || pointer.dragging || prefersReducedMotion()) return;
        const size = getBotSize();
        const dist = Math.hypot(e.clientX - (phys.x + size / 2), e.clientY - (phys.y + size / 2));
        if (phys.state === 'ground' && dist < 340) {
          if (isNapping) wakeFromNap(false);
          markActive();
          chaseUntil = performance.now() + 2000;
        }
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

    if (wandBtn) {
      let wandCastTimer = null;
      wandBtn.addEventListener('pointerdown', (e) => {
        e.stopPropagation();
      });
      wandBtn.addEventListener('pointerenter', () => {
        if (botWrap) botWrap.classList.add('wand-hover');
      });
      wandBtn.addEventListener('pointerleave', () => {
        if (botWrap) botWrap.classList.remove('wand-hover');
      });
      wandBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        if (isNapping) wakeFromNap(false);
        markActive();
        if (botWrap) {
          botWrap.classList.add('is-casting');
          if (wandCastTimer) clearTimeout(wandCastTimer);
          wandCastTimer = setTimeout(() => {
            if (botWrap) botWrap.classList.remove('is-casting');
          }, 750);
        }

        const pickTrack = pickSuggestedTrack();
        if (pickTrack && typeof playTrackCallback === 'function') {
          if (phys.state === 'ground') {
            phys.vy = -340;
            phys.vx = randRange(-90, 90);
            phys.state = 'air';
            phys.surface = null;
          }
          phys.scaleX = 0.86;
          phys.scaleY = 1.18;
          suppressNextTrackPlaySpeak = true;
          playTrackCallback(pickTrack.id);
          speak(`✨ VIBE WAND: "${pickTrack.title}" — ${pickTrack.artist} 🪄🔥`, {
            force: true,
            mood: 'happy'
          });
        } else {
          speak('still loading the FLAC vault... touch my wand in a sec ✨', {
            force: true,
            mood: 'happy'
          });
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
    if (isNapping) {
      phys.vx = 0;
      return;
    }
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

    function recordWallHangCombo(now) {
      wallHangTimes = wallHangTimes.filter((t) => now - t < 14000);
      wallHangTimes.push(now);
      if (wallHangTimes.length >= 3) {
        const count = wallHangTimes.length;
        if (count === 3 || count === 5 || count % 5 === 0) {
          speak(`${count}x spider-clanker combo!! infinite aura 🕷️🔥`, {
            force: true,
            mood: 'happy'
          });
          return true;
        }
      }
      return false;
    }

    if (phys.state !== 'drag') {
      if (phys.state !== 'zero-g' && now >= phys.nextActionAt) {
        chooseNextBehavior(now);
      }

      if (phys.state === 'zero-g') {
        phys.x += phys.vx * dt;
        phys.y += phys.vy * dt;
        phys.rot += 115 * dt;

        if (phys.x <= 0) {
          phys.x = 0;
          phys.vx = Math.abs(phys.vx);
          phys.scaleX = 1.08;
          phys.scaleY = 0.92;
        } else if (phys.x >= vw - size) {
          phys.x = vw - size;
          phys.vx = -Math.abs(phys.vx);
          phys.scaleX = 1.08;
          phys.scaleY = 0.92;
        }

        if (phys.y <= 0) {
          phys.y = 0;
          phys.vy = Math.abs(phys.vy);
          phys.scaleX = 0.92;
          phys.scaleY = 1.08;
        } else if (phys.y >= floorY - size) {
          phys.y = floorY - size;
          phys.vy = -Math.abs(phys.vy);
          phys.scaleX = 0.92;
          phys.scaleY = 1.08;
        }

        if (now >= zeroGUntil) {
          phys.state = 'air';
          phys.surface = null;
          speak('*gravity restored* oof my treads 💀', { force: true });
        }
      } else if (phys.state === 'air') {
        const prevY = phys.y;
        phys.vy += GRAVITY * dt;
        phys.vx *= Math.pow(0.994, dt * 60);

        // Hover-thruster soft landing when dropping fast close to a surface/floor
        let isThrusting = false;
        if (phys.vy > 260) {
          const botBottom = phys.y + size;
          const centerX = phys.x + size / 2;
          let nearestTop = floorY;
          for (const surf of phys.surfaces) {
            if (centerX >= surf.left + 4 && centerX <= surf.right - 4 && surf.top > botBottom) {
              if (surf.top < nearestTop) nearestTop = surf.top;
            }
          }
          const distToSurface = nearestTop - botBottom;
          if (distToSurface > 10 && distToSurface <= 95) {
            isThrusting = true;
            phys.vy -= 560 * dt;
          }
        }
        botWrap.classList.toggle('is-thrusting', isThrusting);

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
            if (!recordWallHangCombo(now) && Math.random() < 0.35) {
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
            if (!recordWallHangCombo(now) && Math.random() < 0.35) {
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
          // Cursor Laser-Chase along current surface
          if (now < chaseUntil && !isNapping) {
            const dx = pointer.mouseX - (phys.x + size / 2);
            if (Math.abs(dx) > 12) {
              phys.facing = Math.sign(dx);
              phys.vx = phys.facing * clamp(Math.abs(dx) * 2.2, 115, 275);
            } else {
              phys.vx *= 0.65;
            }
          } else if (surf.el && surf.el.id === 'jewelCaseBox') {
            // CD Disc Watch: face right toward the spinning CD disc!
            if (Math.abs(phys.vx) < 8) {
              phys.facing = 1;
              if (now - lastCdWatchAt > 16000 && Math.random() < 0.015) {
                lastCdWatchAt = now;
                speak(
                  pick([
                    'watching the CD spin at 1411kbps, peak flow state 💿',
                    'don’t mind me, just guarding the jewel case ✨'
                  ]),
                  { mood: 'happy' }
                );
              }
            }
          }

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

    // Sleepy "Low-Battery" Nap trigger after 45s of silence & idle
    if (
      !liveState.isPlaying &&
      !isNapping &&
      !pointer.active &&
      phys.state === 'ground' &&
      now - lastActiveAt >= NAP_IDLE_MS
    ) {
      enterNapMode();
    }

    // Equalizer Bass-Boost physical tremor
    let renderXOffset = 0;
    let renderYOffset = 0;
    if (now < tremorUntil && !prefersReducedMotion()) {
      renderXOffset = Math.sin(now * 0.09) * 2.4;
      renderYOffset = Math.cos(now * 0.13) * 1.4;
    }

    // Beat-Synced Headbanging (live Web Audio bass energy or groove fallback)
    if (headEl) {
      if (liveState.isPlaying && !isNapping && phys.state !== 'drag' && !prefersReducedMotion()) {
        const probe = audioProbeFn ? audioProbeFn() : null;
        let rawBass = 0;
        let rawMid = 0;
        if (probe && probe.active) {
          if (typeof probe.bass === 'number') {
            rawBass = probe.bass;
            rawMid = typeof probe.mid === 'number' ? probe.mid : probe.bass;
          } else {
            // CORS / fallback groove pulse when frequency bins are zeroed
            rawBass = 0.24 + 0.28 * Math.pow(Math.max(0, Math.sin(now * 0.009)), 2);
            rawMid = 0.2 + 0.22 * Math.pow(Math.max(0, Math.cos(now * 0.0075)), 2);
          }
        }
        beatEnergy += (rawBass - beatEnergy) * 0.32;
        const onset = rawBass - prevRawBass;
        prevRawBass = rawBass;

        const headBob = beatEnergy * 2.4;
        const headTilt = Math.sin(now * 0.0085) * beatEnergy * 8.5;
        headEl.style.transform = `translateY(${headBob.toFixed(2)}px) rotate(${headTilt.toFixed(1)}deg)`;

        if (
          onset > 0.14 &&
          now - lastBeatBounceAt > 240 &&
          phys.state === 'ground' &&
          Math.abs(phys.vx) < 12
        ) {
          lastBeatBounceAt = now;
          phys.scaleX = 1.07;
          phys.scaleY = 0.93;
        }

        if (ledEls.length >= 3) {
          ledEls[0].style.opacity = clamp(0.4 + rawBass * 0.75, 0.35, 1).toFixed(2);
          ledEls[1].style.opacity = clamp(0.4 + rawMid * 0.75, 0.35, 1).toFixed(2);
          ledEls[2].style.opacity = clamp(0.4 + beatEnergy * 0.75, 0.35, 1).toFixed(2);
        }
      } else if (!isNapping) {
        beatEnergy *= 0.85;
        headEl.style.transform = '';
        ledEls.forEach((led) => {
          led.style.opacity = '';
        });
      }
    }

    // Activity state classes
    const isRolling =
      (phys.state === 'ground' && Math.abs(phys.vx) > 10) ||
      ((phys.state === 'wall-left' || phys.state === 'wall-right') && Math.abs(phys.vy) > 10);
    if (phys.state !== 'air') botWrap.classList.remove('is-thrusting');
    botWrap.classList.toggle('is-rolling', isRolling);
    botWrap.classList.toggle('is-playing-music', Boolean(liveState.isPlaying) && !isNapping);
    botWrap.classList.toggle('is-chasing', now < chaseUntil && phys.state === 'ground' && !isNapping);
    botWrap.classList.toggle('is-zero-g', phys.state === 'zero-g');

    if (renderXOffset !== 0 || renderYOffset !== 0) {
      const flipScale = phys.state === 'wall-left' || phys.state === 'wall-right' ? 1 : phys.facing;
      botWrap.style.transform = `translate3d(${(phys.x + renderXOffset).toFixed(1)}px, ${(
        phys.y + renderYOffset
      ).toFixed(1)}px, 0) rotate(${phys.rot.toFixed(1)}deg) scale(${(
        phys.scaleX * flipScale
      ).toFixed(3)}, ${phys.scaleY.toFixed(3)})`;
    } else {
      renderBotTransform();
    }
    updateEyeTracking();
    positionBubble();

    // Ambient chatter every 18-30s (stay quiet while napping)
    if (now >= nextAmbientAt) {
      nextAmbientAt = now + randRange(18000, 29000);
      if (!isNapping && !pointer.dragging && (!bubbleEl || bubbleEl.style.display === 'none')) {
        speakRandomContextLine(Math.random() < 0.4);
      }
    }

    // Occasional gentle humming every ~50-95s
    if (now >= nextHumAt) {
      nextHumAt = now + randRange(50000, 95000);
      if (
        !isNapping &&
        !pointer.dragging &&
        phys.state !== 'drag' &&
        phys.state !== 'zero-g' &&
        (!bubbleEl || bubbleEl.style.display === 'none')
      ) {
        triggerRandomHum(now);
      }
    }

    rafId = requestAnimationFrame(stepPhysics);
  }

  const BD_HUM_LINES = [
    '♪ hmm-hmm~ sei tumi keno eto ochena hole... 🎶',
    '♪ mmm-hmm~ oniket prantor... (16-min hum) 🎵',
    '♪ la-la-hmm~ bose achi eka, obak bhalobasha~ ♪',
    '♪ hmm~ dhushor shomoy, meghla akash... 🎶',
    '♪ doot-doot-hmm~ firiye dao amar ei shob... ♪',
    '♪ hmmm~ ami ekta boka manush, keu jane na~ 🎵',
    '♪ mm-hm~ uthshober por... *nostalgic clanker hums* ♪',
    '♪ la-da-dum~ eito ami, shei chena shorolota~ 🎶',
    '♪ hmm~ neelanjona, cholo bodle jai... ♪',
    '♪ beep-boop-hmmm~ hashi mukh, shironamhin vibes 🎵',
    '♪ hm-hm~ harano bikeler golpo... *happy hums* ♪'
  ];

  function triggerRandomHum(now = performance.now()) {
    if (!botWrap || isParked || isNapping) return;
    let humText = '';
    if (liveState.isPlaying && liveState.currentTrack && Math.random() < 0.45) {
      humText = pick([
        `♪ mmm-hmm~ *humming along to "${liveState.currentTrack.title}"* 🎶`,
        `♪ la-la-hmm~ "${liveState.currentTrack.title}" lives rent-free in my RAM 🎵`
      ]);
    } else {
      const pool = BD_HUM_LINES.length > 1 ? BD_HUM_LINES.filter((h) => h !== lastHumLine) : BD_HUM_LINES;
      humText = pick(pool);
      lastHumLine = humText;
    }

    botWrap.classList.add('is-humming');
    if (humTimer) clearTimeout(humTimer);
    humTimer = setTimeout(() => {
      if (botWrap) botWrap.classList.remove('is-humming');
      humTimer = null;
    }, 4600);

    nextAmbientAt = Math.max(nextAmbientAt, now + 15000);
    speak(humText, { force: true, mood: 'happy', durationMs: 4400 });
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
      const shouldSuppress = suppressNextTrackPlaySpeak;
      suppressNextTrackPlaySpeak = false;
      const wokeUp = isNapping;
      wakeFromNap(true);
      if (!shouldSuppress && !wokeUp && !isParked) {
        if (payload.isLossyTranscode) {
          if (Math.random() < 0.6) {
            speak('16-CUT transcode?? caught in 4K, major red flag 🚩💀', {
              force: true,
              mood: 'scold'
            });
          }
        } else {
          const matchedLore = getMatchingArtistLore(payload, { allowRepeat: true });
          if (matchedLore && (matchedLore.isFresh || Math.random() < 0.55)) {
            speak(matchedLore.text, { force: true, mood: 'happy', durationMs: 8500 });
          } else if (Math.random() < 0.45) {
            if (Math.random() < 0.4) {
              speak(getLoreFact(payload), { force: false, mood: 'happy', durationMs: 8500 });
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
        }
      }
    } else if (eventType === 'track_pause') {
      liveState.isPlaying = false;
      markActive();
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
      wakeFromNap(true);
    } else if (eventType === 'track_skip') {
      markActive();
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
    } else if (eventType === 'eq_open') {
      if (isNapping) wakeFromNap(false);
      markActive();
      phys.lastSurfaceScan = 0;
      collectSurfaces();
      if (!isParked && !prefersReducedMotion()) {
        const eqSurf = phys.surfaces.find((s) => s.el && s.el.classList.contains('eq-panel'));
        if (eqSurf) {
          const size = getBotSize();
          const targetX = clamp((eqSurf.left + eqSurf.right) / 2 - size / 2, eqSurf.left + 8, eqSurf.right - size - 8);
          phys.vx = clamp((targetX - phys.x) * 1.8, -420, 420);
          phys.vy = -340;
          phys.state = 'air';
          phys.surface = null;
          phys.scaleX = 0.9;
          phys.scaleY = 1.14;
        }
        speak(
          pick([
            'inspecting the 10-band DSP faders 🎛️',
            'touch that bass slider, i dare u 👀',
            'equalizer audit mode locked in 🔧'
          ]),
          { force: true, mood: 'happy' }
        );
      }
    } else if (eventType === 'eq_close') {
      phys.lastSurfaceScan = 0;
    } else if (eventType === 'eq_boost') {
      markActive();
      const now = performance.now();
      const bassDb = typeof payload.bassDb === 'number' ? payload.bassDb : 0;
      if (bassDb >= 3 || payload.isHighBass) {
        tremorUntil = now + 620;
        if (phys.state === 'ground' && !prefersReducedMotion()) {
          phys.vy = -140;
          phys.state = 'air';
          phys.surface = null;
        }
        if (!isParked && now - lastBassQuipAt > 3600) {
          lastBassQuipAt = now;
          speak(
            pick([
              'MY BOLTS ARE RATTLING!! 🔊💀',
              'bass boost hitting six-seven on the Richter scale 🔥',
              'sub-bass overload!! pure earthquake aura 🚨'
            ]),
            { force: true, mood: 'shocked' }
          );
        }
      }
    } else if (eventType === 'eq_toggle') {
      markActive();
      if (!isParked && payload.enabled === false) {
        speak('EQ bypassed? bit-perfect sigma mode activated 🧐', { force: true });
      }
    } else if (eventType === 'eq_change') {
      markActive();
      if (!isParked && payload.preset) {
        if (payload.preset === 'bassbaba') {
          tremorUntil = performance.now() + 750;
          if (phys.state === 'ground' && !prefersReducedMotion()) {
            phys.vy = -180;
            phys.state = 'air';
            phys.surface = null;
          }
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
    } else if (eventType === 'row_hover' && payload) {
      const now = performance.now();
      if (isParked || isNapping || pointer.dragging || now - lastRowHoverAt < 14000) return;
      if (bubbleEl && bubbleEl.style.display !== 'none') return;
      lastRowHoverAt = now;
      if (payload.isLossyTranscode) {
        speak(`psst… "${payload.title}" is a 16-CUT transcode, just saying 👀`, {
          force: true,
          mood: 'scold'
        });
      } else if (payload.year && payload.year <= 2005) {
        speak(`${payload.year} vintage ${payload.artist}?? elite old-school ball knowledge 🔥`, {
          force: true,
          mood: 'happy',
          track: payload
        });
      } else {
        speak(
          pick([
            `underrated pick: "${payload.title}" by ${payload.artist} slaps ngl 🎸`,
            `vibe check on "${payload.title}" — certified W track 👀`
          ]),
          { force: true, mood: 'happy', track: payload }
        );
      }
    } else if (eventType === 'queue_open') {
      if (isNapping) wakeFromNap(false);
      markActive();
      phys.lastSurfaceScan = 0;
      setTimeout(() => {
        collectSurfaces();
        if (isParked) return;
        const count = typeof payload.count === 'number' ? payload.count : 0;
        const qSurf = phys.surfaces.find((s) => s.el && s.el.id === 'queueDrawer');
        if (qSurf && !prefersReducedMotion()) {
          const size = getBotSize();
          const targetX = clamp((qSurf.left + qSurf.right) / 2 - size / 2, qSurf.left + 8, qSurf.right - size - 8);
          phys.vx = clamp((targetX - phys.x) * 1.6, -380, 380);
          phys.vy = -260;
          phys.state = 'air';
          phys.surface = null;
        }
        if (count === 0) {
          speak('0 songs in queue? commitment issues fr 💀', { force: true, mood: 'scold' });
        } else if (count >= 5) {
          speak(`${count} tracks stacked?? bro is cooking a whole concert 🔥`, {
            force: true,
            mood: 'happy'
          });
        } else {
          speak(`${count} track${count === 1 ? '' : 's'} queued up — valid setlist, no cap 👀`, {
            force: true,
            mood: 'happy'
          });
        }
      }, 220);
    } else if (eventType === 'layout_change') {
      phys.lastSurfaceScan = 0;
      if (!isParked && phys.surface && phys.surface.el && phys.surface.el.id === 'jewelCaseBox') {
        phys.vy = -200;
        phys.state = 'air';
        phys.surface = null;
        speak('WHOA— THE STAGE JUST MORPHED!! ✨💿', { force: true, mood: 'shocked' });
      }
    } else if (eventType === 'view_change') {
      phys.lastSurfaceScan = 0;
    }
  }

  function setCatalog(catalog, onPlayTrack) {
    if (Array.isArray(catalog)) catalogRef = catalog;
    if (typeof onPlayTrack === 'function') playTrackCallback = onPlayTrack;
  }

  function setAudioProbe(fn) {
    if (typeof fn === 'function') audioProbeFn = fn;
  }

  window.WalleBot = {
    init,
    notify,
    setCatalog,
    setAudioProbe
  };
})();
