import { applyInPlace, legalActions, RULESETS, squareName, validateAction } from '../rules/engine.js';
import { openStudy, roundStudy, startStudy } from './studies.js';

// PDN 3 GameType defaults. The 10000 series identifies Crown's own rules.
const TYPES = {
  international: '20,W,10,10,N2,0', english: '21,B,8,8,N1,0', italian: '22,W,8,8,N2,1',
  pool: '23,B,8,8,N1,0', spanish: '24,W,8,8,N1,1', russian: '25,W,8,8,A0,0',
  brazilian: '26,W,8,8,A0,0', canadian: '27,W,12,12,N2,0', czech: '29,W,8,8,A0,0',
  turkish: '30,W,8,8,A0,0', thai: '31,B,8,8,N2,0', frisian: '40,W,10,10,N2,0',
  duel: '10000,W,8,8,A0,1', grand: '10001,W,10,10,A0,1',
  melee: '10002,W,10,10,A0,1', anti: '10003,W,10,10,N2,0',
};
const RULE_BY_TYPE = new Map(Object.entries(TYPES).map(([ruleset, type]) => [type.split(',')[0], ruleset]));
const COLOR = ['W', 'B'];
const RESULT = /^(?:1\/2-1\/2|[012]-[012]|\*)$/;
const SQUARES = '[a-l](?:1[0-2]|[1-9])|[1-9][0-9]?';
const MOVE = new RegExp(`^(?:${SQUARES})(?:[-xX:](?:${SQUARES}))+`, 'i');
const TAG = /^\[\s*([A-Z][A-Za-z0-9_]*)\s+"((?:[^"\\]|\\["\\])*)"\s*\]/;

function notation(type, rules) {
  const [, startingColor, width, height, coordinates, invert = '0'] = type.split(',');
  if (+width !== rules.size || +height !== rules.size || !/^[AN][0-3]$/.test(coordinates) || !/^[01]$/.test(invert)) return null;
  const numeric = coordinates[0] === 'N';
  const corner = Number(coordinates[1]);
  const parity = Number(invert);
  const edge = rules.size - 1;
  const mirror = !rules.orthogonal && parity !== (rules.parity ?? 1);
  const left = corner % 2 === 0;
  const bottom = corner < 2;
  const bySquare = new Map(), byText = new Map();
  let index = 0;
  for (let row = 0; row < rules.size; row++) {
    for (let col = 0; col < rules.size; col++) {
      const r = bottom ? row : edge - row;
      const c = left ? col : edge - col;
      if (!rules.orthogonal && (r + c) % 2 !== parity) continue;
      const alignedCol = mirror ? edge - c : c;
      const point = startingColor === 'B' ? [edge - r, edge - alignedCol] : [r, alignedCol];
      const label = numeric ? String(++index) : squareName(row, col);
      byText.set(label, point);
      bySquare.set(point.join(','), label);
    }
  }
  return { bySquare, byText };
}

function writeFen(setup, squares) {
  return [COLOR[setup.turn], ...COLOR.map((color, owner) => color + setup.pieces.filter((p) => p.owner === owner)
    .map((p) => (p.crowned ? 'K' : '') + squares.bySquare.get(`${p.r},${p.c}`)).join(','))].join(':');
}

function readFen(fen, squares) {
  const [side, ...groups] = fen.trim().replace(/\.$/, '').split(':');
  if (!COLOR.includes(side) || groups.length !== 2 || groups[0][0] === groups[1][0]) throw new Error('Invalid FEN');
  const pieces = [];
  for (const group of groups) {
    const owner = COLOR.indexOf(group[0]);
    if (owner < 0) throw new Error('Invalid FEN owner');
    for (const token of group.slice(1).split(',')) {
      const crowned = token[0] === 'K';
      const first = token.slice(crowned ? 1 : 0);
      const range = /^([1-9][0-9]?)-([1-9][0-9]?)$/.exec(first);
      const names = range && +range[1] <= +range[2]
        ? Array.from({ length: +range[2] - +range[1] + 1 }, (_, i) => String(+range[1] + i)) : [first];
      for (const name of names) {
        const point = squares.byText.get(name.toLowerCase());
        if (!point) throw new Error('Invalid FEN square');
        pieces.push({ owner, r: point[0], c: point[1], crowned });
      }
    }
  }
  return { pieces, turn: COLOR.indexOf(side) };
}

const sameSquare = (a, b) => a?.[0] === b?.[0] && a?.[1] === b?.[1];
const matchingMoves = (state, from, to, capture) => legalActions(state).filter((move) =>
  sameSquare(move.from, from) && sameSquare(move.path.at(-1), to) && !!move.captures.length === capture);
const escapeTag = (value) => String(value).replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/["\\]/g, '\\$&');

export function writePdn(state, config, result = state.result) {
  const study = openStudy(roundStudy(state, config));
  if (!study) return null;
  const type = TYPES[study.ruleset];
  const rules = RULESETS[study.ruleset];
  const squares = notation(type, rules);
  const board = startStudy(study);
  const internationalResult = study.ruleset === 'international' || study.ruleset === 'canadian';
  const point = internationalResult ? '2' : '1';
  const score = !result ? '*' : result.winner === 0 ? `${point}-0` : result.winner === 1 ? `0-${point}`
    : result.winner === null ? internationalResult ? '1-1' : '1/2-1/2' : '*';
  const tags = { Event: 'Crown Draughts', White: study.players[0], Black: study.players[1], Result: score,
    GameType: type, CrownRecord: '1', CrownSeed: study.seed };
  if (study.setup && rules.playerCount === 2) tags.FEN = writeFen(study.setup, squares);
  if (rules.playerCount === 4) {
    tags.CrownJade = study.players[2];
    tags.CrownEmber = study.players[3];
    if (study.setup) tags.CrownSetup = JSON.stringify(study.setup);
    if (result?.winner != null) tags.CrownWinner = result.winner + 1;
  }
  const tokens = [];
  let shift = board.turn === 1 && rules.playerCount === 2 ? 1 : 0;
  for (const action of study.actions) {
    const resolved = validateAction(board, action).resolved || action;
    if (resolved.type === 'move') {
      const end = resolved.path.at(-1);
      const capture = resolved.captures.length > 0;
      const expanded = capture && matchingMoves(board, resolved.from, end, true).length > 1;
      const path = expanded ? resolved.path : [end];
      const separator = capture ? study.ruleset === 'russian' ? ':' : 'x' : '-';
      if (shift % 2 === 0 || tokens.length === 0) tokens.push(`${Math.floor(shift / 2) + 1}${shift % 2 ? '...' : '.'}`);
      tokens.push([resolved.from, ...path].map((square) => squares.bySquare.get(square.join(','))).join(separator));
      shift++;
    } else tokens.push(`{CrownAction ${resolved.type} ${resolved.player}}`);
    applyInPlace(board, resolved);
  }
  tokens.push(score);
  const header = Object.entries(tags).map(([key, value]) => `[${key} "${escapeTag(value)}"]`).join('\n');
  return header + '\n\n' + tokens.join(' ') + '\n';
}

/** Play the first recorded game, following the main line and validating each move. */
export function readPdn(source) {
  if (typeof source !== 'string' || source.length > 200000) return null;
  const tags = new Map();
  let body = source.replace(/^%[^\n]*$/gm, '').replace(/^\uFEFF/, '').trimStart();
  let match;
  while ((match = TAG.exec(body))) {
    tags.set(match[1], match[2].replace(/\\(["\\])/g, '$1'));
    body = body.slice(match[0].length).trimStart();
  }
  const externalType = tags.get('GameType') || '20';
  if (!/^\d+(?:,[WB],\d+,\d+,[AN][0-3](?:,[01])?)?$/.test(externalType)) return null;
  const ruleset = RULE_BY_TYPE.get(externalType.split(',')[0]);
  if (!ruleset) return null;
  const rules = RULESETS[ruleset];
  const squares = notation(externalType.includes(',') ? externalType : TYPES[ruleset], rules);
  if (!squares) return null;
  const crown = tags.get('CrownRecord') === '1';
  try {
    const setup = tags.has('FEN') ? readFen(tags.get('FEN'), squares)
      : crown && ruleset === 'melee' && tags.has('CrownSetup') ? JSON.parse(tags.get('CrownSetup')) : null;
    const players = [tags.get('White'), tags.get('Black'), tags.get('CrownJade'), tags.get('CrownEmber')];
    const event = tags.get('Event');
    const name = event === 'Crown Draughts' || event === '?' ? null : event;
    const study = openStudy({ v: 1, name, ruleset, players, setup, actions: [], seed: Number(tags.get('CrownSeed') || 1) });
    if (!study) return null;
    const board = startStudy(study);
    let depth = 0, ending = null;
    while ((body = body.trimStart())) {
      const token = /^(?:\{[^}]*\}|;[^\n]*|\(|\)|\$\d+|[!?]+|\d+\.(?:\.\.)?)/.exec(body)?.[0];
      const end = /^(?:1\/2-1\/2|[012]-[012]|\*)(?=$|\s|\{|\))/.exec(body)?.[0];
      const move = MOVE.exec(body)?.[0];
      if (!token && !move && !end) return null;
      const part = token || end || move;
      body = body.slice(part.length);
      if (token === '(') { depth++; continue; }
      if (token === ')') { if (!depth) return null; depth--; continue; }
      if (depth) continue;
      if (end) { ending = end; break; }
      if (crown && token?.startsWith('{CrownAction ')) {
        const action = /^\{CrownAction (resign|timeout|offerDraw|acceptDraw|declineDraw) ([0-3])\}$/.exec(token);
        if (!action) return null;
        const command = { type: action[1], player: Number(action[2]) };
        if (!validateAction(board, command, { allowOutOfTurnResign: true }).ok) return null;
        study.actions.push(command);
        applyInPlace(board, command);
      } else if (move && !token) {
        const capture = /[x:]/i.test(move);
        const [from, ...path] = move.split(/[-x:]/i).map((label) => squares.byText.get(label.toLowerCase()));
        if (!from || path.some((point) => !point) || (!capture && path.length !== 1) || /[-]/.test(move) && capture) return null;
        let candidates = matchingMoves(board, from, path.at(-1), capture);
        if (path.length > 1) candidates = candidates.filter(({ path: steps }) => steps.length === path.length &&
          steps.every((point, i) => sameSquare(point, path[i])));
        if (candidates.length !== 1) return null;
        const chosen = candidates[0];
        study.actions.push({ type: 'move', piece: chosen.piece, path: chosen.path });
        applyInPlace(board, chosen);
      }
      if (study.actions.length > 600) return null;
    }
    const declared = tags.get('Result');
    if (declared && RESULT.test(declared) && ending && ending !== declared) return null;
    return !depth && (study.actions.length || study.setup) ? { study, result: ending || (RESULT.test(declared || '') ? declared : '*') } : null;
  } catch { return null; }
}
