import test from 'node:test';
import assert from 'node:assert/strict';
import { HostedSessionClient } from '../js/core/hosted.js';
import { legalActions } from '../js/rules/engine.js';
import { fakePlatform, ScriptSession } from './fake-platform.mjs';

const names = ['Ash', 'Briar', 'Cedar', 'Dahlia'];
const sync = () => new Promise((resolve) => setImmediate(resolve));

async function roomEvent(kind, field = 3) {
  const hub = fakePlatform();
  const transport = names.slice(0, field).map((name, i) => hub.adapter('p' + i, name));
  const make = await HostedSessionClient.create(transport[0], {
    ruleset: 'duel', name: names[0], listed: false, event: kind, minutes: 5, seats: 4,
  });
  assert.ok(make.ok);
  const host = make.client;
  host.connect();
  const clients = [host];
  for (let i = 1; i < field; i++) {
    const invite = await transport[0].inviteToRoom(host.roomId, transport[i].userId);
    const guest = await HostedSessionClient.acceptInvite(transport[i], invite.data.id);
    assert.ok(guest.ok);
    clients.push(guest.client);
    guest.client.connect();
  }
  await sync();
  if (field < 4) assert.ok((await host.startGame()).ok);
  await sync();
  return { hub, clients, transport };
}

test('a timed arena scores a result, pairs a waiting player next and ends at the deadline', async () => {
  const { hub, clients, transport } = await roomEvent('arena');
  const [host, guest, waiting] = clients;
  assert.equal(host.event.kind, 'arena');
  assert.equal(guest.event.boards[0].id, 1);
  assert.equal(waiting.openEventBoard(1), false);
  assert.equal(hub.room.session.send(transport[2].userId, { type: 'event-select', eventBoard: 1 }).error, 'not-seated');

  assert.ok(host.openEventBoard(1));
  assert.ok(guest.openEventBoard(1));
  await sync();
  assert.equal(host.state.ply, 0);
  assert.equal(guest.state.ply, 0);
  const mover = host.isMyTurn() ? host : guest;
  assert.ok((await mover.submit(legalActions(mover.state)[0])).ok);
  await sync();
  assert.equal(host.state.ply, 1);
  assert.equal(guest.state.ply, 1);
  const wrong = hub.room.session.send(transport[0].userId, { type: 'act', eventBoard: 1, logLength: 0, action: { type: 'resign' } });
  assert.equal(wrong.error, 'position-changed');

  assert.ok((await guest.submit({ type: 'resign' })).ok);
  await sync();
  assert.equal(host.event.players[0].id, transport[0].userId);
  assert.equal(host.event.players[0].points, 2);
  assert.equal(guest.result.winner, host.seat);
  assert.equal(hub.room.session.eloUpdates.length, 0);
  hub.tick(6000);
  await sync();
  const next = host.event.boards.find((b) => !b.over);
  assert.ok(next.players.includes(transport[2].userId));
  assert.notEqual(next.id, 1);
  // Give the new board valid gameplay input, then expire the event before its side clock.
  hub.room.session.now = host.event.until - 1000;
  const current = hub.room.session.state.boards.find((b) => b.id === next.id);
  current.turnAt = hub.room.session.now;
  hub.tick(1000);
  await sync();
  assert.equal(host.event.finished, true);
  assert.equal(host.event.boards.find((b) => b.id === next.id).reason, 'event-time');
  assert.equal(hub.room.result.standings[0].points, 2);
  assert.equal(hub.room.result.ranked, false);
});

test('the simul host switches independent live boards and a reconnect restores both', async () => {
  const { hub, clients, transport } = await roomEvent('simul');
  const [host, first, next] = clients;
  assert.deepEqual(host.event.boards.map((b) => b.id), [1, 2]);
  assert.equal(host.event.host, transport[0].userId);
  assert.ok(host.openEventBoard(1));
  assert.ok(first.openEventBoard(1));
  assert.ok(next.openEventBoard(2));
  await sync();
  assert.ok(host.isMyTurn());
  assert.ok((await host.submit(legalActions(host.state)[0])).ok);
  await sync();
  assert.equal(first.state.ply, 1);
  assert.equal(next.state.ply, 0);
  assert.equal(hub.room.session.send(transport[1].userId, { type: 'act', eventBoard: 2, logLength: 0, action: { type: 'resign' } }).error, 'not-seated');
  assert.ok(host.openEventBoard(2));
  await sync();
  assert.equal(host.state.ply, 0);
  assert.ok(next.isMyTurn());
  assert.ok((await next.submit(legalActions(next.state)[0])).ok);
  await sync();
  assert.equal(host.state.ply, 1);
  assert.ok(host.isMyTurn());
  assert.ok((await host.submit(legalActions(host.state)[0])).ok);
  await sync();
  assert.equal(next.state.ply, 2);

  const rejoined = HostedSessionClient.forSession(transport[0], host.sessionId);
  rejoined.connect();
  await sync();
  assert.ok(rejoined.openEventBoard(1));
  await sync();
  assert.equal(rejoined.state.ply, 1);
  assert.equal(rejoined.boardHistory().length, 1);
  assert.match(rejoined.boardHistory()[0].render(), /Ash piece/);
  assert.ok(rejoined.openEventBoard(2));
  await sync();
  assert.equal(rejoined.state.ply, 2);
  assert.equal(rejoined.boardHistory().length, 2);
  assert.match(rejoined.boardHistory()[0].render(), /Cedar piece/);

  assert.ok((await first.submit({ type: 'resign' })).ok);
  await sync();
  assert.equal(rejoined.event.finished, false);
  assert.ok((await next.submit({ type: 'resign' })).ok);
  await sync();
  assert.equal(rejoined.event.finished, true);
  assert.equal(hub.room.result.standings[0].wins, 2);
  assert.equal(hub.room.result.ranked, false);
});

test('an event cannot start with two people or a duplicate roster', () => {
  const players = [{ id: 'a', name: 'A' }, { id: 'b', name: 'B' }];
  const seats = players.map((p, slot) => ({ userId: p.id, name: p.name, slot }));
  for (const roster of [seats, [...seats, seats[0]]]) {
    const s = new ScriptSession({ players, room: { roomId: 'private', metadata: { event: 'arena' }, roster } });
    assert.equal(s.create().error, 'event-field-size');
  }
});

test('an arena draw gives each player one point and does not score its other board', async () => {
  const { hub, clients } = await roomEvent('arena', 4);
  const [host, guest, other] = clients;
  assert.ok(host.openEventBoard(1));
  assert.ok(guest.openEventBoard(1));
  assert.ok(other.openEventBoard(2));
  await sync();
  const turn = host.isMyTurn() ? host : guest;
  const waiting = turn === host ? guest : host;
  assert.ok((await turn.submit({ type: 'offerDraw' })).ok);
  await sync();
  assert.ok((await waiting.submit({ type: 'acceptDraw' })).ok);
  await sync();
  assert.deepEqual(host.event.players.map((p) => p.points), [1, 1, 0, 0]);
  assert.deepEqual(host.event.players.map((p) => p.draws), [1, 1, 0, 0]);
  assert.equal(other.state.ply, 0);
  assert.equal(other.result, null);
  assert.equal(hub.room.result, null);
});
