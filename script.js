/* ==================================================
   1. Global State
   ================================================== */
let rawGames = [];
let gamesById = new Map();
let genreIndex = new Map();
let filteredGameIds = [];
let displayedCount = 0;
const step = 24;
let activeGenre = 'all';
let searchQuery = '';
let activeFilter = 'all';
let currentGame = null;
let isKidsMode = false;
let bannerKiller;
let pwaPrompt = null;
let isLoading = false;
let batchObserver = null;
let detailsLoadPromise = null;
let detailsLoaded = false;
let detailsById = new Map();
let qrLoadPromise = null;
let translateLoadPromise = null;

const INDEX_FILES = { all: 'games.json', new: 'new.json' };

function normalizeIndexGame(game, isNew, index) {
  const idValue = game?.i ?? game?.id;
  const id = idValue == null ? '' : String(idValue).trim();
  const genres = Array.isArray(game?.g ?? game?.genres) ? (game.g ?? game.genres) : [];
  const image = game?.u ?? game?.images?.[0] ?? '';
  const rawMobileFlags = game?.d ?? game?.mobileReady ?? [];
  const mobileFlags = Array.isArray(rawMobileFlags)
    ? rawMobileFlags
    : typeof rawMobileFlags === 'string'
      ? (rawMobileFlags.includes(',') ? rawMobileFlags.split(',').map(value => value.trim()).filter(Boolean) : rawMobileFlags.length <= 3 ? rawMobileFlags.split('') : [rawMobileFlags])
      : [];
  const title = game?.t ?? game?.title ?? 'Untitled game';
  const launchUrl = getLaunchUrl(game);
  if (!id || !launchUrl) {
    console.warn('[FO.Games][feed] Invalid game record skipped', {
      index,
      id: id || null,
      slug: game?.slug || null,
      title: game?.title || game?.t || null,
      hasGameURL: Boolean(game?.gameURL),
      hasEmbed: Boolean(game?.embed)
    });
    return null;
  }
  return {
    id,
    slug: game.slug ?? game.s ?? '',
    title,
    genres,
    image,
    mobileReady: mobileFlags,
    horizontal: Boolean(game.o ?? game.screenOrientation?.horizontal),
    gameURL: launchUrl,
    searchText: `${title} ${genres.join(' ')}`.toLowerCase(),
    playCount: parseInt(localStorage.getItem(`plays_${id}`) || 0, 10),
    isNew: Boolean(isNew || index < 5),
    isDaily: index === (parseInt(new Date().toISOString().slice(0, 10).replace(/-/g, ''), 10) % 3115)
  };
}

function getLaunchUrl(game) {
  const direct = game?.gameURL ?? game?.url ?? game?.launchUrl;
  if (typeof direct === 'string' && direct.trim()) return direct.trim();
  if (typeof game?.embed === 'string') {
    const match = game.embed.match(/<iframe\b[^>]*\bsrc=["']([^"']+)["']/i);
    if (match?.[1]) return match[1].trim();
  }
  return '';
}

function validateLaunchUrl(url, game) {
  try {
    const parsed = new URL(url, window.location.href);
    if (parsed.protocol !== 'https:') {
      console.error('[FO.Games][launch] Blocked non-HTTPS game URL', { id: game?.id, slug: game?.slug, url });
      return null;
    }
    return parsed.href;
  } catch (error) {
    console.error('[FO.Games][launch] Invalid game URL', { id: game?.id, slug: game?.slug, url, error });
    return null;
  }
}

function rebuildIndexes(hits, isNew) {
  rawGames = hits.map((game, index) => normalizeIndexGame(game, isNew, index)).filter(Boolean);
  gamesById = new Map(rawGames.map(game => [game.id, game]));
  detailsById.forEach((details, id) => {
    const indexed = gamesById.get(id);
    if (indexed) Object.assign(indexed, details, { id, searchText: `${indexed.searchText} ${details.description || ''} ${(details.tags || []).join(' ')}`.toLowerCase() });
  });
  genreIndex = new Map();
  rawGames.forEach(game => game.genres.forEach(genre => {
    if (!genreIndex.has(genre)) genreIndex.set(genre, []);
    genreIndex.get(genre).push(game.id);
  }));
}

async function ensureDetailsLoaded() {
  if (detailsLoaded) return;
  if (!detailsLoadPromise) {
    detailsLoadPromise = fetch('games-details.json')
      .then(response => {
        if (!response.ok) throw new Error('games-details.json not found');
        return response.json();
      })
      .then(payload => {
        Object.entries(payload.games || {}).forEach(([id, details]) => {
          detailsById.set(String(id), details);
          const indexed = gamesById.get(String(id));
          if (indexed) {
            Object.assign(indexed, details, { id: String(id), searchText: `${indexed.searchText} ${details.description || ''} ${(details.tags || []).join(' ')}`.toLowerCase() });
            gamesById.set(String(id), indexed);
          }
        });
        detailsLoaded = true;
      });
  }
  return detailsLoadPromise;
}

function getGameById(id) {
  return gamesById.get(String(id));
}

function supportsDevice(game, device) {
  const devices = Array.isArray(game.mobileReady)
    ? game.mobileReady
    : String(game.mobileReady || '').split('');
  if (device === 'desktop') return devices.some(value => value === 'd' || /desktop/i.test(value));
  return devices.some(value => value === 'm' || /android|ios|mobile/i.test(value));
}

function loadGamesData() {
  const files = activeFilter === 'favorites' || activeFilter === 'played'
    ? [INDEX_FILES.all, INDEX_FILES.new]
    : [INDEX_FILES[activeFilter] || INDEX_FILES.all];

  Promise.all(files.map(file => fetch(file).then(response => {
    if (!response.ok) throw new Error(`${file} not found`);
    return response.json();
  })))
    .then(payloads => {
      const hits = payloads.flatMap(data => data.segments?.[0]?.hits || []);
      const unique = new Map();
      hits.forEach((game, index) => {
        const id = game?.i ?? game?.id;
        if (id == null || String(id).trim() === '') {
          console.warn('[FO.Games][feed] Missing game id', { index, game });
          return;
        }
        unique.set(String(id), game);
      });
      console.info('[FO.Games][feed] Loaded game records', {
        files,
        received: hits.length,
        unique: unique.size,
        compactSchema: hits.filter(game => game?.i != null || game?.t != null || game?.u != null).length,
        fullSchema: hits.filter(game => game?.id != null || game?.gameURL != null || game?.images != null).length
      });
      rebuildIndexes(Array.from(unique.values()), activeFilter === 'new');
      processGamesData();
    })
    .catch(error => {
      console.error('Failed to load game index:', error);
      const trigger = document.getElementById('loading-trigger');
      if (trigger) trigger.innerHTML = '<i class="fa-solid fa-triangle-exclamation"></i> Failed to load games. Check file paths.';
    });
}

function processGamesData() {
  const trigger = document.getElementById('loading-trigger');
  if (trigger) trigger.style.display = 'none';
  buildGenresBar();
  applyFilters();
  buildFeaturedSlider();
  checkResumeBanner();
  checkUrlHash();
}

/* ==================================================
   2. Deferred Detail and QR Loading
   ================================================== */
function loadQRCodeLibrary() {
  if (window.QRCode) return Promise.resolve(window.QRCode);
  if (!qrLoadPromise) {
    qrLoadPromise = new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.src = 'https://cdnjs.cloudflare.com/ajax/libs/qrcodejs/1.0.0/qrcode.min.js';
      script.async = true;
      script.onload = () => resolve(window.QRCode);
      script.onerror = reject;
      document.head.appendChild(script);
    });
  }
  return qrLoadPromise;
}

function requestSearchDetails() {
  if (!searchQuery || detailsLoaded) return;
  ensureDetailsLoaded().then(() => {
    applyFilters();
    renderSearchSuggestions(searchQuery);
  }).catch(error => console.error('Failed to load searchable details:', error));
}

/* ==================================================
   3. PWA & Platform Initialization
   ================================================== */
if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('sw.js').catch(() => {});
  });
}

window.addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault();
  pwaPrompt = e;
  const btnInstall = document.getElementById('btn-install');
  if (btnInstall && !isStandalone()) {
    btnInstall.style.display = 'inline-flex';
  }
});

window.addEventListener('appinstalled', () => {
  pwaPrompt = null;
  const btnInstall = document.getElementById('btn-install');
  if (btnInstall) btnInstall.classList.add('installed');
});

function isStandalone() {
  return window.matchMedia('(display-mode: standalone)').matches || window.navigator.standalone === true;
}

function setupPWAInstallButton() {
  const btnInstall = document.getElementById('btn-install');
  if (!btnInstall) return;
  if (isStandalone()) {
    btnInstall.classList.add('installed');
    return;
  }
  btnInstall.onclick = async () => {
    if (!pwaPrompt) return;
    pwaPrompt.prompt();
    const { outcome } = await pwaPrompt.userChoice;
    if (outcome === 'accepted') btnInstall.classList.add('installed');
    pwaPrompt = null;
  };
}

function initPlatform() {
  try {
    setupPWAInstallButton();
    loadGamesData();
    killGoogleBannerForever();

    const savedLang = localStorage.getItem('fo_lang');
    if (savedLang && savedLang !== 'ar') {
      setTimeout(() => loadGoogleTranslate().then(() => selectLanguage(savedLang)), 1500);
    }

    window.addEventListener('scroll', handleScroll);
    window.addEventListener('hashchange', checkUrlHash);
    initTutorial();
  } catch (err) {
    console.error('Platform initialization error:', err);
  }
}

/* ==================================================
   4. Translation, Slider & Platform Actions
   ================================================== */
function killGoogleBannerForever() {
  bannerKiller = new MutationObserver(() => {
    document.querySelectorAll('.goog-te-banner-frame').forEach(f => f.remove());
    if (document.body.style.top !== '0px') document.body.style.top = '0px';
  });
  bannerKiller.observe(document.body, { childList: true, subtree: true });
}

function buildFeaturedSlider() {
  const container = document.getElementById('featured-slider-container');
  if (!container || rawGames.length === 0) return;
  const featured = rawGames.slice(0, 10);
  const fullList = [...featured, ...featured, ...featured];
  container.innerHTML = fullList
    .map(g => `<div class="slide-card" onclick="openGameById('${g.id}')"><img src="${g.image}" loading="lazy"><div class="slide-overlay"><h4>${g.title}</h4></div></div>`)
    .join('');
  container.classList.add('rtl-marquee');
}

function loadGoogleTranslate() {
  if (window.google?.translate) return Promise.resolve();
  if (!translateLoadPromise) {
    translateLoadPromise = new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.src = 'https://translate.google.com/translate_a/element.js?cb=googleTranslateElementInit';
      script.async = true;
      script.onload = resolve;
      script.onerror = reject;
      document.head.appendChild(script);
    });
  }
  return translateLoadPromise;
}

function openTranslateModal() {
  document.getElementById('translateModal').style.display = 'flex';
  loadGoogleTranslate().catch(error => console.warn('Google Translate unavailable:', error));
}

function closeTranslateModal() {
  document.getElementById('translateModal').style.display = 'none';
}

function selectLanguage(langCode) {
  closeTranslateModal();
  let select = document.querySelector('.goog-te-combo');
  if (!select) {
    select = document.createElement('select');
    select.className = 'goog-te-combo';
    select.style.display = 'none';
    document.body.appendChild(select);
  }
  select.innerHTML = '';
  ['ar', 'en', 'fr', 'de', 'es', 'ru'].forEach(l => {
    const opt = document.createElement('option');
    opt.value = l;
    opt.innerText = l;
    select.appendChild(opt);
  });
  select.value = langCode;
  select.dispatchEvent(new Event('change'));
  localStorage.setItem('fo_lang', langCode);

  setTimeout(() => {
    document.querySelectorAll('.goog-te-banner-frame').forEach(iframe => {
      try {
        const doc = iframe.contentDocument || iframe.contentWindow.document;
        const style = doc.createElement('style');
        style.innerHTML = 'body{display:none!important}';
        doc.head.appendChild(style);
      } catch (e) {}
      iframe.remove();
    });
    document.body.style.top = '0px';
    document.body.style.position = 'static';
  }, 500);
}

function sharePlatform() {
  const url = window.location.href;
  if (navigator.share) {
    navigator.share({ title: 'FO.Games', text: 'Play amazing free games on FO.Games!', url });
  } else {
    navigator.clipboard.writeText(url).then(() => alert('Link copied!'));
  }
}

async function toggleMainQRCode() {
  const modal = document.getElementById('main-qr-modal');
  modal.style.display = modal.style.display === 'flex' ? 'none' : 'flex';
  if (modal.style.display === 'flex') {
    await loadQRCodeLibrary();
    document.getElementById('main-qrcode').innerHTML = '';
    new window.QRCode(document.getElementById('main-qrcode'), { text: window.location.href, width: 160, height: 160 });
  }
}

function toggleTheme() {
  document.body.classList.toggle('light-theme');
  const icon = document.getElementById('theme-icon');
  if (icon) {
    icon.className = document.body.classList.contains('light-theme') ? 'fa-solid fa-sun' : 'fa-solid fa-moon';
  }
}

function toggleKidsMode() {
  isKidsMode = !isKidsMode;
  document.getElementById('kids-label').innerText = isKidsMode ? 'Kids: On' : 'Kids: Off';
  applyFilters();
}

function openFooterInfo(type) {
  const modal = document.getElementById('infoModal');
  const title = document.getElementById('info-modal-title');
  const text = document.getElementById('info-modal-text');
  if (type === 'about') {
    title.innerText = 'About FO.Games';
    text.innerText = 'FO.Games is your premier platform for free online gaming without downloads.';
  } else if (type === 'contact') {
    title.innerText = 'Contact Us';
    text.innerText = 'For inquiries, reach out to us.';
  } else if (type === 'privacy') {
    title.innerText = 'Privacy Policy';
    text.innerText = 'We value and protect your privacy.';
  }
  modal.style.display = 'flex';
}

/* ==================================================
   5. Filtering, Search & Rendering
   ================================================== */
function buildGenresBar() {
  const container = document.getElementById('genres-container');
  if (!container) return;
  const allGenres = Array.from(genreIndex.keys());
  let html = `<div class="genre-chip active" data-genre="all">Main</div>`;
  allGenres.forEach(genre => { html += `<div class="genre-chip" data-genre="${genre}">${genre}</div>`; });
  container.innerHTML = html;
  container.querySelectorAll('.genre-chip').forEach(chip => {
    chip.onclick = () => filterByGenre(chip.dataset.genre);
  });
}

function filterByGenre(genre) {
  activeGenre = genre;
  document.querySelectorAll('.genre-chip').forEach(chip => chip.classList.toggle('active', chip.dataset.genre === genre));
  applyFilters();
}

document.querySelectorAll('.filter-tab').forEach(tab => {
  tab.onclick = () => {
    document.querySelectorAll('.filter-tab').forEach(item => item.classList.remove('active'));
    tab.classList.add('active');
    activeFilter = tab.dataset.filter;
    loadGamesData();
  };
});

const searchInput = document.getElementById('search-input');
const searchSuggestions = document.getElementById('search-suggestions');
const gamesHolder = document.getElementById('games-holder');
let activeSuggestionIndex = -1;

if (gamesHolder) {
  gamesHolder.addEventListener('click', event => {
    const card = event.target.closest('.game-card');
    if (card?.dataset.gameId) openGameById(card.dataset.gameId);
  });
}

if (searchInput) {
  searchInput.addEventListener('input', event => {
    searchQuery = event.target.value.toLowerCase().trim();
    activeSuggestionIndex = -1;
    applyFilters();
    renderSearchSuggestions(event.target.value);
    requestSearchDetails();
  });

  searchInput.addEventListener('keydown', event => {
    const items = searchSuggestions?.querySelectorAll('.search-suggestion') || [];
    if (event.key === 'ArrowDown' && items.length) {
      event.preventDefault();
      activeSuggestionIndex = Math.min(activeSuggestionIndex + 1, items.length - 1);
      updateActiveSuggestion(items);
    } else if (event.key === 'ArrowUp' && items.length) {
      event.preventDefault();
      activeSuggestionIndex = Math.max(activeSuggestionIndex - 1, 0);
      updateActiveSuggestion(items);
    } else if (event.key === 'Enter' && activeSuggestionIndex >= 0 && items[activeSuggestionIndex]) {
      event.preventDefault();
      items[activeSuggestionIndex].click();
    } else if (event.key === 'Escape') hideSearchSuggestions();
  });

  searchInput.addEventListener('focus', () => {
    if (searchInput.value.trim()) renderSearchSuggestions(searchInput.value);
  });
}

document.addEventListener('click', event => {
  if (!event.target.closest('.search-box')) hideSearchSuggestions();
});

function updateActiveSuggestion(items) {
  items.forEach((item, index) => item.classList.toggle('active', index === activeSuggestionIndex));
}

function hideSearchSuggestions() {
  if (searchSuggestions) searchSuggestions.classList.remove('visible');
}

function renderSearchSuggestions(value) {
  if (!searchSuggestions) return;
  const query = value.toLowerCase().trim();
  if (!query || rawGames.length === 0) {
    hideSearchSuggestions();
    return;
  }

  const suggestions = rawGames
    .map(game => {
      const titleMatch = game.title.toLowerCase().startsWith(query) ? 3 : 0;
      const includesMatch = game.searchText.includes(query) ? 1 : 0;
      return { game, score: titleMatch + includesMatch };
    })
    .filter(item => item.score > 0)
    .sort((a, b) => b.score - a.score || a.game.title.localeCompare(b.game.title))
    .slice(0, 7);

  searchSuggestions.innerHTML = '';
  suggestions.forEach(({ game }) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'search-suggestion';
    button.setAttribute('role', 'option');
    button.innerHTML = `<img src="${game.image}" alt="" loading="lazy"><span><strong></strong><small>${game.genres.slice(0, 2).join(' · ') || 'Online game'}</small></span>`;
    button.querySelector('strong').textContent = game.title;
    button.addEventListener('click', () => {
      searchInput.value = game.title;
      searchQuery = game.title.toLowerCase();
      applyFilters();
      hideSearchSuggestions();
      openGameById(game.id);
    });
    searchSuggestions.appendChild(button);
  });
  searchSuggestions.classList.toggle('visible', suggestions.length > 0);
}

function candidateIdsForActiveGenre() {
  if (activeGenre === 'all') return rawGames.map(game => game.id);
  return genreIndex.get(activeGenre) || [];
}

function applyFilters() {
  const ids = candidateIdsForActiveGenre();
  filteredGameIds = [];
  ids.forEach(id => {
    const game = getGameById(id);
    if (!game) return;
    const matchesSearch = !searchQuery || game.searchText.includes(searchQuery);
    const unsafeForKids = isKidsMode && ['action', 'shooting', 'horror'].some(genre => game.genres.includes(genre));
    const played = game.playCount > 0;
    const matchesFilter = activeFilter === 'new' ? game.isNew
      : activeFilter === 'played' ? played
      : activeFilter === 'favorites' ? isFavorite(game.id)
      : activeFilter === 'desktop' ? supportsDevice(game, 'desktop')
      : activeFilter === 'mobile' ? supportsDevice(game, 'mobile')
      : true;
    if (matchesSearch && !unsafeForKids && matchesFilter) filteredGameIds.push(game.id);
  });

  const resultLabel = document.getElementById('games-result-label');
  if (resultLabel) resultLabel.textContent = searchQuery
    ? `${filteredGameIds.length} results for “${searchQuery}”`
    : `${filteredGameIds.length.toLocaleString()} games available`;

  displayedCount = 0;
  if (gamesHolder) {
    gamesHolder.innerHTML = '<div id="loading-trigger"><i class="fa-solid fa-circle-notch fa-spin"></i> <span>Loading games...</span></div>';
    document.getElementById('loading-trigger').style.display = '';
  }
  isLoading = false;
  renderBatch();
  observeLoadingTrigger();
}

function observeLoadingTrigger() {
  const trigger = document.getElementById('loading-trigger');
  if (!trigger || !('IntersectionObserver' in window)) return;
  if (!batchObserver) batchObserver = new IntersectionObserver(entries => {
    if (entries.some(entry => entry.isIntersecting)) renderBatch();
  }, { rootMargin: '200px 0px' });
  batchObserver.disconnect();
  batchObserver.observe(trigger);
}

function handleScroll() {
  const trigger = document.getElementById('loading-trigger');
  if (!trigger || isLoading || ('IntersectionObserver' in window && batchObserver)) return;
  if (trigger.getBoundingClientRect().top <= window.innerHeight + 200) renderBatch();
}

function renderBatch() {
  if (isLoading) return;
  isLoading = true;
  const grid = document.getElementById('games-holder');
  const trigger = document.getElementById('loading-trigger');
  if (!grid || !trigger) { isLoading = false; return; }

  if (filteredGameIds.length === 0) {
    trigger.innerHTML = '<i class="fa-solid fa-face-frown"></i> <span>No games found matching criteria</span>';
    isLoading = false;
    return;
  }

  const nextBatch = filteredGameIds.slice(displayedCount, displayedCount + step);
  const fragment = document.createDocumentFragment();
  nextBatch.forEach(id => {
    const game = getGameById(id);
    const card = document.createElement('div');
    card.className = 'game-card';
    card.dataset.gameId = game.id;
    card.innerHTML = `<div class="media-holder"><img class="game-img" src="${game.image}" alt="${game.title}" loading="lazy"><div class="card-badges">${game.isDaily ? `<span class="badge daily-badge"><i class="fa-solid fa-star"></i> Daily Challenge</span>` : ''}<span class="badge"><i class="fa-solid ${game.horizontal ? 'fa-square-caret-right' : 'fa-mobile-screen-button'}"></i></span></div></div><div class="game-meta"><div class="game-title">${game.title}</div></div>`;
    fragment.appendChild(card);
  });
  grid.insertBefore(fragment, trigger);
  displayedCount += nextBatch.length;
  if (displayedCount >= filteredGameIds.length) trigger.innerHTML = '<i class="fa-solid fa-check"></i> <span>All games loaded</span>';
  isLoading = false;
  observeLoadingTrigger();
}

/* ==================================================
   6. Game Modal & Favorites
   ================================================== */
function checkResumeBanner() {
  const lastId = localStorage.getItem('last_played_game');
  if (!lastId) return;
  const game = getGameById(lastId);
  if (game) {
    document.getElementById('resume-title').innerText = game.title;
    document.getElementById('resume-banner').style.display = 'flex';
  }
}

function resumeLastGame() {
  const lastId = localStorage.getItem('last_played_game');
  if (lastId) openGameById(lastId);
}

function checkUrlHash() {
  const match = window.location.hash.match(/^#game=([^&]+)$/);
  if (match) {
    const id = decodeURIComponent(match[1]);
    const game = getGameById(id);
    if (game) {
      console.info('[FO.Games][routing] Opening hash game', { id, slug: game.slug, title: game.title });
      openGame(game, false);
    } else {
      console.warn('[FO.Games][routing] Hash game not found', { id, availableGames: gamesById.size });
      document.getElementById('page-404').style.display = 'block';
      document.getElementById('games-holder').style.display = 'none';
    }
  } else {
    closeGameModalUI();
  }
}

function close404() {
  document.getElementById('page-404').style.display = 'none';
  document.getElementById('games-holder').style.display = 'grid';
  window.location.hash = '';
}

function openGameById(id) {
  const g = getGameById(id);
  if (g) openGame(g);
}

async function openGame(game, setHash = true) {
  const indexedGame = getGameById(game.id) || game;
  game = getGameById(indexedGame.id) || indexedGame;
  const launchUrl = validateLaunchUrl(getLaunchUrl(game), game);
  if (!launchUrl) {
    console.error('[FO.Games][launch] No safe launch URL; modal not opened', { id: game.id, slug: game.slug, title: game.title });
    return;
  }
  currentGame = game;
  game.playCount = (game.playCount || 0) + 1;
  localStorage.setItem(`plays_${game.id}`, game.playCount);
  localStorage.setItem('last_played_game', game.id);
  checkResumeBanner();

  if (setHash) window.location.hash = `#game=${game.id}`;

  document.getElementById('m-title').innerText = game.title;
  const iframe = document.getElementById('gameIframe');
  iframe.onload = () => console.info('[FO.Games][iframe] load event', { id: game.id, slug: game.slug, url: launchUrl });
  iframe.onerror = event => console.error('[FO.Games][iframe] load error', { id: game.id, slug: game.slug, url: launchUrl, event });
  iframe.src = launchUrl;
  console.info('[FO.Games][launch] iframe src assigned', { id: game.id, slug: game.slug, url: launchUrl, provider: new URL(launchUrl).hostname });
  document.getElementById('m-desc').innerText = game.description || '-';
  document.getElementById('m-howto').innerText = game.howToPlayText || '-';
  document.getElementById('m-orient').innerText = game.screenOrientation?.horizontal ? 'Landscape' : 'Portrait';
  document.getElementById('m-purchases').innerText = game.inGamePurchases === 'Yes' ? 'Yes' : 'No';
  document.getElementById('m-devices').innerText = game.mobileReady ? game.mobileReady.join(', ') : 'All Devices';

  updateFavModalBtn();
  const tagsBox = document.getElementById('m-tags');
  tagsBox.innerHTML = '';
  (game.tags || []).forEach(tag => {
    const element = document.createElement('span');
    element.className = 'tag-item';
    element.innerText = tag;
    tagsBox.appendChild(element);
  });

  renderSimilarGames(game);
  document.getElementById('gameModal').style.display = 'flex';
  document.body.style.overflow = 'hidden';
  document.getElementById('qr-container').style.display = 'none';

  // The index already contains launch and display data. Enrich metadata in the background
  // instead of delaying the iframe, especially on mobile connections.
  if (!detailsLoaded) {
    ensureDetailsLoaded().catch(error => console.warn('[FO.Games][details] Background load failed', error));
  }
}

function getSimilarGames(game, limit = 8) {
  const gameGenres = new Set([...(game.genres || []), ...(game.tags || [])]);
  return rawGames
    .filter(candidate => candidate.id !== game.id)
    .map(candidate => {
      const candidateFull = getGameById(candidate.id) || candidate;
      const candidateTerms = new Set([...(candidateFull.genres || []), ...(candidateFull.tags || [])]);
      const sameOrientation = Boolean(candidateFull.screenOrientation?.horizontal) === Boolean(game.screenOrientation?.horizontal) ? 0.4 : 0;
      const deviceMatch = (candidateFull.mobileReady || []).some(device => (game.mobileReady || []).includes(device)) ? 0.25 : 0;
      const overlap = [...gameGenres].filter(term => candidateTerms.has(term)).length;
      return { candidate: candidateFull, score: overlap * 3 + sameOrientation + deviceMatch };
    })
    .sort((a, b) => b.score - a.score || (b.candidate.playCount || 0) - (a.candidate.playCount || 0))
    .slice(0, limit)
    .map(item => item.candidate);
}

function renderSimilarGames(game) {
  const container = document.getElementById('similar-games-list');
  const count = document.getElementById('similar-games-count');
  if (!container) return;
  const similarGames = getSimilarGames(game);
  container.innerHTML = '';
  if (count) count.textContent = similarGames.length ? `${similarGames.length} picks` : '';

  similarGames.forEach(similar => {
    const card = document.createElement('button');
    card.type = 'button';
    card.className = 'similar-game-card';
    card.innerHTML = `<img src="${similar.images?.[0] || similar.image || ''}" alt="" loading="lazy"><span class="similar-game-info"><strong></strong><small>${(similar.genres || []).slice(0, 2).join(' · ') || 'More games'}</small></span><i class="fa-solid fa-play"></i>`;
    card.querySelector('strong').textContent = similar.title;
    card.addEventListener('click', () => openGame(similar));
    container.appendChild(card);
  });
}

function closeGame() {
  if (window.location.hash.includes('#game=')) {
    history.pushState('', document.title, window.location.pathname + window.location.search);
  }
  closeGameModalUI();
}

function closeGameModalUI() {
  const modal = document.getElementById('gameModal');
  if (modal) modal.style.display = 'none';
  const iframe = document.getElementById('gameIframe');
  if (iframe) iframe.src = 'about:blank';
  document.body.style.overflow = 'auto';
}

function updateFavModalBtn() {
  const btn = document.getElementById('btn-fav-modal');
  if (!btn || !currentGame) return;
  const fav = isFavorite(currentGame.id);
  btn.classList.toggle('active', fav);
  btn.style.color = fav ? '#ef4444' : 'inherit';
}

function toggleFavCurrent() {
  if (!currentGame) return;
  toggleFav(currentGame.id);
  updateFavModalBtn();
  if (activeFilter === 'favorites') applyFilters();
}

function playRandomGame() {
  if (rawGames.length === 0) return;
  openGame(rawGames[Math.floor(Math.random() * rawGames.length)]);
}

function shareCurrentGame() {
  if (!currentGame) return;
  const url = `${window.location.href.split('#')[0]}#game=${currentGame.id}`;
  if (navigator.share) {
    navigator.share({ title: currentGame.title, text: `I play ${currentGame.title} on FO.Games!`, url });
  } else {
    navigator.clipboard.writeText(url).then(() => alert('Link copied!'));
  }
}

async function toggleGameQRCode() {
  const container = document.getElementById('qr-container');
  if (container.style.display === 'block') {
    container.style.display = 'none';
    return;
  }
  container.style.display = 'block';
  await loadQRCodeLibrary();
  document.getElementById('qrcode').innerHTML = '';
  const url = `${window.location.href.split('#')[0]}#game=${currentGame.id}`;
  new window.QRCode(document.getElementById('qrcode'), { text: url, width: 128, height: 128 });
}

function isFavorite(id) {
  return JSON.parse(localStorage.getItem('favorites') || '[]').includes(id);
}

function toggleFav(id) {
  let favs = JSON.parse(localStorage.getItem('favorites') || '[]');
  favs = favs.includes(id) ? favs.filter(f => f !== id) : [...favs, id];
  localStorage.setItem('favorites', JSON.stringify(favs));
}

const btnFullscreen = document.getElementById('btn-fullscreen');
if (btnFullscreen) {
  btnFullscreen.onclick = () => {
    const el = document.getElementById('iframe-container');
    if (!document.fullscreenElement) el.requestFullscreen().catch(() => {});
    else document.exitFullscreen();
  };
}

/* ==================================================
   7. Menus & Tutorial Tour
   ================================================== */
const navbar = document.querySelector('.navbar');
const bars = document.querySelector('.fa-bars');
const xmark = document.querySelector('.fa-xmark');
const menudiv = document.querySelector('.menudiv');

if (menudiv) {
  menudiv.addEventListener('click', () => {
    bars.classList.toggle('active');
    xmark.classList.toggle('active');
    navbar.classList.toggle('active');
  });
}

const home = document.querySelector('#home');
const bars2 = document.querySelector('#house');
const xmark2 = document.querySelector('#xmark2');
const home_font = document.querySelector('#home_font');

function openCategoriesMenu() {
  if (!home || !bars2 || !xmark2) return;
  home.classList.add('active');
  bars2.classList.remove('active');
  xmark2.classList.add('active');
  home.style.opacity = '1';
  home.style.pointerEvents = 'auto';
}

function closeCategoriesMenu() {
  if (!home || !bars2 || !xmark2) return;
  home.classList.remove('active');
  xmark2.classList.remove('active');
  bars2.classList.add('active');
  home.style.opacity = '';
  home.style.pointerEvents = '';
}

if (home_font) {
  home_font.addEventListener('click', (e) => {
    e.preventDefault();
    e.stopPropagation();
    if (e.target.closest('#xmark2')) closeCategoriesMenu();
    else if (e.target.closest('#house')) openCategoriesMenu();
  });
}

const tutorialSteps = [
  { element: '.logo', title: 'شعار المنصة | Platform Logo', text: 'اضغط على شعار FO.Games للعودة للصفحة الرئيسية في أي وقت. | Tap the FO.Games logo anytime to return to the home page.' },
  { element: '.search-box', title: 'البحث عن الألعاب | Game Search', text: 'اكتب اسم اللعبة أو كلمة للعثور على الألعاب بسرعة. | Type a game name or keyword to find games quickly.' },
  { element: '#btn-random', title: 'لعبة عشوائية | Lucky Play', text: 'اضغط هنا لفتح لعبة عشوائية مباشرة. | Tap here to open a random game instantly.' },
  { element: '#btn-kids', title: 'وضع الأطفال | Kids Mode', text: 'شغّل أو أوقف وضع الأطفال لعرض الألعاب المناسبة له. | Turn Kids Mode on or off to filter suitable games.' },
  { element: '#btn-share-platform', title: 'مشاركة المنصة | Share Platform', text: 'استخدم زر المشاركة لإرسال FO.Games لأصدقائك. | Use Share to send FO.Games to your friends.' },
  { element: '#btn-qr-platform', title: 'رمز QR للمنصة | Platform QR', text: 'يفتح هذا الزر رمز QR للوصول إلى FO.Games بسهولة من الهاتف. | This button opens a QR code for easy access to FO.Games on mobile.' },
  { element: '#btn-theme', title: 'الوضع الفاتح والداكن | Light / Dark Theme', text: 'بدّل بين المظهر الفاتح والداكن في أي وقت. | Switch between Light and Dark themes anytime.' },
  { element: '.btn-translate-custom', title: 'الترجمة | Translation', text: 'افتح نافذة اللغات واختر اللغة التي تريدها للواجهة. | Open the language window and choose your preferred interface language.' },
  { element: '.filter-tabs', title: 'الفلاتر والتصنيفات | Filters & Categories', text: 'استخدم هذه التبويبات لعرض الألعاب الرئيسية والجديدة والمفضلة والموبايل والكمبيوتر. | Use these tabs to browse Main, New, Played, Favorites, Desktop and Mobile games.' },
  { element: '#genres-container', title: 'أنواع الألعاب | Game Genres', text: 'اختر نوعًا لتصفية الألعاب المعروضة. | Choose a genre to narrow the games shown.' },
  { element: '#btn-fullscreen', title: 'ملء الشاشة | Fullscreen', text: 'داخل اللعبة، اضغط هنا لتكبير منطقة اللعب. | Inside a game, tap here to make the game area fullscreen.' },
  { element: '#btn-share', title: 'مشاركة اللعبة | Share Game', text: 'شارك اللعبة الحالية مع الآخرين. على الهاتف قد تظهر نافذة المشاركة الخاصة بالنظام. | Share the current game. On mobile, the system share sheet may appear.' },
  { element: '#btn-fav-modal', title: 'المفضلة | Favorites', text: 'اضغط على القلب لإضافة اللعبة للمفضلة أو إزالتها منها. | Tap the heart to add or remove the game from Favorites.' },
  { element: '#btn-tutorial-hint', title: 'زر الشرح | Guide Button', text: 'يمكنك فتح هذا الشرح مرة أخرى من زر Guide في أي وقت. | You can replay this guide anytime using the Guide button.' }
];

let currentTutorialIndex = 0;
let tutorialPanels = [];
let tutorialResizeTimer = null;
let tutorialStepTimer = null;
let tutorialFocusRing = null;

function initTutorial() {
  if (!localStorage.getItem('fo_tutorial_seen')) {
    setTimeout(() => startTutorial(), 1200);
  }
}

function startTutorial() {
  currentTutorialIndex = 0;
  const overlay = document.getElementById('tutorial-overlay');
  if (!overlay) return;
  overlay.style.display = 'flex';
  document.body.classList.add('tutorial-running');
  ensureTutorialPanels();
  prepareTutorialStep(0);
}

function endTutorial() {
  clearTimeout(tutorialStepTimer);
  const overlay = document.getElementById('tutorial-overlay');
  if (overlay) overlay.style.display = 'none';
  clearTutorialHighlights();
  clearTutorialPanels();
  if (tutorialFocusRing) tutorialFocusRing.style.display = 'none';
  closeTutorialExtraModals();
  closeGameModalUI();
  const tutorialGameModal = document.getElementById('gameModal');
  if (tutorialGameModal) tutorialGameModal.style.zIndex = '';
  closeTutorialMobileMenu();
  document.body.classList.remove('tutorial-running');
  localStorage.setItem('fo_tutorial_seen', 'true');
}

function ensureTutorialPanels() {
  const backdrop = document.getElementById('tutorial-backdrop-blur');
  if (!backdrop || tutorialPanels.length) return;
  backdrop.innerHTML = '';
  for (let i = 0; i < 4; i++) {
    const panel = document.createElement('div');
    panel.className = 'tutorial-blur-panel';
    panel.setAttribute('aria-hidden', 'true');
    backdrop.appendChild(panel);
    tutorialPanels.push(panel);
  }
}

function ensureTutorialFocusRing() {
  if (tutorialFocusRing && document.body.contains(tutorialFocusRing)) return tutorialFocusRing;
  tutorialFocusRing = document.createElement('div');
  tutorialFocusRing.id = 'tutorial-focus-ring';
  tutorialFocusRing.setAttribute('aria-hidden', 'true');
  document.body.appendChild(tutorialFocusRing);
  return tutorialFocusRing;
}

function clearTutorialPanels() {
  tutorialPanels.forEach(panel => { panel.style.cssText = ''; });
  if (tutorialFocusRing) tutorialFocusRing.style.cssText = 'display:none;';
}

function positionTutorialPanels(rect) {
  if (!rect) return;
  ensureTutorialPanels();
  const pad = window.innerWidth <= 640 ? 6 : 8;
  const left = Math.max(0, rect.left - pad);
  const top = Math.max(0, rect.top - pad);
  const right = Math.min(window.innerWidth, rect.right + pad);
  const bottom = Math.min(window.innerHeight, rect.bottom + pad);
  const ring = ensureTutorialFocusRing();
  ring.style.cssText = `display:block;left:${left}px;top:${top}px;width:${Math.max(0, right - left)}px;height:${Math.max(0, bottom - top)}px;`;
  const [topPanel, rightPanel, bottomPanel, leftPanel] = tutorialPanels;
  topPanel.style.cssText = `left:0;top:0;width:100vw;height:${top}px;`;
  rightPanel.style.cssText = `left:${right}px;top:${top}px;width:${Math.max(0, window.innerWidth - right)}px;height:${Math.max(0, bottom - top)}px;`;
  bottomPanel.style.cssText = `left:0;top:${bottom}px;width:100vw;height:${Math.max(0, window.innerHeight - bottom)}px;`;
  leftPanel.style.cssText = `left:0;top:${top}px;width:${left}px;height:${Math.max(0, bottom - top)}px;`;
}

function clearTutorialHighlights() {
  document.querySelectorAll('.tutorial-highlight').forEach(el => el.classList.remove('tutorial-highlight'));
}

function isTutorialGameStep(index) {
  return index >= 10 && index <= 12;
}

function closeTutorialMobileMenu() {
  const nav = document.querySelector('.navbar');
  const barIcon = document.querySelector('.menudiv .fa-bars');
  const xIcon = document.querySelector('.menudiv #xmark');
  if (nav && window.innerWidth <= 966) nav.classList.remove('active');
  if (barIcon && window.innerWidth <= 966) barIcon.classList.add('active');
  if (xIcon && window.innerWidth <= 966) xIcon.classList.remove('active');
}

function openTutorialMobileMenuIfNeeded() {
  const nav = document.querySelector('.navbar');
  if (nav && window.innerWidth <= 966) {
    nav.classList.add('active');
    const barIcon = document.querySelector('.menudiv .fa-bars');
    const xIcon = document.querySelector('.menudiv #xmark');
    if (barIcon) barIcon.classList.remove('active');
    if (xIcon) xIcon.classList.add('active');
  }
}

function closeTutorialExtraModals() {
  ['translateModal', 'main-qr-modal', 'infoModal'].forEach(id => {
    const el = document.getElementById(id);
    if (el) el.style.display = 'none';
  });
  const qr = document.getElementById('qr-container');
  if (qr) qr.style.display = 'none';
}

function prepareTutorialStep(index) {
  clearTimeout(tutorialStepTimer);
  clearTutorialHighlights();
  clearTutorialPanels();
  if (tutorialFocusRing) tutorialFocusRing.style.display = 'none';
  closeTutorialExtraModals();

  if (index === 9) {
    closeGameModalUI();
    const homeEl = document.getElementById('home');
    const houseIcon = document.querySelector('#house');
    const closeIcon = document.getElementById('xmark2');
    if (homeEl) homeEl.classList.add('active');
    if (houseIcon) houseIcon.classList.remove('active');
    if (closeIcon) closeIcon.classList.add('active');
    const genres = document.getElementById('genres-container');
    if (genres) {
      genres.style.visibility = 'visible';
      genres.style.opacity = '1';
      genres.style.display = 'grid';
      if (!genres.querySelector('.genre-chip') && rawGames.length) buildGenresBar();
    }
  } else if (isTutorialGameStep(index)) {
    const homePanel = document.getElementById('home');
    const houseIcon = document.querySelector('#home_font .fa-house');
    const closeIcon = document.getElementById('xmark2');
    if (homePanel) {
      homePanel.classList.remove('active');
      homePanel.style.opacity = '';
      homePanel.style.pointerEvents = '';
    }
    if (houseIcon) houseIcon.classList.add('active');
    if (closeIcon) closeIcon.classList.remove('active');

    const gameModal = document.getElementById('gameModal');
    const game = currentGame || rawGames?.[0];
    if (game && (!gameModal || getComputedStyle(gameModal).display === 'none')) {
      openGame(game, false);
    }
    if (gameModal) {
      gameModal.style.zIndex = '';
      gameModal.scrollTop = 0;
    }
  } else {
    closeGameModalUI();
  }

  if (index >= 2 && index <= 7) openTutorialMobileMenuIfNeeded();
  else if (index < 2 || index >= 8) closeTutorialMobileMenu();

  if (index === 5) setTimeout(() => toggleMainQRCode(), 80);
  else if (index === 7) setTimeout(() => openTranslateModal(), 80);

  tutorialStepTimer = setTimeout(() => showTutorialStep(index), 220);
}

function getTutorialTarget(index) {
  const stepData = tutorialSteps[index];
  return stepData ? document.querySelector(stepData.element) : null;
}

function showTutorialStep(index) {
  if (index < 0 || index >= tutorialSteps.length) {
    endTutorial();
    return;
  }
  clearTutorialHighlights();
  clearTutorialPanels();

  const stepData = tutorialSteps[index];
  const title = document.getElementById('tutorial-title');
  const text = document.getElementById('tutorial-text');
  const counter = document.getElementById('tutorial-step-counter');
  if (title) title.innerText = stepData.title;
  if (text) text.innerText = stepData.text;
  if (counter) counter.innerText = `${index + 1} / ${tutorialSteps.length}`;

  const prev = document.getElementById('tutorial-prev');
  const next = document.getElementById('tutorial-next');
  if (prev) prev.style.display = index === 0 ? 'none' : 'inline-flex';
  if (next) {
    next.innerHTML = index === tutorialSteps.length - 1
      ? 'إنهاء | Finish <i class="fa-solid fa-check"></i>'
      : 'التالي | Next <i class="fa-solid fa-arrow-right"></i>';
  }

  const targetEl = getTutorialTarget(index);
  if (!targetEl) {
    positionTutorialCard(null);
    return;
  }

  if (!isTutorialGameStep(index)) {
    try { targetEl.scrollIntoView({ behavior: 'smooth', block: 'center', inline: 'nearest' }); } catch (e) {}
  }

  setTimeout(() => {
    requestAnimationFrame(() => {
      const rect = targetEl.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) {
        positionTutorialCard(null);
        return;
      }
      targetEl.classList.add('tutorial-highlight');
      positionTutorialPanels(rect);
      positionTutorialCard(rect);
    });
  }, isTutorialGameStep(index) ? 450 : 280);
}

function positionTutorialCard(rect) {
  const card = document.getElementById('tutorial-card');
  if (!card) return;
  const mobile = window.innerWidth <= 640;
  const margin = mobile ? 10 : 16;
  const cardWidth = Math.min(mobile ? window.innerWidth - 16 : 360, window.innerWidth - 16);
  card.style.width = `${cardWidth}px`;

  if (mobile) {
    const h = card.offsetHeight || 190;
    card.style.left = '8px';
    card.style.top = `${Math.max(8, window.innerHeight - h - 8)}px`;
    return;
  }

  const h = card.offsetHeight || 210;
  let left = Math.max(10, (window.innerWidth - cardWidth) / 2);
  let top = Math.max(10, (window.innerHeight - h) / 2);
  if (rect) {
    const below = window.innerHeight - rect.bottom;
    const above = rect.top;
    if (below >= h + margin) top = rect.bottom + margin;
    else if (above >= h + margin) top = rect.top - h - margin;
    left = Math.min(Math.max(10, rect.left), Math.max(10, window.innerWidth - cardWidth - 10));

    if (isTutorialGameStep(currentTutorialIndex)) {
      const modal = document.getElementById('gameModal');
      const modalRect = modal?.getBoundingClientRect();
      if (modalRect) {
        const safeBelow = modalRect.bottom + margin;
        const safeAbove = modalRect.top - h - margin;
        if (safeBelow + h <= window.innerHeight - 8) top = safeBelow;
        else if (safeAbove >= 8) top = safeAbove;
        else top = Math.max(8, window.innerHeight - h - 8);
        left = Math.min(Math.max(8, modalRect.left), Math.max(8, window.innerWidth - cardWidth - 8));
      }
    }
  }
  card.style.left = `${left}px`;
  card.style.top = `${top}px`;
}

function nextTutorialStep() {
  if (currentTutorialIndex >= tutorialSteps.length - 1) {
    endTutorial();
    return;
  }
  currentTutorialIndex++;
  prepareTutorialStep(currentTutorialIndex);
}

function prevTutorialStep() {
  if (currentTutorialIndex <= 0) return;
  currentTutorialIndex--;
  prepareTutorialStep(currentTutorialIndex);
}

window.addEventListener('resize', () => {
  const overlay = document.getElementById('tutorial-overlay');
  if (!overlay || overlay.style.display !== 'flex') return;
  clearTimeout(tutorialResizeTimer);
  tutorialResizeTimer = setTimeout(() => {
    const target = getTutorialTarget(currentTutorialIndex);
    if (target) {
      const rect = target.getBoundingClientRect();
      positionTutorialPanels(rect);
      positionTutorialCard(rect);
    }
  }, 120);
});

window.onload = initPlatform;
