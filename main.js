import { createCoach } from './ai-coach.js';
import { bindAndroidGuide } from './android-guide.js';

const STORAGE_KEY = 'moodchroma.state.v1';
const VALID_MOODS = ['calm', 'focused', 'uplifted', 'stressed', 'low', 'anxious'];
const PALETTES = [
  { id: 'calm', key: 'palette.calmName' },
  { id: 'focused', key: 'palette.focusedName' },
  { id: 'uplifted', key: 'palette.upliftedName' },
  { id: 'stressed', key: 'palette.stressedName' },
  { id: 'low', key: 'palette.lowName' },
  { id: 'anxious', key: 'palette.anxiousName' },
];
const t = (key, values) => {
  try {
    return window.miniappI18n?.t(key, values) ?? key;
  } catch (error) {
    return key;
  }
};
const byId = (id) => document.getElementById(id);
let state = null;
let selectedMood = null;
let storageAvailable = false;
let coach = null;
let toastTimer = null;
let signalTimer = null;

function createId() {
  try {
    if (window.crypto?.randomUUID) return window.crypto.randomUUID();
  } catch (error) {
    // Fall through to a local identifier.
  }
  return `mood-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
}

function createInitialState() {
  const now = Date.now();
  return {
    version: 1,
    moods: [
      { id: createId(), mood: 'calm', timestamp: now - 7 * 60 * 60 * 1000, note: '', source: 'sample' },
      { id: createId(), mood: 'uplifted', timestamp: now - 4 * 60 * 60 * 1000, note: '', source: 'sample' },
      { id: createId(), mood: 'focused', timestamp: now - 70 * 60 * 1000, note: '', source: 'sample' },
    ],
    chat: [],
    currentMood: 'focused',
    paletteId: 'focused',
    settings: {
      autoPalette: true,
      demoSignal: true,
      shareTrends: false,
      saveChat: false,
    },
  };
}

function normalizeState(value) {
  if (!value || typeof value !== 'object') {
    return { version: 1, moods: [], chat: [], currentMood: 'focused', paletteId: 'focused', settings: { autoPalette: true, demoSignal: true, shareTrends: false, saveChat: false } };
  }
  const moodItems = Array.isArray(value.moods) ? value.moods : [];
  const moods = moodItems.slice(-500).map((item) => {
    if (!item || !VALID_MOODS.includes(item.mood)) return null;
    const timestamp = Number(item.timestamp);
    const safeTimestamp = Number.isFinite(timestamp) && Math.abs(timestamp) <= 8640000000000000 ? timestamp : Date.now();
    return {
      id: typeof item.id === 'string' ? item.id.slice(0, 100) : createId(),
      mood: item.mood,
      timestamp: safeTimestamp,
      note: typeof item.note === 'string' ? item.note.slice(0, 280) : '',
      source: item.source === 'sample' ? 'sample' : 'checkin',
    };
  }).filter(Boolean);
  const chatItems = Array.isArray(value.chat) ? value.chat : [];
  const chat = chatItems.slice(-40).map((item) => {
    if (!item || !['user', 'assistant'].includes(item.role) || typeof item.content !== 'string') return null;
    const timestamp = Number(item.timestamp);
    return { role: item.role, content: item.content.slice(0, 1600), timestamp: Number.isFinite(timestamp) ? timestamp : Date.now() };
  }).filter(Boolean);
  const settings = value.settings && typeof value.settings === 'object' ? value.settings : {};
  return {
    version: 1,
    moods,
    chat,
    currentMood: VALID_MOODS.includes(value.currentMood) ? value.currentMood : 'focused',
    paletteId: PALETTES.some((palette) => palette.id === value.paletteId) ? value.paletteId : 'focused',
    settings: {
      autoPalette: typeof settings.autoPalette === 'boolean' ? settings.autoPalette : true,
      demoSignal: typeof settings.demoSignal === 'boolean' ? settings.demoSignal : true,
      shareTrends: typeof settings.shareTrends === 'boolean' ? settings.shareTrends : false,
      saveChat: typeof settings.saveChat === 'boolean' ? settings.saveChat : false,
    },
  };
}

async function loadState() {
  const storage = window.miniappsAI?.storage;
  if (!storage || typeof storage.getItem !== 'function') {
    state = createInitialState();
    storageAvailable = false;
    return;
  }
  try {
    const raw = await storage.getItem(STORAGE_KEY);
    storageAvailable = true;
    if (raw === null || raw === undefined) {
      state = createInitialState();
      await persistState(false);
      return;
    }
    try {
      state = normalizeState(JSON.parse(raw));
    } catch (error) {
      state = createInitialState();
      showToast(t('errors.loadRepair'));
    }
  } catch (error) {
    storageAvailable = false;
    state = createInitialState();
    showToast(t('errors.storageSession'));
  }
}

async function persistState(showError = true) {
  if (!storageAvailable || !window.miniappsAI?.storage?.setItem) return;
  try {
    const saved = { ...state, chat: state.settings.saveChat ? state.chat.slice(-40) : [] };
    await window.miniappsAI.storage.setItem(STORAGE_KEY, JSON.stringify(saved));
  } catch (error) {
    storageAvailable = false;
    if (showError) showToast(t('errors.saveFailed'));
  }
}

function localeCode() {
  try {
    return window.miniappI18n?.getContext?.()?.resolvedLocale || 'en';
  } catch (error) {
    return 'en';
  }
}

function moodLabel(mood) {
  switch (mood) {
    case 'calm': return t('moods.calm');
    case 'uplifted': return t('moods.uplifted');
    case 'stressed': return t('moods.stressed');
    case 'low': return t('moods.low');
    case 'anxious': return t('moods.anxious');
    default: return t('moods.focused');
  }
}

function paletteLabel(id) {
  switch (id) {
    case 'calm': return t('palette.calmName');
    case 'uplifted': return t('palette.upliftedName');
    case 'stressed': return t('palette.stressedName');
    case 'low': return t('palette.lowName');
    case 'anxious': return t('palette.anxiousName');
    default: return t('palette.focusedName');
  }
}

function formatClock(timestamp) {
  try {
    return new Intl.DateTimeFormat(localeCode(), { hour: 'numeric', minute: '2-digit' }).format(new Date(timestamp));
  } catch (error) {
    return '';
  }
}

function formatEntryTime(timestamp) {
  const date = new Date(timestamp);
  if (!Number.isFinite(date.getTime())) return '';
  const now = new Date();
  const time = formatClock(timestamp);
  if (date.toDateString() === now.toDateString()) return t('time.todayAt', { time });
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  if (date.toDateString() === yesterday.toDateString()) return t('time.yesterdayAt', { time });
  try {
    const shortDate = new Intl.DateTimeFormat(localeCode(), { month: 'short', day: 'numeric' }).format(date);
    return t('time.onDate', { date: shortDate, time });
  } catch (error) {
    return time;
  }
}

function startApp() {
  wireEvents();
  bindAndroidGuide({ notify: showToast, t });
  coach?.bind();
  updateDayLabel();
  renderAll();
  signalTimer = window.setInterval(renderSignal, 2400);
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) renderSignal();
  });
}

function wireEvents() {
  document.querySelectorAll('[data-view]').forEach((button) => {
    button.addEventListener('click', () => setView(button.dataset.view));
  });
  byId('brandHome')?.addEventListener('click', () => setView('dashboard'));
  byId('headerSettingsBtn')?.addEventListener('click', () => setView('settings'));
  const githubLink = byId('githubProfileLink');
  const githubAvatar = byId('githubAvatar');
  const revealGithubAvatar = () => {
    if (githubAvatar?.naturalWidth > 0) {
      githubAvatar.hidden = false;
      githubLink?.classList.add('has-avatar');
    }
  };
  githubAvatar?.addEventListener('load', revealGithubAvatar, { once: true });
  if (githubAvatar?.complete) revealGithubAvatar();
  document.querySelectorAll('.mood-option').forEach((button) => {
    button.addEventListener('click', () => selectMood(button.dataset.mood));
  });
  byId('saveCheckinBtn')?.addEventListener('click', saveCheckin);
  byId('journalFilter')?.addEventListener('change', renderJournal);
  byId('journalSearch')?.addEventListener('input', renderJournal);
  byId('journalList')?.addEventListener('click', (event) => {
    const button = event.target.closest('[data-delete-id]');
    if (button) deleteEntry(button.dataset.deleteId);
  });
  byId('toggleSignalBtn')?.addEventListener('click', toggleSignal);
  byId('signalInfoBtn')?.addEventListener('click', () => openDialog('deviceDialog'));
  byId('openDeviceGuideBtn')?.addEventListener('click', () => openDialog('deviceDialog'));
  byId('paletteList')?.addEventListener('click', (event) => {
    const button = event.target.closest('[data-palette-id]');
    if (button) choosePalette(button.dataset.paletteId);
  });
  bindSetting('autoPaletteDashboard', 'autoPalette');
  bindSetting('autoPaletteSettings', 'autoPalette');
  bindSetting('demoSignalSettings', 'demoSignal');
  bindSetting('shareTrendsToggle', 'shareTrends');
  bindSetting('saveConversationsToggle', 'saveChat');
  byId('clearJournalButton')?.addEventListener('click', () => openDialog('clearDialog'));
  byId('settingsClearJournalBtn')?.addEventListener('click', () => openDialog('clearDialog'));
  byId('confirmClearJournalBtn')?.addEventListener('click', clearJournal);
  byId('emptyCheckinBtn')?.addEventListener('click', () => setView('dashboard'));
  byId('exportButton')?.addEventListener('click', exportData);
  byId('settingsExportBtn')?.addEventListener('click', exportData);
  document.querySelectorAll('[data-dialog-close]').forEach((button) => {
    button.addEventListener('click', () => closeDialog(button.dataset.dialogClose));
  });
  document.querySelectorAll('dialog').forEach((dialog) => {
    dialog.addEventListener('click', (event) => {
      if (event.target === dialog) closeDialog(dialog.id);
    });
  });
}

function bindSetting(id, key) {
  byId(id)?.addEventListener('change', async (event) => {
    state.settings[key] = Boolean(event.target.checked);
    if (key === 'autoPalette' && state.settings.autoPalette) state.paletteId = state.currentMood;
    syncSettingsControls();
    renderAll();
    await persistState();
  });
}

function setView(view) {
  const available = ['dashboard', 'journal', 'coach', 'settings'];
  const next = available.includes(view) ? view : 'dashboard';
  document.querySelectorAll('[data-view-panel]').forEach((panel) => {
    panel.hidden = panel.dataset.viewPanel !== next;
  });
  document.querySelectorAll('.nav-item[data-view], .mobile-nav-item[data-view]').forEach((button) => {
    const active = button.dataset.view === next;
    button.classList.toggle('is-active', active);
    if (active) button.setAttribute('aria-current', 'page');
    else button.removeAttribute('aria-current');
  });
  if (next === 'journal') renderJournal();
  if (next === 'coach') coach?.updateCounter();
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

function updateDayLabel() {
  const label = byId('dayLabel');
  if (!label) return;
  try {
    label.textContent = new Intl.DateTimeFormat(localeCode(), { weekday: 'long', month: 'short', day: 'numeric' }).format(new Date());
  } catch (error) {
    label.textContent = '';
  }
}

function renderAll() {
  if (!state) return;
  syncSettingsControls();
  applyTheme();
  renderSignal();
  renderDashboardTimeline();
  renderWeekChart();
  renderPalette();
  renderJournal();
  coach?.render();
  renderTip();
}

function applyTheme() {
  const palette = PALETTES.some((item) => item.id === state.paletteId) ? state.paletteId : 'focused';
  document.documentElement.dataset.palette = palette;
}

function syncSettingsControls() {
  const controls = [
    ['autoPaletteDashboard', 'autoPalette'],
    ['autoPaletteSettings', 'autoPalette'],
    ['demoSignalSettings', 'demoSignal'],
    ['shareTrendsToggle', 'shareTrends'],
    ['saveConversationsToggle', 'saveChat'],
  ];
  controls.forEach(([id, key]) => {
    const input = byId(id);
    if (input) input.checked = Boolean(state.settings[key]);
  });
}

function renderSignal() {
  if (!state) return;
  const active = state.settings.demoSignal;
  const signalCard = document.querySelector('.signal-card');
  signalCard?.classList.toggle('is-paused', !active);
  const topStatus = byId('topStatus');
  const stateStatus = byId('stateStatus');
  if (topStatus) topStatus.textContent = active ? t('app.statusDemo') : t('app.statusPaused');
  if (stateStatus) stateStatus.textContent = active ? t('signal.demoTag') : t('signal.pausedTag');
  const hasPersonalCheckin = state.moods.some((entry) => entry.source === 'checkin');
  const moodName = byId('currentMoodName');
  const caption = byId('currentMoodCaption');
  if (moodName) moodName.textContent = moodLabel(state.currentMood);
  if (caption) caption.textContent = hasPersonalCheckin ? t('state.latestCheckinCaption') : t('state.demoCaption');
  const base = active ? {
    valence: Math.round(64 + Math.sin(Date.now() / 5200) * 4),
    energy: Math.round(55 + Math.sin(Date.now() / 3700) * 6),
    focus: Math.round(73 + Math.sin(Date.now() / 4400) * 5),
    stress: Math.round(27 + Math.sin(Date.now() / 3000) * 4),
    alpha: Math.round(61 + Math.sin(Date.now() / 4300) * 8),
    beta: Math.round(72 + Math.sin(Date.now() / 3600) * 7),
    theta: Math.round(39 + Math.sin(Date.now() / 4900) * 6),
    gamma: Math.round(46 + Math.sin(Date.now() / 3300) * 7),
  } : null;
  const metrics = [
    ['metricValence', 'barValence', base?.valence],
    ['metricEnergy', 'barEnergy', base?.energy],
    ['metricFocus', 'barFocus', base?.focus],
    ['metricStress', 'barStress', base?.stress],
  ];
  metrics.forEach(([valueId, barId, value]) => {
    const number = byId(valueId);
    const bar = byId(barId);
    if (number) number.textContent = active ? `${value}%` : '—';
    if (bar) bar.style.setProperty('--metric-value', `${active ? value : 0}%`);
  });
  [['alpha', 'Alpha'], ['beta', 'Beta'], ['theta', 'Theta'], ['gamma', 'Gamma']].forEach(([key, suffix]) => {
    const value = base?.[key];
    const bar = byId(`band${suffix}`);
    const label = byId(`band${suffix}Value`);
    if (label) label.textContent = active ? `${value}%` : '—';
    if (bar) bar.style.setProperty('--band-value', `${active ? value : 0}%`);
  });
  const signalStatusText = byId('signalStatusText');
  const toggleLabel = byId('signalToggleLabel');
  if (signalStatusText) signalStatusText.textContent = active ? t('signal.activeNote') : t('signal.pausedNote');
  if (toggleLabel) toggleLabel.textContent = active ? t('signal.pauseButton') : t('signal.resumeButton');
  const toggle = byId('toggleSignalBtn');
  if (toggle) toggle.setAttribute('aria-label', active ? t('signal.pauseButton') : t('signal.resumeButton'));
}

function renderDashboardTimeline() {
  const list = byId('dashboardTimeline');
  if (!list) return;
  list.replaceChildren();
  const items = [...state.moods].sort((a, b) => b.timestamp - a.timestamp).slice(0, 3);
  byId('dashboardEmpty').hidden = items.length > 0;
  items.forEach((entry) => list.appendChild(createEntryRow(entry, false)));
}

function renderWeekChart() {
  const chart = byId('weekChart');
  if (!chart) return;
  chart.replaceChildren();
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const userEntries = state.moods.filter((entry) => entry.source === 'checkin');
  const chartEntries = userEntries.length ? userEntries : state.moods.filter((entry) => entry.source === 'sample');
  let recentCount = 0;
  for (let offset = 6; offset >= 0; offset -= 1) {
    const day = new Date(today);
    day.setDate(today.getDate() - offset);
    const nextDay = new Date(day);
    nextDay.setDate(day.getDate() + 1);
    const count = chartEntries.filter((entry) => entry.timestamp >= day.getTime() && entry.timestamp < nextDay.getTime()).length;
    if (offset === 0) recentCount = count;
    const column = document.createElement('div');
    column.className = `chart-day${offset === 0 ? ' is-today' : ''}`;
    const countLabel = document.createElement('span');
    countLabel.className = 'chart-count';
    countLabel.textContent = count ? String(count) : '·';
    const track = document.createElement('span');
    track.className = 'chart-track';
    const fill = document.createElement('span');
    fill.className = 'chart-fill';
    fill.style.height = `${count ? Math.min(92, 20 + count * 22) : 6}%`;
    track.appendChild(fill);
    const dayLabel = document.createElement('span');
    dayLabel.textContent = new Intl.DateTimeFormat(localeCode(), { weekday: 'narrow' }).format(day);
    column.setAttribute('aria-label', t('rhythm.dayAlt', { day: new Intl.DateTimeFormat(localeCode(), { weekday: 'long' }).format(day), count }));
    column.append(countLabel, track, dayLabel);
    chart.appendChild(column);
  }
  const insight = byId('trendInsight');
  if (!insight) return;
  if (!state.moods.length) insight.textContent = t('rhythm.noEntries');
  else if (!userEntries.length) insight.textContent = t('rhythm.sampleHint');
  else insight.textContent = t('rhythm.weekInsight', { count: recentCount });
}

function renderPalette() {
  const list = byId('paletteList');
  if (!list) return;
  list.replaceChildren();
  PALETTES.forEach((palette) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'palette-choice';
    button.dataset.paletteId = palette.id;
    button.setAttribute('aria-pressed', String(state.paletteId === palette.id));
    button.setAttribute('aria-label', t('palette.chooseOne', { name: paletteLabel(palette.id) }));
    const swatch = document.createElement('span');
    swatch.className = 'palette-dot';
    swatch.style.setProperty('--palette-color', `var(--palette-${palette.id})`);
    const label = document.createElement('span');
    label.textContent = paletteLabel(palette.id);
    button.append(swatch, label);
    list.appendChild(button);
  });
  const selected = PALETTES.find((palette) => palette.id === state.paletteId) || PALETTES[1];
  const description = byId('paletteDescription');
  if (description) description.textContent = t('palette.selectedDescription', { name: paletteLabel(selected.id) });
}

function renderJournal() {
  if (!state) return;
  const list = byId('journalList');
  if (!list) return;
  const filter = byId('journalFilter')?.value || 'all';
  const query = (byId('journalSearch')?.value || '').trim().toLocaleLowerCase(localeCode());
  const sorted = [...state.moods].sort((a, b) => b.timestamp - a.timestamp);
  const filtered = sorted.filter((entry) => {
    const moodMatch = filter === 'all' || entry.mood === filter;
    const queryMatch = !query || `${moodLabel(entry.mood)} ${entry.note}`.toLocaleLowerCase(localeCode()).includes(query);
    return moodMatch && queryMatch;
  });
  list.replaceChildren();
  filtered.forEach((entry) => list.appendChild(createEntryRow(entry, true)));
  const empty = byId('journalEmpty');
  empty.hidden = filtered.length > 0;
  if (!filtered.length) {
    const noSaved = state.moods.length === 0;
    byId('journalEmptyTitle').textContent = noSaved ? t('journal.emptyTitle') : t('journal.noResultsTitle');
    byId('journalEmptyCopy').textContent = noSaved ? t('journal.emptyCopy') : t('journal.noResultsCopy');
    byId('emptyCheckinBtn').hidden = !noSaved;
  }
  byId('journalCount').textContent = String(state.moods.length);
  const counts = state.moods.reduce((result, entry) => {
    result[entry.mood] = (result[entry.mood] || 0) + 1;
    return result;
  }, {});
  const common = Object.entries(counts).sort((a, b) => b[1] - a[1])[0]?.[0];
  byId('journalCommonMood').textContent = common ? moodLabel(common) : t('journal.none');
  const weekStart = Date.now() - 7 * 24 * 60 * 60 * 1000;
  byId('journalWeekCount').textContent = String(state.moods.filter((entry) => entry.timestamp >= weekStart).length);
  const clearButton = byId('clearJournalButton');
  const settingsClear = byId('settingsClearJournalBtn');
  if (clearButton) clearButton.disabled = state.moods.length === 0;
  if (settingsClear) settingsClear.disabled = state.moods.length === 0;
}

function createEntryRow(entry, allowDelete) {
  const row = document.createElement('article');
  row.className = 'entry-row';
  row.dataset.entryId = entry.id;
  const marker = document.createElement('span');
  marker.className = 'entry-mood-dot';
  marker.dataset.mood = entry.mood;
  marker.setAttribute('aria-hidden', 'true');
  const main = document.createElement('div');
  main.className = 'entry-main';
  const titleLine = document.createElement('div');
  titleLine.className = 'entry-title-line';
  const title = document.createElement('p');
  title.className = 'entry-title';
  title.textContent = moodLabel(entry.mood);
  titleLine.appendChild(title);
  if (entry.source === 'sample') {
    const badge = document.createElement('span');
    badge.className = 'entry-source';
    badge.textContent = t('journal.sampleBadge');
    titleLine.appendChild(badge);
  }
  main.appendChild(titleLine);
  if (entry.note) {
    const note = document.createElement('p');
    note.className = 'entry-note';
    note.textContent = entry.note;
    main.appendChild(note);
  }
  const actions = document.createElement('div');
  actions.className = 'entry-actions';
  const time = document.createElement('time');
  time.className = 'entry-time';
  time.dateTime = new Date(entry.timestamp).toISOString();
  time.textContent = formatEntryTime(entry.timestamp);
  actions.appendChild(time);
  if (allowDelete) {
    const remove = document.createElement('button');
    remove.type = 'button';
    remove.className = 'entry-delete';
    remove.dataset.deleteId = entry.id;
    remove.setAttribute('aria-label', t('journal.deleteEntry', { mood: moodLabel(entry.mood) }));
    remove.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16M9 7V4h6v3m3 0-.8 13H6.8L6 7m4 4v5m4-5v5"/></svg>';
    actions.appendChild(remove);
  }
  row.append(marker, main, actions);
  return row;
}

function renderTip() {
  const tip = byId('dashboardTip');
  if (!tip) return;
  let text;
  switch (state.currentMood) {
    case 'calm': text = t('tip.calm'); break;
    case 'uplifted': text = t('tip.uplifted'); break;
    case 'stressed': text = t('tip.stressed'); break;
    case 'low': text = t('tip.low'); break;
    case 'anxious': text = t('tip.anxious'); break;
    case 'focused': text = t('tip.focused'); break;
    default: text = t('tip.default');
  }
  tip.textContent = text;
}

function selectMood(mood) {
  if (!VALID_MOODS.includes(mood)) return;
  selectedMood = mood;
  document.querySelectorAll('.mood-option').forEach((button) => {
    button.setAttribute('aria-pressed', String(button.dataset.mood === mood));
  });
  const save = byId('saveCheckinBtn');
  if (save) save.disabled = false;
}

async function saveCheckin() {
  if (!selectedMood) {
    showToast(t('checkin.selectFirst'));
    return;
  }
  const note = (byId('moodNote')?.value || '').trim().slice(0, 280);
  const entry = { id: createId(), mood: selectedMood, timestamp: Date.now(), note, source: 'checkin' };
  state.moods.push(entry);
  state.moods = state.moods.slice(-500);
  state.currentMood = selectedMood;
  if (state.settings.autoPalette) state.paletteId = selectedMood;
  if (byId('moodNote')) byId('moodNote').value = '';
  selectedMood = null;
  document.querySelectorAll('.mood-option').forEach((button) => button.setAttribute('aria-pressed', 'false'));
  const save = byId('saveCheckinBtn');
  if (save) save.disabled = true;
  renderAll();
  await persistState();
  showToast(t('checkin.saved', { mood: moodLabel(entry.mood) }));
}

function choosePalette(id) {
  if (!PALETTES.some((palette) => palette.id === id)) return;
  state.paletteId = id;
  state.settings.autoPalette = false;
  applyTheme();
  syncSettingsControls();
  renderPalette();
  persistState();
}

async function toggleSignal() {
  state.settings.demoSignal = !state.settings.demoSignal;
  syncSettingsControls();
  renderSignal();
  await persistState();
  showToast(state.settings.demoSignal ? t('signal.resumedToast') : t('signal.pausedToast'));
}

function deleteEntry(id) {
  const before = state.moods.length;
  state.moods = state.moods.filter((entry) => entry.id !== id);
  if (state.moods.length === before) return;
  renderAll();
  persistState();
  showToast(t('journal.deletedToast'));
}

async function clearJournal() {
  state.moods = [];
  state.currentMood = 'focused';
  if (state.settings.autoPalette) state.paletteId = 'focused';
  closeDialog('clearDialog');
  renderAll();
  await persistState();
  showToast(t('journal.clearedToast'));
}

function openDialog(id) {
  const dialog = byId(id);
  if (!dialog) return;
  try {
    if (typeof dialog.showModal === 'function') dialog.showModal();
    else dialog.setAttribute('open', '');
  } catch (error) {
    dialog.setAttribute('open', '');
  }
}

function closeDialog(id) {
  const dialog = byId(id);
  if (!dialog) return;
  try {
    if (typeof dialog.close === 'function') dialog.close();
    else dialog.removeAttribute('open');
  } catch (error) {
    dialog.removeAttribute('open');
  }
}

function exportData() {
  try {
    const payload = {
      app: 'MoodChroma',
      exportedAt: new Date().toISOString(),
      checkIns: state.moods,
      conversation: state.settings.saveChat ? state.chat : [],
      preferences: state.settings,
      note: t('journal.exportNotice'),
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `moodchroma-${new Date().toISOString().slice(0, 10)}.json`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    showToast(t('journal.exportedToast'));
  } catch (error) {
    showToast(t('errors.exportFailed'));
  }
}

function showToast(message) {
  const toast = byId('toast');
  if (!toast) return;
  toast.textContent = message;
  toast.hidden = false;
  window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => { toast.hidden = true; }, 3600);
}

document.addEventListener('DOMContentLoaded', async () => {
  await loadState();
  coach = createCoach({ getState: () => state, persist: persistState, notify: showToast, t, setView, locale: localeCode });
  startApp();
  if (!storageAvailable) showToast(t('errors.storageSession'));
});
