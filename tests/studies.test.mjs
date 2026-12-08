import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { apply, createGame, hashState, legalActions } from '../js/rules/engine.js';
import { compareMoves, openStudy, roundStudy, sameMove, startStudy, studyPosition } from '../js/core/studies.js';

const position = {
  v: 1, name: 'Corner trap', ruleset: 'duel', seed: 1, players: ['Sage', 'Ash'],
  setup: { turn: 0, pieces: [
    { owner: 0, r: 2, c: 1, crowned: false },
    { owner: 1, r: 4, c: 3, crowned: false },
  ] }, actions: [],
};

test('portable study validates and replays a custom start and an exact line', () => {
  const original = openStudy(JSON.stringify(position));
  const root = startStudy(original);
  const move = legalActions(root).find((option) => option.path[0][1] === 0);
  const played = apply(root, move);
  const exported = openStudy(JSON.stringify(roundStudy(played, { setup: original.setup })));
  assert.deepEqual(exported.actions, [{ type: 'move', piece: 0, path: [[3, 0]] }]);
  assert.equal(hashState(studyPosition(exported, 0)), hashState(root));
  assert.equal(hashState(studyPosition(exported, 1)), hashState(played));
});

test('malformed positions and illegal shared lines are rejected', () => {
  assert.equal(openStudy({ ...position, ruleset: '__proto__' }), null);
  assert.equal(openStudy({ ...position, actions: [{ type: 'move', piece: 0, path: [[6, 7]] }] }), null);
  const duplicate = structuredClone(position);
  duplicate.setup.pieces[1].r = 2;
  duplicate.setup.pieces[1].c = 1;
  assert.equal(openStudy(duplicate), null);
  const emptyOpponent = structuredClone(position);
  emptyOpponent.setup.pieces.pop();
  assert.equal(openStudy(emptyOpponent), null);
  assert.ok(openStudy({ ...position, goal: 'best-move' }));
});

test('engine review identifies an offered piece and leaves the board unchanged', () => {
  const positionWithSpare = structuredClone(position);
  positionWithSpare.setup.pieces.push({ owner: 0, r: 2, c: 5, crowned: false });
  const state = startStudy(openStudy(positionWithSpare));
  const bad = legalActions(state).find((option) => option.piece === 0 && option.path[0][1] === 2);
  const before = hashState(state);
  const review = compareMoves(state, bad);
  assert.ok(review.loss >= 80);
  assert.deepEqual(review.best.path, [[3, 0]]);
  assert.equal(hashState(state), before);
});

test('every rated puzzle has a legal baked answer and the pool spans three rating bands', () => {
  const deck = JSON.parse(readFileSync(new URL('../assets/tactics.json', import.meta.url)));
  assert.equal(new Set(deck.map(({ id }) => id)).size, 96);
  for (const puzzle of deck) {
    const state = createGame(puzzle);
    const choices = legalActions(state);
    assert.ok(choices.length > 1 && choices.some((move) => sameMove(move, puzzle.solution)), puzzle.id);
  }
  assert.deepEqual([850, 1150, 1450].map((rating) => deck.filter((puzzle) => puzzle.rating === rating).length), [32, 32, 32]);
});
