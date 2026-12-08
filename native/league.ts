import { leaderboards, matchmaking, sessions, type LeaderboardEntry, type MatchTicket, type Session } from "starhermit:platform";

export const league = {
  ticket: null as MatchTicket | null,
  error: false,
  busy: false,
  matches: [] as Session[],
  rows: { weekly: [], monthly: [] } as Record<"weekly" | "monthly", LeaderboardEntry[]>,
  period: "weekly" as "weekly" | "monthly",
  loading: false,
  standingsError: false,
};
let generation = 0;
let timer: ReturnType<typeof setTimeout> | null = null;
let matchFound: ((id: string) => void) | null = null;

function publish(ticket: MatchTicket | null, openMatch = true): void {
  league.ticket = ticket;
  if (openMatch && ticket?.status === "matched" && ticket.sessionId !== null) {
    const found = matchFound;
    if (found) {
      matchFound = null;
      found(ticket.sessionId);
    }
  }
}

export function closeRatedLobby(): void {
  generation++;
  matchFound = null;
  if (timer !== null) clearTimeout(timer);
  timer = null;
  if (league.ticket?.status === "queued") void matchmaking.cancel().catch(() => undefined);
  league.ticket = null;
  league.busy = false;
}

export function openRatedLobby(found: (id: string) => void): void {
  closeRatedLobby();
  matchFound = found;
  league.error = false;
  league.matches = [];
  const token = generation;
  void sessions.list().then((items) => {
    if (generation === token) league.matches = items.filter((game) => game.status === "active" && game.players.length >= 2);
  }, () => {});
  void pollTicket(token);
}

async function pollTicket(token: number): Promise<void> {
  if (token !== generation || !matchFound) return;
  if (!league.busy) {
    try {
      const current = await matchmaking.ticket();
      if (token === generation && !league.busy) publish(current, league.ticket?.status === "queued");
    } catch { /* the next poll retries a temporary connection failure */ }
  }
  if (token === generation) timer = setTimeout(() => { void pollTicket(token); }, 1500);
}

async function ticketAction(fn: () => Promise<MatchTicket | null>): Promise<void> {
  if (league.busy || !matchFound) return;
  const token = generation;
  league.busy = true;
  league.error = false;
  try {
    const ticket = await fn();
    if (token === generation) publish(ticket);
    else if (ticket?.status === "queued") {
      void matchmaking.ticket().then((current) => {
        if (current?.ticketId === ticket.ticketId && current.status === "queued") return matchmaking.cancel();
      }).catch(() => undefined);
    }
  } catch { if (token === generation) league.error = true; }
  finally { if (token === generation) league.busy = false; }
}

export function seekRated(): void { void ticketAction(() => matchmaking.enqueue(["duel"])); }
export function cancelRated(): void { void ticketAction(async () => { await matchmaking.cancel(); return null; }); }
export function resumeRated(id: string): void { matchFound?.(id); }

export async function refreshStandings(): Promise<void> {
  if (league.loading) return;
  league.loading = true;
  league.standingsError = false;
  try {
    const boards = await leaderboards.list();
    const entries = await Promise.all((["weekly", "monthly"] as const).map(async (period) => {
      const board = boards.find((row) => row.key === period + "-league");
      return board ? (await leaderboards.entries(board.id, { pageSize: 25 })).items : [];
    }));
    league.rows = { weekly: entries[0]!, monthly: entries[1]! };
  } catch { league.standingsError = true; }
  finally { league.loading = false; }
}
