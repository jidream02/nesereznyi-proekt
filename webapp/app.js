// Интерфейс игры: меню, доска, ходы, мемы, интеграция с Telegram.
(() => {
  const $ = (sel) => document.querySelector(sel);
  // Скрипт Telegram есть и в обычном браузере, поэтому проверяем, что мы реально внутри Telegram
  const tg = window.Telegram && window.Telegram.WebApp && window.Telegram.WebApp.initData
    ? window.Telegram.WebApp : null;

  // ---------- Telegram ----------
  if (tg) {
    tg.ready();
    tg.expand();
    try {
      tg.setHeaderColor('#0b0812');
      tg.setBackgroundColor('#0b0812');
      if (tg.disableVerticalSwipes) tg.disableVerticalSwipes();
    } catch (e) { /* старые версии Telegram */ }
  }
  const haptic = {
    tap: () => tg && tg.HapticFeedback && tg.HapticFeedback.selectionChanged(),
    hit: (s = 'light') => tg && tg.HapticFeedback && tg.HapticFeedback.impactOccurred(s),
    note: (t) => tg && tg.HapticFeedback && tg.HapticFeedback.notificationOccurred(t),
  };

  // ---------- Настройки и статистика ----------
  const store = {
    get(key, def) {
      try { const v = localStorage.getItem('np_' + key); return v === null ? def : JSON.parse(v); } catch (e) { return def; }
    },
    set(key, v) { try { localStorage.setItem('np_' + key, JSON.stringify(v)); } catch (e) { /* приватный режим */ } },
  };
  const settings = {
    mode: store.get('mode', 'ai'),
    level: store.get('level', 1),
    color: store.get('color', 'w'),
    phonk: store.get('phonk', false),
    sfx: store.get('sfx', true),
  };
  const stats = store.get('stats', [{ w: 0, l: 0, d: 0 }, { w: 0, l: 0, d: 0 }, { w: 0, l: 0, d: 0 }]);
  const save = () => { for (const k in settings) store.set(k, settings[k]); store.set('stats', stats); };

  Sound.setSfx(settings.sfx);

  // ---------- Фигуры ----------
  const GLYPH = { k: '♚', q: '♛', r: '♜', b: '♝', n: '♞', p: '♟' };
  const glyph = (p) => GLYPH[p.toLowerCase()] + '︎'; // ︎ — чтобы не превращалось в эмодзи
  const pieceHTML = (p, extra = '') =>
    `<span class="pc ${Chess.colorOf(p)} ${extra}">${glyph(p)}</span>`;

  // ---------- Состояние партии ----------
  let G = null;

  function newGame() {
    const human = settings.color === 'r' ? (Math.random() < 0.5 ? 'w' : 'b') : settings.color;
    const state = Chess.fromFEN(Chess.START);
    G = {
      mode: settings.mode,
      level: settings.level,
      human: settings.mode === 'ai' ? human : null,
      orientation: settings.mode === 'ai' ? human : 'w',
      state,
      keys: [Chess.positionKey(state)],
      legal: Chess.legalMoves(state),
      history: [],
      over: null,
      thinking: false,
      selected: null,
    };
    cancelAi();
    render();
    updateTelegramButtons();
    setTimeout(() => say(persona().lines.start), 350);
    if (G.mode === 'ai' && G.state.turn !== G.human) requestAi();
  }

  const persona = () => (G.mode === 'ai' ? MEMES.bots[G.level] : MEMES.commentator);
  const botColor = () => Chess.other(G.human);

  // ---------- Бот (Web Worker с запасным вариантом) ----------
  let worker = null;
  let aiId = 0;
  const pending = new Map();

  function makeWorker() {
    try {
      worker = new Worker('ai-worker.js');
      worker.onmessage = (e) => {
        const cb = pending.get(e.data.id);
        pending.delete(e.data.id);
        if (cb) cb(e.data.move);
      };
      worker.onerror = () => {
        // Воркер не запустился (например, открыто как file://) — считаем в основном потоке
        worker = null;
        for (const [, cb] of pending) setTimeout(() => cb(AI.pickMove(G.state, G.level)), 20);
        pending.clear();
      };
    } catch (e) { worker = null; }
  }
  makeWorker();

  function cancelAi() {
    aiId++;
    if (pending.size && worker) { worker.terminate(); pending.clear(); makeWorker(); }
    if (G) G.thinking = false;
  }

  function requestAi() {
    const id = ++aiId;
    G.thinking = true;
    const started = Date.now();
    renderStatus();

    const finish = (move) => {
      if (id !== aiId) return;
      // минимальная пауза, чтобы бот не ходил мгновенно — так интереснее
      const wait = Math.max(0, 500 - (Date.now() - started));
      setTimeout(() => {
        if (id !== aiId || !G || G.over) return;
        G.thinking = false;
        const m = move && G.legal.find((x) => x.from === move.from && x.to === move.to &&
          (x.promotion || null) === (move.promotion || null));
        applyMove(m || G.legal[0], true);
      }, wait);
    };

    if (worker) {
      pending.set(id, finish);
      worker.postMessage({ state: G.state, level: G.level, id });
    } else {
      setTimeout(() => finish(AI.pickMove(G.state, G.level)), 30);
    }
  }

  // ---------- Ходы ----------
  function canAct() {
    return G && !G.over && !G.thinking && (G.mode === 'local' || G.state.turn === G.human);
  }

  function onSquare(sq) {
    if (!canAct()) return;
    const p = G.state.board[sq];
    const mine = p && Chess.colorOf(p) === G.state.turn;

    if (G.selected !== null) {
      const options = G.legal.filter((m) => m.from === G.selected && m.to === sq);
      if (options.length > 1) return askPromotion(options);
      if (options.length === 1) return applyMove(options[0], false);
    }
    if (mine && G.selected !== sq) {
      G.selected = sq;
      Sound.select();
      haptic.tap();
    } else {
      G.selected = null;
    }
    render();
  }

  function applyMove(m, byBot) {
    const san = Chess.san(G.state, m, G.legal);
    const prev = G.state;
    G.state = Chess.makeMove(prev, m);
    G.keys.push(Chess.positionKey(G.state));
    G.legal = Chess.legalMoves(G.state);
    G.history.push({ move: m, san, prev });
    G.selected = null;

    const result = Chess.gameResult(G.state, G.keys);
    render(true);
    react(m, byBot, result);

    if (result.over) return endGame(result);
    if (G.mode === 'ai' && G.state.turn !== G.human) requestAi();
  }

  // Реакция на ход: звук, вибрация, надписи, реплики
  function react(m, byBot, result) {
    const lines = persona().lines;
    const check = Chess.inCheck(G.state);
    const big = m.captured && 'qQrR'.includes(m.captured);

    if (result.over) return;

    if (check) {
      Sound.check();
      haptic.hit('heavy');
      pop(pick(MEMES.pops.check));
      shake();
      if (G.mode === 'local') say(lines.check, 0.7);
      else say(byBot ? lines.check : lines.checked, 0.8);
    } else if (m.captured) {
      Sound.capture();
      haptic.hit(big ? 'heavy' : 'medium');
      pop(pick(big ? MEMES.pops.bigCapture : MEMES.pops.capture), big ? 1 : 0.55);
      if (big || settings.phonk) shake();
      if (G.mode === 'local') say(lines.capture, 0.5);
      else say(byBot ? lines.capture : lines.lost, big ? 1 : 0.55);
    } else {
      Sound.move();
      haptic.hit('light');
    }
    if (m.flag === 'castleK' || m.flag === 'castleQ') pop(pick(MEMES.pops.castle), 0.8);
    if (m.promotion) pop(pick(MEMES.pops.promo));
  }

  function askPromotion(options) {
    const color = G.state.turn;
    const html = `
      <div class="big-emoji">✨</div>
      <h2>ЭВОЛЮЦИЯ</h2>
      <div class="reason">Пешка дошла. Во что превращаем?</div>
      <div class="promo">
        ${'qrbn'.split('').map((t) => {
          const piece = color === 'w' ? t.toUpperCase() : t;
          return `<button data-p="${piece}">${pieceHTML(piece)}</button>`;
        }).join('')}
      </div>
      <div class="modal-btns"><button data-act="cancel">Передумал</button></div>`;
    openModal(html, (btn) => {
      closeModal();
      if (btn.dataset.p) applyMove(options.find((o) => o.promotion === btn.dataset.p), false);
      else { G.selected = null; render(); }
    });
  }

  function undo() {
    if (!G || G.history.length === 0) return;
    cancelAi();
    let n = 1;
    if (G.mode === 'ai') {
      // откатываем до хода человека
      n = G.state.turn === G.human ? 2 : 1;
      if (G.history.length < n) n = G.history.length;
      if (G.history.length - n === 0 && G.human === 'b') n = G.history.length - 1; // первый ход бота оставляем
      if (n <= 0) return;
    }
    for (let i = 0; i < n; i++) {
      const h = G.history.pop();
      G.state = h.prev;
      G.keys.pop();
    }
    G.legal = Chess.legalMoves(G.state);
    G.over = null;
    G.selected = null;
    Sound.select();
    haptic.hit('soft');
    if (G.mode === 'ai') say(persona().lines.undo, 0.8);
    render();
    updateTelegramButtons();
    if (G.mode === 'ai' && G.state.turn !== G.human) requestAi();
  }

  function resign() {
    if (!G || G.over) return;
    const loser = G.mode === 'ai' ? G.human : G.state.turn;
    const who = G.mode === 'ai' ? 'Ты' : loser === 'w' ? 'Белые' : 'Чёрные';
    const quote = G.mode === 'ai' ? pick(persona().lines.resign) : 'Сдаться — тоже ход. Последний.';
    openModal(`
      <div class="big-emoji">🏳️</div>
      <h2>СДАТЬСЯ?</h2>
      <div class="reason">${who} точно ${G.mode === 'ai' ? 'сдаёшься' : 'сдаются'}?</div>
      <div class="quote">${quote}<small>${persona().avatar} ${persona().name}</small></div>
      <div class="modal-btns">
        <button data-act="yes" class="primary">Да, сдаюсь</button>
        <button data-act="no">Нет, ещё повоюю</button>
      </div>`, (btn) => {
      closeModal();
      if (btn.dataset.act === 'yes') {
        cancelAi();
        endGame({ over: true, reason: 'resign', winner: Chess.other(loser) });
      }
    });
  }

  function endGame(result) {
    G.over = result;
    G.thinking = false;
    render();
    updateTelegramButtons();

    let outcome = 'draw';
    if (result.winner) outcome = G.mode === 'ai' ? (result.winner === G.human ? 'win' : 'lose') : 'win';

    if (G.mode === 'ai') {
      const st = stats[G.level];
      st[outcome === 'win' ? 'w' : outcome === 'lose' ? 'l' : 'd']++;
      save();
      renderLevels();
    }

    if (outcome === 'win') { Sound.mate(); haptic.note('success'); }
    else if (outcome === 'lose') { Sound.mate(); setTimeout(Sound.sad, 900); haptic.note('error'); }
    else { Sound.sad(); haptic.note('warning'); }

    if (result.reason === 'mate') { pop('МАТ 💀', 1); shake(); }

    const p = persona();
    let title, emoji, cls, quoteLines;
    if (G.mode === 'local') {
      title = result.winner ? (result.winner === 'w' ? 'БЕЛЫЕ' : 'ЧЁРНЫЕ') + ' ПОБЕДИЛИ' : 'НИЧЬЯ';
      emoji = result.winner ? '👑' : '🤝';
      cls = result.winner ? 'win' : '';
      quoteLines = result.winner ? p.lines.win : p.lines.draw;
    } else {
      title = { win: 'ПОБЕДА', lose: 'ПОРАЖЕНИЕ', draw: 'НИЧЬЯ' }[outcome];
      emoji = { win: '🏆', lose: '💀', draw: '🤝' }[outcome];
      cls = { win: 'win', lose: 'lose', draw: '' }[outcome];
      quoteLines = { win: p.lines.lose, lose: p.lines.win, draw: p.lines.draw }[outcome];
    }
    const st = G.mode === 'ai' ? stats[G.level] : null;

    setTimeout(() => {
      openModal(`
        <div class="big-emoji">${emoji}</div>
        <h2 class="${cls}">${title}</h2>
        <div class="reason">${MEMES.results[result.reason]} · ходов: ${Math.ceil(G.history.length / 2)}</div>
        <div class="quote">${pick(quoteLines)}<small>${p.avatar} ${p.name}</small></div>
        ${st ? `<div class="reason">Счёт против ${p.name}: ${st.w} — ${st.l}${st.d ? ` (ничьих: ${st.d})` : ''}</div>` : ''}
        <div class="modal-btns">
          <button data-act="again" class="primary">⚔️ Реванш</button>
          ${tg ? '<button data-act="share">📤 Похвастаться</button>' : ''}
          <button data-act="look">👀 Посмотреть доску</button>
          <button data-act="menu">В меню</button>
        </div>`, (btn) => {
        closeModal();
        const act = btn.dataset.act;
        if (act === 'again') newGame();
        if (act === 'menu') showScreen('menu');
        if (act === 'share') share(outcome, title);
      });
    }, result.reason === 'mate' ? 1100 : 300);
  }

  function share(outcome, title) {
    const p = persona();
    const text = G.mode === 'ai'
      ? `${title} против ${p.avatar} ${p.name} в «Несерьёзном проекте» за ${Math.ceil(G.history.length / 2)} ходов. Твоя очередь.`
      : `${title} в «Несерьёзном проекте» 💀`;
    const url = `https://t.me/share/url?url=${encodeURIComponent('https://t.me/')}&text=${encodeURIComponent(text)}`;
    try { tg.openTelegramLink(url); } catch (e) { /* ignore */ }
  }

  // ---------- Отрисовка ----------
  const boardEl = $('#board');
  const sqEls = [];
  for (let i = 0; i < 64; i++) {
    const el = document.createElement('div');
    boardEl.appendChild(el);
    sqEls.push(el);
  }
  boardEl.addEventListener('pointerdown', (e) => {
    const el = e.target.closest('.sq');
    if (el) onSquare(Number(el.dataset.sq));
  });

  function render(justMoved = false) {
    if (!G) return;
    const b = G.state.board;
    const last = G.history.length ? G.history[G.history.length - 1].move : null;
    const checkSq = Chess.inCheck(G.state) ? Chess.kingSquare(b, G.state.turn) : -1;
    const targets = G.selected !== null ? G.legal.filter((m) => m.from === G.selected) : [];
    const targetSet = new Set(targets.map((m) => m.to));

    for (let vi = 0; vi < 64; vi++) {
      const sq = G.orientation === 'w' ? vi : 63 - vi;
      const r = sq >> 3, c = sq & 7;
      const el = sqEls[vi];
      el.dataset.sq = sq;
      let cls = 'sq ' + ((r + c) % 2 ? 'd' : 'l');
      if (last && (sq === last.from || sq === last.to)) cls += ' last';
      if (sq === G.selected) cls += ' sel';
      if (sq === checkSq) cls += ' check';
      if (targetSet.has(sq)) cls += ' target' + (b[sq] || (targets.find((m) => m.to === sq).flag === 'ep') ? ' cap' : '');
      el.className = cls;

      let html = b[sq] ? pieceHTML(b[sq], justMoved && last && sq === last.to ? 'drop' : '') : '';
      if ((vi >> 3) === 7) html += `<span class="coord f">${Chess.FILES[c]}</span>`;
      if ((vi & 7) === 0) html += `<span class="coord r">${8 - r}</span>`;
      el.innerHTML = html;
    }
    renderPlayers();
    renderMoves();
    renderStatus();
    $('#undo').disabled = G.history.length === 0 || (G.mode === 'ai' && G.human === 'b' && G.history.length <= 1);
    $('#resign').disabled = !!G.over;
  }

  function renderPlayers() {
    const bottom = G.orientation, top = Chess.other(bottom);
    const info = (color) => {
      if (G.mode === 'ai') {
        if (color === G.human) return { name: 'Ты', avatar: '🫵' };
        const bot = MEMES.bots[G.level];
        return { name: bot.name, avatar: bot.avatar };
      }
      return color === 'w' ? { name: 'Белые', avatar: '⚪' } : { name: 'Чёрные', avatar: '⚫' };
    };
    const ti = info(top), bi = info(bottom);
    $('#opp-name').textContent = ti.name;
    $('#opp-avatar').textContent = ti.avatar;
    $('#me-name').textContent = bi.name;
    $('#me-avatar').textContent = bi.avatar;

    // съеденные фигуры: под каждым игроком — то, что он забрал
    const taken = { w: [], b: [] };
    for (const h of G.history) if (h.move.captured) taken[Chess.colorOf(h.move.piece)].push(h.move.captured);
    let material = 0;
    for (const p of G.state.board) if (p) material += (Chess.colorOf(p) === 'w' ? 1 : -1) * AI.VALUE[p.toLowerCase()];
    const adv = Math.round(material / 100);
    const capHTML = (color) => {
      const list = taken[color].sort((a, b) => AI.VALUE[b.toLowerCase()] - AI.VALUE[a.toLowerCase()]);
      const lead = color === 'w' ? adv : -adv;
      return list.map((p) => glyph(p)).join('') + (lead > 0 ? `<span class="adv">+${lead}</span>` : '');
    };
    $('#cap-top').innerHTML = capHTML(top);
    $('#cap-bottom').innerHTML = capHTML(bottom);

    $('#p-top').classList.toggle('turn', !G.over && G.state.turn === top);
    $('#p-bottom').classList.toggle('turn', !G.over && G.state.turn === bottom);
  }

  function renderStatus() {
    const el = $('#status');
    el.classList.remove('think');
    if (!G) return;
    if (G.over) { el.textContent = 'Партия окончена'; return; }
    if (G.thinking) {
      el.textContent = pick(persona().lines.think).replace(/…$/, '');
      el.classList.add('think');
      return;
    }
    if (G.mode === 'ai') el.textContent = Chess.inCheck(G.state) ? 'Тебе шах!' : 'Твой ход';
    else el.textContent = (G.state.turn === 'w' ? 'Ход белых' : 'Ход чёрных') + (Chess.inCheck(G.state) ? ' · шах!' : '');
  }

  function renderMoves() {
    const el = $('#moves');
    if (!G.history.length) { el.innerHTML = '<span class="empty">Ходов пока нет. Первый ход — самый несерьёзный.</span>'; return; }
    let html = '';
    for (let i = 0; i < G.history.length; i += 2) {
      const cur = i >= G.history.length - 2 ? ' cur' : '';
      html += `<span class="mv${cur}"><i>${i / 2 + 1}.</i>${G.history[i].san}${G.history[i + 1] ? ' ' + G.history[i + 1].san : ''}</span>`;
    }
    el.innerHTML = html;
    el.scrollLeft = el.scrollWidth;
  }

  // ---------- Эффекты ----------
  let bubbleTimer = null;
  function say(lines, chance = 1) {
    if (!lines || Math.random() > chance) return;
    const el = $('#bubble');
    const prefix = G && G.mode === 'local' ? persona().avatar + ' ' : '';
    el.textContent = prefix + pick(lines);
    el.classList.add('show');
    clearTimeout(bubbleTimer);
    bubbleTimer = setTimeout(() => el.classList.remove('show'), 2800);
  }

  function pop(text, chance = 1) {
    if (Math.random() > chance) return;
    const el = $('#pop');
    el.textContent = text;
    el.classList.remove('show');
    void el.offsetWidth; // перезапуск анимации
    el.classList.add('show');
  }

  function shake() {
    const el = $('#board-wrap');
    el.classList.remove('shake');
    void el.offsetWidth;
    el.classList.add('shake');
  }

  Sound.setOnBeat((bar) => {
    boardEl.classList.add('beat');
    boardEl.classList.toggle('bar', bar);
    setTimeout(() => boardEl.classList.remove('beat', 'bar'), 110);
  });

  // ---------- Модалка ----------
  let modalHandler = null;
  function openModal(html, onClick) {
    $('#modal-card').innerHTML = html;
    $('#modal').classList.remove('hidden');
    modalHandler = onClick;
  }
  function closeModal() {
    $('#modal').classList.add('hidden');
    modalHandler = null;
  }
  $('#modal-card').addEventListener('click', (e) => {
    const btn = e.target.closest('button');
    if (btn && modalHandler) modalHandler(btn);
  });

  // ---------- Экраны и меню ----------
  function showScreen(name) {
    document.querySelectorAll('.screen').forEach((s) => s.classList.toggle('active', s.id === name));
    if (name === 'menu') { cancelAi(); renderLevels(); }
    updateTelegramButtons();
  }

  function updateTelegramButtons() {
    if (!tg) return;
    const inGame = $('#game').classList.contains('active');
    try {
      if (inGame) tg.BackButton.show(); else tg.BackButton.hide();
      if (inGame && G && !G.over && G.history.length) tg.enableClosingConfirmation();
      else tg.disableClosingConfirmation();
    } catch (e) { /* старые версии */ }
  }
  if (tg) tg.BackButton.onClick(() => showScreen('menu'));

  function renderLevels() {
    $('#levels').innerHTML = MEMES.bots.map((b, i) => {
      const s = stats[i];
      const played = s.w + s.l + s.d;
      return `<button class="level${i === settings.level ? ' on' : ''}" data-v="${i}">
        <span class="ava">${b.avatar}</span>
        <span><b>${b.name}</b><small>${b.title}</small></span>
        <span class="score">${played ? `${s.w} — ${s.l}` : ''}</span>
      </button>`;
    }).join('');
  }
  $('#levels').addEventListener('click', (e) => {
    const btn = e.target.closest('.level');
    if (!btn) return;
    settings.level = Number(btn.dataset.v);
    save();
    renderLevels();
    haptic.tap();
  });

  document.querySelectorAll('.seg').forEach((seg) => {
    const name = seg.dataset.name;
    const sync = () => seg.querySelectorAll('button').forEach((b) => b.classList.toggle('on', b.dataset.v === settings[name]));
    sync();
    seg.addEventListener('click', (e) => {
      const btn = e.target.closest('button');
      if (!btn) return;
      settings[name] = btn.dataset.v;
      save();
      sync();
      haptic.tap();
      if (name === 'mode') $('#ai-opts').style.display = settings.mode === 'ai' ? '' : 'none';
    });
  });
  $('#ai-opts').style.display = settings.mode === 'ai' ? '' : 'none';

  function setPhonk(on) {
    settings.phonk = on;
    save();
    if (on) Sound.startMusic(); else Sound.stopMusic();
    document.body.classList.toggle('phonk', on);
    $('#toggle-phonk b').textContent = on ? 'вкл' : 'выкл';
    $('#phonk-btn').classList.toggle('on', on);
  }
  function setSfx(on) {
    settings.sfx = on;
    save();
    Sound.setSfx(on);
    $('#toggle-sfx b').textContent = on ? 'вкл' : 'выкл';
  }

  $('#toggle-phonk').addEventListener('click', () => { setPhonk(!settings.phonk); haptic.hit('medium'); });
  $('#phonk-btn').addEventListener('click', () => {
    setPhonk(!settings.phonk);
    haptic.hit('medium');
    if (settings.phonk && G) { pop('ФОНК ВКЛЮЧЁН 🎵'); shake(); }
  });
  $('#toggle-sfx').addEventListener('click', () => { setSfx(!settings.sfx); haptic.tap(); });

  $('#play').addEventListener('click', () => {
    Sound.unlock();
    haptic.hit('medium');
    showScreen('game');
    newGame();
  });
  $('#back').addEventListener('click', () => showScreen('menu'));
  $('#undo').addEventListener('click', undo);
  $('#resign').addEventListener('click', resign);
  $('#flip').addEventListener('click', () => {
    if (!G) return;
    G.orientation = Chess.other(G.orientation);
    haptic.tap();
    render();
  });

  // Браузер разрешает звук только после касания — включаем фонк при первом тапе
  if (settings.phonk) {
    $('#toggle-phonk b').textContent = 'вкл';
    $('#phonk-btn').classList.add('on');
    document.body.classList.add('phonk');
    document.addEventListener('pointerdown', () => { if (settings.phonk) Sound.startMusic(); }, { once: true });
  }
  setSfx(settings.sfx);
  renderLevels();
})();
