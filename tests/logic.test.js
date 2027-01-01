import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createTournament, pairNextRound, setResult, standings, computeStats, tournamentStatus,
  canPairNextRound, roundRobinSchedule, parsePlayerLines, setWithdrawn, addPlayer,
  removeLastRound, parseImport, scheduleRoundRobin, swapColors, RESULT, FORMAT,
} from '../js/logic.js';

// Small deterministic PRNG so failures are reproducible.
function rng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
}

function makePlayers(n) {
  return Array.from({ length: n }, (_, i) => ({ name: `P${i + 1}`, rating: 2000 - i * 10 }));
}

function playRandom(t, rand) {
  const round = t.rounds[t.rounds.length - 1];
  for (const g of round.games) {
    if (g.black == null || g.result) continue;
    const x = rand();
    setResult(t, round.number, g.id, x < 0.4 ? RESULT.WHITE : x < 0.7 ? RESULT.DRAW : RESULT.BLACK);
  }
}

function checkRound(t, round) {
  const active = t.players.filter((p) => !p.withdrawn).map((p) => p.id);
  const seen = new Set();
  for (const g of round.games) {
    for (const id of [g.white, g.black]) {
      if (id == null) continue;
      assert.ok(!seen.has(id), `player ${id} paired twice in round ${round.number}`);
      seen.add(id);
    }
  }
  assert.equal(seen.size, active.length, 'every active player is paired exactly once');
  assert.ok(round.games.filter((g) => g.black == null).length <= 1, 'at most one bye');
}

test('parsePlayerLines reads names and optional ratings', () => {
  assert.deepEqual(parsePlayerLines('Alice, 1800\n\n  Bob  \nCarol\t1650\nDan, Jr.'), [
    { name: 'Alice', rating: 1800 },
    { name: 'Bob', rating: null },
    { name: 'Carol', rating: 1650 },
    { name: 'Dan, Jr.', rating: null },
  ]);
});

test('round 1 Swiss: top half plays bottom half, colors alternate by board', () => {
  const t = createTournament({ name: 'x', rounds: 3, players: makePlayers(8) });
  const r = pairNextRound(t);
  const name = (id) => t.players.find((p) => p.id === id).name;
  assert.deepEqual(r.games.map((g) => [name(g.white), name(g.black)]), [
    ['P1', 'P5'], ['P6', 'P2'], ['P3', 'P7'], ['P8', 'P4'],
  ]);
});

test('Swiss: no rematches, fair byes, balanced colors across many random tournaments', () => {
  let rematches = 0;
  let games = 0;
  let worstColor = 0;
  for (let n = 2; n <= 40; n++) {
    for (let seed = 1; seed <= 6; seed++) {
      const rand = rng(n * 100 + seed);
      const rounds = Math.min(n - 1 || 1, Math.max(3, Math.ceil(Math.log2(n)) + 2));
      const t = createTournament({ name: 't', rounds, players: makePlayers(n) });
      for (let r = 0; r < rounds; r++) {
        const round = pairNextRound(t);
        checkRound(t, round);
        playRandom(t, rand);
      }
      const stats = computeStats(t);
      for (const s of stats.values()) {
        const opp = s.opponents;
        rematches += opp.length - new Set(opp).size;
        games += opp.length;
        worstColor = Math.max(worstColor, Math.abs(s.whites - s.blacks));
        // No one gets a second bye while an active player still has none.
        if (s.byes > 1) {
          assert.ok([...stats.values()].every((o) => o.byes >= 1), `second bye given too early (n=${n})`);
        }
      }
      assert.equal(tournamentStatus(t).code, 'done');
    }
  }
  assert.equal(rematches, 0, `expected no rematches, got ${rematches} over ${games} games`);
  assert.ok(worstColor <= 2, `color imbalance too large: ${worstColor}`);
});

test('Swiss: players with the same score meet each other when possible', () => {
  const t = createTournament({ name: 'x', rounds: 3, players: makePlayers(8) });
  pairNextRound(t);
  for (const g of t.rounds[0].games) setResult(t, 1, g.id, RESULT.WHITE);
  const r2 = pairNextRound(t);
  const stats = computeStats(t);
  // After round 1 there are four 1-pointers and four 0-pointers; all boards should be same-score.
  for (const g of r2.games) assert.equal(stats.get(g.white).score, stats.get(g.black).score);
});

test('round robin: everyone meets everyone once, colors balanced', () => {
  for (let n = 2; n <= 16; n++) {
    const ids = Array.from({ length: n }, (_, i) => `p${i}`);
    const sched = roundRobinSchedule(ids);
    assert.equal(sched.length, n % 2 ? n : n - 1);
    const met = new Set();
    const whites = new Map(ids.map((id) => [id, 0]));
    const blacks = new Map(ids.map((id) => [id, 0]));
    for (const round of sched) {
      const inRound = new Set();
      for (const [w, b] of round) {
        assert.ok(!inRound.has(w) && !inRound.has(b));
        inRound.add(w);
        if (b == null) continue;
        inRound.add(b);
        const key = [w, b].sort().join('-');
        assert.ok(!met.has(key), `rematch ${key}`);
        met.add(key);
        whites.set(w, whites.get(w) + 1);
        blacks.set(b, blacks.get(b) + 1);
      }
      assert.equal(inRound.size, n);
    }
    assert.equal(met.size, (n * (n - 1)) / 2);
    for (const id of ids) assert.ok(Math.abs(whites.get(id) - blacks.get(id)) <= 1, `colors n=${n} ${id}`);
  }
});

test('round robin: all rounds are created up front and results can come in any order', () => {
  const t = createTournament({ name: 'rr', format: FORMAT.ROUND_ROBIN, players: makePlayers(5) });
  assert.equal(t.totalRounds, 5);
  assert.ok(canPairNextRound(t).ok);
  pairNextRound(t);
  assert.equal(t.rounds.length, 5);
  for (const r of t.rounds) checkRound(t, r);
  assert.equal(canPairNextRound(t).ok, false);
  assert.throws(() => pairNextRound(t));
  // Enter round 3 before round 1.
  for (const g of t.rounds[2].games) if (g.black) setResult(t, 3, g.id, RESULT.DRAW);
  assert.equal(tournamentStatus(t).code, 'round');
  assert.match(tournamentStatus(t).label, /2 of 10 games played · round 1 of 5 is next/);
  for (const r of t.rounds) for (const g of r.games) if (g.black && !g.result) setResult(t, r.number, g.id, RESULT.WHITE);
  assert.equal(tournamentStatus(t).code, 'done');
  // Reset removes the whole schedule.
  removeLastRound(t);
  assert.equal(t.rounds.length, 0);
});

test('double round robin reverses colors in the second cycle', () => {
  const t = createTournament({ name: 'd', format: FORMAT.DOUBLE_ROUND_ROBIN, players: makePlayers(4) });
  assert.equal(t.totalRounds, 6);
  pairNextRound(t);
  assert.equal(t.rounds.length, 6);
  const rand = rng(7);
  for (const r of t.rounds) {
    checkRound(t, r);
    for (const g of r.games) if (g.black) setResult(t, r.number, g.id, rand() < 0.5 ? RESULT.WHITE : RESULT.BLACK);
  }
  for (const s of computeStats(t).values()) {
    assert.equal(s.whites, 3);
    assert.equal(s.blacks, 3);
    assert.equal(new Set(s.opponents).size, 3);
  }
});

test('old saved round robins get their missing rounds filled in', () => {
  const t = createTournament({ name: 'old', format: FORMAT.ROUND_ROBIN, players: makePlayers(4) });
  pairNextRound(t);
  t.rounds = t.rounds.slice(0, 1); // what the previous version stored after round 1
  const keep = t.rounds[0].games.map((g) => g.id);
  assert.equal(scheduleRoundRobin(t), true);
  assert.equal(t.rounds.length, 3);
  assert.deepEqual(t.rounds[0].games.map((g) => g.id), keep);
  assert.equal(scheduleRoundRobin(t), false);
});

test('standings: points, Buchholz and Sonneborn-Berger', () => {
  const t = createTournament({ name: 's', format: FORMAT.ROUND_ROBIN, players: makePlayers(3) });
  const [a, b, c] = t.players.map((p) => p.id);
  // Manually build results: A beats B, A draws C, B beats C.
  t.rounds = [
    { number: 1, games: [{ id: 'g1', white: a, black: b, result: RESULT.WHITE }, { id: 'y1', white: c, black: null, result: RESULT.BYE }] },
    { number: 2, games: [{ id: 'g2', white: c, black: a, result: RESULT.DRAW }, { id: 'y2', white: b, black: null, result: RESULT.BYE }] },
    { number: 3, games: [{ id: 'g3', white: b, black: c, result: RESULT.WHITE }, { id: 'y3', white: a, black: null, result: RESULT.BYE }] },
  ];
  const rows = standings(t);
  const byName = Object.fromEntries(rows.map((r) => [r.player.name, r]));
  // Scores include 1-point byes: A 1+0.5+1 = 2.5, B 0+1+1 = 2, C 1+0.5+0 = 1.5
  assert.equal(byName.P1.score, 2.5);
  assert.equal(byName.P2.score, 2);
  assert.equal(byName.P3.score, 1.5);
  assert.equal(byName.P1.buchholz, 2 + 1.5);
  assert.equal(byName.P1.sonneborn, 2 + 1.5 / 2);
  assert.equal(byName.P2.sonneborn, 1.5);
  assert.deepEqual(rows.map((r) => r.player.name), ['P1', 'P2', 'P3']);
  assert.deepEqual(rows.map((r) => r.rank), [1, 2, 3]);
});

test('status and guard rails', () => {
  const t = createTournament({ name: 'g', rounds: 2, players: makePlayers(4) });
  assert.equal(tournamentStatus(t).code, 'setup');
  pairNextRound(t);
  assert.equal(tournamentStatus(t).code, 'round');
  assert.equal(canPairNextRound(t).ok, false);
  assert.throws(() => pairNextRound(t));
  for (const g of t.rounds[0].games) setResult(t, 1, g.id, RESULT.DRAW);
  assert.equal(tournamentStatus(t).code, 'ready');
  pairNextRound(t);
  for (const g of t.rounds[1].games) setResult(t, 2, g.id, RESULT.DRAW);
  assert.equal(tournamentStatus(t).code, 'done');
  assert.equal(canPairNextRound(t).ok, false);
  removeLastRound(t);
  assert.equal(t.rounds.length, 1);
});

test('withdrawn players are skipped in Swiss; late entries join', () => {
  const t = createTournament({ name: 'w', rounds: 4, players: makePlayers(6) });
  const rand = rng(3);
  pairNextRound(t);
  playRandom(t, rand);
  setWithdrawn(t, t.players[0].id, true);
  addPlayer(t, 'Late', 1500);
  const r2 = pairNextRound(t);
  checkRound(t, r2);
  assert.ok(!r2.games.some((g) => g.white === t.players[0].id || g.black === t.players[0].id));
});

test('round robin withdrawal forfeits only unplayed games, and reinstating undoes it', () => {
  const t = createTournament({ name: 'rr', format: FORMAT.ROUND_ROBIN, players: makePlayers(4) });
  pairNextRound(t);
  for (const g of t.rounds[0].games) setResult(t, 1, g.id, RESULT.DRAW);
  const gone = t.players[1].id;
  setWithdrawn(t, gone, true);
  const played = t.rounds[0].games.find((x) => x.white === gone || x.black === gone);
  assert.equal(played.result, RESULT.DRAW, 'played game keeps its result');
  for (const r of t.rounds.slice(1)) {
    const g = r.games.find((x) => x.white === gone || x.black === gone);
    assert.equal(g.result, g.white === gone ? RESULT.BLACK_FORFEIT : RESULT.WHITE_FORFEIT);
  }
  setWithdrawn(t, gone, false);
  for (const r of t.rounds.slice(1)) {
    const g = r.games.find((x) => x.white === gone || x.black === gone);
    assert.equal(g.result, null, 'forfeit undone on reinstatement');
  }
});

test('round robin: two withdrawn players score nothing against each other', () => {
  const t = createTournament({ name: 'rr', format: FORMAT.ROUND_ROBIN, players: makePlayers(4) });
  pairNextRound(t);
  const [a, b] = [t.players[0].id, t.players[1].id];
  setWithdrawn(t, a, true);
  setWithdrawn(t, b, true);
  const g = t.rounds.flatMap((r) => r.games).find((x) => [x.white, x.black].includes(a) && [x.white, x.black].includes(b));
  assert.equal(g.result, RESULT.DRAW_FORFEIT);
  const stats = computeStats(t);
  assert.equal(stats.get(a).score, 0);
  assert.equal(stats.get(b).score, 0);
});

test('export/import round trip', () => {
  const t = createTournament({ name: 'e', rounds: 2, players: makePlayers(5) });
  pairNextRound(t);
  const back = parseImport(JSON.stringify({ tournaments: [t] }));
  assert.equal(back.length, 1);
  assert.deepEqual(back[0], t);
  assert.throws(() => parseImport('{"foo":1}'));
});

test('swapping colors moves White and Black and keeps the winner', () => {
  const t = createTournament({ name: 's', rounds: 1, players: makePlayers(2) });
  pairNextRound(t);
  const g = t.rounds[0].games[0];
  const [w, b] = [g.white, g.black];
  setResult(t, 1, g.id, RESULT.WHITE);
  swapColors(t, 1, g.id);
  assert.equal(g.white, b);
  assert.equal(g.black, w);
  assert.equal(g.result, RESULT.BLACK, 'the same player still won');
  const stats = computeStats(t);
  assert.equal(stats.get(w).score, 1);
  assert.equal(stats.get(w).blacks, 1);
  assert.equal(stats.get(b).whites, 1);
});
