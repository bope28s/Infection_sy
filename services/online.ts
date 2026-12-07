import { supabase } from '../lib/supabase';
import { CellState, Player } from '../types';

/**
 * 온라인 대전 동기화 (단일 방 테이블 infection_rooms)
 *
 * - 방 하나(행 하나)를 두 기기가 함께 본다. 상태는 waiting → playing → finished → closed.
 * - 게임 상태는 "지금 차례인 기기"만 서버 검증(seq/current)을 통과해 쓸 수 있다.
 * - 방은 지우지 않고 status='closed'로 닫는다. 전적(pvp_matches)은 서버 RPC가 딱 한 번만 남긴다.
 * - 새로고침하면 localStorage의 방 코드로 복귀한다.
 */

export type RoomStatus = 'waiting' | 'playing' | 'finished' | 'closed';

export interface RoomPlayer {
  id: string;
  name: string;
  seat: Player;
  joinedAt?: number;
}

export interface OnlineState {
  board: CellState[][];
  current: Player;
  seq: number;
  turn: number;
  turnStartedAt: number;
  over: boolean;
  winner: Player | null;
  draw: boolean;
}

export interface InfectionRoom {
  code: string;
  status: RoomStatus;
  host_id: string | null;
  players: RoomPlayer[];
  state: OnlineState | null;
  created_at: string;
  updated_at: string;
}

export const TURN_MS = 20000;

const ROOM_SESSION_KEY = 'infection-sy-online-room';
const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const STALE_WAITING_MS = 2 * 60 * 60 * 1000;

/* ---------------------------------------------------------------- 세션 저장 */

export function saveRoomSession(code: string, playerId: string): void {
  try {
    localStorage.setItem(ROOM_SESSION_KEY, JSON.stringify({ code, playerId }));
  } catch {
    /* ignore */
  }
}

export function readRoomSession(): { code: string; playerId: string } | null {
  try {
    const raw = JSON.parse(localStorage.getItem(ROOM_SESSION_KEY) || 'null');
    if (raw && typeof raw.code === 'string' && typeof raw.playerId === 'string') {
      return { code: raw.code, playerId: raw.playerId };
    }
  } catch {
    /* ignore */
  }
  return null;
}

export function clearRoomSession(): void {
  try {
    localStorage.removeItem(ROOM_SESSION_KEY);
  } catch {
    /* ignore */
  }
}

/* ---------------------------------------------------------------- 유틸 */

export function makeRoomCode(): string {
  let out = '';
  for (let i = 0; i < 6; i++) {
    out += CODE_CHARS.charAt(Math.floor(Math.random() * CODE_CHARS.length));
  }
  return out;
}

export function makeInitialState(board: CellState[][]): OnlineState {
  return {
    board,
    current: 1,
    seq: 0,
    turn: 1,
    turnStartedAt: Date.now(),
    over: false,
    winner: null,
    draw: false
  };
}

function normalizeRoom(row: any): InfectionRoom {
  const players = Array.isArray(row.players) ? row.players : [];
  return {
    code: String(row.code),
    status: row.status as RoomStatus,
    host_id: row.host_id ?? null,
    players: players.map((p: any) => ({
      id: p.id,
      name: p.name || '',
      seat: (p.seat === 2 ? 2 : 1) as Player,
      joinedAt: p.joinedAt
    })),
    state: row.state
      ? {
          board: row.state.board as CellState[][],
          current: (row.state.current === 2 ? 2 : 1) as Player,
          seq: Number(row.state.seq || 0),
          turn: Number(row.state.turn || 0),
          turnStartedAt: Number(row.state.turnStartedAt || 0),
          over: !!row.state.over,
          winner: row.state.winner === 1 || row.state.winner === 2 ? (row.state.winner as Player) : null,
          draw: !!row.state.draw
        }
      : null,
    created_at: row.created_at,
    updated_at: row.updated_at
  };
}

function roomErrorMessage(error: any, fallback: string): string {
  const message = String(error?.message || '');
  if (/Failed to fetch|NetworkError|Load failed|network/i.test(message)) {
    return '인터넷 연결을 확인해 주세요.';
  }
  if (/duplicate|23505/i.test(message)) {
    return fallback;
  }
  return message ? `${fallback} (${message.slice(0, 60)})` : fallback;
}

/* ---------------------------------------------------------------- 조회 */

export async function fetchRoom(code: string): Promise<InfectionRoom | null> {
  const { data, error } = await supabase
    .from('infection_rooms')
    .select('*')
    .eq('code', code.toUpperCase())
    .maybeSingle();
  if (error) throw error;
  return data ? normalizeRoom(data) : null;
}

/* ---------------------------------------------------------------- 방 만들기 */

export async function createRoom(me: { id: string; name: string }): Promise<InfectionRoom> {
  const players: RoomPlayer[] = [{ id: me.id, name: me.name, seat: 1, joinedAt: Date.now() }];
  let lastError: any = null;

  for (let attempt = 0; attempt < 6; attempt++) {
    const code = makeRoomCode();
    const now = new Date().toISOString();
    const { data, error } = await supabase
      .from('infection_rooms')
      .insert({ code, status: 'waiting', host_id: me.id, players, state: null, updated_at: now })
      .select('*')
      .maybeSingle();

    if (!error && data) {
      return normalizeRoom(data);
    }
    lastError = error || lastError;

    // 코드가 겹쳤다면: 오래된(2시간 넘은 대기방이거나 끝난) 방은 덮어써서 재사용한다.
    const existing = await fetchRoom(code).catch(() => null);
    if (existing) {
      const age = Date.now() - new Date(existing.updated_at).getTime();
      const busy = existing.status === 'waiting' && age < STALE_WAITING_MS;
      if (!busy) {
        const { data: reused, error: reuseError } = await supabase
          .from('infection_rooms')
          .update({ status: 'waiting', host_id: me.id, players, state: null, updated_at: now })
          .eq('code', code)
          .select('*')
          .maybeSingle();
        if (!reuseError && reused) return normalizeRoom(reused);
        lastError = reuseError || lastError;
      }
    }
  }

  throw new Error(roomErrorMessage(lastError, '방을 만들지 못했어요. 잠시 뒤 다시 시도해 주세요.'));
}

/* ---------------------------------------------------------------- 방 들어가기 */

export async function joinRoom(code: string, me: { id: string; name: string }): Promise<InfectionRoom> {
  const cleanCode = code.trim().toUpperCase();
  const room = await fetchRoom(cleanCode);
  if (!room) throw new Error('없는 방 코드예요. 코드를 다시 확인해 주세요.');
  if (room.players.some((p) => p.id === me.id)) return room;
  if (room.status !== 'waiting') throw new Error('이미 시작되었거나 끝난 방이에요.');
  if (room.players.length >= 2) throw new Error('방이 이미 가득 찼어요.');

  const seat: Player = room.players.some((p) => p.seat === 1) ? 2 : 1;
  const next = [...room.players, { id: me.id, name: me.name, seat, joinedAt: Date.now() }];

  const { data, error } = await supabase
    .from('infection_rooms')
    .update({ players: next, updated_at: new Date().toISOString() })
    .eq('code', cleanCode)
    .eq('status', 'waiting')
    .select('*')
    .maybeSingle();

  if (error) throw new Error(roomErrorMessage(error, '방에 들어가지 못했어요.'));
  if (!data) throw new Error('방이 방금 시작되었거나 닫혔어요.');

  const joined = normalizeRoom(data);
  if (!joined.players.some((p) => p.id === me.id)) {
    throw new Error('자리가 겹쳤어요. 다시 한 번 눌러 주세요.');
  }
  if (joined.players.length > 2) throw new Error('방이 이미 가득 찼어요.');
  return joined;
}

/* ---------------------------------------------------------------- 게임 시작 (방장 1회) */

export async function startRoom(code: string, state: OnlineState): Promise<InfectionRoom | null> {
  const { data, error } = await supabase
    .from('infection_rooms')
    .update({ status: 'playing', state, updated_at: new Date().toISOString() })
    .eq('code', code)
    .eq('status', 'waiting')
    .select('*')
    .maybeSingle();
  if (error) throw new Error(roomErrorMessage(error, '게임을 시작하지 못했어요.'));
  return data ? normalizeRoom(data) : null;
}

/* ---------------------------------------------------------------- 상태 쓰기 (차례 기기만) */

export async function publishState(
  code: string,
  mover: Player,
  expectedSeq: number,
  state: OnlineState
): Promise<{ ok: boolean; reason?: string }> {
  const { data, error } = await supabase.rpc('publish_infection_state', {
    p_code: code,
    p_mover: mover,
    p_expected_seq: expectedSeq,
    p_state: state
  });
  if (error) throw new Error(roomErrorMessage(error, '게임 상태를 저장하지 못했어요.'));
  return (data || { ok: false }) as { ok: boolean; reason?: string };
}

/* ---------------------------------------------------------------- 종료 (전적 1회) */

export async function finishRoom(
  code: string,
  state: OnlineState
): Promise<{ ok: boolean; saved?: boolean; draw?: boolean; winner_seat?: Player }> {
  const { data, error } = await supabase.rpc('finish_infection_room', {
    p_code: code,
    p_state: state
  });
  if (error) throw new Error(roomErrorMessage(error, '경기 결과를 저장하지 못했어요.'));
  return (data || { ok: false }) as { ok: boolean; saved?: boolean; draw?: boolean; winner_seat?: Player };
}

/* ---------------------------------------------------------------- 나가기 */

export async function leaveRoom(code: string, playerId: string): Promise<void> {
  const room = await fetchRoom(code);
  if (!room) return;
  if (room.status === 'closed' || room.status === 'finished') return;
  if (!room.players.some((p) => p.id === playerId)) return;

  const now = new Date().toISOString();
  if (room.host_id === playerId || room.status === 'playing') {
    // 방장이 나가거나 게임 중에 나가면 방을 닫는다 (행은 남겨 기록·오염 방지)
    await supabase
      .from('infection_rooms')
      .update({ status: 'closed', updated_at: now })
      .eq('code', code)
      .neq('status', 'finished');
  } else {
    const rest = room.players.filter((p) => p.id !== playerId);
    await supabase
      .from('infection_rooms')
      .update({ players: rest, updated_at: now })
      .eq('code', code)
      .eq('status', 'waiting');
  }
}

/* ---------------------------------------------------------------- 실시간 구독 (방당 1개) */

export function subscribeRoom(
  code: string,
  onRoom: (room: InfectionRoom) => void,
  onStatus?: (status: string) => void
): () => void {
  const channel = supabase
    .channel(`infection-room-${code}`)
    .on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'infection_rooms', filter: `code=eq.${code}` },
      (payload: any) => {
        if (payload?.new?.code) onRoom(normalizeRoom(payload.new));
      }
    )
    .subscribe((status: string) => {
      onStatus?.(status);
    });

  return () => {
    try {
      supabase.removeChannel(channel);
    } catch {
      /* ignore */
    }
  };
}
