import { files, type JsonValue } from "starhermit:engine";
import { storage } from "starhermit:storage";
import { applyInPlace, cloneState, createGame, legalActions, validateAction } from "../js/rules/engine.js";
import { compareMoves, openStudy, sameMove, startStudy, studyKey, studyPosition } from "../js/core/studies.js";
import { RULESETS } from "./data.ts";

export type Study = NonNullable<ReturnType<typeof openStudy>>;
interface PlacedStone { owner: number; r: number; c: number; crowned: boolean }
interface Stone extends PlacedStone { id: number; captured: boolean }
type Board = ReturnType<typeof createGame> & { pieces: Stone[] };
interface Move { piece: number; path: number[][]; from: number[]; captures: number[]; crowns: boolean }
export interface ReviewNote {
  step: number;
  played: Move;
  best: Move;
  loss: number;
  forced: boolean;
}
export interface StudyView {
  study: Study;
  board: Board;
  step: number;
  back: "results" | "studies";
  notes: ReviewNote[];
  cursor: Board | null;
  finished: boolean;
  missesOnly: boolean;
  solving: boolean;
  piece: number | null;
  path: number[][];
  answer: ReviewNote | null;
  answerBoard: Board | null;
  rated: { puzzle: Tactic; change: number | null } | null;
  pdnResult?: string;
}
export const MISS = 80;
interface Tactic {
  id: string;
  rating: number;
  ruleset: string;
  setup: { turn: number; pieces: PlacedStone[] };
  solution: Pick<Move, "piece" | "path">;
}
let tactics: Tactic[] | null = null;

export function nextTactic(rating: number, recent: string[]): Tactic | null {
  tactics ??= files.readJson("assets/tactics.json") as unknown as Tactic[];
  const available = tactics.filter((puzzle) => !recent.includes(puzzle.id));
  available.sort((a, b) => Math.abs(a.rating - rating) - Math.abs(b.rating - rating));
  const nearest = available.slice(0, 40);
  return nearest[Math.floor(Math.random() * nearest.length)] ?? null;
}

export function tacticStudy(puzzle: Tactic): Study | null {
  return openStudy({ v: 1, name: null, ruleset: puzzle.ruleset, seed: 1, setup: puzzle.setup,
    players: ["Ivory", "Onyx"], goal: "best-move", actions: [] });
}

let library: Study[] | null = null;
export function studies(): Study[] {
  if (!library) {
    try {
      const raw: unknown = storage.getJson("court-studies");
      library = Array.isArray(raw) ? raw.slice(0, 48).map(openStudy).filter((study): study is Study => !!study) : [];
    } catch { library = []; }
  }
  return library;
}

export function saveStudy(study: Study): boolean {
  const key = studyKey(study);
  const filtered = studies().filter((item) => studyKey(item) !== key);
  const next = [study, ...filtered].slice(0, 48);
  try {
    storage.setJson("court-studies", next as unknown as JsonValue);
    library = next;
    return true;
  } catch { return false; }
}

export function viewStudy(study: Study, back: StudyView["back"]): StudyView {
  const analyze = study.goal === "line" && study.actions.length > 0;
  return {
    study, board: startStudy(study) as Board, step: 0, back, notes: [],
    cursor: analyze ? startStudy(study) as Board : null, finished: !analyze,
    missesOnly: false, solving: study.goal === "best-move", piece: null, path: [], answer: null, answerBoard: null, rated: null,
  };
}

export function analyzeNext(view: StudyView): void {
  const before = view.cursor;
  if (!before) return;
  const action = view.study.actions[before.ply];
  if (!action) {
    view.cursor = null; view.finished = true;
    // The post-mortem opens on the costliest move.
    const worst = view.notes.reduce<ReviewNote | null>((a, b) => (b.loss >= MISS && b.loss > (a?.loss ?? 0) ? b : a), null);
    if (worst && view.step === 0) seekStudy(view, worst.step);
    return;
  }
  const accepted = validateAction(before, action, { allowOutOfTurnResign: true });
  if (!accepted.ok) { view.cursor = null; view.finished = true; return; }
  const resolved = "resolved" in accepted ? accepted.resolved : null;
  if (action.type === "move") {
    const match = compareMoves(before, action);
    if (match && resolved) view.notes.push({ ...match, step: before.ply, played: resolved as Move });
  }
  applyInPlace(before, resolved || action);
}

export function seekStudy(view: StudyView, step: number): void {
  const board = studyPosition(view.study, step);
  if (!board) return;
  view.board = board as Board;
  view.step = step;
}

export function puzzleMoves(view: StudyView): Move[] {
  if (!view.solving || view.answer) return [];
  return (legalActions(view.board) as Move[]).filter((move) => (view.piece === null || view.piece === move.piece) &&
    view.path.every(([r, c], index) => move.path[index]?.[0] === r && move.path[index]?.[1] === c));
}

export function puzzleSquare(view: StudyView, r: number, c: number): boolean | null {
  if (view.answer) return null;
  const choices = puzzleMoves(view).filter((move) => move.path[view.path.length]?.[0] === r && move.path[view.path.length]?.[1] === c);
  if (choices.length && view.piece !== null) {
    view.path.push([r, c]);
    const played = choices.find((move) => move.path.length === view.path.length);
    if (played) {
      const solution = view.rated?.puzzle.solution;
      const best = solution && (legalActions(view.board) as Move[]).find((move) => sameMove(move, solution));
      const verdict = best ? { best, loss: sameMove(played, best) ? 0 : MISS, forced: false } : compareMoves(view.board, played);
      if (verdict) {
        view.answer = { ...verdict, step: 0, played };
        view.answerBoard = cloneState(view.board) as Board;
        applyInPlace(view.answerBoard, played);
        return verdict.loss === 0;
      }
    }
    return null;
  }
  const pe = view.board.pieces.find((piece: Stone) => piece.r === r && piece.c === c && piece.owner === view.board.turn && !piece.captured);
  if (view.path.length === 0) view.piece = pe?.id ?? null;
  return null;
}

export function editorPosition(ruleset: string) {
  const start = createGame({ ruleset }) as Board;
  return {
    ruleset, name: "", turn: start.turn,
    pieces: start.pieces.map(({ owner, r, c, crowned }: Stone): PlacedStone => ({ owner, r, c, crowned })),
    tool: 0,
  };
}
export type Editor = ReturnType<typeof editorPosition>;

export function editorSquare(editor: Editor, r: number, c: number): void {
  const existing = editor.pieces.findIndex((piece: PlacedStone) => piece.r === r && piece.c === c);
  const owner = Math.floor(editor.tool / 2);
  const last = owner === 0 ? RULESETS[editor.ruleset].size - 1 : 0;
  const crowned = editor.tool % 2 === 1 || r === last;
  if (existing !== -1) {
    const [old] = editor.pieces.splice(existing, 1);
    if (editor.tool === 4 || (old && old.owner === owner && old.crowned === crowned)) return;
  }
  if (editor.tool !== 4) editor.pieces.push({ owner, r, c, crowned });
}

export function editorStudy(editor: Editor, goal: "line" | "best-move"): Study | null {
  return openStudy({
    v: 1, name: editor.name, ruleset: editor.ruleset, seed: 1, goal,
    players: ["Ivory", "Onyx"], setup: { pieces: editor.pieces, turn: editor.turn }, actions: [],
  });
}
