import assert from 'node:assert/strict';
import test from 'node:test';
import { readPdn, writePdn } from '../js/core/pdn.js';
import { roundStudy, studyPosition } from '../js/core/studies.js';
import { applyInPlace, createGame, legalActions, positionKey, RULESETS } from '../js/rules/engine.js';

test('reads external numeric International and English PDN main lines', () => {
  const international = readPdn('[GameType "20"]\n[White "Ada"]\n1. 32-28 (1. 33-29 19-23) 19-23 {A reply} 2. 28x19 $1 14x23 1-1');
  assert.equal(international.study.ruleset, 'international');
  assert.equal(international.study.actions.length, 4);
  assert.equal(international.result, '1-1');
  const english = readPdn('[GameType "21"]\n1. 9-13 22-18 *');
  assert.equal(english.study.ruleset, 'english');
  assert.equal(english.study.actions.length, 2);
});

test('each ruleset saves an exact playable line, terminal action and Unicode names', () => {
  for (const ruleset of Object.keys(RULESETS)) {
    const names = ['Ada "Å"', 'Bram', 'Chloé', 'Dân'];
    const state = createGame({ ruleset, seed: 4502, players: names.map((name) => ({ name })) });
    for (let i = 0; i < 18 && state.phase === 'active'; i++) {
      const moves = legalActions(state);
      applyInPlace(state, moves[(3 * i + 1) % moves.length]);
    }
    if (state.phase === 'active') applyInPlace(state, { type: 'resign', player: state.turn });
    const encoded = writePdn(state, {});
    const replay = readPdn(encoded);
    assert.ok(replay, ruleset);
    assert.deepEqual(replay.study, roundStudy(state, {}), ruleset);
    assert.equal(positionKey(studyPosition(replay.study, replay.study.actions.length)), positionKey(state), ruleset);
  }
});

test('custom starts survive FEN, including a king and a forced chain', () => {
  const setup = { turn: 0, pieces: [
    { owner: 0, r: 2, c: 1, crowned: true }, { owner: 1, r: 3, c: 2 }, { owner: 1, r: 5, c: 4 },
  ] };
  const state = createGame({ setup });
  const move = legalActions(state)[0];
  assert.equal(move.captures.length, 2);
  applyInPlace(state, move);
  const encoded = writePdn(state, { setup });
  assert.match(encoded, /\[FEN "W:WKb3:Bc4,e6"\]/);
  const replay = readPdn(encoded);
  assert.deepEqual(replay.study.actions[0].path, [[4, 3], [6, 5]]);
  assert.equal(replay.result, '1-0');
});

test('rejects illegal squares, unsupported types, truncated variations and conflicting scores', () => {
  for (const input of ['[GameType "0"] 1. 32-28 *', '1. 1-2 *', '1. 32-28 (1. 33-29',
    '[Result "2-0"] 1. 32-28 0-2', '[GameType "20,W,8,8,N2,0"] 32-28']) assert.equal(readPdn(input), null, input);
});
