// Pure tournament logic: no DOM, no storage. Tested in tests/logic.test.js.

export const RESULT = {
  WHITE: '1-0',
  DRAW: '1/2-1/2',
  BLACK: '0-1',
  WHITE_FORFEIT: '+/-', // white wins by forfeit
  BLACK_FORFEIT: '-/+', // black wins by forfeit
  DRAW_FORFEIT: '0-0', // both withdrawn: no points for either
  BYE: 'bye',
  NONE: 'none', // no game (withdrawn player's round-robin bye)
};

export const RESULT_LABEL = {
  '1-0': '1-0',
  '1/2-1/2': '½-½',
  '0-1': '0-1',
  '+/-': '1-0 (forfeit)',
  '-/+': '0-1 (forfeit)',
  '0-0': '0-0 (not played)',
  bye: 'Bye',
  none: 'No game',
};

// Points [white, black] for each result.
const POINTS = {
  '1-0': [1, 0],
  '1/2-1/2': [0.5, 0.5],
  '0-1': [0, 1],
  '+/-': [1, 0],
  '-/+': [0, 1],
  '0-0': [0, 0],
};

export const FORMAT = {
  SWISS: 'swiss',
  ROUND_ROBIN: 'rr',
  DOUBLE_ROUND_ROBIN: 'rr2',
};

export const FORMAT_LABEL = {
  swiss: 'Swiss',
  rr: 'Round robin',
  rr2: 'Double round robin',
};

export function uid() {
  return Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);
}

// "Magnus Carlsen, 2830" -> { name, rating }. Blank lines ignored.
export function parsePlayerLines(text) {
  return String(text || '')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => {
      const m = line.match(/^(.*?)[,\t]\s*(\d{1,4})\s*$/);
      if (m && m[1].trim()) return { name: m[1].trim(), rating: Number(m[2]) };
      return { name: line, rating: null };
    });
}

export function makePlayer(name, rating = null, seedIndex = 0) {
  return { id: uid(), name: String(name).trim(), rating: rating ?? null, entry: seedIndex, withdrawn: false };
}

export function roundRobinRoundCount(playerCount, format) {
  const n = playerCount % 2 === 0 ? playerCount : playerCount + 1;
  const single = Math.max(n - 1, 0);
  return format === FORMAT.DOUBLE_ROUND_ROBIN ? single * 2 : single;
}

export function createTournament({ name, format = FORMAT.SWISS, rounds = 5, byePoints = 1, players = [] }) {
  const list = players.map((p, i) => makePlayer(p.name, p.rating, i));
  const t = {
    id: uid(),
    name: String(name || 'Tournament').trim() || 'Tournament',
    format,
    totalRounds: Number(rounds) || 1,
    byePoints: Number(byePoints),
    players: list,
    rounds: [],
    schedule: null,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };
  if (format !== FORMAT.SWISS) t.totalRounds = roundRobinRoundCount(list.length, format);
  return t;
}

// Seeding order: rating (high first, unrated last), then entry order.
export function seedCompare(a, b) {
  const ra = a.rating ?? -1;
  const rb = b.rating ?? -1;
  if (ra !== rb) return rb - ra;
  return (a.entry ?? 0) - (b.entry ?? 0);
}

export function seededPlayers(t) {
  return [...t.players].sort(seedCompare);
}

export function gamePoints(game, byePoints = 1) {
  if (game.black == null) return { white: game.result === RESULT.BYE || game.result == null ? byePoints : 0, black: null };
  const p = POINTS[game.result];
  if (!p) return null;
  return { white: p[0], black: p[1] };
}

export function isGameDone(game) {
  return game.black == null || Boolean(POINTS[game.result]);
}

export function isRoundComplete(round) {
  return round.games.every(isGameDone);
}

// Per-player stats across all rounds (only results that are entered count for points).
export function computeStats(t) {
  const stats = new Map();
  for (const p of t.players) {
    stats.set(p.id, {
      id: p.id,
      score: 0,
      wins: 0,
      draws: 0,
      losses: 0,
      byes: 0,
      whites: 0,
      blacks: 0,
      colors: [], // 'W' | 'B' per played game, in order
      opponents: [], // ids of opponents paired against (incl. forfeits)
      history: [], // one entry per round
      buchholz: 0,
      buchholzCut1: 0,
      sonneborn: 0,
    });
  }
  for (const round of t.rounds) {
    for (const g of round.games) {
      const w = stats.get(g.white);
      const b = g.black != null ? stats.get(g.black) : null;
      if (!w) continue;
      if (g.black == null) {
        const pts = gamePoints(g, t.byePoints).white;
        w.byes += 1;
        w.score += pts;
        w.history.push({ round: round.number, opponent: null, color: null, result: RESULT.BYE, points: pts });
        continue;
      }
      w.opponents.push(g.black);
      b.opponents.push(g.white);
      const pts = gamePoints(g, t.byePoints);
      if (pts) {
        w.colors.push('W');
        b.colors.push('B');
        w.whites += 1;
        b.blacks += 1;
      }
      w.history.push({ round: round.number, opponent: g.black, color: 'W', result: g.result ?? null, points: pts ? pts.white : null });
      b.history.push({ round: round.number, opponent: g.white, color: 'B', result: g.result ?? null, points: pts ? pts.black : null });
      if (pts) {
        w.score += pts.white;
        b.score += pts.black;
        if (g.result !== RESULT.DRAW_FORFEIT) for (const [s, mine] of [[w, pts.white], [b, pts.black]]) {
          if (mine === 1) s.wins += 1;
          else if (mine === 0.5) s.draws += 1;
          else s.losses += 1;
        }
      }
    }
  }
  // Tiebreaks use opponents' final scores from games that have a result.
  for (const s of stats.values()) {
    const oppScores = [];
    let sb = 0;
    for (const h of s.history) {
      if (h.opponent == null || h.points == null) continue;
      const os = stats.get(h.opponent)?.score ?? 0;
      oppScores.push(os);
      if (h.points === 1) sb += os;
      else if (h.points === 0.5) sb += os / 2;
    }
    s.buchholz = sum(oppScores);
    s.buchholzCut1 = oppScores.length > 1 ? s.buchholz - Math.min(...oppScores) : s.buchholz;
    s.sonneborn = sb;
  }
  // running totals in history
  for (const s of stats.values()) {
    let run = 0;
    for (const h of s.history) {
      run += h.points ?? 0;
      h.total = run;
    }
  }
  return stats;
}

function sum(arr) {
  return arr.reduce((a, b) => a + b, 0);
}

export function tiebreakOrder(format) {
  return format === FORMAT.SWISS
    ? ['buchholz', 'buchholzCut1', 'sonneborn', 'wins']
    : ['sonneborn', 'wins'];
}

// Standings sorted by points, then tiebreaks, then seed. Returns rows with rank (shared on full ties).
export function standings(t) {
  const stats = computeStats(t);
  const seeds = new Map(seededPlayers(t).map((p, i) => [p.id, i]));
  const order = tiebreakOrder(t.format);
  const rows = t.players.map((p) => ({ player: p, ...stats.get(p.id), seed: seeds.get(p.id) + 1 }));
  const cmp = (a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    for (const k of order) if (b[k] !== a[k]) return b[k] - a[k];
    return 0;
  };
  rows.sort((a, b) => cmp(a, b) || a.seed - b.seed);
  rows.forEach((r, i) => {
    r.rank = i > 0 && cmp(rows[i - 1], r) === 0 ? rows[i - 1].rank : i + 1;
  });
  return rows;
}

// ---------- Status ----------

export function isRoundRobin(t) {
  return t.format !== FORMAT.SWISS;
}

// First round that still has games without a result (round robin), or null.
export function currentRoundNumber(t) {
  const r = t.rounds.find((x) => !isRoundComplete(x));
  return r ? r.number : null;
}

export function tournamentStatus(t) {
  const last = t.rounds[t.rounds.length - 1];
  if (!last) return { code: 'setup', label: 'Not started' };
  if (isRoundRobin(t)) {
    const games = t.rounds.flatMap((r) => r.games.filter((g) => g.black != null));
    const done = games.filter(isGameDone).length;
    if (done === games.length) return { code: 'done', label: 'Finished' };
    const cur = currentRoundNumber(t);
    return { code: 'round', label: `${done} of ${games.length} games played · round ${cur} of ${t.totalRounds} is next` };
  }
  const real = last.games.filter((g) => g.black != null);
  const done = real.filter(isGameDone).length;
  if (!isRoundComplete(last)) {
    return { code: 'round', label: `Round ${last.number} of ${t.totalRounds} in progress (${done} of ${real.length} results in)` };
  }
  if (last.number >= t.totalRounds) return { code: 'done', label: 'Finished' };
  return { code: 'ready', label: `Round ${last.number} of ${t.totalRounds} done, ready to pair round ${last.number + 1}` };
}

export function canPairNextRound(t) {
  if (isRoundRobin(t)) {
    if (t.rounds.length) return { ok: false, reason: 'All rounds are already scheduled.' };
    if (t.players.filter((p) => !p.withdrawn).length < 2) return { ok: false, reason: 'You need at least 2 active players.' };
    return { ok: true };
  }
  const last = t.rounds[t.rounds.length - 1];
  if (last && !isRoundComplete(last)) return { ok: false, reason: 'Enter all results for the current round first.' };
  if (t.rounds.length >= t.totalRounds) return { ok: false, reason: 'All rounds have been played.' };
  const active = t.players.filter((p) => !p.withdrawn);
  if (active.length < 2) return { ok: false, reason: 'You need at least 2 active players.' };
  return { ok: true };
}

// ---------- Pairing ----------

export function pairNextRound(t) {
  const check = canPairNextRound(t);
  if (!check.ok) throw new Error(check.reason);
  if (isRoundRobin(t)) {
    scheduleRoundRobin(t);
    return t.rounds[0];
  }
  const number = t.rounds.length + 1;
  const games = pairSwiss(t);
  const round = { number, games: games.map((g, i) => ({ id: uid(), board: i + 1, ...g })), createdAt: new Date().toISOString() };
  t.rounds.push(round);
  t.updatedAt = new Date().toISOString();
  return round;
}

function colorPref(s) {
  // Positive: wants white. Magnitude: strength of preference.
  const diff = s.whites - s.blacks;
  const last = s.colors[s.colors.length - 1];
  const last2 = s.colors.slice(-2);
  if (last2.length === 2 && last2[0] === last2[1]) return last2[0] === 'W' ? -3 : 3; // two in a row: must switch
  if (diff <= -2) return 3;
  if (diff >= 2) return -3;
  if (diff < 0) return 2;
  if (diff > 0) return -2;
  if (last) return last === 'W' ? -1 : 1;
  return 0;
}

function absoluteColorConflict(sa, sb) {
  const a = colorPref(sa);
  const b = colorPref(sb);
  return (a === 3 && b === 3) || (a === -3 && b === -3);
}

// Decide colors for a pair; higher-ranked player is `a`. Returns [white, black].
function assignColors(a, b, sa, sb, boardIndex, firstRound) {
  if (firstRound) return boardIndex % 2 === 0 ? [a, b] : [b, a];
  const pa = colorPref(sa);
  const pb = colorPref(sb);
  if (pa > pb) return [a, b];
  if (pb > pa) return [b, a];
  // Same preference: higher-ranked player gets their preferred/alternating color.
  if (pa > 0) return [a, b];
  if (pa < 0) return [b, a];
  return [a, b];
}

/**
 * Swiss pairing (simplified Dutch system):
 *  - players ranked by score, then seed
 *  - within a score group, top half meets bottom half; odd players float down
 *  - no rematches, and no pair where both players must have the same color
 *  - bye goes to the lowest-ranked player without a bye who leaves a valid pairing
 *  - if no valid pairing exists, color rules are relaxed, then rematches are allowed
 */
export function pairSwiss(t) {
  const stats = computeStats(t);
  const seedIdx = new Map(seededPlayers(t).map((p, i) => [p.id, i]));
  const active = t.players.filter((p) => !p.withdrawn);
  const ranked = [...active].sort((a, b) => {
    const sa = stats.get(a.id).score;
    const sb = stats.get(b.id).score;
    if (sb !== sa) return sb - sa;
    return seedIdx.get(a.id) - seedIdx.get(b.id);
  });
  const firstRound = t.rounds.length === 0;

  // Position of each player within its score group, for top-half/bottom-half preference.
  const groupInfo = new Map();
  let i = 0;
  while (i < ranked.length) {
    const score = stats.get(ranked[i].id).score;
    let j = i;
    while (j < ranked.length && stats.get(ranked[j].id).score === score) j++;
    const size = j - i;
    for (let k = i; k < j; k++) groupInfo.set(ranked[k].id, { pos: k - i, size, score });
    i = j;
  }
  const rankIdx = new Map(ranked.map((p, idx) => [p.id, idx]));

  const played = (a, b) => stats.get(a).opponents.includes(b);

  const partnerCost = (p, q) => {
    const gp = groupInfo.get(p);
    const gq = groupInfo.get(q);
    const scoreDiff = Math.abs(gp.score - gq.score);
    if (scoreDiff === 0) {
      const ideal = gp.pos + Math.floor(gp.size / 2);
      return Math.abs(gq.pos - ideal);
    }
    return 1000 * scoreDiff + rankIdx.get(q);
  };

  const tryPair = (list, level) => {
    let steps = 0;
    const LIMIT = 200000;
    const rec = (remaining) => {
      if (remaining.length === 0) return [];
      if (++steps > LIMIT) return null;
      const [p, ...rest] = remaining;
      // At level 2 rematches are allowed but still tried last.
      const key = (q) => (level === 2 && played(p, q) ? 1e6 : 0) + partnerCost(p, q);
      const candidates = [...rest].sort((x, y) => key(x) - key(y));
      for (const q of candidates) {
        if (level < 2 && played(p, q)) continue;
        if (level < 1 && !firstRound && absoluteColorConflict(stats.get(p), stats.get(q))) continue;
        const sub = rec(rest.filter((x) => x !== q));
        if (sub) return [[p, q], ...sub];
        if (steps > LIMIT) return null;
      }
      return null;
    };
    return rec(list);
  };

  const ids = ranked.map((p) => p.id);
  let pairs = null;
  let byeId = null;
  for (let level = 0; level <= 2 && !pairs; level++) {
    if (ids.length % 2 === 0) {
      pairs = tryPair(ids, level);
    } else {
      // Bye candidates: lowest ranked first, those without a bye before those with one.
      const candidates = [...ids].reverse().sort((a, b) => stats.get(a).byes - stats.get(b).byes);
      for (const c of candidates) {
        const res = tryPair(ids.filter((x) => x !== c), level);
        if (res) {
          pairs = res;
          byeId = c;
          break;
        }
      }
    }
  }
  if (!pairs) throw new Error('Could not find a pairing.');

  // Order boards: highest score / rank first.
  pairs.sort((x, y) => Math.min(rankIdx.get(x[0]), rankIdx.get(x[1])) - Math.min(rankIdx.get(y[0]), rankIdx.get(y[1])));
  const games = pairs.map(([p, q], board) => {
    const [a, b] = rankIdx.get(p) < rankIdx.get(q) ? [p, q] : [q, p];
    const [white, black] = assignColors(a, b, stats.get(a), stats.get(b), board, firstRound);
    return { white, black, result: null };
  });
  if (byeId) games.push({ white: byeId, black: null, result: RESULT.BYE });
  return games;
}

// Full round-robin schedule (circle method). Returns array of rounds, each an array of [white, black|null].
export function roundRobinSchedule(playerIds, double = false) {
  const arr = [...playerIds];
  if (arr.length % 2 === 1) arr.push(null);
  const n = arr.length;
  const m = n - 1; // players on the circle; arr[m] stays fixed
  const fixed = arr[m];
  const rounds = [];
  for (let r = 0; r < m; r++) {
    const pairs = [];
    pairs.push(r % 2 === 0 ? [arr[r], fixed] : [fixed, arr[r]]);
    for (let k = 1; k < n / 2; k++) {
      const a = arr[(r + k) % m];
      const b = arr[(((r - k) % m) + m) % m];
      // Odd k: the "ahead" player has white. Keeps colors balanced, never 3 in a row.
      pairs.push(k % 2 === 1 ? [a, b] : [b, a]);
    }
    rounds.push(pairs);
  }
  if (double) {
    const second = rounds.map((pairs) => pairs.map(([w, b]) => [b, w]));
    rounds.push(...second);
  }
  // Normalise: bye pairs put the real player as "white", bye last on the board list.
  return rounds.map((pairs) => {
    const games = pairs.filter(([w, b]) => w != null && b != null);
    const bye = pairs.find(([w, b]) => w == null || b == null);
    if (bye) games.push([bye[0] ?? bye[1], null]);
    return games;
  });
}

// Round robin: create every round up front from the Berger-style schedule.
// Also fills in rounds missing from tournaments saved by older versions.
export function scheduleRoundRobin(t) {
  if (!isRoundRobin(t)) return false;
  if (!t.schedule) {
    const ids = seededPlayers(t).map((p) => p.id);
    t.schedule = roundRobinSchedule(ids, t.format === FORMAT.DOUBLE_ROUND_ROBIN);
  }
  t.totalRounds = t.schedule.length;
  let added = false;
  const withdrawn = new Set(t.players.filter((p) => p.withdrawn).map((p) => p.id));
  for (let i = t.rounds.length; i < t.schedule.length; i++) {
    const games = t.schedule[i].map(([white, black], b) => ({ id: uid(), board: b + 1, white, black, result: black == null ? RESULT.BYE : null }));
    const round = { number: i + 1, games, createdAt: new Date().toISOString() };
    t.rounds.push(round);
    added = true;
  }
  for (const id of withdrawn) applyWithdrawalForfeits(t, id);
  if (added) t.updatedAt = new Date().toISOString();
  return added;
}

// A withdrawn round-robin player forfeits every game that has no result yet.
// Those games are marked `auto` so reinstating the player can undo them.
function applyWithdrawalForfeits(t, playerId) {
  const withdrawn = new Set(t.players.filter((p) => p.withdrawn).map((p) => p.id));
  for (const r of t.rounds) {
    for (const g of r.games) {
      if (g.white !== playerId && g.black !== playerId) continue;
      if (g.black == null) {
        if (g.result === RESULT.BYE) { g.result = RESULT.NONE; g.auto = true; }
        continue;
      }
      if (g.result != null && !g.auto) continue; // a real result stands
      const other = g.white === playerId ? g.black : g.white;
      if (withdrawn.has(other)) g.result = RESULT.DRAW_FORFEIT;
      else g.result = g.white === playerId ? RESULT.BLACK_FORFEIT : RESULT.WHITE_FORFEIT;
      g.auto = true;
    }
  }
}

function undoWithdrawalForfeits(t, playerId) {
  const withdrawn = new Set(t.players.filter((p) => p.withdrawn).map((p) => p.id));
  for (const r of t.rounds) {
    for (const g of r.games) {
      if (!g.auto || (g.white !== playerId && g.black !== playerId)) continue;
      if (g.black == null) { g.result = RESULT.BYE; delete g.auto; continue; }
      const other = g.white === playerId ? g.black : g.white;
      if (withdrawn.has(other)) {
        // The opponent is still withdrawn: this player now wins by forfeit.
        g.result = g.white === playerId ? RESULT.WHITE_FORFEIT : RESULT.BLACK_FORFEIT;
      } else {
        g.result = null;
        delete g.auto;
      }
    }
  }
}

// ---------- Editing ----------

export function setResult(t, roundNumber, gameId, result) {
  const round = t.rounds.find((r) => r.number === roundNumber);
  if (!round) throw new Error('No such round');
  const game = round.games.find((g) => g.id === gameId);
  if (!game || game.black == null) throw new Error('No such game');
  if (result != null && !POINTS[result]) throw new Error('Unknown result');
  game.result = result;
  delete game.auto;
  t.updatedAt = new Date().toISOString();
}

// The players swapped colors at the board: record who really had White.
const FLIP = { '1-0': '0-1', '0-1': '1-0', '+/-': '-/+', '-/+': '+/-' };
export function swapColors(t, roundNumber, gameId) {
  const round = t.rounds.find((r) => r.number === roundNumber);
  const game = round?.games.find((g) => g.id === gameId);
  if (!game || game.black == null) throw new Error('No such game');
  [game.white, game.black] = [game.black, game.white];
  if (game.result && FLIP[game.result]) game.result = FLIP[game.result];
  t.updatedAt = new Date().toISOString();
}

export function removeLastRound(t) {
  if (isRoundRobin(t)) {
    // Round robin rounds come as one schedule: remove them all.
    t.rounds = [];
    t.schedule = null;
  } else {
    t.rounds.pop();
  }
  t.updatedAt = new Date().toISOString();
}

export function addPlayer(t, name, rating = null) {
  if (t.format !== FORMAT.SWISS && t.rounds.length > 0) throw new Error('Players can only join a round robin before it starts.');
  const entry = t.players.reduce((m, p) => Math.max(m, p.entry ?? 0), -1) + 1;
  const p = makePlayer(name, rating, entry);
  t.players.push(p);
  if (t.format !== FORMAT.SWISS) t.totalRounds = roundRobinRoundCount(t.players.length, t.format);
  t.updatedAt = new Date().toISOString();
  return p;
}

export function removePlayer(t, playerId) {
  if (t.rounds.length > 0) throw new Error('Players cannot be removed after round 1 is paired. Withdraw them instead.');
  t.players = t.players.filter((p) => p.id !== playerId);
  if (t.format !== FORMAT.SWISS) t.totalRounds = roundRobinRoundCount(t.players.length, t.format);
  t.updatedAt = new Date().toISOString();
}

export function setWithdrawn(t, playerId, withdrawn) {
  const p = t.players.find((x) => x.id === playerId);
  if (!p) return;
  p.withdrawn = Boolean(withdrawn);
  if (isRoundRobin(t) && t.rounds.length) {
    if (p.withdrawn) applyWithdrawalForfeits(t, playerId);
    else undoWithdrawalForfeits(t, playerId);
  }
  t.updatedAt = new Date().toISOString();
}

// ---------- Import / export ----------

export function validateTournament(t) {
  if (!t || typeof t !== 'object') return false;
  if (typeof t.id !== 'string' || typeof t.name !== 'string') return false;
  if (!Array.isArray(t.players) || !Array.isArray(t.rounds)) return false;
  const ids = new Set(t.players.map((p) => p.id));
  for (const r of t.rounds) {
    if (!Array.isArray(r.games)) return false;
    for (const g of r.games) {
      if (!ids.has(g.white)) return false;
      if (g.black != null && !ids.has(g.black)) return false;
    }
  }
  return true;
}

export function parseImport(text) {
  const data = JSON.parse(text);
  const list = Array.isArray(data) ? data : Array.isArray(data?.tournaments) ? data.tournaments : [data];
  const valid = list.filter(validateTournament);
  if (!valid.length) throw new Error('No tournaments found in that file.');
  return valid;
}
