import {
  createTournament, parsePlayerLines, pairNextRound, setResult, standings, computeStats,
  tournamentStatus, canPairNextRound, isRoundComplete, isGameDone, removeLastRound, addPlayer,
  removePlayer, setWithdrawn, parseImport, roundRobinRoundCount, tiebreakOrder,
  isRoundRobin, currentRoundNumber, scheduleRoundRobin, swapColors,
  RESULT, RESULT_LABEL, FORMAT, FORMAT_LABEL,
} from './logic.js?v=20270101h';
import { loadAll, saveAll, requestPersistence, downloadJson } from './storage.js?v=20270101h';

let tournaments = loadAll();
const app = document.getElementById('app');
const crumb = document.getElementById('crumb');

// ---------- helpers ----------

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const pts = (n) => {
  if (n == null) return '';
  const whole = Math.floor(n);
  const half = n - whole >= 0.5;
  return half ? `${whole ? whole : ''}½` : String(whole);
};
const tb = (n) => (Number.isInteger(n) ? String(n) : String(+n.toFixed(2)));
const byId = (id) => tournaments.find((t) => t.id === id);
const playerName = (t, id) => t.players.find((p) => p.id === id)?.name ?? '?';

function persist() {
  saveAll(tournaments);
}

function toast(msg) {
  const el = document.getElementById('toast');
  el.textContent = msg;
  el.hidden = false;
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => (el.hidden = true), 2600);
}

function statusBadge(t) {
  const s = tournamentStatus(t);
  const short = { setup: 'Not started', round: isRoundRobin(t) ? `Round ${currentRoundNumber(t)} next` : `Round ${t.rounds.length} in progress`, ready: `Round ${t.rounds.length + 1} to pair`, done: 'Finished' }[s.code];
  return `<span class="badge ${s.code}">${esc(short)}</span>`;
}

function fileSafe(name) {
  return String(name).replace(/[^a-z0-9-_]+/gi, '-').replace(/^-+|-+$/g, '').toLowerCase() || 'tournament';
}

// ---------- routing ----------

function route() {
  const parts = location.hash.replace(/^#\/?/, '').split('/').filter(Boolean);
  if (parts[0] === 'new') return renderNew();
  if (parts[0] === 't' && parts[1]) {
    const t = byId(parts[1]);
    if (!t) {
      location.hash = '#/';
      return;
    }
    // Round robins saved by an older version only had the rounds paired so far.
    if (isRoundRobin(t) && t.rounds.length && scheduleRoundRobin(t)) persist();
    return renderTournament(t, parts[2] || 'rounds', parts[3]);
  }
  renderHome();
}

window.addEventListener('hashchange', () => {
  route();
  window.scrollTo(0, 0);
});

// ---------- home ----------

function renderHome() {
  crumb.textContent = '';
  document.title = 'Chess Tournament Scheduler';
  const list = [...tournaments].sort((a, b) => (b.updatedAt || '').localeCompare(a.updatedAt || ''));
  app.innerHTML = `
    <div class="row spread">
      <div>
        <h1>Chess tournaments</h1>
        <div class="muted small">Saved only in this browser on this device.</div>
      </div>
      <a class="btn primary" href="#/new">+ New tournament</a>
    </div>
    <h2>Your tournaments</h2>
    ${list.length ? list.map((t) => `
      <a class="card list-item" href="#/t/${t.id}">
        <div class="row spread">
          <strong class="grow">${esc(t.name)}</strong>
          ${statusBadge(t)}
        </div>
        <div class="muted small">${FORMAT_LABEL[t.format] ?? t.format} · ${t.players.length} players · ${t.totalRounds} rounds · updated ${new Date(t.updatedAt).toLocaleDateString()}</div>
      </a>`).join('') : `<div class="card empty">No tournaments yet. Tap <b>New tournament</b> to start.</div>`}
    <h2>Backup</h2>
    <div class="card stack">
      <div class="muted small">Your data never leaves this browser. Clearing site data or switching devices loses it, so export a backup file now and then. You can import it on any device.</div>
      <div class="row">
        <button data-action="export-all" ${tournaments.length ? '' : 'disabled'}>Export all (JSON)</button>
        <button data-action="import">Import from file</button>
      </div>
      <div class="muted small" id="persist-note"></div>
    </div>`;
  requestPersistence().then((ok) => {
    const el = document.getElementById('persist-note');
    if (el && ok) el.textContent = 'This browser has agreed to keep this data unless you clear it yourself.';
  });
}

// ---------- new tournament ----------

function renderNew() {
  crumb.textContent = '› New';
  document.title = 'New tournament';
  app.innerHTML = `
    <h1>New tournament</h1>
    <form id="new-form" class="card" autocomplete="off">
      <div class="field">
        <label for="f-name">Name</label>
        <input id="f-name" name="tname" required placeholder="Club championship ${new Date().getFullYear()}" />
      </div>
      <div class="grid2">
        <div class="field">
          <label for="f-format">Format</label>
          <select id="f-format" name="format">
            <option value="${FORMAT.SWISS}">Swiss</option>
            <option value="${FORMAT.ROUND_ROBIN}">Round robin (everyone plays everyone)</option>
            <option value="${FORMAT.DOUBLE_ROUND_ROBIN}">Double round robin</option>
          </select>
        </div>
        <div class="field">
          <label for="f-rounds">Number of rounds</label>
          <input id="f-rounds" name="rounds" type="number" min="1" max="99" value="5" inputmode="numeric" />
          <div class="hint" id="rounds-hint"></div>
        </div>
      </div>
      <div class="field">
        <label for="f-bye">Points for a bye</label>
        <select id="f-bye" name="byePoints">
          <option value="1">1 point</option>
          <option value="0.5">½ point</option>
          <option value="0">0 points</option>
        </select>
      </div>
      <div class="field">
        <label for="f-players">Players, one per line</label>
        <textarea id="f-players" name="players" placeholder="Anna Smith, 1850&#10;Ben Lee, 1720&#10;Chen Wu"></textarea>
        <div class="hint">Add a rating after a comma if you have one. Higher ratings are seeded first; otherwise the order you type is the seeding.</div>
        <div class="hint" id="players-hint"></div>
      </div>
      <div class="row">
        <button class="primary" type="submit">Create tournament</button>
        <a class="btn" href="#/">Cancel</a>
      </div>
    </form>`;

  const form = document.getElementById('new-form');
  const update = () => {
    const players = parsePlayerLines(form.elements.namedItem('players').value);
    const n = players.length;
    const format = form.elements.namedItem('format').value;
    const roundsInput = form.elements.namedItem('rounds');
    const hint = document.getElementById('rounds-hint');
    const phint = document.getElementById('players-hint');
    const names = players.map((p) => p.name.toLowerCase());
    const dupes = names.filter((x, i) => names.indexOf(x) !== i);
    phint.textContent = `${n} player${n === 1 ? '' : 's'}` + (dupes.length ? ` · duplicate name: ${[...new Set(dupes)].join(', ')}` : '');
    phint.className = 'hint' + (dupes.length ? ' warn' : '');
    if (format === FORMAT.SWISS) {
      roundsInput.disabled = false;
      const r = Number(roundsInput.value) || 0;
      const suggested = n > 1 ? Math.max(1, Math.ceil(Math.log2(n))) : 0;
      if (n > 1 && r > n - 1) {
        hint.textContent = `With ${n} players, more than ${n - 1} rounds means repeat games. Round robin may suit better.`;
        hint.className = 'hint warn';
      } else if (n > 1 && r >= n - 1) {
        hint.textContent = `That's as many rounds as a round robin; some repeat games may be unavoidable in Swiss. Round robin may suit better.`;
        hint.className = 'hint warn';
      } else {
        hint.textContent = n > 1 ? `Suggested for ${n} players: ${suggested}–${suggested + 1} rounds.` : '';
        hint.className = 'hint';
      }
    } else {
      roundsInput.disabled = true;
      const r = roundRobinRoundCount(n, format);
      roundsInput.value = r || '';
      hint.textContent = n > 1 ? `Set by the number of players (${r} rounds${n % 2 ? ', one bye per round' : ''}).` : 'Set by the number of players.';
      hint.className = 'hint';
    }
  };
  form.addEventListener('input', update);
  update();

  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const players = parsePlayerLines(form.elements.namedItem('players').value);
    if (players.length < 2) return alert('Add at least 2 players.');
    const t = createTournament({
      name: form.elements.namedItem('tname').value,
      format: form.elements.namedItem('format').value,
      rounds: Number(form.elements.namedItem('rounds').value) || 1,
      byePoints: Number(form.elements.namedItem('byePoints').value),
      players,
    });
    tournaments.push(t);
    persist();
    location.hash = `#/t/${t.id}/rounds`;
  });
}

// ---------- tournament ----------

function renderTournament(t, tab, arg) {
  crumb.textContent = `› ${t.name}`;
  document.title = t.name;
  const status = tournamentStatus(t);
  const tabs = [
    ['rounds', 'Rounds'],
    ['standings', 'Standings'],
    ['cards', 'Score cards'],
    ['players', 'Players'],
  ];
  let body = '';
  if (tab === 'standings') body = viewStandings(t);
  else if (tab === 'players') body = viewPlayers(t);
  else if (tab === 'cards') body = viewCards(t, arg);
  else body = viewRounds(t, arg === 'all' ? 'all' : arg ? Number(arg) : null);

  app.innerHTML = `
    <div class="row spread">
      <div class="grow">
        <h1>${esc(t.name)}</h1>
        <div class="muted small">${FORMAT_LABEL[t.format]} · ${t.players.filter((p) => !p.withdrawn).length} players · ${t.totalRounds} rounds · bye = ${pts(t.byePoints) || '0'}</div>
      </div>
      <details class="menu no-print">
        <summary class="btn" aria-label="More actions">⋯</summary>
        <div class="menu-panel">
          <button data-action="rename">Rename</button>
          <button data-action="export-one">Export this tournament</button>
          <button data-action="print">Print this page</button>
          <button data-action="delete" class="danger">Delete tournament</button>
        </div>
      </details>
    </div>
    <div class="card status-card ${status.code} row spread" style="margin-top:12px">
      <span class="grow">${esc(status.label)}</span>
      ${canPairNextRound(t).ok && t.rounds.length ? `<button class="primary no-print" data-action="pair">${isRoundRobin(t) ? 'Create schedule' : `Pair round ${t.rounds.length + 1}`}</button>` : ''}
    </div>
    <nav class="tabs">
      ${tabs.map(([k, label]) => `<a href="#/t/${t.id}/${k}" class="${k === tab || (tab === 'rounds' && k === 'rounds') ? 'active' : ''}">${label}</a>`).join('')}
    </nav>
    ${body}`;
  app.dataset.tid = t.id;
}

function viewRounds(t, selected) {
  const stats = computeStats(t);
  const can = canPairNextRound(t);
  const rr = isRoundRobin(t);
  const current = t.rounds.length;
  const fallback = rr ? currentRoundNumber(t) || current : current;
  const show = typeof selected === 'number' && selected >= 1 && selected <= current ? selected : fallback;
  const nextBtn = can.ok
    ? `<button class="primary" data-action="pair">${rr ? `Create all ${t.totalRounds} rounds` : `Pair round ${current + 1}`}</button>`
    : '';

  if (!current) {
    const intro = rr
      ? `${t.players.length} players are entered. Creating the schedule makes all ${t.totalRounds} rounds at once, and you can enter results in any order. Check the <a href="#/t/${t.id}/players">Players</a> tab first, because players can't be added once it starts.`
      : `${t.players.length} players are entered. Check the <a href="#/t/${t.id}/players">Players</a> tab, then pair round 1.`;
    return `
      <div class="card stack">
        <div>${intro}</div>
        <div class="row">${nextBtn || `<span class="muted">${esc(can.reason)}</span>`}</div>
      </div>`;
  }

  const round = t.rounds[show - 1];
  const isLast = show === current;
  const real = round.games.filter((g) => g.black != null);
  const done = real.filter(isGameDone).length;
  // Scores shown next to names are scores before this round.
  const before = computeStats({ ...t, rounds: t.rounds.slice(0, show - 1) });

  const chips = `<a class="chip btn ${selected === 'all' ? 'active' : ''}" href="#/t/${t.id}/rounds/all">All</a>` + t.rounds.map((r) => {
    const complete = isRoundComplete(r);
    const started = r.games.some((g) => g.black != null && g.result);
    const mark = complete ? ' ✓' : started ? ' •' : '';
    return `<a class="chip btn ${r.number === show && selected !== 'all' ? 'active' : ''} ${!complete && started ? 'pending' : ''}" href="#/t/${t.id}/rounds/${r.number}" aria-label="Round ${r.number}${complete ? ', all results in' : started ? ', some results in' : ''}">R${r.number}${mark}</a>`;
  }).join('');

  if (selected === 'all') {
    const list = t.rounds.map((r) => `
      <div class="card">
        <div class="row spread">
          <a href="#/t/${t.id}/rounds/${r.number}"><strong>Round ${r.number}</strong></a>
          <span class="muted small">${isRoundComplete(r) ? 'All results in' : `${r.games.filter((g) => g.black != null && isGameDone(g)).length} of ${r.games.filter((g) => g.black != null).length} played`}</span>
        </div>
        ${r.games.map((g) => g.black == null
          ? `<div class="sched-line"><span class="grow">${esc(playerName(t, g.white))}</span><span class="muted small">${g.result === RESULT.NONE ? 'No game' : 'Bye'}</span></div>`
          : `<div class="sched-line"><span class="grow"><span class="tag w" title="White">W</span> ${esc(playerName(t, g.white))} <span class="muted">vs</span> <span class="tag b" title="Black">B</span> ${esc(playerName(t, g.black))}</span><span class="result-text">${g.result ? esc(RESULT_LABEL[g.result]) : '<span class="muted small">to play</span>'}</span></div>`).join('')}
      </div>`).join('');
    return `
      <div class="chips no-print">${chips}</div>
      <div class="muted small" style="margin-bottom:8px">Every round at a glance. W plays White, B plays Black. Tap a round to enter its results.</div>
      ${list}`;
  }

  const games = round.games.map((g) => {
    if (g.black == null) {
      const label = g.result === RESULT.NONE ? 'No game' : `Bye (+${pts(t.byePoints) || '0'})`;
      return `
        <div class="game">
          <div class="board-no">–</div>
          <div class="players bye">
            <div class="pl"><span class="name">${esc(playerName(t, g.white))}</span> <span class="pts">(${pts(before.get(g.white)?.score) || '0'})</span></div>
            <div class="vs">${label}</div>
          </div>
        </div>`;
    }
    const r = g.result;
    const quick = [RESULT.WHITE, RESULT.DRAW, RESULT.BLACK].map((res) =>
      `<button data-action="result" data-round="${round.number}" data-game="${g.id}" data-result="${res}" class="${r === res ? 'sel' : ''}" aria-pressed="${r === res}">${RESULT_LABEL[res]}</button>`).join('');
    const more = `
      <select data-action="result-select" data-round="${round.number}" data-game="${g.id}" aria-label="More results for board ${g.board}">
        <option value="">More…</option>
        <option value="${RESULT.WHITE_FORFEIT}" ${r === RESULT.WHITE_FORFEIT ? 'selected' : ''}>1-0 forfeit</option>
        <option value="${RESULT.BLACK_FORFEIT}" ${r === RESULT.BLACK_FORFEIT ? 'selected' : ''}>0-1 forfeit</option>
        <option value="swap">Swap colors</option>
        <option value="clear">Clear result</option>
      </select>`;
    return `
      <div class="game">
        <div class="board-no">${g.board}</div>
        <div>
          <div class="players">
            <div class="pl"><span class="tag w">White</span><br><span class="name">${esc(playerName(t, g.white))}</span> <span class="pts">(${pts(before.get(g.white)?.score) || '0'})</span></div>
            <div class="vs result-text">${r ? esc(RESULT_LABEL[r]) : 'vs'}</div>
            <div class="pl black"><span class="tag b">Black</span><br><span class="pts">(${pts(before.get(g.black)?.score) || '0'})</span> <span class="name">${esc(playerName(t, g.black))}</span></div>
          </div>
          <div class="results no-print">${quick}${more}</div>
        </div>
      </div>`;
  }).join('');

  const complete = isRoundComplete(round);
  if (rr) {
    const finished = tournamentStatus(t).code === 'done';
    return `
    <div class="chips no-print">${chips}</div>
    <div class="card">
      <div class="row spread">
        <strong>Round ${round.number} of ${t.totalRounds}</strong>
        <span class="muted small">${complete ? 'All results in' : `${done} of ${real.length} results entered`}</span>
      </div>
      <div class="muted small" style="margin:4px 0 8px">Numbers in brackets are points from earlier rounds. If the players swap colors at the board, use More… › Swap colors.</div>
      ${games}
    </div>
    <div class="row no-print">
      ${show < current ? `<a class="btn" href="#/t/${t.id}/rounds/${show + 1}">Round ${show + 1} ›</a>` : ''}
      ${finished ? `<a class="btn primary" href="#/t/${t.id}/standings">See final standings</a>` : ''}
      <button class="danger" data-action="undo-round">Reset schedule</button>
    </div>`;
  }

  return `
    <div class="chips no-print">${chips}</div>
    <div class="card">
      <div class="row spread">
        <strong>Round ${round.number}</strong>
        <span class="muted small">${complete ? 'All results in' : `${done} of ${real.length} results entered`}</span>
      </div>
      <div class="muted small" style="margin:4px 0 8px">Numbers in brackets are points before this round. If the players swap colors at the board, use More… › Swap colors.</div>
      ${games}
    </div>
    <div class="row no-print">
      ${isLast ? nextBtn : ''}
      ${isLast && !can.ok && tournamentStatus(t).code !== 'done' ? `<span class="muted small">${esc(can.reason)}</span>` : ''}
      ${isLast && tournamentStatus(t).code === 'done' ? `<a class="btn primary" href="#/t/${t.id}/standings">See final standings</a>` : ''}
      ${isLast ? `<button class="danger" data-action="undo-round">Delete round ${round.number}</button>` : ''}
    </div>`;
}

function viewStandings(t) {
  const rows = standings(t);
  const order = tiebreakOrder(t.format);
  const labels = { buchholz: ['BH', 'Buchholz'], buchholzCut1: ['BH-1', 'Buchholz cut 1'], sonneborn: ['SB', 'Sonneborn-Berger'], wins: ['W', 'Wins'] };
  const tbCols = order.filter((k) => k !== 'wins');
  return `
    <div class="table-wrap card" style="padding:0">
      <table>
        <thead><tr>
          <th class="num">#</th><th>Player</th><th class="num">Pts</th>
          ${tbCols.map((k) => `<th class="num${k === 'buchholzCut1' ? ' hide-sm' : ''}" title="${labels[k][1]}">${labels[k][0]}</th>`).join('')}
          <th class="num">W-D-L</th><th class="num hide-sm">Games</th>
        </tr></thead>
        <tbody>
          ${rows.map((r) => `
            <tr class="clickable ${r.player.withdrawn ? 'withdrawn' : ''}" data-href="#/t/${t.id}/cards/${r.player.id}">
              <td class="num">${r.rank}</td>
              <td class="wrap">${esc(r.player.name)}${r.player.withdrawn ? ' <span class="muted small">(withdrawn)</span>' : ''}</td>
              <td class="num"><strong>${pts(r.score) || '0'}</strong></td>
              ${tbCols.map((k) => `<td class="num${k === 'buchholzCut1' ? ' hide-sm' : ''}">${tb(r[k])}</td>`).join('')}
              <td class="num">${r.wins}-${r.draws}-${r.losses}</td>
              <td class="num hide-sm">${r.wins + r.draws + r.losses}${r.byes ? ` +${r.byes} bye` : ''}</td>
            </tr>`).join('')}
        </tbody>
      </table>
    </div>
    <div class="muted small">Ties are broken by ${order.map((k) => labels[k][1]).join(', then ')}. Buchholz is the sum of your opponents' scores; Sonneborn-Berger adds the scores of opponents you beat and half of those you drew. Tap a player for their score card.</div>`;
}

function resultClass(points) {
  if (points == null) return '';
  return points === 1 ? 'res-w' : points === 0.5 ? 'res-d' : 'res-l';
}

function viewCards(t, playerId) {
  const stats = computeStats(t);
  const rows = standings(t);
  const rankOf = new Map(rows.map((r) => [r.player.id, r.rank]));
  const selected = t.players.find((p) => p.id === playerId) || rows[0]?.player;
  if (!selected) return `<div class="card empty">No players.</div>`;
  const s = stats.get(selected.id);
  const options = [...t.players].sort((a, b) => a.name.localeCompare(b.name))
    .map((p) => `<option value="${p.id}" ${p.id === selected.id ? 'selected' : ''}>${esc(p.name)}</option>`).join('');
  const lines = s.history.map((h) => {
    if (h.opponent == null) {
      return `<tr><td class="num">${h.round}</td><td>–</td><td class="muted">${h.result === RESULT.NONE ? 'No game' : 'Bye'}</td><td class="num">${h.result === RESULT.NONE ? '0' : pts(h.points) || '0'}</td><td class="num">${pts(h.total) || '0'}</td></tr>`;
    }
    const opp = t.players.find((p) => p.id === h.opponent);
    const shown = h.points == null ? `<span class="muted">${isRoundRobin(t) ? 'to play' : 'pending'}</span>` : `<span class="${resultClass(h.points)}">${h.points === 1 ? 'Win' : h.points === 0.5 ? 'Draw' : 'Loss'}</span>${[RESULT.WHITE_FORFEIT, RESULT.BLACK_FORFEIT].includes(h.result) ? ' <span class="muted small">(forfeit)</span>' : ''}${h.result === RESULT.DRAW_FORFEIT ? ' <span class="muted small">(not played)</span>' : ''}`;
    return `
      <tr>
        <td class="num">${h.round}</td>
        <td>${h.color === 'W' ? '<span class="tag w">White</span>' : '<span class="tag b">Black</span>'}</td>
        <td class="wrap"><a href="#/t/${t.id}/cards/${h.opponent}">${esc(opp?.name)}</a> <span class="muted small">(#${rankOf.get(h.opponent)}, ${pts(stats.get(h.opponent).score) || '0'})</span></td>
        <td class="num wrap">${shown}</td>
        <td class="num">${pts(h.total) || '0'}</td>
      </tr>`;
  }).join('');
  return `
    <div class="field no-print">
      <label for="card-player">Player</label>
      <select id="card-player" data-action="card-select">${options}</select>
    </div>
    <div class="card">
      <div class="row spread">
        <div class="grow"><strong>${esc(selected.name)}</strong>${selected.rating ? ` <span class="muted">(${selected.rating})</span>` : ''}${selected.withdrawn ? ' <span class="badge">Withdrawn</span>' : ''}</div>
        <span class="badge">#${rankOf.get(selected.id)} · ${pts(s.score) || '0'} ${s.score === 1 ? 'pt' : 'pts'}</span>
      </div>
      <div class="muted small" style="margin-top:6px">
        ${s.wins} won · ${s.draws} drawn · ${s.losses} lost${s.byes ? ` · ${s.byes} bye` : ''} · ${s.whites} as White, ${s.blacks} as Black · Buchholz ${tb(s.buchholz)} · SB ${tb(s.sonneborn)}
      </div>
    </div>
    <div class="table-wrap card" style="padding:0">
      <table>
        <thead><tr><th class="num">Rd</th><th>Col.</th><th>Opponent</th><th class="num">Result</th><th class="num">Total</th></tr></thead>
        <tbody>${lines || `<tr><td colspan="5" class="empty">No games yet.</td></tr>`}</tbody>
      </table>
    </div>`;
}

function viewPlayers(t) {
  const started = t.rounds.length > 0;
  const canAdd = !started || t.format === FORMAT.SWISS;
  const stats = computeStats(t);
  const list = [...t.players].sort((a, b) => (a.entry ?? 0) - (b.entry ?? 0));
  return `
    <div class="card" style="padding:0">
      <div class="table-wrap">
        <table>
          <thead><tr><th>Player</th><th class="num hide-sm">Rating</th><th class="num">Pts</th><th class="no-print"></th></tr></thead>
          <tbody>
            ${list.map((p) => `
              <tr class="${p.withdrawn ? 'withdrawn' : ''}">
                <td class="wrap">${esc(p.name)}${p.withdrawn ? ' <span class="muted small">(withdrawn)</span>' : ''}${p.rating ? `<div class="muted small show-sm">${p.rating}</div>` : ''}</td>
                <td class="num hide-sm">${p.rating ?? '–'}</td>
                <td class="num">${pts(stats.get(p.id).score) || '0'}</td>
                <td class="num no-print actions">
                  <button data-action="edit-player" data-pid="${p.id}" title="Edit">Edit</button>
                  ${started
                    ? `<button data-action="toggle-withdraw" data-pid="${p.id}">${p.withdrawn ? 'Reinstate' : 'Withdraw'}</button>`
                    : `<button class="danger" data-action="remove-player" data-pid="${p.id}">Remove</button>`}
                </td>
              </tr>`).join('')}
          </tbody>
        </table>
      </div>
    </div>
    ${canAdd ? `
      <form id="add-player" class="card row no-print" autocomplete="off">
        <input class="grow" name="pname" placeholder="New player name" required style="flex:2;min-width:140px" />
        <input name="rating" type="number" placeholder="Rating" inputmode="numeric" style="width:110px;flex:0 0 110px" />
        <button class="primary" type="submit">Add</button>
      </form>
      ${started ? '<div class="muted small">Late entries start on 0 points and are paired from the next round.</div>' : ''}`
    : '<div class="muted small">A round robin is fixed once it starts. Withdrawn players forfeit their remaining games.</div>'}
    ${started ? '<div class="muted small">Withdrawn players are left out of future pairings. Their past games still count.</div>' : ''}`;
}

// ---------- actions ----------

function currentTournament() {
  return byId(app.dataset.tid);
}

function commit(t, msg) {
  t.updatedAt = new Date().toISOString();
  persist();
  route();
  if (msg) toast(msg);
}

document.addEventListener('click', (e) => {
  const row = e.target.closest('tr[data-href]');
  if (row && !e.target.closest('a,button')) {
    location.hash = row.dataset.href;
    return;
  }
  const el = e.target.closest('[data-action]');
  if (!el || el.tagName === 'SELECT') return;
  const action = el.dataset.action;
  const t = currentTournament();

  switch (action) {
    case 'export-all':
      downloadJson(`chess-tournaments-${new Date().toISOString().slice(0, 10)}.json`, { version: 1, exportedAt: new Date().toISOString(), tournaments });
      toast('Backup downloaded');
      break;
    case 'import':
      document.getElementById('import-file').click();
      break;
    case 'pair': {
      try {
        const round = pairNextRound(t);
        commit(t, isRoundRobin(t) ? `All ${t.rounds.length} rounds created` : `Round ${round.number} paired`);
        location.hash = `#/t/${t.id}/rounds/${round.number}`;
      } catch (err) {
        alert(err.message);
      }
      break;
    }
    case 'result': {
      const round = Number(el.dataset.round);
      const game = t.rounds[round - 1].games.find((g) => g.id === el.dataset.game);
      const next = game.result === el.dataset.result ? null : el.dataset.result; // tap again to clear
      setResult(t, round, el.dataset.game, next);
      const r = t.rounds[round - 1];
      commit(t, isRoundComplete(r) ? `Round ${round} complete` : '');
      break;
    }
    case 'undo-round': {
      if (isRoundRobin(t)) {
        const entered = t.rounds.flatMap((r) => r.games).filter((g) => g.black != null && g.result).length;
        if (confirm(`Reset the schedule? All ${t.rounds.length} rounds${entered ? ` and ${entered} entered result(s)` : ''} will be removed, and you can add or remove players again.`)) {
          removeLastRound(t);
          commit(t, 'Schedule reset');
          location.hash = `#/t/${t.id}/rounds`;
        }
        break;
      }
      const last = t.rounds[t.rounds.length - 1];
      const entered = last.games.filter((g) => g.black != null && g.result).length;
      const msg = entered
        ? `Delete round ${last.number}? Its ${entered} entered result(s) will be lost.`
        : `Delete round ${last.number} pairings?`;
      if (confirm(msg)) {
        removeLastRound(t);
        commit(t, `Round ${last.number} deleted`);
        location.hash = `#/t/${t.id}/rounds`;
      }
      break;
    }
    case 'rename': {
      const name = prompt('Tournament name', t.name);
      if (name && name.trim()) {
        t.name = name.trim();
        commit(t, 'Renamed');
      }
      break;
    }
    case 'export-one':
      downloadJson(`${fileSafe(t.name)}.json`, { version: 1, exportedAt: new Date().toISOString(), tournaments: [t] });
      toast('Tournament downloaded');
      break;
    case 'print':
      el.closest('details')?.removeAttribute('open');
      window.print();
      break;
    case 'delete':
      if (confirm(`Delete "${t.name}" from this browser? This can't be undone unless you have an export.`)) {
        tournaments = tournaments.filter((x) => x.id !== t.id);
        persist();
        location.hash = '#/';
        toast('Tournament deleted');
      }
      break;
    case 'edit-player': {
      const p = t.players.find((x) => x.id === el.dataset.pid);
      const name = prompt('Player name', p.name);
      if (name == null) break;
      if (!name.trim()) break;
      p.name = name.trim();
      if (!t.rounds.length) {
        const r = prompt('Rating (leave empty for none)', p.rating ?? '');
        if (r !== null) p.rating = r.trim() === '' || Number.isNaN(Number(r)) ? null : Number(r);
      }
      commit(t, 'Player updated');
      break;
    }
    case 'remove-player':
      if (confirm(`Remove ${playerName(t, el.dataset.pid)}?`)) {
        removePlayer(t, el.dataset.pid);
        commit(t, 'Player removed');
      }
      break;
    case 'toggle-withdraw': {
      const p = t.players.find((x) => x.id === el.dataset.pid);
      setWithdrawn(t, p.id, !p.withdrawn);
      commit(t, p.withdrawn ? `${p.name} withdrawn` : `${p.name} reinstated`);
      break;
    }
    default:
  }
});

document.addEventListener('change', (e) => {
  const el = e.target;
  if (el.id === 'import-file') return handleImport(el);
  const action = el.dataset?.action;
  const t = currentTournament();
  if (action === 'result-select' && el.value === 'swap') {
    const round = Number(el.dataset.round);
    swapColors(t, round, el.dataset.game);
    commit(t, 'Colors swapped');
  } else if (action === 'result-select' && el.value) {
    const round = Number(el.dataset.round);
    setResult(t, round, el.dataset.game, el.value === 'clear' ? null : el.value);
    commit(t, isRoundComplete(t.rounds[round - 1]) ? `Round ${round} complete` : '');
  } else if (action === 'card-select') {
    location.hash = `#/t/${t.id}/cards/${el.value}`;
  }
});

document.addEventListener('submit', (e) => {
  if (e.target.id !== 'add-player') return;
  e.preventDefault();
  const t = currentTournament();
  const f = e.target;
  try {
    const rating = f.elements.namedItem('rating').value ? Number(f.elements.namedItem('rating').value) : null;
    const p = addPlayer(t, f.elements.namedItem('pname').value, rating);
    commit(t, `${p.name} added`);
  } catch (err) {
    alert(err.message);
  }
});

async function handleImport(input) {
  const file = input.files?.[0];
  input.value = '';
  if (!file) return;
  try {
    const incoming = parseImport(await file.text());
    let added = 0;
    let replaced = 0;
    for (const t of incoming) {
      const idx = tournaments.findIndex((x) => x.id === t.id);
      if (idx === -1) {
        tournaments.push(t);
        added++;
      } else if (confirm(`"${t.name}" already exists here. Replace it with the copy from the file?`)) {
        tournaments[idx] = t;
        replaced++;
      }
    }
    persist();
    route();
    toast(`Imported ${added} new${replaced ? `, replaced ${replaced}` : ''}`);
  } catch (err) {
    alert(`Could not import: ${err.message}`);
  }
}

// Keep tabs in sync if the same app is open in two tabs.
window.addEventListener('storage', () => {
  tournaments = loadAll();
  route();
});

route();
