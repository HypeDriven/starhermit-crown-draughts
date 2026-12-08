import { writeFileSync } from 'node:fs';
import { createRng } from '../js/rules/rng.js';
import { createGame, legalActions, RULESETS, isPlayable, isPromotionSquare, playerDef } from '../js/rules/engine.js';
import { chooseAction } from '../js/rules/ai.js';

const rng = createRng(0x63726f77);
const variants = ['duel', 'grand', 'russian', 'brazilian', 'frisian', 'canadian'];
const bands = [[], [], []];
const seen = new Set();
const comparable = (a, b) => a.piece === b.piece && JSON.stringify(a.path) === JSON.stringify(b.path);

function prepare(ruleset, n) {
  const rules = RULESETS[ruleset];
  const cells = [];
  for (let r = 0; r < rules.size; r++) for (let c = 0; c < rules.size; c++) {
    if (isPlayable(rules.size, r, c, ruleset)) cells.push([r, c]);
  }
  rng.shuffle(cells);
  const turn = rng.int(2);
  const setup = { turn, pieces: [] };
  for (let i = 0; i < n * 2; i++) {
    const [r, c] = cells[i];
    const owner = i % 2;
    const crowned = isPromotionSquare(playerDef(rules, owner), rules.size, r, c) || rng.next() < 0.24;
    setup.pieces.push({ owner, r, c, crowned });
  }
  return setup;
}

function choicesAt(state, depth) {
  let scores = [];
  const result = chooseAction(state, { depth, timeMs: 100, debugScores: (rows) => { scores = rows; } });
  if (!result || !scores.length) return null;
  const sorted = scores.sort((a, b) => b.score - a.score);
  return { best: sorted[0], margin: sorted[0].score - sorted[1].score, depth: result.depth };
}

for (let attempt = 0; attempt < 5000 && bands.some((puzzles) => puzzles.length < 32); attempt++) {
  const ruleset = variants[attempt % variants.length];
  const setup = prepare(ruleset, 3 + rng.int(3));
  const state = createGame({ ruleset, setup, seed: 1 });
  const choices = legalActions(state);
  if (choices.length < 2 || choices.length > 12) continue;
  const deep = choicesAt(state, 4);
  if (!deep || deep.margin < 80 || (deep.depth < 3 && deep.best.score < 99950)) continue;
  const reply = choicesAt(state, 1);
  if (!reply) continue;
  const agrees = comparable(deep.best.move, reply.best.move);
  const band = agrees && reply.margin >= 120 ? 0 : agrees ? 1 : 2;
  if (bands[band].length >= 32) continue;
  const sorted = setup.pieces.map(({ owner, r, c, crowned }) => `${owner}${r},${c},${Number(crowned)}`).sort().join('/');
  const key = [ruleset, setup.turn, sorted].join('|');
  if (seen.has(key)) continue;
  seen.add(key);
  const { piece, path } = deep.best.move;
  const id = `court-${band + 1}-${String(bands[band].length + 1).padStart(2, '0')}`;
  bands[band].push({ id, rating: [850, 1150, 1450][band], ruleset, setup, solution: { piece, path } });
}
if (bands.some((puzzles) => puzzles.length < 32)) throw new Error('Tactical ratings incomplete: ' + bands.map((puzzles) => puzzles.length));
const deck = bands.flat();
writeFileSync(new URL('../assets/tactics.json', import.meta.url), '[\n' + deck.map((puzzle) => '  ' + JSON.stringify(puzzle)).join(',\n') + '\n]\n');
console.log('Baked', deck.length, 'rated tactical positions');
