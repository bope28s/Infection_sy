import React, { useState, useEffect, useCallback } from 'react';
import { GameState, GameConfig, Position, Player, Move, CellState } from './types';
import { initializeBoard, getValidMoves, executeMove, countScore, checkGameOver, getBestMove } from './services/gameLogic';
import { soundService } from './services/sound';
import { getOrCreatePlayer, saveAIMatch, PlayerRecord, getPlayerRank, getPlayerLevel } from './services/backend';
import {
  InfectionRoom,
  OnlineState,
  TURN_MS,
  createRoom,
  fetchRoom,
  joinRoom,
  leaveRoom,
  makeInitialState,
  publishState,
  finishRoom,
  readRoomSession,
  saveRoomSession,
  clearRoomSession,
  startRoom,
  subscribeRoom
} from './services/online';
import Board from './components/Board';
import Character from './components/Character';
import SplashScreen from './components/SplashScreen';
import Tutorial from './components/Tutorial';
import Ranking from './components/Ranking';
import OnlineRoomComponent from './components/OnlineRoom';
import CopyLinkButton from './components/CopyLinkButton';
import { motion, AnimatePresence } from 'framer-motion';
import { Users, Cpu, ArrowRight, Volume2, VolumeX, HelpCircle, Trophy } from 'lucide-react';

// 개발 모드에서만 로깅 활성화
const isDev = import.meta.env.DEV;
const debugLog = (...args: any[]) => {
  if (isDev) {
    console.log(...args);
  }
};

const PLAYER_STORAGE_KEY = 'super-germ-battle-player';

const readStoredPlayer = (): PlayerRecord | null => {
  try {
    const rawPlayer = localStorage.getItem(PLAYER_STORAGE_KEY);
    return rawPlayer ? JSON.parse(rawPlayer) as PlayerRecord : null;
  } catch (error) {
    console.warn('Failed to restore saved player:', error);
    localStorage.removeItem(PLAYER_STORAGE_KEY);
    return null;
  }
};

const saveStoredPlayer = (player: PlayerRecord) => {
  try {
    localStorage.setItem(PLAYER_STORAGE_KEY, JSON.stringify(player));
  } catch (error) {
    console.warn('Failed to save player:', error);
  }
};

const clearStoredPlayer = () => {
  localStorage.removeItem(PLAYER_STORAGE_KEY);
};

// 수를 둔 뒤의 상태: 상대가 못 두면 한 번 쉬고, 둘 다 못 두면 점수로 종료한다.
type StepResult = { current: Player; over: boolean; winner: Player | null; draw: boolean };
const stepAfterMove = (board: CellState[][], mover: Player): StepResult => {
  const check = checkGameOver(board);
  if (check.isOver) {
    return {
      current: mover,
      over: true,
      winner: check.winner === 'draw' ? null : check.winner,
      draw: check.winner === 'draw'
    };
  }
  const next: Player = mover === 1 ? 2 : 1;
  if (getValidMoves(board, next).length > 0) {
    return { current: next, over: false, winner: null, draw: false };
  }
  if (getValidMoves(board, mover).length > 0) {
    return { current: mover, over: false, winner: null, draw: false };
  }
  const scores = countScore(board);
  const winner: Player | null = scores[1] > scores[2] ? 1 : scores[2] > scores[1] ? 2 : null;
  return { current: mover, over: true, winner, draw: winner === null };
};

const App: React.FC = () => {
  // --- State ---
  const restoredPlayer = React.useMemo(() => readStoredPlayer(), []);
  const [loading, setLoading] = useState(true); // Splash screen state
  const [currentPlayer, setCurrentPlayer] = useState<PlayerRecord | null>(restoredPlayer); // 현재 플레이어
  const [showNicknameInput, setShowNicknameInput] = useState(!restoredPlayer); // 닉네임 입력 모달
  const [config, setConfig] = useState<GameConfig | null>(null); // Null means Main Menu
  const [showDifficultySelect, setShowDifficultySelect] = useState(false);
  const [selectedDifficulty, setSelectedDifficulty] = useState(5);
  const [soundEnabled, setSoundEnabled] = useState(true);
  const [showTutorial, setShowTutorial] = useState(false);
  const [showRanking, setShowRanking] = useState(false);
  const [onlineRoom, setOnlineRoom] = useState<InfectionRoom | null>(null);
  const [onlineLobbyOpen, setOnlineLobbyOpen] = useState(false);
  const [onlineLink, setOnlineLink] = useState<'connecting' | 'subscribed' | 'poll' | 'offline'>('connecting');
  const [onlineBusy, setOnlineBusy] = useState(false);
  const [onlineError, setOnlineError] = useState<string | null>(null);

  const [gameState, setGameState] = useState<GameState>({
    board: [],
    currentPlayer: 1,
    winner: null,
    score: { 1: 0, 2: 0, empty: 0 },
    validMovesForCurrentPlayer: [],
    isGameOver: false
  });
  
  const [selectedPos, setSelectedPos] = useState<Position | null>(null);
  const [notification, setNotification] = useState<string | null>(null);
  const [player1Nickname, setPlayer1Nickname] = useState<string | null>(null);
  const [player2Nickname, setPlayer2Nickname] = useState<string | null>(null);
  const [player1Rank, setPlayer1Rank] = useState<number | null>(null);
  const [player2Rank, setPlayer2Rank] = useState<number | null>(null);
  const [player1Level, setPlayer1Level] = useState<number | null>(null);
  const [player2Level, setPlayer2Level] = useState<number | null>(null);
  const [turnRemaining, setTurnRemaining] = useState<number>(20); // 온라인 대전 남은 시간(초)

  // 최신 gameState를 참조하기 위한 ref
  const gameStateRef = React.useRef<GameState>(gameState);
  // 최신 온라인 방/게임 상태 참조 (구독 콜백·타이머에서 사용)
  const onlineRoomRef = React.useRef<InfectionRoom | null>(null);
  const onlineStateRef = React.useRef<OnlineState | null>(null);
  const mySeatRef = React.useRef<Player | null>(null);
  const finishSentRef = React.useRef<string>(''); // 방·수 단위 종료 저장 1회 가드
  const timeoutTurnRef = React.useRef<string>(''); // 턴 타임아웃 1회 가드
  const aiSavedRef = React.useRef<string>(''); // AI 전적 중복 저장 가드

  // gameState가 변경될 때마다 ref 업데이트
  React.useEffect(() => {
    gameStateRef.current = gameState;
  }, [gameState]);

  React.useEffect(() => {
    onlineRoomRef.current = onlineRoom;
  }, [onlineRoom]);

  const mySeat: Player | null = React.useMemo(() => {
    if (!onlineRoom || !currentPlayer) return null;
    return onlineRoom.players.find((p) => p.id === currentPlayer.id)?.seat ?? null;
  }, [onlineRoom, currentPlayer]);

  React.useEffect(() => {
    mySeatRef.current = mySeat;
  }, [mySeat]);

  const isOnlineGame = config?.mode === 'ONLINE' && !!onlineRoom;

  // 닉네임 입력 처리
  const handleNicknameSubmit = async (nickname: string) => {
    if (!nickname.trim()) {
      setNotification('닉네임을 입력해주세요.');
      setTimeout(() => setNotification(null), 2000);
      return;
    }
    try {
      const player = await getOrCreatePlayer(nickname.trim());
      setCurrentPlayer(player);
      saveStoredPlayer(player);
      setShowNicknameInput(false);
      soundService.playClick();
    } catch (error: any) {
      console.error('Nickname submit error:', error);
      const errorMessage = error.message || '닉네임 설정 실패';
      setNotification(errorMessage);
      // 중복 접속 오류는 더 오래 표시
      const displayTime = errorMessage.includes('접속 중') ? 4000 : 2000;
      setTimeout(() => setNotification(null), displayTime);
    }
  };

  // --- Sound Toggle ---
  const toggleSound = () => {
    const newState = !soundEnabled;
    setSoundEnabled(newState);
    soundService.toggle(newState);
    if (newState) soundService.playClick();
  };

  const changeNickname = async () => {
    soundService.playClick();
    if (onlineRoom && currentPlayer) {
      try {
        await leaveRoom(onlineRoom.code, currentPlayer.id);
      } catch (error) {
        console.error('Failed to leave room before changing nickname:', error);
      }
      clearRoomSession();
    }

    clearStoredPlayer();
    setCurrentPlayer(null);
    onlineStateRef.current = null;
    setOnlineRoom(null);
    onlineRoomRef.current = null;
    setOnlineLobbyOpen(false);
    setConfig(null);
    setShowRanking(false);
    setShowDifficultySelect(false);
    setShowNicknameInput(true);
  };

  // --- Initialization ---
  const prepareGame = (mode: 'AI' | 'PVP' | 'ONLINE') => {
    if (!currentPlayer) {
      setNotification('닉네임을 먼저 입력해주세요.');
      setTimeout(() => setNotification(null), 2000);
      return;
    }
    soundService.playClick();
    if (mode === 'AI') {
      setShowDifficultySelect(true);
    } else if (mode === 'ONLINE') {
      setOnlineError(null);
      setOnlineLobbyOpen(true);
    } else {
      startGame('PVP', 5); // Difficulty doesn't matter for PVP
    }
  };

  const startGame = (mode: 'AI' | 'PVP' | 'ONLINE', difficulty: number) => {
    soundService.playClick();
    aiSavedRef.current = '';
    finishSentRef.current = '';
    timeoutTurnRef.current = '';
    const newBoard = initializeBoard();
    setGameState({
      board: newBoard,
      currentPlayer: 1,
      winner: null,
      score: countScore(newBoard),
      validMovesForCurrentPlayer: getValidMoves(newBoard, 1),
      isGameOver: false
    });
    setConfig({ mode, difficulty });
    setShowDifficultySelect(false);
    setSelectedPos(null);
    setNotification("Game Start! Blue's Turn!");
    soundService.playPop();
    setTimeout(() => setNotification(null), 2000);
  };


  const returnToMenu = async () => {
    soundService.playClick();

    // 온라인 게임 중이면 방을 닫고(행은 남김) 세션을 지운다.
    if (onlineRoom && currentPlayer) {
      try {
        await leaveRoom(onlineRoom.code, currentPlayer.id);
      } catch (error) {
        console.error('Leave room failed:', error);
      }
      clearRoomSession();
    }

    onlineStateRef.current = null;
    setOnlineRoom(null);
    onlineRoomRef.current = null;
    setOnlineLobbyOpen(false);
    setConfig(null);
    setShowDifficultySelect(false);
    setSelectedPos(null);
  };


  // AI 전적 저장 (같은 판에서 두 번 저장하지 않도록 가드)
  const handleGameEnd = useCallback(async (
    winner: Player | 'draw' | null,
    _finalScore: { 1: number; 2: number; empty: number },
    gameConfig?: GameConfig | null,
    gamePlayer?: PlayerRecord | null
  ) => {
    setGameState(prev => (prev.isGameOver && prev.winner === winner ? prev : { ...prev, isGameOver: true, winner }));

    const configToUse = gameConfig ?? config;
    const playerToUse = gamePlayer ?? currentPlayer;
    if (!playerToUse || !configToUse) return;

    // 온라인 전적은 finish_infection_room RPC가 서버에서 한 번만 저장하고,
    // 로컬 2인 대전은 기록하지 않는다.
    if (configToUse.mode !== 'AI') return;
    if (winner !== 1) return;

    const key = `${playerToUse.id}:${configToUse.difficulty}`;
    if (aiSavedRef.current === key) return;
    aiSavedRef.current = key;

    try {
      await saveAIMatch(playerToUse.id, configToUse.difficulty, true);
    } catch (error) {
      console.error('AI match save failed:', error);
      setNotification('AI 게임 기록 저장 실패');
      setTimeout(() => setNotification(null), 3000);
    }
  }, [currentPlayer, config]);


  // --- Game Loop Helpers ---
  const advanceTurn = useCallback((currentBoard: CellState[][], currentPlayerNum: Player) => {
    const nextPlayer: Player = currentPlayerNum === 1 ? 2 : 1;
    let nextValidMoves = getValidMoves(currentBoard, nextPlayer);
    let nextPlayerActual: Player = nextPlayer;

    // Check pass condition
    if (nextValidMoves.length === 0) {
      // Check if game over completely
      const check = checkGameOver(currentBoard);
      if (check.isOver) {
        soundService.playWin(); 
        const finalScore = countScore(currentBoard);
        setGameState(prev => ({
          ...prev,
          board: currentBoard,
          isGameOver: true,
          winner: check.winner,
          score: finalScore
        }));
        // 게임 결과 저장 (클로저의 currentPlayer와 config 사용)
        handleGameEnd(check.winner, finalScore, config, currentPlayer);
        return;
      }

      // If not game over but no moves, pass turn back to original player
      setNotification(`Player ${nextPlayer === 1 ? 'Blue' : 'Red'} has no moves! Skipped.`);
      setTimeout(() => setNotification(null), 2500);

      nextPlayerActual = currentPlayerNum; // Stay on current
      nextValidMoves = getValidMoves(currentBoard, currentPlayerNum);

      // Check if original player is ALSO stuck (Game Over)
      if (nextValidMoves.length === 0) {
        const finalScore = countScore(currentBoard);
        const winner = finalScore[1] > finalScore[2] ? 1 : finalScore[1] < finalScore[2] ? 2 : 'draw';
        soundService.playWin();
        setGameState(prev => ({
          ...prev,
          board: currentBoard,
          isGameOver: true,
          winner: winner,
          score: finalScore
        }));
        // 게임 결과 저장 (클로저의 currentPlayer와 config 사용)
        handleGameEnd(winner, finalScore, config, currentPlayer);
        return;
      }
    }

    setGameState(prev => ({
      ...prev,
      board: currentBoard,
      currentPlayer: nextPlayerActual,
      validMovesForCurrentPlayer: nextValidMoves,
      score: countScore(currentBoard)
    }));

  }, [config, currentPlayer]);

  const handleMove = useCallback(async (move: Move) => {
    if (!gameState.board.length) return;

    // --- 온라인: 지금 차례인 기기만 상태를 계산해 서버에 올린다 ---
    if (config?.mode === 'ONLINE') {
      const room = onlineRoomRef.current;
      const st = onlineStateRef.current;
      const seat = mySeatRef.current;
      if (!room || !st || !seat || st.over) return;
      if (st.current !== seat) {
        setNotification('상대방의 턴입니다.');
        setTimeout(() => setNotification(null), 1500);
        return;
      }

      const newBoard = executeMove(st.board, move, seat);
      const step = stepAfterMove(newBoard, seat);
      const next: OnlineState = {
        board: newBoard,
        current: step.current,
        seq: st.seq + 1,
        turn: st.turn + 1,
        turnStartedAt: Date.now(),
        over: step.over,
        winner: step.winner,
        draw: step.draw
      };

      onlineStateRef.current = next;
      setSelectedPos(null);
      if (move.type === 'jump') {
        soundService.playJump();
      } else {
        soundService.playPop();
      }
      setTimeout(() => soundService.playInfect(), 150);
      applyOnlineGameState(next);

      await pushOnlineState(next, seat, st.seq);
      if (step.over) void completeOnlineGame(next);
      return;
    }

    // --- AI / 로컬 2인 ---
    const newBoard = executeMove(gameState.board, move, gameState.currentPlayer);
    setSelectedPos(null);

    if (move.type === 'jump') {
      soundService.playJump();
    } else {
      soundService.playPop();
    }
    setTimeout(() => soundService.playInfect(), 150);

    advanceTurn(newBoard, gameState.currentPlayer);
  }, [gameState.board, config, advanceTurn]);



  // 온라인 방 참가자 기준으로 닉네임/랭크 표시
  useEffect(() => {
    if (!onlineRoom) return;
    const p1 = onlineRoom.players.find(p => p.seat === 1);
    const p2 = onlineRoom.players.find(p => p.seat === 2);
    setPlayer1Nickname(p1?.name ?? null);
    setPlayer2Nickname(p2?.name ?? null);

    const loadRank = async (
      id: string | undefined,
      setRank: (v: number | null) => void,
      setLevel: (v: number | null) => void
    ) => {
      if (!id || currentPlayer?.id === id) {
        setRank(null);
        setLevel(null);
        return;
      }
      try {
        const [rank, level] = await Promise.all([
          getPlayerRank(id, 'pvp'),
          getPlayerLevel(id, 'pvp')
        ]);
        setRank(rank);
        setLevel(level);
      } catch {
        setRank(null);
        setLevel(null);
      }
    };

    void loadRank(p1?.id, setPlayer1Rank, setPlayer1Level);
    void loadRank(p2?.id, setPlayer2Rank, setPlayer2Level);
  }, [onlineRoom?.players.map(p => `${p.seat}:${p.id}:${p.name}`).join('|'), currentPlayer?.id]);


  // --- Online helpers -------------------------------------------------------
  const applyOnlineGameState = useCallback((s: OnlineState) => {
    setGameState({
      board: s.board,
      currentPlayer: s.current,
      winner: s.draw ? 'draw' : s.winner,
      score: countScore(s.board),
      validMovesForCurrentPlayer: getValidMoves(s.board, s.current),
      isGameOver: s.over
    });
    if (s.turnStartedAt) {
      setTurnRemaining(Math.max(0, Math.ceil((s.turnStartedAt + TURN_MS - Date.now()) / 1000)));
    }
    if (s.over) soundService.playWin();
  }, []);

  // 경기 종료 저장: 서버 RPC가 상태 전이에 성공한 호출에서만 전적을 남긴다(양쪽 호출해도 1회).
  const completeOnlineGame = useCallback(async (s: OnlineState) => {
    const room = onlineRoomRef.current;
    if (!room) return;
    const key = `${room.code}:${s.seq}`;
    if (finishSentRef.current === key) return;
    finishSentRef.current = key;
    try {
      const result = await finishRoom(room.code, s);
      debugLog('finish_infection_room:', result);
    } catch (error) {
      console.error('Failed to finish online game:', error);
    }
  }, []);

  const applyRoom = useCallback((room: InfectionRoom) => {
    const previous = onlineRoomRef.current;
    if (previous && previous.code === room.code && previous.updated_at === room.updated_at && previous.status === room.status) {
      return;
    }
    onlineRoomRef.current = room;
    setOnlineRoom(room);

    if (room.status === 'closed') {
      onlineStateRef.current = null;
      clearRoomSession();
      setOnlineRoom(null);
      onlineRoomRef.current = null;
      setOnlineLobbyOpen(false);
      setConfig(null);
      setGameState(prev => ({ ...prev, isGameOver: false, winner: null }));
      setNotification('방이 닫혔어요. 상대가 나갔거나 방장이 나갔습니다.');
      setTimeout(() => setNotification(null), 3500);
      return;
    }

    const state = room.state;
    if (state) {
      const prevState = onlineStateRef.current;
      if (!prevState || state.seq > prevState.seq || (state.over && !prevState.over)) {
        onlineStateRef.current = state;
        applyOnlineGameState(state);
        if (state.over) void completeOnlineGame(state);
      }
    }
  }, [applyOnlineGameState, completeOnlineGame]);

  // 다음 상태 계산: 수를 둔 뒤 상대가 못 두면 한 번 쉬고, 둘 다 못 두면 종료.
  // (서버에는 지금 차례인 기기만 쓰므로 규칙 판정도 한 곳에서만 일어난다)

  const pushOnlineState = useCallback(async (next: OnlineState, mover: Player, expectedSeq: number) => {
    const room = onlineRoomRef.current;
    if (!room) return;
    try {
      const result = await publishState(room.code, mover, expectedSeq, next);
      if (!result.ok) {
        const fresh = await fetchRoom(room.code);
        if (fresh?.state) {
          onlineStateRef.current = fresh.state;
          applyOnlineGameState(fresh.state);
        }
        setNotification('상대 화면과 다시 맞추는 중...');
        setTimeout(() => setNotification(null), 2000);
      }
    } catch (error) {
      console.error('Failed to publish online state:', error);
      setNotification('게임 상태 저장 실패 — 연결을 확인해 주세요.');
      setTimeout(() => setNotification(null), 2500);
    }
  }, [applyOnlineGameState]);

  const handleOnlineTimeout = useCallback(async () => {
    const room = onlineRoomRef.current;
    const st = onlineStateRef.current;
    const seat = mySeatRef.current;
    if (!room || !st || !seat || st.over || st.current !== seat) return;

    const nextPlayer: Player = seat === 1 ? 2 : 1;
    let current: Player = nextPlayer;
    let over = false;
    let winner: Player | null = null;
    let draw = false;

    if (getValidMoves(st.board, nextPlayer).length === 0) {
      if (getValidMoves(st.board, seat).length === 0) {
        const scores = countScore(st.board);
        over = true;
        winner = scores[1] > scores[2] ? 1 : scores[2] > scores[1] ? 2 : null;
        draw = winner === null;
      }
      current = seat;
    }

    const next: OnlineState = {
      board: st.board,
      current,
      seq: st.seq + 1,
      turn: st.turn + 1,
      turnStartedAt: Date.now(),
      over,
      winner,
      draw
    };
    onlineStateRef.current = next;
    applyOnlineGameState(next);
    await pushOnlineState(next, seat, st.seq);
    if (over) void completeOnlineGame(next);
  }, [applyOnlineGameState, pushOnlineState, completeOnlineGame]);

  // 방 상태가 playing/finished가 되면 두 기기 모두 게임 화면으로 들어간다.
  React.useEffect(() => {
    if (!onlineRoom || !mySeat) return;
    if (config?.mode === 'ONLINE') return;
    if (onlineRoom.status !== 'playing' && onlineRoom.status !== 'finished') return;
    if (!onlineRoom.state) return;

    onlineStateRef.current = onlineRoom.state;
    setOnlineLobbyOpen(false);
    setConfig({ mode: 'ONLINE', difficulty: 5 });
    setSelectedPos(null);
    applyOnlineGameState(onlineRoom.state);
    if (onlineRoom.state.over) void completeOnlineGame(onlineRoom.state);
  }, [onlineRoom, mySeat, config?.mode, applyOnlineGameState, completeOnlineGame]);

  // 방 하나에 Realtime 구독 1개 + 3초 안전망 폴링 (게임 중에도 재구독하지 않는다)
  React.useEffect(() => {
    const code = onlineRoom?.code;
    if (!code) return;
    let alive = true;
    setOnlineLink('connecting');

    const unsubscribe = subscribeRoom(
      code,
      (room) => { if (alive) applyRoom(room); },
      (status) => {
        if (!alive) return;
        if (status === 'SUBSCRIBED') setOnlineLink('subscribed');
        else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED') setOnlineLink('offline');
      }
    );

    const tick = async () => {
      try {
        const room = await fetchRoom(code);
        if (!alive) return;
        if (!room) {
          clearRoomSession();
          setOnlineRoom(null);
          onlineRoomRef.current = null;
          setOnlineLobbyOpen(false);
          setConfig(null);
          return;
        }
        setOnlineLink((prev) => (prev === 'subscribed' ? prev : 'poll'));
        applyRoom(room);
      } catch {
        if (alive) setOnlineLink('offline');
      }
    };

    void tick();
    const pollId = window.setInterval(() => { if (!document.hidden) void tick(); }, 3000);
    const onVisible = () => { if (!document.hidden) void tick(); };
    const onOnline = () => { void tick(); };
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('online', onOnline);

    return () => {
      alive = false;
      window.clearInterval(pollId);
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('online', onOnline);
      unsubscribe();
    };
  }, [onlineRoom?.code, applyRoom]);

  // 새로고침·재접속: 저장된 방 코드로 복귀한다.
  React.useEffect(() => {
    if (!currentPlayer) return;
    if (onlineRoom || onlineLobbyOpen || config) return;
    const saved = readRoomSession();
    if (!saved || saved.playerId !== currentPlayer.id) return;

    let cancelled = false;
    (async () => {
      try {
        const room = await fetchRoom(saved.code);
        if (cancelled) return;
        if (!room || room.status === 'closed' || !room.players.some(p => p.id === saved.playerId)) {
          clearRoomSession();
          return;
        }
        onlineRoomRef.current = room;
        setOnlineRoom(room);
        if (room.status === 'waiting') setOnlineLobbyOpen(true);
      } catch {
        /* 오프라인이면 다음 기회에 다시 시도한다 */
      }
    })();

    return () => { cancelled = true; };
  }, [currentPlayer?.id, onlineRoom, onlineLobbyOpen, config]);

  // 탭을 닫거나 새로고침할 때: 세션은 남기고, 아직 시작 전 대기방이면 정리한다.
  React.useEffect(() => {
    const onHide = () => {
      const room = onlineRoomRef.current;
      if (!room || !currentPlayer) return;
      saveRoomSession(room.code, currentPlayer.id);
      if (room.status === 'waiting') {
        // 일시적으로 화면을 가렸다가 돌아오는 흐름도 있으니 방은 닫지 않고 세션만 남긴다.
        // (진짜 나가기는 Exit/방 나가기 버튼에서 처리)
      }
    };
    window.addEventListener('pagehide', onHide);
    // 앱 표시 상태가 바뀔 때도 세션을 최신으로 저장한다(일부 브라우저는 pagehide를 생략한다).
    const onHidden = () => {
      const room = onlineRoomRef.current;
      if (document.hidden && room && currentPlayer) {
        saveRoomSession(room.code, currentPlayer.id);
      }
    };
    document.addEventListener('visibilitychange', onHidden);
    return () => {
      window.removeEventListener('pagehide', onHide);
      document.removeEventListener('visibilitychange', onHidden);
    };
  }, [currentPlayer]);

  // --- 방 만들기 / 입장 / 시작 / 나가기 ---
  const handleCreateRoom = useCallback(async () => {
    if (!currentPlayer) return;
    setOnlineBusy(true);
    setOnlineError(null);
    try {
      const room = await createRoom({ id: currentPlayer.id, name: currentPlayer.nickname });
      onlineRoomRef.current = room;
      setOnlineRoom(room);
      saveRoomSession(room.code, currentPlayer.id);
    } catch (error: any) {
      setOnlineError(error?.message || '방을 만들지 못했어요.');
    } finally {
      setOnlineBusy(false);
    }
  }, [currentPlayer]);

  const handleJoinRoom = useCallback(async (code: string) => {
    if (!currentPlayer) return;
    setOnlineBusy(true);
    setOnlineError(null);
    try {
      const room = await joinRoom(code, { id: currentPlayer.id, name: currentPlayer.nickname });
      onlineRoomRef.current = room;
      setOnlineRoom(room);
      saveRoomSession(room.code, currentPlayer.id);
    } catch (error: any) {
      setOnlineError(error?.message || '방에 들어가지 못했어요.');
    } finally {
      setOnlineBusy(false);
    }
  }, [currentPlayer]);

  const handleStartOnline = useCallback(async () => {
    const room = onlineRoomRef.current;
    if (!room) return;
    if (room.players.length < 2) {
      setOnlineError('상대가 들어오면 시작할 수 있어요.');
      return;
    }
    setOnlineBusy(true);
    setOnlineError(null);
    try {
      const initial = makeInitialState(initializeBoard());
      const started = await startRoom(room.code, initial);
      if (!started) {
        setOnlineError('이미 시작된 방이에요. 잠시 뒤 화면이 열립니다.');
        return;
      }
      onlineStateRef.current = started.state;
      onlineRoomRef.current = started;
      setOnlineRoom(started);
    } catch (error: any) {
      setOnlineError(error?.message || '게임을 시작하지 못했어요.');
    } finally {
      setOnlineBusy(false);
    }
  }, []);

  const handleLeaveOnline = useCallback(async () => {
    const room = onlineRoomRef.current;
    if (room && currentPlayer) {
      try {
        await leaveRoom(room.code, currentPlayer.id);
      } catch (error) {
        console.error('Failed to leave online room:', error);
      }
    }
    clearRoomSession();
    onlineRoomRef.current = null;
    onlineStateRef.current = null;
    setOnlineRoom(null);
    setOnlineLobbyOpen(false);
    setConfig(null);
    setOnlineError(null);
  }, [currentPlayer]);

  const handleCloseLobby = useCallback(() => {
    soundService.playClick();
    void handleLeaveOnline();
  }, [handleLeaveOnline]);


  // 온라인 턴 타이머: 서버가 공유하는 turnStartedAt을 기준으로 두 기기가 같은 남은 시간을 보여준다.
  React.useEffect(() => {
    if (!isOnlineGame || !onlineRoom) return;
    const id = window.setInterval(() => {
      const st = onlineStateRef.current;
      if (!st || st.over) return;
      const left = Math.max(0, Math.ceil((st.turnStartedAt + TURN_MS - Date.now()) / 1000));
      setTurnRemaining(left);
      if (left <= 0 && st.current === mySeatRef.current) {
        const key = `${onlineRoom.code}:${st.turn}:${st.current}`;
        if (timeoutTurnRef.current !== key) {
          timeoutTurnRef.current = key;
          void handleOnlineTimeout();
        }
      }
    }, 500);
    return () => window.clearInterval(id);
  }, [isOnlineGame, onlineRoom?.code, handleOnlineTimeout]);


  // --- AI Logic ---
  useEffect(() => {
    if (config?.mode === 'AI' && gameState.currentPlayer === 2 && !gameState.isGameOver) {
      const timer = setTimeout(() => {
        const difficulty = config.difficulty || 5;
        const bestMove = getBestMove(gameState.board, 2, difficulty);
        if (bestMove) {
          handleMove(bestMove);
        } else {
          advanceTurn(gameState.board, 2); 
        }
      }, 1000);
      return () => clearTimeout(timer);
    }
  }, [config, gameState.currentPlayer, gameState.isGameOver, gameState.board, handleMove, advanceTurn]);


  // --- User Interaction ---
  const onCellClick = useCallback((pos: Position) => {
    if (gameState.isGameOver) return;
    if (config?.mode === 'AI' && gameState.currentPlayer === 2) return; // AI Turn

    if (config?.mode === 'ONLINE') {
      const st = onlineStateRef.current;
      if (!st || !mySeat) return;
      if (st.current !== mySeat) {
        setNotification('상대방의 턴입니다.');
        setTimeout(() => setNotification(null), 1500);
        return;
      }
    }

    const cellContent = gameState.board[pos.r][pos.c];

    // 1. Select own piece
    if (cellContent === gameState.currentPlayer) {
      soundService.playClick();
      if (selectedPos?.r === pos.r && selectedPos?.c === pos.c) {
        setSelectedPos(null);
      } else {
        setSelectedPos(pos);
      }
      return;
    }

    // 2. Move to empty square
    if (selectedPos && cellContent === 0) {
      const validMove = gameState.validMovesForCurrentPlayer.find(
        m => m.from.r === selectedPos.r && m.from.c === selectedPos.c && m.to.r === pos.r && m.to.c === pos.c
      );

      if (validMove) {
        handleMove(validMove);
      } else {
        soundService.playClick();
        setSelectedPos(null);
      }
    }
  }, [gameState, config, mySeat, selectedPos, handleMove]);



  // --- Renders ---
  
  // Splash Screen
  if (loading) {
    return <SplashScreen onFinish={() => setLoading(false)} />;
  }

  // Nickname Input Modal
  if (showNicknameInput) {
    return (
      <div className="min-h-screen bg-gradient-to-b from-sky-100 to-indigo-200 flex items-center justify-center p-4 relative">
        <motion.div
          initial={{ scale: 0.9, opacity: 0 }}
          animate={{ scale: 1, opacity: 1 }}
          className="max-w-md w-full bg-white rounded-3xl shadow-2xl p-8 border-4 border-indigo-200"
        >
          <h2 className="text-3xl font-black text-slate-800 mb-2 text-center">닉네임 입력</h2>
          <p className="text-slate-500 text-center mb-6">게임을 시작하기 위해 닉네임을 입력해주세요.</p>
          <NicknameInput onSubmit={handleNicknameSubmit} />
        </motion.div>
        
        {/* Notification Toast for Nickname Input Modal */}
        <AnimatePresence>
          {notification && (
            <motion.div 
              initial={{ opacity: 0, y: 20, x: '-50%' }}
              animate={{ opacity: 1, y: 0, x: '-50%' }}
              exit={{ opacity: 0, y: -20, x: '-50%' }}
              className="fixed bottom-12 left-1/2 -translate-x-1/2 bg-red-500 text-white px-6 py-3 rounded-full shadow-2xl z-50 font-bold text-center w-max max-w-[90%]"
            >
              {notification}
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    );
  }

  // Main Menu
  if (!config) {
    return (
      <div className="min-h-screen bg-gradient-to-b from-sky-100 to-indigo-200 flex items-center justify-center p-4 overflow-hidden">
        <motion.div 
          initial={{ scale: 0.8, opacity: 0 }}
          animate={{ scale: 1, opacity: 1 }}
          className="max-w-md w-full bg-white rounded-[2.5rem] shadow-2xl overflow-hidden border-8 border-white relative z-10"
        >
          {/* Sound Toggle Button (Menu) */}
          <button 
            onClick={toggleSound}
            className="absolute top-4 right-4 z-20 bg-slate-100 hover:bg-slate-200 p-2 rounded-full text-slate-500 transition-colors"
          >
            {soundEnabled ? <Volume2 size={20} /> : <VolumeX size={20} />}
          </button>

          {/* Tutorial Button (Menu) */}
          <button 
            onClick={() => {
              soundService.playClick();
              setShowTutorial(true);
            }}
            className="absolute top-4 left-4 z-20 bg-indigo-100 hover:bg-indigo-200 p-2 rounded-full text-indigo-600 transition-colors"
            title="튜토리얼 보기"
          >
            <HelpCircle size={20} />
          </button>

          {/* Clean Header Section */}
          <div className="pt-16 pb-8 px-4 text-center">
            {/* 로고 옆 미니 세균 마스코트 (시작화면과 통일감) */}
            <div className="flex items-center justify-center gap-3 mb-3">
              <GermIcon player={1} />
              <GermIcon player={2} />
            </div>
            <h1 className="text-4xl font-black text-slate-800 tracking-wider leading-none mb-2">
              SUPER<br/>
              <span className="text-transparent bg-clip-text bg-gradient-to-r from-cyan-500 to-rose-500 text-5xl inline-block mt-1">GERM</span><br/>
              BATTLE
            </h1>
            <p className="text-slate-400 font-bold uppercase tracking-widest text-xs">
              Strategy Board Game
            </p>
            <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
              {currentPlayer && (
                <div className="inline-flex items-center gap-2 rounded-full bg-slate-100 px-3 py-2 text-xs font-bold text-slate-500">
                  <span className="max-w-[140px] truncate text-slate-700">{currentPlayer.nickname}</span>
                  <button
                    type="button"
                    onClick={changeNickname}
                    className="text-indigo-600 hover:text-indigo-700"
                  >
                    Change
                  </button>
                </div>
              )}
              {/* 게임 링크 복사 (친구에게 보낼 때) */}
              <CopyLinkButton />
            </div>
          </div>

          <div className="p-8 pt-0 bg-white">
            <AnimatePresence mode="wait">
              {!showDifficultySelect ? (
                <motion.div 
                  key="menu"
                  initial={{ opacity: 0, x: -20 }}
                  animate={{ opacity: 1, x: 0 }}
                  exit={{ opacity: 0, x: -20 }}
                  className="space-y-4"
                >
                  <button 
                    onClick={() => prepareGame('AI')}
                    className="w-full group relative overflow-hidden bg-slate-50 border-b-4 border-slate-200 hover:border-cyan-400 p-4 rounded-2xl flex items-center transition-all hover:bg-white hover:shadow-lg hover:-translate-y-1 active:translate-y-0 active:shadow-none active:border-b-0 active:mt-1 active:mb-[-1px]"
                  >
                    <div className="bg-cyan-100 p-3 rounded-xl mr-4 group-hover:scale-110 transition-transform">
                      <Cpu className="w-8 h-8 text-cyan-600" />
                    </div>
                    <div className="text-left">
                      <h3 className="font-black text-slate-800 text-lg">VS COMPUTER</h3>
                      <p className="text-slate-500 text-xs font-bold uppercase tracking-wide">Challenge the AI</p>
                    </div>
                  </button>

                  <button 
                    onClick={() => prepareGame('PVP')}
                    className="w-full group relative overflow-hidden bg-slate-50 border-b-4 border-slate-200 hover:border-rose-400 p-4 rounded-2xl flex items-center transition-all hover:bg-white hover:shadow-lg hover:-translate-y-1 active:translate-y-0 active:shadow-none active:border-b-0 active:mt-1 active:mb-[-1px]"
                  >
                    <div className="bg-rose-100 p-3 rounded-xl mr-4 group-hover:scale-110 transition-transform">
                      <Users className="w-8 h-8 text-rose-600" />
                    </div>
                    <div className="text-left">
                      <h3 className="font-black text-slate-800 text-lg">VS FRIEND</h3>
                      <p className="text-slate-500 text-xs font-bold uppercase tracking-wide">2 Player Mode</p>
                    </div>
                  </button>

                  <button 
                    onClick={() => prepareGame('ONLINE')}
                    className="w-full group relative overflow-hidden bg-slate-50 border-b-4 border-slate-200 hover:border-purple-400 p-4 rounded-2xl flex items-center transition-all hover:bg-white hover:shadow-lg hover:-translate-y-1 active:translate-y-0 active:shadow-none active:border-b-0 active:mt-1 active:mb-[-1px]"
                  >
                    <div className="bg-purple-100 p-3 rounded-xl mr-4 group-hover:scale-110 transition-transform">
                      <Users className="w-8 h-8 text-purple-600" />
                    </div>
                    <div className="text-left">
                      <h3 className="font-black text-slate-800 text-lg">ONLINE BATTLE</h3>
                      <p className="text-slate-500 text-xs font-bold uppercase tracking-wide">Online Match</p>
                    </div>
                  </button>

                  <button 
                    onClick={() => {
                      soundService.playClick();
                      setShowRanking(true);
                    }}
                    className="w-full group relative overflow-hidden bg-slate-50 border-b-4 border-slate-200 hover:border-yellow-400 p-4 rounded-2xl flex items-center transition-all hover:bg-white hover:shadow-lg hover:-translate-y-1 active:translate-y-0 active:shadow-none active:border-b-0 active:mt-1 active:mb-[-1px]"
                  >
                    <div className="bg-yellow-100 p-3 rounded-xl mr-4 group-hover:scale-110 transition-transform">
                      <Trophy className="w-8 h-8 text-yellow-600" />
                    </div>
                    <div className="text-left">
                      <h3 className="font-black text-slate-800 text-lg">RANKING</h3>
                      <p className="text-slate-500 text-xs font-bold uppercase tracking-wide">View Rankings</p>
                    </div>
                  </button>
                </motion.div>
              ) : (
                <motion.div 
                  key="difficulty"
                  initial={{ opacity: 0, x: 20 }}
                  animate={{ opacity: 1, x: 0 }}
                  exit={{ opacity: 0, x: 20 }}
                  className="space-y-6"
                >
                  <div className="text-center">
                    <h3 className="text-xl font-black text-slate-800 mb-1">SELECT LEVEL</h3>
                    <div className="inline-block bg-indigo-100 text-indigo-600 px-3 py-1 rounded-full text-xs font-bold">
                      DIFFICULTY: {selectedDifficulty}
                    </div>
                  </div>

                  <div className="px-2">
                    <div className="relative h-12 flex items-center">
                       <input 
                        type="range" 
                        min="1" 
                        max="10" 
                        step="1"
                        value={selectedDifficulty}
                        onChange={(e) => {
                          setSelectedDifficulty(parseInt(e.target.value));
                          soundService.playClick();
                        }}
                        className="w-full h-4 bg-slate-200 rounded-full appearance-none cursor-pointer accent-indigo-500 hover:accent-indigo-600 z-10 relative"
                      />
                      {/* Ticks */}
                      <div className="absolute top-1/2 left-0 w-full flex justify-between px-1 -translate-y-1/2 pointer-events-none">
                        {[...Array(10)].map((_, i) => (
                          <div key={i} className={`w-1 h-1 rounded-full ${i + 1 <= selectedDifficulty ? 'bg-indigo-300' : 'bg-slate-300'}`}></div>
                        ))}
                      </div>
                    </div>
                    
                    <div className="flex justify-between text-[10px] text-slate-400 mt-1 font-bold uppercase tracking-wider">
                      <span>Toddler</span>
                      <span>Kid</span>
                      <span>Genius</span>
                    </div>
                  </div>

                  <div className="space-y-3">
                    <button 
                      onClick={() => startGame('AI', selectedDifficulty)}
                      className="w-full bg-indigo-500 text-white font-black py-4 rounded-xl shadow-[0_4px_0_0_#4338ca] hover:bg-indigo-600 hover:shadow-[0_2px_0_0_#4338ca] hover:translate-y-[2px] active:shadow-none active:translate-y-[4px] transition-all text-lg"
                    >
                      START BATTLE!
                    </button>
                    <button 
                      onClick={() => setShowDifficultySelect(false)}
                      className="w-full text-slate-400 font-bold py-2 hover:text-slate-600 text-sm"
                    >
                      GO BACK
                    </button>
                  </div>
                </motion.div>
              )}
            </AnimatePresence>
          </div>
        </motion.div>

        {/* Ranking Modal - 메인 메뉴에서 표시 */}
        {showRanking && currentPlayer && (
          <Ranking 
            onClose={() => {
              soundService.playClick();
              setShowRanking(false);
            }}
            currentPlayer={currentPlayer}
          />
        )}

        {/* Online Room Modal - 방 만들기/입장/대기 */}
        {onlineLobbyOpen && currentPlayer && (
          <OnlineRoomComponent
            currentPlayer={currentPlayer}
            room={onlineRoom}
            link={onlineLink}
            error={onlineError}
            busy={onlineBusy}
            onCreate={handleCreateRoom}
            onJoin={handleJoinRoom}
            onStart={handleStartOnline}
            onLeave={handleLeaveOnline}
            onClose={handleCloseLobby}
          />
        )}

        {/* Tutorial Modal - 메인 메뉴에서 표시 */}
        {showTutorial && (
          <Tutorial onClose={() => {
            soundService.playClick();
            setShowTutorial(false);
          }} />
        )}


        {/* Notification Toast for Main Menu - 높은 z-index로 매치룸 모달 위에 표시 */}
        <AnimatePresence>
          {notification && (
            <motion.div 
              initial={{ opacity: 0, y: 20, x: '-50%' }}
              animate={{ opacity: 1, y: 0, x: '-50%' }}
              exit={{ opacity: 0, y: -20, x: '-50%' }}
              className="fixed bottom-12 left-1/2 -translate-x-1/2 bg-slate-800 text-white px-6 py-3 rounded-full shadow-2xl z-[110] font-bold text-center w-max max-w-[90%]"
            >
              {notification}
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    );
  }

  // Game UI
  return (
    <div className="min-h-screen bg-slate-50 sm:py-4 flex flex-col items-center justify-center font-sans select-none overflow-hidden">
      
      {/* Header / Scoreboard */}
      <div className="w-full max-w-2xl px-4 mb-4">
        <div className="flex justify-between items-center bg-white p-3 sm:p-4 rounded-2xl shadow-lg border border-slate-100 relative">
          
          {/* Sound Toggle (In-Game) */}
          <button 
             onClick={toggleSound}
             className="absolute -top-10 right-0 sm:top-1/2 sm:-right-12 sm:-translate-y-1/2 bg-white/80 p-2 rounded-full text-slate-500 hover:bg-white hover:text-indigo-600 shadow-sm transition-all"
          >
            {soundEnabled ? <Volume2 size={20} /> : <VolumeX size={20} />}
          </button>

          {/* Tutorial Button (In-Game) */}
          <button 
             onClick={() => {
               soundService.playClick();
               setShowTutorial(true);
             }}
             className="absolute -top-10 right-12 sm:top-1/2 sm:-right-24 sm:-translate-y-1/2 bg-indigo-100 p-2 rounded-full text-indigo-600 hover:bg-indigo-200 shadow-sm transition-all"
             title="튜토리얼 보기"
          >
            <HelpCircle size={20} />
          </button>

          {/* Player 1 Score (Blue) */}
          {(() => {
            const isMyTeam = config?.mode === 'ONLINE'
              ? mySeat === 1
              : true; // 로컬 모드에서는 항상 플레이어1
            const isMyTurn = config?.mode === 'ONLINE'
              ? (mySeat === 1 ? gameState.currentPlayer === 1 : gameState.currentPlayer === 2)
              : gameState.currentPlayer === 1;
            
            // 현재 턴인 플레이어의 팀에만 동그라미 표시
            // 온라인 모드: 현재 턴이 1이면 블루팀, 2이면 레드팀에만 표시
            // 로컬 모드: 현재 턴이 1이면 블루팀에만 표시
            const shouldShowCircle = gameState.currentPlayer === 1;
            
            return (
              <div className={`flex items-center gap-3 transition-opacity ${isMyTurn ? 'opacity-100' : 'opacity-60'}`}>
                <div className="relative w-12 h-12 sm:w-16 sm:h-16">
                   <Character player={1} />
                   {shouldShowCircle && (
                     <motion.div 
                       layoutId="active-turn"
                       className="absolute -inset-2 border-4 border-cyan-400 rounded-full"
                       transition={{ type: "spring" }}
                     />
                   )}
                </div>
                <div>
                  <p className="text-xs sm:text-sm text-slate-400 font-bold uppercase tracking-wider">
                    {config?.mode === 'ONLINE' && isMyTeam 
                      ? 'You (Blue)' 
                      : 'Blue Team'}
                  </p>
                  {config?.mode === 'ONLINE' && player1Nickname && (
                    <div className="flex items-center gap-1.5">
                      <p className="text-xs text-slate-500">{player1Nickname}</p>
                      {player1Level !== null && (
                        <span className={`text-xs font-bold px-1.5 py-0.5 rounded-full ${
                          player1Level >= 7 ? 'bg-purple-100 text-purple-700' :
                          player1Level >= 5 ? 'bg-blue-100 text-blue-700' :
                          player1Level >= 3 ? 'bg-green-100 text-green-700' :
                          player1Level >= 1 ? 'bg-yellow-100 text-yellow-700' :
                          'bg-gray-100 text-gray-700'
                        }`}>
                          Lv.{player1Level}
                        </span>
                      )}
                      {player1Rank !== null && player1Rank > 0 && (
                        <span className="text-xs font-bold text-slate-400">
                          {player1Rank <= 3 ? (
                            <span className="text-lg">
                              {player1Rank === 1 ? '🥇' : player1Rank === 2 ? '🥈' : '🥉'}
                            </span>
                          ) : (
                            <span>#{player1Rank}</span>
                          )}
                        </span>
                      )}
                    </div>
                  )}
                  <p className="text-2xl sm:text-3xl font-black text-slate-800">{gameState.score[1]}</p>
                  {config?.mode === 'ONLINE' && gameState.currentPlayer === 1 && !gameState.isGameOver && (
                    <p className="text-xs font-bold mt-1 text-red-500">
                      {turnRemaining}s
                    </p>
                  )}
                </div>
              </div>
            );
          })()}

          {/* VS Badge */}
          <div className="hidden sm:flex flex-col items-center">
            <div className="font-black text-slate-200 text-2xl">VS</div>
            <div className="text-xs font-medium text-slate-400 bg-slate-100 px-2 py-0.5 rounded-full mt-1">
              {config.mode === 'AI' ? `Level ${config.difficulty}` : config.mode === 'ONLINE' ? 'Online' : '2 Player'}
            </div>
          </div>

          {/* Player 2 Score (Red) */}
          {(() => {
            const isMyTeam = config?.mode === 'ONLINE'
              ? mySeat === 2
              : false; // 로컬 모드에서는 플레이어2가 아님
            const isMyTurn = config?.mode === 'ONLINE'
              ? (mySeat === 2 ? gameState.currentPlayer === 2 : gameState.currentPlayer === 1)
              : gameState.currentPlayer === 2;
            
            // 현재 턴인 플레이어의 팀에만 동그라미 표시
            // 현재 턴이 2이면 레드팀에만 표시
            const shouldShowCircle = gameState.currentPlayer === 2;
            
            return (
              <div className={`flex items-center gap-3 flex-row-reverse text-right transition-opacity ${isMyTurn ? 'opacity-100' : 'opacity-60'}`}>
                <div className="relative w-12 h-12 sm:w-16 sm:h-16">
                   <Character player={2} />
                   {shouldShowCircle && (
                     <motion.div 
                       layoutId="active-turn"
                       className="absolute -inset-2 border-4 border-rose-400 rounded-full"
                       transition={{ type: "spring" }}
                     />
                   )}
                </div>
                <div>
                  <p className="text-xs sm:text-sm text-slate-400 font-bold uppercase tracking-wider">
                    {config.mode === 'AI' 
                      ? 'Robot Team' 
                      : config?.mode === 'ONLINE' && isMyTeam
                        ? 'You (Red)'
                        : 'Red Team'}
                  </p>
                  {config?.mode === 'ONLINE' && player2Nickname && (
                    <div className="flex items-center gap-1.5 justify-end">
                      {player2Rank !== null && player2Rank > 0 && (
                        <span className="text-xs font-bold text-slate-400">
                          {player2Rank <= 3 ? (
                            <span className="text-lg">
                              {player2Rank === 1 ? '🥇' : player2Rank === 2 ? '🥈' : '🥉'}
                            </span>
                          ) : (
                            <span>#{player2Rank}</span>
                          )}
                        </span>
                      )}
                      {player2Level !== null && (
                        <span className={`text-xs font-bold px-1.5 py-0.5 rounded-full ${
                          player2Level >= 7 ? 'bg-purple-100 text-purple-700' :
                          player2Level >= 5 ? 'bg-blue-100 text-blue-700' :
                          player2Level >= 3 ? 'bg-green-100 text-green-700' :
                          player2Level >= 1 ? 'bg-yellow-100 text-yellow-700' :
                          'bg-gray-100 text-gray-700'
                        }`}>
                          Lv.{player2Level}
                        </span>
                      )}
                      <p className="text-xs text-slate-500">{player2Nickname}</p>
                    </div>
                  )}
                  <p className="text-2xl sm:text-3xl font-black text-slate-800">{gameState.score[2]}</p>
                  {config?.mode === 'ONLINE' && gameState.currentPlayer === 2 && !gameState.isGameOver && (
                    <p className="text-xs font-bold mt-1 text-rose-500">
                      {turnRemaining}s
                    </p>
                  )}
                </div>
              </div>
            );
          })()}

        </div>
      </div>

      {/* Main Game Board Area */}
      <div className="w-full max-w-lg px-2 sm:px-4 mb-4 relative z-0">
        {gameState.board.length > 0 && (
          <Board 
            board={gameState.board}
            selectedPos={selectedPos}
            validMoves={gameState.validMovesForCurrentPlayer}
            onCellClick={onCellClick}
          />
        )}
      </div>

      {/* Notification Toast */}
      <AnimatePresence>
        {notification && (
          <motion.div 
            initial={{ opacity: 0, y: 20, x: '-50%' }}
            animate={{ opacity: 1, y: 0, x: '-50%' }}
            exit={{ opacity: 0, y: -20, x: '-50%' }}
            className="fixed bottom-24 sm:bottom-12 left-1/2 -translate-x-1/2 bg-slate-800 text-white px-6 py-3 rounded-full shadow-2xl z-50 font-bold text-center w-max max-w-[90%]"
          >
            {notification}
          </motion.div>
        )}
      </AnimatePresence>

      {/* Footer Controls */}
      <div className="w-full max-w-2xl px-4 flex justify-between items-center pb-safe">
        <button 
          onClick={returnToMenu}
          className="flex items-center gap-2 text-slate-500 hover:text-slate-800 font-bold px-4 py-2 rounded-xl hover:bg-slate-200 transition-colors"
        >
          <ArrowRight className="w-5 h-5 rotate-180" />
          Exit
        </button>
      </div>

      {/* Tutorial Modal - 게임 중 표시 */}
      {showTutorial && (
        <Tutorial onClose={() => {
          soundService.playClick();
          setShowTutorial(false);
        }} />
      )}

      {/* Game Over Modal */}
      <AnimatePresence>
        {gameState.isGameOver && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm">
            <motion.div 
              initial={{ scale: 0.5, opacity: 0, rotateY: -90 }}
              animate={{ scale: 1, opacity: 1, rotateY: 0 }}
              transition={{ type: "spring", stiffness: 200, damping: 20 }}
              className="bg-gradient-to-br from-white to-slate-50 rounded-3xl shadow-2xl p-8 max-w-md w-full text-center border-4 border-indigo-300 relative overflow-hidden"
            >
              {/* Animated background effects */}
              <motion.div
                className="absolute inset-0 opacity-10"
                animate={{
                  background: gameState.winner === 1 
                    ? 'radial-gradient(circle at 50% 50%, rgba(6, 182, 212, 0.3) 0%, transparent 70%)'
                    : gameState.winner === 2
                    ? 'radial-gradient(circle at 50% 50%, rgba(244, 63, 94, 0.3) 0%, transparent 70%)'
                    : 'radial-gradient(circle at 50% 50%, rgba(148, 163, 184, 0.3) 0%, transparent 70%)'
                }}
              />
              

              <div className="relative z-10">
                {/* 우승 세균: 금색 왕관 + 방긋 웃으며 통통 튀기 (무승부 제외) */}
                {gameState.winner === 1 || gameState.winner === 2 ? (
                  <motion.div
                    initial={{ opacity: 0, y: -12, scale: 0.8 }}
                    animate={{ opacity: 1, y: 0, scale: 1 }}
                    transition={{ delay: 0.3, type: 'spring', stiffness: 220, damping: 18 }}
                    className="mx-auto mb-1 w-20 h-20"
                  >
                    <Character player={gameState.winner as Player} crown happy bounce />
                  </motion.div>
                ) : null}

                {/* Winner Title with animation */}
                <motion.h2 
                  className="text-4xl font-black mb-4"
                  initial={{ y: -20, opacity: 0 }}
                  animate={{ y: 0, opacity: 1 }}
                  transition={{ delay: 0.5 }}
                  style={{
                    background: gameState.winner === 1
                      ? 'linear-gradient(to right, #06b6d4, #0891b2)'
                      : gameState.winner === 2
                      ? 'linear-gradient(to right, #f43f5e, #e11d48)'
                      : 'linear-gradient(to right, #64748b, #475569)',
                    WebkitBackgroundClip: 'text',
                    WebkitTextFillColor: 'transparent',
                    backgroundClip: 'text'
                  }}
                >
                  {gameState.winner === 'draw' ? 'It\'s a Tie!' : 
                   gameState.winner === 1 ? 'Blue Team Wins!' : 'Red Team Wins!'}
                </motion.h2>
                
                {/* Score Display */}
                <motion.div
                  initial={{ opacity: 0, y: 20 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ delay: 0.7 }}
                  className="mb-8"
                >
                  <div className="bg-gradient-to-r from-indigo-50 to-cyan-50 rounded-2xl p-6 border-2 border-indigo-200">
                    <p className="text-sm font-bold text-slate-500 uppercase tracking-wider mb-4">
                      Final Score
                    </p>
                    <div className="flex items-center justify-center gap-8">
                      {/* Player 1 Score */}
                      <div className="text-center">
                        <div className="flex items-center justify-center gap-2 mb-2">
                          <div 
                            className="flex-shrink-0 overflow-visible flex items-center justify-center transition-all duration-300"
                            style={{
                              width: gameState.winner === 1 ? '64px' : '52px',
                              height: gameState.winner === 1 ? '64px' : '52px'
                            }}
                          >
                            <div className="w-full h-full">
                              <Character player={1} />
                            </div>
                          </div>
                          <span className="text-xs font-bold text-slate-500">Blue</span>
                        </div>
                        <motion.div
                          className={`text-4xl font-black ${
                            gameState.winner === 1 ? 'text-cyan-600 scale-110' : 'text-slate-700'
                          } transition-transform`}
                          initial={{ scale: 0 }}
                          animate={{ scale: gameState.winner === 1 ? 1.1 : 1 }}
                          transition={{ delay: 0.9, type: "spring" }}
                        >
                          {gameState.score[1]}
                        </motion.div>
                      </div>

                      {/* VS */}
                      <div className="text-2xl font-black text-slate-300">VS</div>

                      {/* Player 2 Score */}
                      <div className="text-center">
                        <div className="flex items-center justify-center gap-2 mb-2">
                          <div 
                            className="flex-shrink-0 overflow-visible flex items-center justify-center transition-all duration-300"
                            style={{
                              width: gameState.winner === 2 ? '64px' : '52px',
                              height: gameState.winner === 2 ? '64px' : '52px'
                            }}
                          >
                            <div className="w-full h-full">
                              <Character player={2} />
                            </div>
                          </div>
                          <span className="text-xs font-bold text-slate-500">
                            {config.mode === 'AI' ? 'AI' : 'Red'}
                          </span>
                        </div>
                        <motion.div
                          className={`text-4xl font-black ${
                            gameState.winner === 2 ? 'text-rose-600 scale-110' : 'text-slate-700'
                          } transition-transform`}
                          initial={{ scale: 0 }}
                          animate={{ scale: gameState.winner === 2 ? 1.1 : 1 }}
                          transition={{ delay: 0.9, type: "spring" }}
                        >
                          {gameState.score[2]}
                        </motion.div>
                      </div>
                    </div>
                    
                    {/* Winner highlight */}
                    {gameState.winner !== 'draw' && (
                      <motion.div
                        initial={{ opacity: 0 }}
                        animate={{ opacity: 1 }}
                        transition={{ delay: 1.1 }}
                        className="mt-4 pt-4 border-t-2 border-slate-200"
                      >
                        <p className="text-sm font-bold text-slate-600">
                          <span className={`${
                            gameState.winner === 1 ? 'text-cyan-600' : 'text-rose-600'
                          }`}>
                            {gameState.winner === 1 ? 'Blue' : config.mode === 'AI' ? 'AI' : 'Red'} Team
                          </span>
                          {' '}captured {gameState.score[gameState.winner as Player]} cells!
                        </p>
                      </motion.div>
                    )}
                  </div>
                </motion.div>

                {/* Action Buttons */}
                <motion.div
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  transition={{ delay: 1.2 }}
                  className="space-y-3"
                >
                  {/* 온라인 모드에서는 Play Again 버튼 숨김 (두 플레이어 동의 필요) */}
                  {/* 상대방이 나간 경우에도 Play Again 숨김 */}
                  {config.mode !== 'ONLINE' && (
                    <button 
                      onClick={() => startGame(config.mode, config.difficulty)}
                      className="w-full bg-gradient-to-r from-indigo-500 to-cyan-500 text-white font-bold py-4 rounded-xl shadow-lg shadow-indigo-200 hover:shadow-xl hover:shadow-indigo-300 hover:scale-105 active:scale-100 transition-all text-lg"
                    >
                      Play Again
                    </button>
                  )}
                  <button 
                    onClick={returnToMenu}
                    className="w-full bg-slate-100 text-slate-600 font-bold py-3 rounded-xl hover:bg-slate-200 transition-colors"
                  >
                    Back to Menu
                  </button>
                </motion.div>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>

    </div>
  );
};

// 메인 메뉴 로고 옆 미니 세균 아이콘 (파랑 · 빨강)
const GermIcon: React.FC<{ player: Player }> = ({ player }) => {
  const isP1 = player === 1;
  const gid = `germ-mini-${player}`;
  return (
    <svg viewBox="0 0 32 32" className="w-8 h-8 drop-shadow-sm" aria-hidden="true">
      <defs>
        <radialGradient id={gid} cx="32%" cy="30%" r="75%">
          <stop offset="0%" stopColor={isP1 ? '#67e8f9' : '#fda4af'} />
          <stop offset="55%" stopColor={isP1 ? '#06b6d4' : '#f43f5e'} />
          <stop offset="100%" stopColor={isP1 ? '#0e7490' : '#be123c'} />
        </radialGradient>
      </defs>
      <circle cx="16" cy="17" r="13" fill={`url(#${gid})`} stroke="#fff" strokeOpacity="0.25" strokeWidth="1" />
      <ellipse cx="11" cy="10.5" rx="4.2" ry="2.6" fill="#fff" opacity="0.4" transform="rotate(-35 11 10.5)" />
      <ellipse cx="12" cy="16.5" rx="2.6" ry="3.2" fill="#fff" />
      <ellipse cx="20" cy="16.5" rx="2.6" ry="3.2" fill="#fff" />
      <circle cx="12.2" cy="17" r="1.5" fill="#0f172a" />
      <circle cx="20.2" cy="17" r="1.5" fill="#0f172a" />
      <path
        d="M12.6 22.2 Q16 25.4 19.4 22.2"
        fill="none"
        stroke="#0f172a"
        strokeOpacity="0.72"
        strokeWidth="1.7"
        strokeLinecap="round"
      />
    </svg>
  );
};

// Nickname Input Component
const NicknameInput: React.FC<{ onSubmit: (nickname: string) => void }> = ({ onSubmit }) => {
  const [nickname, setNickname] = useState('');

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    onSubmit(nickname);
  };

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      <input
        type="text"
        value={nickname}
        onChange={(e) => setNickname(e.target.value)}
        placeholder="닉네임을 입력하세요"
        maxLength={20}
        className="w-full px-4 py-3 rounded-xl border-2 border-slate-300 focus:border-indigo-500 focus:outline-none text-center text-lg font-bold"
        autoFocus
      />
      <button
        type="submit"
        className="w-full bg-indigo-500 text-white font-black py-4 rounded-xl shadow-lg hover:bg-indigo-600 transition-all text-lg"
      >
        시작하기
      </button>
    </form>
  );
};

export default App;
