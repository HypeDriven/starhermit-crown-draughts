import { applyInPlace, cloneState, createGame, legalActions, positionKey, RULESETS, validateAction } from '../rules/engine.js';
import { chooseAction, evaluate } from '../rules/ai.js';

const REPLAY_RULES = { allowOutOfTurnResign: true };

const LOG_ACTIONS = { resign: 'resign', timeout: 'timeout', offer: 'offerDraw', accept: 'acceptDraw', decline: 'declineDraw' };
const own = (object, key) => Object.prototype.hasOwnProperty.call(object, key);

export function roundStudy(state, config) {
  return {
    v: 1, name: null, ruleset: state.ruleset, seed: state.seed,
    players: state.players.map(({ name }) => name),
    setup: config.setup || null,
    actions: state.log.map((entry) => entry.t === 'm'
      ? { type: 'move', piece: entry.p, path: entry.path }
      : { type: LOG_ACTIONS[entry.t], player: entry.pl }),
    goal: 'line',
  };
}

export function startStudy(study) {
  const { ruleset, seed, setup, players } = study;
  return createGame({ ruleset, seed, setup, players: players.map((name) => ({ name })) });
}

function safeSetup(rules, setup) {
  if (setup == null) return null;
  const { pieces, turn } = setup;
  if (!Number.isInteger(turn) || turn < 0 || turn >= rules.playerCount || !Array.isArray(pieces) ||
      !pieces.length || pieces.length > rules.size * rules.size / 2) throw new Error('Invalid setup');
  const cleaned = pieces.map((piece) => {
    const { owner, r, c, crowned } = piece;
    if (![owner, r, c].every(Number.isInteger) || owner < 0 || owner >= rules.playerCount) throw new Error('Invalid piece');
    return { owner, r, c, crowned: crowned === true };
  });
  if (new Set(cleaned.map((piece) => piece.owner)).size < 2) throw new Error('Both sides need pieces');
  return { pieces: cleaned, turn };
}

/** Imported studies must reproduce a complete, legal line from a playable position. */
export function openStudy(source) {
  try {
    if (typeof source === 'string') {
      if (source.length > 200000) return null;
      source = JSON.parse(source);
    }
    if (!source || source.v !== 1 || !own(RULESETS, source.ruleset) || !Number.isInteger(source.seed) ||
        !Array.isArray(source.actions) || source.actions.length > 600) return null;
    const rules = RULESETS[source.ruleset];
    const goal = source.goal === 'best-move' ? 'best-move' : 'line';
    if (goal === 'best-move' && source.actions.length) return null;
    const study = {
      v: 1, name: typeof source.name === 'string' ? source.name.trim().slice(0, 48) || null : null,
      ruleset: rules.id, seed: source.seed >>> 0, setup: safeSetup(rules, source.setup), goal,
      players: Array.from({ length: rules.playerCount }, (_, i) => {
        const name = source.players?.[i];
        return typeof name === 'string' ? name.trim().slice(0, 40) : '';
      }),
      actions: /** @type {{type: string, piece?: number, path?: number[][], player?: number}[]} */ ([]),
    };
    const state = startStudy(study);
    if (!legalActions(state).length) return null;
    for (const action of source.actions) {
      const command = action.type === 'move'
        ? { type: 'move', piece: action.piece, path: action.path }
        : { type: action.type, player: action.player };
      const accepted = validateAction(state, command, REPLAY_RULES);
      if (!accepted.ok) return null;
      applyInPlace(state, accepted.resolved || command);
      study.actions.push(command);
    }
    return study;
  } catch { return null; }
}

export function studyPosition(study, step) {
  if (!Number.isInteger(step) || step < 0 || step > study.actions.length) return null;
  const state = startStudy(study);
  for (const action of study.actions.slice(0, step)) {
    const checked = validateAction(state, action, REPLAY_RULES);
    if (!checked.ok) return null;
    applyInPlace(state, checked.resolved || action);
  }
  return state;
}

export const sameMove = (first, second) => first.piece === second.piece &&
  JSON.stringify(first.path) === JSON.stringify(second.path);

export function compareMoves(state, played) {
  const choices = legalActions(state);
  if (!choices.length) return null;
  const matches = (move) => sameMove(move, played);
  if (!choices.some(matches)) return null;
  if (choices.length === 1) return { best: choices[0], loss: 0, forced: true };
  let scores = [];
  chooseAction(state, { depth: 4, timeMs: 85, debugScores: (rows) => { scores = rows; } });
  if (scores.length !== choices.length) {
    scores = choices.map((move) => {
      const after = cloneState(state);
      applyInPlace(after, move);
      const score = after.phase === 'over'
        ? after.result.winner === state.turn ? 100000 : after.result.winner === null ? 0 : -100000
        : after.turn === state.turn ? evaluate(after) : -evaluate(after);
      return { move, score };
    });
  }
  const best = scores.reduce((winner, next) => next.score > winner.score ? next : winner);
  const actual = scores.find(({ move }) => matches(move));
  return { best: best.move, loss: best.score - actual.score, forced: false };
}

export function studyKey(study) {
  return JSON.stringify([study.ruleset, positionKey(startStudy(study)), study.goal, study.actions]);
}
