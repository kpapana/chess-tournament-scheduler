# Chess Tournament Scheduler

A small web app for running a chess tournament from your phone or laptop. Enter the players and the number of rounds, and it makes the pairings, records results, and keeps score cards and standings.

Everything is stored in your browser (localStorage). There is no server and no account; nothing leaves your device. Use **Export** to keep a backup file and **Import** to restore it or move it to another device.

## Features

- **Formats:** Swiss, round robin, and double round robin.
- **Swiss pairing** (simplified Dutch system): players ranked by score then seed; top half of each score group meets the bottom half; no repeat opponents; color balance (no player gets the same color three times in a row when it can be avoided); the bye goes to the lowest-ranked player who hasn't had one. If no pairing fits the rules, color rules are relaxed first and repeat games are used only as a last resort.
- **Round robin and double round robin** create the whole schedule at once (Berger-style tables with balanced colors), so every round is visible from the start and results can be entered in any order. Players can't be added after the schedule is made; **Reset schedule** clears it so you can change the player list. A withdrawn player forfeits the games they haven't played yet (games already played keep their results), and reinstating them undoes those forfeits.
- **Colors:** every game shows who has White and who has Black, and the score cards record each player's color per round. If players swap colors at the board, **More… › Swap colors** records who really had White (an entered result moves with the players).
- **Results:** 1-0, ½-½, 0-1, and forfeit wins. Bye points are configurable (1, ½ or 0).
- **Standings** with tiebreaks: Swiss uses Buchholz, Buchholz cut 1, Sonneborn-Berger, then wins; round robin uses Sonneborn-Berger, then wins.
- **Score cards** for each player: color, opponent, result and running total per round.
- **Status** of the tournament and of each round (how many results are in).
- Late entries (Swiss), withdrawals and reinstatement, deleting the last round to re-pair it, multiple tournaments, printing.

## Run locally

It's a static site with no build step:

```sh
python3 -m http.server 8000
# open http://localhost:8000
```

## Tests

```sh
npm test
```

The tests (Node's built-in test runner, no dependencies) simulate hundreds of random tournaments to check that every player is paired once per round, there are no repeat games, byes are fair and colors stay balanced.

## Files

- `index.html`, `css/style.css` — the page
- `js/logic.js` — pairing, scoring, tiebreaks (pure functions, tested)
- `js/storage.js` — localStorage, export/import
- `js/app.js` — screens and buttons
