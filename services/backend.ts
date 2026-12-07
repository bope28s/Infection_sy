import { supabase } from '../lib/supabase';

// 타입 정의
export interface PlayerRecord {
  id: string;
  nickname: string;
  pvp_wins: number;
  point_score: number;
  is_online?: boolean;
  created_at: string;
  updated_at: string;
}

export interface RankingEntry {
  nickname: string;
  score: number;
  rank: number;
  medal?: 'gold' | 'silver' | 'bronze';
  level: number;
}

/**
 * 닉네임으로 플레이어를 가져오거나 새로 만든다.
 *
 * 예전에는 is_online + updated_at(1분)으로 중복 접속을 막았지만,
 * 하트비트도 로그아웃 호출도 없어 "방금 게임을 끝낸 본인"이 자기 닉네임으로
 * 다시 들어오지 못하는 문제가 있었다. 이제 is_online은 표시용일 뿐 접속을 막지 않는다.
 */
export async function getOrCreatePlayer(nickname: string): Promise<PlayerRecord> {
  const clean = nickname.trim();

  const { data: existing, error: fetchError } = await supabase
    .from('players')
    .select('*')
    .eq('nickname', clean)
    .maybeSingle();

  if (fetchError) {
    throw new Error(`플레이어 조회 실패: ${fetchError.message}`);
  }

  if (existing) {
    const { data: updated, error: updateError } = await supabase
      .from('players')
      .update({ is_online: true })
      .eq('id', existing.id)
      .select()
      .single();

    if (updateError) {
      return { ...(existing as PlayerRecord), is_online: true };
    }
    return updated as PlayerRecord;
  }

  const { data: created, error: createError } = await supabase
    .from('players')
    .insert({ nickname: clean, is_online: true })
    .select()
    .single();

  if (createError) {
    // 같은 닉네임이 동시에 만들어졌으면 다시 읽어서 사용한다.
    if (createError.code === '23505') {
      const { data: again } = await supabase
        .from('players')
        .select('*')
        .eq('nickname', clean)
        .maybeSingle();
      if (again) return again as PlayerRecord;
    }
    throw new Error(`플레이어 생성 실패: ${createError.message}`);
  }

  return created as PlayerRecord;
}

// 접속 표시를 내린다 (실패해도 게임 진행에는 영향 없음)
export async function logoutPlayer(playerId: string): Promise<void> {
  const { error } = await supabase
    .from('players')
    .update({ is_online: false })
    .eq('id', playerId);

  if (error) {
    console.error('로그아웃 처리 실패:', error);
  }
}

// AI 게임 결과 저장
export async function saveAIMatch(
  playerId: string,
  difficulty: number,
  won: boolean
): Promise<void> {
  // 난이도별 점수 계산 (2^difficulty)
  const points = won ? Math.pow(2, difficulty) : 0;

  const { error: matchError } = await supabase
    .from('ai_matches')
    .insert({
      player_id: playerId,
      difficulty,
      won,
      points
    })
    .select();

  if (matchError) {
    console.error('AI match record save error:', matchError);
    throw new Error(`AI 매치 기록 저장 실패: ${matchError.message}`);
  }

  // 승리한 경우에만 포인트리그 점수 증가
  if (!won) return;

  const { data: player, error: fetchError } = await supabase
    .from('players')
    .select('point_score')
    .eq('id', playerId)
    .single();

  if (fetchError) {
    throw new Error(`플레이어 조회 실패: ${fetchError.message}`);
  }

  if (!player) {
    throw new Error(`플레이어를 찾을 수 없습니다: ${playerId}`);
  }

  const newScore = (player.point_score || 0) + points;
  const { error: updateError } = await supabase
    .from('players')
    .update({ point_score: newScore })
    .eq('id', playerId);

  if (updateError) {
    throw new Error(`포인트 업데이트 실패: ${updateError.message}`);
  }
}

// 레벨 계산 함수
export function calculateLevel(rank: number, totalPlayers: number): number {
  if (totalPlayers === 0) return 0;

  // 백분율 계산 (버림 처리)
  const percentage = Math.floor((rank / totalPlayers) * 100);

  // 레벨 결정
  if (percentage <= 5) return 9;      // 상위 5%
  if (percentage <= 10) return 8;    // 상위 5~10%
  if (percentage <= 20) return 7;    // 상위 10~20%
  if (percentage <= 30) return 6;    // 상위 20~30%
  if (percentage <= 50) return 5;    // 상위 30~50%
  if (percentage <= 70) return 4;    // 상위 50~70%
  if (percentage <= 80) return 3;    // 상위 70~80%
  if (percentage <= 90) return 2;    // 상위 80~90%
  if (percentage <= 95) return 1;    // 상위 90~95%
  return 0;                           // 상위 95~100%
}

// 플레이어 레벨 조회
export async function getPlayerLevel(playerId: string, league: 'pvp' | 'point'): Promise<number> {
  const rank = await getPlayerRank(playerId, league);
  if (rank === -1) return 0;

  // 전체 참여자 수 가져오기
  const { count: totalCount } = await supabase
    .from('players')
    .select('*', { count: 'exact', head: true });

  const totalPlayers = totalCount || 0;
  return calculateLevel(rank, totalPlayers);
}

// 다승리그 랭킹 조회
export async function getPVPRanking(limit: number = 100): Promise<RankingEntry[]> {
  // 전체 참여자 수 가져오기
  const { count: totalCount } = await supabase
    .from('players')
    .select('*', { count: 'exact', head: true });

  const totalPlayers = totalCount || 0;

  const { data, error } = await supabase
    .from('players')
    .select('nickname, pvp_wins')
    .order('pvp_wins', { ascending: false })
    .limit(limit);

  if (error) {
    throw new Error(`랭킹 조회 실패: ${error.message}`);
  }

  if (!data || data.length === 0) {
    return [];
  }

  // 동점자 처리: 같은 점수는 같은 등수로 표시
  const result: RankingEntry[] = [];
  let currentRank = 1;

  for (let index = 0; index < data.length; index++) {
    const player = data[index];
    const score = player.pvp_wins || 0;

    // 첫 번째 플레이어는 항상 1등
    if (index === 0) {
      const medal = currentRank === 1 ? 'gold' : currentRank === 2 ? 'silver' : currentRank === 3 ? 'bronze' : undefined;
      const level = calculateLevel(currentRank, totalPlayers);
      result.push({
        nickname: player.nickname,
        score: score,
        rank: currentRank,
        medal: medal,
        level: level
      });
      continue;
    }

    // 이전 플레이어의 점수와 비교
    const previousScore = data[index - 1].pvp_wins || 0;

    // 점수가 다르면 등수 업데이트 (현재 인덱스 + 1)
    if (score !== previousScore) {
      currentRank = index + 1;
    }
    // 점수가 같으면 currentRank 유지 (동점자)

    // 메달은 실제 등수 기준 (1, 2, 3등만)
    const medal = currentRank === 1 ? 'gold' : currentRank === 2 ? 'silver' : currentRank === 3 ? 'bronze' : undefined;
    const level = calculateLevel(currentRank, totalPlayers);

    result.push({
      nickname: player.nickname,
      score: score,
      rank: currentRank,
      medal: medal,
      level: level
    });
  }

  // 동점자는 알파벳 오름차순으로 정렬
  return result.sort((a, b) => {
    if (a.rank !== b.rank) {
      return a.rank - b.rank;
    }
    return a.nickname.localeCompare(b.nickname, 'ko', { sensitivity: 'base' });
  });
}

// 포인트리그 랭킹 조회
export async function getPointRanking(limit: number = 100): Promise<RankingEntry[]> {
  // 전체 참여자 수 가져오기
  const { count: totalCount } = await supabase
    .from('players')
    .select('*', { count: 'exact', head: true });

  const totalPlayers = totalCount || 0;

  const { data, error } = await supabase
    .from('players')
    .select('nickname, point_score')
    .order('point_score', { ascending: false })
    .limit(limit);

  if (error) {
    throw new Error(`랭킹 조회 실패: ${error.message}`);
  }

  if (!data || data.length === 0) {
    return [];
  }

  // 동점자 처리: 같은 점수는 같은 등수로 표시
  const result: RankingEntry[] = [];
  let currentRank = 1;

  for (let index = 0; index < data.length; index++) {
    const player = data[index];
    const score = player.point_score || 0;

    // 첫 번째 플레이어는 항상 1등
    if (index === 0) {
      const medal = currentRank === 1 ? 'gold' : currentRank === 2 ? 'silver' : currentRank === 3 ? 'bronze' : undefined;
      const level = calculateLevel(currentRank, totalPlayers);
      result.push({
        nickname: player.nickname,
        score: score,
        rank: currentRank,
        medal: medal,
        level: level
      });
      continue;
    }

    // 이전 플레이어의 점수와 비교
    const previousScore = data[index - 1].point_score || 0;

    // 점수가 다르면 등수 업데이트 (현재 인덱스 + 1)
    if (score !== previousScore) {
      currentRank = index + 1;
    }
    // 점수가 같으면 currentRank 유지 (동점자)

    // 메달은 실제 등수 기준 (1, 2, 3등만)
    const medal = currentRank === 1 ? 'gold' : currentRank === 2 ? 'silver' : currentRank === 3 ? 'bronze' : undefined;
    const level = calculateLevel(currentRank, totalPlayers);

    result.push({
      nickname: player.nickname,
      score: score,
      rank: currentRank,
      medal: medal,
      level: level
    });
  }

  // 동점자는 알파벳 오름차순으로 정렬
  return result.sort((a, b) => {
    if (a.rank !== b.rank) {
      return a.rank - b.rank;
    }
    return a.nickname.localeCompare(b.nickname, 'ko', { sensitivity: 'base' });
  });
}

// 특정 플레이어의 랭킹 위치 찾기
export async function getPlayerRank(playerId: string, league: 'pvp' | 'point'): Promise<number> {
  const column = league === 'pvp' ? 'pvp_wins' : 'point_score';

  // 플레이어의 점수 가져오기
  const { data: player } = await supabase
    .from('players')
    .select(column)
    .eq('id', playerId)
    .single();

  if (!player) {
    return -1;
  }

  const playerScore =
    league === 'pvp'
      ? (player as { pvp_wins: number }).pvp_wins || 0
      : (player as { point_score: number }).point_score || 0;

  // 더 높은 점수를 가진 플레이어 수 세기
  const { count, error } = await supabase
    .from('players')
    .select('*', { count: 'exact', head: true })
    .gt(column, playerScore);

  if (error) {
    throw new Error(`랭킹 조회 실패: ${error.message}`);
  }

  return (count || 0) + 1;
}
