import { friends, sessions, type Session, type SessionInvite } from "starhermit:platform";

export const correspondence = {
  active: [] as Session[],
  incoming: [] as SessionInvite[],
  outgoing: [] as SessionInvite[],
  friends: [] as { userId: string; username: string }[],
  loading: true,
  busy: false,
  error: false,
};

let generation = 0;
let timer: ReturnType<typeof setTimeout> | null = null;

export function closeCorrespondence(): void {
  generation++;
  if (timer !== null) clearTimeout(timer);
  timer = null;
}

export function openCorrespondence(): void {
  closeCorrespondence();
  Object.assign(correspondence, { active: [], incoming: [], outgoing: [], friends: [], loading: true, busy: false, error: false });
  const token = generation;
  void friends.list().then((rows) => { if (token === generation) correspondence.friends = rows; }, () => undefined);
  void checkCorrespondence(token);
}

async function checkCorrespondence(token: number): Promise<void> {
  try {
    const [games, invites] = await Promise.all([sessions.list(), sessions.invites()]);
    if (token !== generation) return;
    correspondence.error = false;
    correspondence.active = games.filter((game) => game.status === "active" && game.players.length > 1);
    correspondence.incoming = invites.incoming;
    correspondence.outgoing = invites.outgoing.filter((invite) => invite.status === "pending");
  } catch { if (token === generation) correspondence.error = true; }
  finally {
    if (token === generation) {
      correspondence.loading = false;
      timer = setTimeout(() => { void checkCorrespondence(token); }, 5000);
    }
  }
}

export async function inviteCorrespondence(userId: string): Promise<void> {
  if (correspondence.busy) return;
  const token = generation;
  correspondence.error = false;
  correspondence.busy = true;
  try {
    const sent = await sessions.invite(userId);
    if (token === generation) correspondence.outgoing = [...correspondence.outgoing, sent];
  } catch { if (token === generation) correspondence.error = true; }
  finally { if (token === generation) correspondence.busy = false; }
}

export async function answerCorrespondence(inviteId: string, accepted: boolean): Promise<string | null> {
  if (correspondence.busy) return null;
  const token = generation;
  correspondence.busy = true;
  correspondence.error = false;
  try {
    let id: string | null = null;
    if (accepted) id = await sessions.acceptInvite(inviteId);
    else await sessions.declineInvite(inviteId);
    if (token !== generation) return null;
    correspondence.incoming = correspondence.incoming.filter((invite) => invite.inviteId !== inviteId);
    return id;
  } catch { if (token === generation) correspondence.error = true; return null; }
  finally { if (token === generation) correspondence.busy = false; }
}
