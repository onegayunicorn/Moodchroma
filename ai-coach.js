const CLAUDE_MODEL_ID = 'cc1b2cc5-9cdc-4f20-8bdc-fd145b9231c8';

export function createCoach({ getState, persist, notify, t, setView, locale }) {
  let busy = false;

  function formatClock(timestamp) {
    try {
      return new Intl.DateTimeFormat(locale(), { hour: 'numeric', minute: '2-digit' }).format(new Date(timestamp));
    } catch (error) {
      return '';
    }
  }

  function formatStateDate(timestamp) {
    try {
      return new Intl.DateTimeFormat(locale(), { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }).format(new Date(timestamp));
    } catch (error) {
      return formatClock(timestamp);
    }
  }

  function labelMood(mood) {
    switch (mood) {
      case 'calm': return t('moods.calm');
      case 'uplifted': return t('moods.uplifted');
      case 'stressed': return t('moods.stressed');
      case 'low': return t('moods.low');
      case 'anxious': return t('moods.anxious');
      default: return t('moods.focused');
    }
  }

  function buildAggregatedContext() {
    const state = getState();
    const now = Date.now();
    const week = 7 * 24 * 60 * 60 * 1000;
    const since = now - 2 * week;
    const entries = state.moods.filter((entry) => entry.source === 'checkin' && entry.timestamp >= since);
    if (!entries.length) return t('ai.contextNoEntries');
    const currentWeek = entries.filter((entry) => entry.timestamp >= now - week);
    const previousWeek = entries.filter((entry) => entry.timestamp < now - week);
    const summarize = (period) => {
      if (!period.length) return t('ai.noneInPeriod');
      const counts = period.reduce((result, entry) => {
        result[entry.mood] = (result[entry.mood] || 0) + 1;
        return result;
      }, {});
      return Object.entries(counts)
        .map(([mood, count]) => `${labelMood(mood)}: ${count}`)
        .join(', ');
    };
    const recent = [...entries].sort((a, b) => b.timestamp - a.timestamp)
      .slice(0, 3).map((entry) => labelMood(entry.mood)).join(', ');
    return t('ai.contextSummary', {
      totalCount: entries.length,
      currentCount: currentWeek.length,
      currentDistribution: summarize(currentWeek),
      previousCount: previousWeek.length,
      previousDistribution: summarize(previousWeek),
      recent,
    });
  }

  function buildTodayContext() {
    const state = getState();
    const start = new Date();
    start.setHours(0, 0, 0, 0);
    const entries = state.moods.filter((entry) => entry.source === 'checkin' && entry.timestamp >= start.getTime());
    if (!entries.length) return t('ai.contextTodayNoEntries');
    const counts = entries.reduce((result, entry) => {
      result[entry.mood] = (result[entry.mood] || 0) + 1;
      return result;
    }, {});
    const distribution = Object.entries(counts)
      .map(([mood, count]) => `${labelMood(mood)}: ${count}`)
      .join(', ');
    const recent = [...entries].sort((a, b) => b.timestamp - a.timestamp)
      .slice(0, 3).map((entry) => labelMood(entry.mood)).join(', ');
    return t('ai.contextTodaySummary', { count: entries.length, distribution, recent });
  }

  function renderCurrentState(state) {
    const mood = document.getElementById('coachCurrentMood');
    const time = document.getElementById('coachCurrentTime');
    const todayCount = document.getElementById('coachTodayCount');
    const weekCount = document.getElementById('coachWeekCount');
    if (!mood || !time || !todayCount || !weekCount) return;
    const entries = state.moods.filter((entry) => entry.source === 'checkin');
    const latest = entries.reduce((newest, entry) => !newest || entry.timestamp > newest.timestamp ? entry : newest, null);
    const start = new Date();
    start.setHours(0, 0, 0, 0);
    const weekAgo = Date.now() - 7 * 24 * 60 * 60 * 1000;
    mood.textContent = latest ? labelMood(latest.mood) : t('coach.noCheckin');
    time.textContent = latest ? t('coach.lastCheckinAt', { date: formatStateDate(latest.timestamp) }) : t('coach.noCheckinCopy');
    todayCount.textContent = String(entries.filter((entry) => entry.timestamp >= start.getTime()).length);
    weekCount.textContent = String(entries.filter((entry) => entry.timestamp >= weekAgo).length);
  }

  function render() {
    const state = getState();
    const list = document.getElementById('chatMessages');
    if (!list || !state) return;
    renderCurrentState(state);
    list.replaceChildren();
    const messages = state.chat.slice(-40);
    const welcome = document.getElementById('chatWelcome');
    if (welcome) welcome.hidden = messages.length > 0;
    messages.forEach((message) => {
      const item = document.createElement('article');
      item.className = `chat-message ${message.role === 'user' ? 'is-user' : 'is-assistant'}`;
      const speaker = document.createElement('span');
      speaker.className = 'chat-speaker';
      speaker.textContent = message.role === 'user' ? t('chat.you') : t('chat.assistant');
      const bubble = document.createElement('div');
      bubble.className = 'chat-bubble';
      bubble.textContent = message.content;
      const time = document.createElement('time');
      time.className = 'chat-time';
      time.textContent = formatClock(message.timestamp);
      item.append(speaker, bubble, time);
      list.appendChild(item);
    });
    if (busy) {
      const typing = document.createElement('div');
      typing.className = 'chat-message is-assistant';
      typing.setAttribute('aria-label', t('chat.thinking'));
      const speaker = document.createElement('span');
      speaker.className = 'chat-speaker';
      speaker.textContent = t('chat.assistant');
      const bubble = document.createElement('div');
      bubble.className = 'chat-bubble typing-indicator';
      bubble.setAttribute('aria-hidden', 'true');
      for (let index = 0; index < 3; index += 1) bubble.appendChild(document.createElement('i'));
      typing.append(speaker, bubble);
      list.appendChild(typing);
    }
    const input = document.getElementById('chatInput');
    const send = document.getElementById('sendChatButton');
    if (input) input.disabled = busy;
    if (send) send.disabled = busy || !input?.value.trim();
    [document.getElementById('clearChatButton'), document.getElementById('settingsClearChatBtn')]
      .filter(Boolean)
      .forEach((button) => { button.disabled = busy || state.chat.length === 0; });
    document.querySelectorAll('[data-ai-action], #dashboardAnalyzeBtn, #dashboardTipsBtn')
      .forEach((button) => { button.disabled = busy; });
    if (state.chat.length) list.scrollTop = list.scrollHeight;
    updateCounter();
  }

  function updateCounter() {
    const input = document.getElementById('chatInput');
    const counter = document.getElementById('chatCounter');
    if (counter) counter.textContent = t('chat.counter', { count: input?.value.length || 0, max: 1200 });
    const send = document.getElementById('sendChatButton');
    if (send) send.disabled = busy || !input?.value.trim();
  }

  async function ask(question, contextScope = 'fortnight') {
    const state = getState();
    if (busy || !state || !question.trim()) return;
    const cleanQuestion = question.trim().slice(0, 1200);
    state.chat.push({ role: 'user', content: cleanQuestion, timestamp: Date.now() });
    state.chat = state.chat.slice(-40);
    busy = true;
    render();
    await persist(false);
    try {
      const sdk = window.miniappsAI;
      if (!sdk?.callModel || !sdk?.extractText) throw new Error('AI unavailable');
      const prior = state.chat.slice(0, -1).slice(-8)
        .map((message) => ({ role: message.role, content: message.content }));
      const context = state.settings.shareTrends
        ? (contextScope === 'today' ? buildTodayContext() : buildAggregatedContext())
        : t('ai.contextDisabled');
      const userContent = `${t('ai.contextHeader')}\n${context}\n\n${t('ai.questionHeader')}\n${cleanQuestion}`;
      const result = await sdk.callModel({
        modelId: CLAUDE_MODEL_ID,
        messages: [
          { role: 'system', content: t('ai.system') },
          ...prior,
          { role: 'user', content: userContent },
        ],
        timeoutMs: 30000,
      });
      const answer = sdk.extractText(result).trim();
      if (!answer) throw new Error('Empty AI response');
      state.chat.push({ role: 'assistant', content: answer.slice(0, 5000), timestamp: Date.now() });
    } catch (error) {
      state.chat.push({ role: 'assistant', content: t('errors.aiReply'), timestamp: Date.now() });
      notify(t('errors.aiToast'));
    } finally {
      state.chat = state.chat.slice(-40);
      busy = false;
      await persist(false);
      render();
    }
  }

  function runAction(action) {
    let prompt = t('ai.promptAnalyze');
    if (action === 'summary') prompt = t('ai.promptSummary');
    else if (action === 'daily') prompt = t('ai.promptDaily');
    else if (action === 'patterns') prompt = t('ai.promptPatterns');
    else if (action === 'tips') prompt = t('ai.promptTips');
    else if (action === 'recommendations') prompt = t('ai.promptRecommendations');
    setView('coach');
    ask(prompt, action === 'daily' ? 'today' : 'fortnight');
  }

  function submit() {
    const input = document.getElementById('chatInput');
    const message = input?.value.trim();
    if (!message || busy) return;
    input.value = '';
    updateCounter();
    ask(message);
  }

  async function clear() {
    const state = getState();
    if (!state || busy) return;
    state.chat = [];
    render();
    await persist();
    notify(t('chat.clearedToast'));
  }

  function bind() {
    document.getElementById('chatForm')?.addEventListener('submit', (event) => {
      event.preventDefault();
      submit();
    });
    const input = document.getElementById('chatInput');
    input?.addEventListener('input', updateCounter);
    input?.addEventListener('keydown', (event) => {
      if (event.key === 'Enter' && !event.shiftKey) {
        event.preventDefault();
        document.getElementById('chatForm')?.requestSubmit();
      }
    });
    document.querySelectorAll('[data-ai-action]').forEach((button) => {
      button.addEventListener('click', () => runAction(button.dataset.aiAction));
    });
    document.getElementById('dashboardAnalyzeBtn')?.addEventListener('click', () => runAction('analyze'));
    document.getElementById('dashboardTipsBtn')?.addEventListener('click', () => runAction('tips'));
    document.getElementById('coachCheckinBtn')?.addEventListener('click', () => {
      setView('dashboard');
      window.setTimeout(() => {
        document.querySelector('.checkin-card')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
        document.querySelector('.mood-option')?.focus({ preventScroll: true });
      }, 100);
    });
    document.getElementById('clearChatButton')?.addEventListener('click', clear);
    document.getElementById('settingsClearChatBtn')?.addEventListener('click', clear);
  }

  return { bind, render, runAction, clear, updateCounter };
}
