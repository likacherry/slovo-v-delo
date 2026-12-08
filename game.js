(() => {
  const words = window.GAME_WORDS;
  const wordById = new Map(words.map(word => [word.id, word]));
  const topics = [...new Set(words.map(word => word.topic))];
  const sortedWords = [...words].sort((a, b) => a.word.localeCompare(b.word, 'ru'));
  const storageKey = 'obiasni-brif:v1';
  const defaults = { names: ['', ''], topics: [...topics], level: 'base', seconds: 60, rounds: 3 };

  const $ = id => document.getElementById(id);
  const setup = $('setup-form');
  const saved = load();
  let settings = saved?.settings ?? defaults;
  let game = saved?.game ?? null;
  let ticker;

  function load() {
    try {
      const data = JSON.parse(localStorage.getItem(storageKey));
      return data?.settings && typeof data.settings === 'object' ? data : null;
    } catch {
      return null;
    }
  }

  function save() {
    try {
      localStorage.setItem(storageKey, JSON.stringify({ settings, game }));
    } catch {
      // The current game can continue in memory if storage is disabled.
    }
  }

  function node(tag, className, value) {
    const element = document.createElement(tag);
    if (className) element.className = className;
    if (value !== undefined) element.textContent = value;
    return element;
  }

  function russianCount(count, one, few, many) {
    const last = count % 10;
    const lastTwo = count % 100;
    if (last === 1 && lastTwo !== 11) return `${count} ${one}`;
    if (last >= 2 && last <= 4 && (lastTwo < 12 || lastTwo > 14)) return `${count} ${few}`;
    return `${count} ${many}`;
  }

  function wordCount(count) {
    return russianCount(count, 'слово', 'слова', 'слов');
  }

  function points(count) {
    return russianCount(count, 'балл', 'балла', 'баллов');
  }

  function availableWords() {
    return words.filter(word => settings.topics.includes(word.topic) &&
      (settings.level === 'all' || settings.level === word.level));
  }

  function readSettings() {
    const fields = new FormData(setup);
    settings = {
      names: fields.getAll('name'),
      topics: fields.getAll('topic'),
      level: fields.get('level'),
      seconds: Number(fields.get('seconds')),
      rounds: Number(fields.get('rounds'))
    };
    return settings;
  }

  function updateDeckCount() {
    const count = availableWords().length;
    $('deck-count').textContent = `В колоде ${wordCount(count)}`;
    $('start-game').disabled = count === 0;
    $('start-game').textContent = count ? 'Начать игру' : 'Выберите тему';
  }

  function renderTeamInputs() {
    const inputs = settings.names.map((name, index) => {
      const label = `Команда ${index + 1}`;
      const box = node('div', 'team-input');
      const input = node('input');
      input.type = 'text';
      input.name = 'name';
      input.maxLength = 28;
      input.placeholder = label;
      input.value = name;
      input.setAttribute('aria-label', label);
      box.append(input);
      if (index > 1) {
        const remove = node('button', 'remove-team', '×');
        remove.type = 'button';
        remove.setAttribute('aria-label', `Убрать команду ${index + 1}`);
        remove.addEventListener('click', () => {
          readSettings().names.splice(index, 1);
          renderTeamInputs();
          save();
          $('add-team').focus();
        });
        box.append(remove);
      }
      return box;
    });
    $('team-inputs').replaceChildren(...inputs);
    $('add-team').hidden = inputs.length === 4;
  }

  function configureSetup() {
    topics.forEach(topic => {
      const label = node('label', 'choice');
      const input = node('input');
      input.type = 'checkbox';
      input.name = 'topic';
      input.value = topic;
      input.checked = settings.topics.includes(topic);
      label.append(input, node('span', '', topic));
      $('topic-inputs').append(label);
    });

    ['level', 'seconds', 'rounds'].forEach(name => {
      setup.elements[name].value = settings[name];
    });
    renderTeamInputs();
    updateDeckCount();
  }

  function shuffle(items) {
    const queue = [...items];
    for (let index = queue.length - 1; index > 0; index--) {
      const other = Math.floor(Math.random() * (index + 1));
      [queue[index], queue[other]] = [queue[other], queue[index]];
    }
    return queue;
  }

  function drawWord() {
    if (game.entries.length >= game.pool.length) return null;
    if (!game.queue.length) game.queue = shuffle(game.pool);

    const played = new Set(game.entries.map(entry => entry.id));
    const index = game.queue.findIndex(id => !played.has(id));
    return index < 0 ? null : game.queue.splice(index, 1)[0];
  }

  function pendingPoints() {
    return game.entries.filter(entry => entry.correct).length;
  }

  function activeTeam() {
    return game.teams[game.teamIndex];
  }

  function renderScoreboard() {
    const ongoing = game.phase === 'play' || game.phase === 'review';
    const list = game.teams.map((team, index) => {
      const active = game.phase !== 'final' && index === game.teamIndex;
      const tile = node('div', active ? 'team-score is-current' : 'team-score');
      if (active) tile.setAttribute('aria-current', 'true');
      const score = team.score + (active && ongoing ? pendingPoints() : 0);
      tile.append(node('span', 'team-score-name', team.name), node('b', '', score));
      return tile;
    });
    $('scoreboard').style.setProperty('--teams', game.teams.length);
    $('scoreboard').replaceChildren(...list);
  }

  function renderWord() {
    const word = wordById.get(game.current);
    $('word-topic').textContent = word.topic;
    $('current-word').textContent = word.word;
    $('round-score').textContent = `Угадано ${pendingPoints()}`;
  }

  function updateTimer() {
    const left = Math.max(0, game.deadline - Date.now());
    const seconds = Math.ceil(left / 1000);
    const minutes = Math.floor(seconds / 60);
    $('timer').textContent = `${minutes}:${String(seconds % 60).padStart(2, '0')}`;
    const low = seconds <= 10;
    $('timer').classList.toggle('is-low', low);
    $('timer-progress').classList.toggle('is-low', low);
    $('timer-progress').style.width = `${left / (settings.seconds * 10)}%`;
    if (!left) finishRound();
  }

  function refreshReviewScore() {
    $('review-score').textContent = points(pendingPoints());
  }

  function renderReview() {
    refreshReviewScore();
    const rows = game.entries.map(entry => {
      const word = wordById.get(entry.id);
      const row = node('div', 'review-item');
      const definition = node('details');
      definition.append(node('summary', '', word.word), node('p', '', word.definition));
      const button = node('button');
      button.type = 'button';
      button.setAttribute('aria-label', `Засчитать «${word.word}»`);
      const updateButton = () => {
        button.setAttribute('aria-pressed', String(entry.correct));
        button.textContent = entry.correct ? '+1 балл' : '0 баллов';
      };
      updateButton();
      button.addEventListener('click', () => {
        entry.correct = !entry.correct;
        updateButton();
        refreshReviewScore();
        renderScoreboard();
        save();
      });
      row.append(definition, button);
      return row;
    });
    $('review-list').replaceChildren(...rows);
    const lastTurn = game.round === settings.rounds && game.teamIndex === game.teams.length - 1;
    $('next-round').textContent = lastTurn ? 'Итоги игры' : 'Следующая команда';
  }

  function renderFinal() {
    const best = Math.max(...game.teams.map(team => team.score));
    const winners = game.teams.filter(team => team.score === best);
    $('winner-label').textContent = winners.length === 1 ? 'Победитель' : 'Ничья';
    $('winner-title').textContent = winners.length === game.teams.length
      ? 'Победила дружба!'
      : winners.map(team => team.name).join(' и ');
  }

  function showScreen(moveFocus = false) {
    clearInterval(ticker);
    $('setup-screen').hidden = Boolean(game);
    $('game-screen').hidden = !game;
    $('open-dictionary').hidden = Boolean(game && game.phase !== 'final');
    $('open-rules').hidden = game?.phase === 'play';

    if (!game) {
      if (moveFocus) $('start-game').focus();
      return;
    }

    $('round-label').textContent = game.phase === 'final' ? 'Игра завершена' : `Раунд ${game.round} из ${settings.rounds}`;
    $('open-reset').hidden = game.phase === 'play' || game.phase === 'final';
    renderScoreboard();

    ['ready', 'play', 'review', 'final'].forEach(phase => {
      $(`${phase}-panel`).hidden = game.phase !== phase;
    });

    if (game.phase === 'ready') {
      $('ready-team').textContent = activeTeam().name;
      $('start-round').textContent = `Начать раунд · ${settings.seconds} сек`;
      if (moveFocus) $('ready-team').focus();
    } else if (game.phase === 'play') {
      renderWord();
      updateTimer();
      if (game.phase === 'play') {
        ticker = setInterval(updateTimer, 125);
        if (moveFocus) $('play-panel').focus();
      }
    } else if (game.phase === 'review') {
      renderReview();
      if (moveFocus) $('review-title').focus();
    } else {
      renderFinal();
      if (moveFocus) $('winner-title').focus();
    }
  }

  function startGame(event) {
    event.preventDefault();
    readSettings();
    const pool = availableWords().map(word => word.id);
    if (!pool.length) return;

    const names = settings.names.map((name, index) => name.trim() || `Команда ${index + 1}`);
    game = {
      phase: 'ready', round: 1, teamIndex: 0, entries: [], current: null, deadline: null,
      teams: names.map(name => ({ name, score: 0 })), pool, queue: shuffle(pool)
    };
    save();
    showScreen(true);
  }

  function startRound() {
    if (game.phase !== 'ready') return;
    game.entries = [];
    game.current = drawWord();
    game.deadline = Date.now() + settings.seconds * 1000;
    game.phase = 'play';
    save();
    showScreen(true);
  }

  function finishRound() {
    if (game.phase !== 'play') return;
    if (game.current) game.entries.push({ id: game.current, correct: false });
    game.current = null;
    game.deadline = null;
    game.phase = 'review';
    save();
    showScreen(true);
  }

  function markWord(correct) {
    if (game.phase !== 'play') return;
    if (Date.now() >= game.deadline) {
      finishRound();
      return;
    }

    game.entries.push({ id: game.current, correct });
    game.current = drawWord();
    if (!game.current) {
      finishRound();
      return;
    }
    save();
    renderWord();
    renderScoreboard();
  }

  function nextRound() {
    if (game.phase !== 'review') return;
    activeTeam().score += pendingPoints();
    game.entries = [];
    if (game.teamIndex < game.teams.length - 1) {
      game.teamIndex++;
    } else if (game.round < settings.rounds) {
      game.teamIndex = 0;
      game.round++;
    } else {
      game.phase = 'final';
    }
    if (game.phase !== 'final') game.phase = 'ready';
    save();
    showScreen(true);
  }

  function reset() {
    game = null;
    save();
    showScreen(true);
  }

  function normalize(input) {
    return input.trim().toLocaleLowerCase('ru').replaceAll('ё', 'е');
  }

  function renderDictionary() {
    const query = normalize($('dictionary-search').value);
    const matches = sortedWords.filter(word => normalize(word.word).includes(query));
    $('dictionary-count').textContent = matches.length ? wordCount(matches.length) : 'Совпадений нет';
    const results = matches.map(word => {
      const group = node('div');
      const term = node('dt', '', word.word + ' ');
      term.append(node('small', '', `· ${word.topic}`));
      group.append(term, node('dd', '', word.definition));
      return group;
    });
    $('dictionary-list').replaceChildren(...results);
  }

  function bindDialog(button, dialog, onOpen) {
    $(button).addEventListener('click', () => {
      onOpen?.();
      $(dialog).showModal();
    });
    $(dialog).querySelectorAll('[data-close]').forEach(close => {
      close.addEventListener('click', () => $(dialog).close());
    });
  }

  // Retire removed cards without changing the IDs of surviving cards.
  if (game) {
    game.pool = game.pool.filter(id => wordById.has(id));
    game.queue = game.queue.filter(id => wordById.has(id));
    game.entries = game.entries.filter(entry => wordById.has(entry.id));
    if (!game.pool.length) {
      game = null;
    } else if (game.phase === 'play' && !wordById.has(game.current)) {
      game.current = drawWord();
      if (!game.current) {
        game.deadline = null;
        game.phase = 'review';
      }
    }
    save();
  }

  configureSetup();
  setup.addEventListener('input', () => {
    readSettings();
    updateDeckCount();
    save();
  });
  setup.addEventListener('submit', startGame);
  $('add-team').addEventListener('click', () => {
    readSettings().names.push('');
    renderTeamInputs();
    save();
    $('team-inputs').querySelector('.team-input:last-child input').focus();
  });
  $('start-round').addEventListener('click', startRound);
  $('correct').addEventListener('click', () => markWord(true));
  $('skip').addEventListener('click', () => markWord(false));
  $('end-round').addEventListener('click', finishRound);
  $('next-round').addEventListener('click', nextRound);
  $('new-game').addEventListener('click', reset);
  $('confirm-reset').addEventListener('click', () => {
    $('reset-dialog').close();
    reset();
  });
  $('dictionary-search').addEventListener('input', renderDictionary);
  bindDialog('open-rules', 'rules-dialog');
  bindDialog('open-dictionary', 'dictionary-dialog', renderDictionary);
  bindDialog('open-reset', 'reset-dialog');
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && game?.phase === 'play') updateTimer();
  });
  showScreen();
})();
