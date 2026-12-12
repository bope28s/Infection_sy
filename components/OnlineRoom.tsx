import React, { useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { X, Copy, Check, Users, Loader, Wifi, WifiOff, Play } from 'lucide-react';
import { PlayerRecord } from '../services/backend';
import { InfectionRoom } from '../services/online';
import Character from './Character';

interface OnlineRoomProps {
  currentPlayer: PlayerRecord;
  room: InfectionRoom | null;
  link: 'connecting' | 'subscribed' | 'poll' | 'offline';
  error: string | null;
  busy: boolean;
  onCreate: () => void;
  onJoin: (code: string) => void;
  onStart: () => void;
  onLeave: () => void;
  onClose: () => void;
}

const LinkBadge: React.FC<{ link: OnlineRoomProps['link'] }> = ({ link }) => {
  const connected = link === 'subscribed' || link === 'poll';
  return (
    <span
      className={`inline-flex items-center gap-1 rounded-full px-2 py-1 text-[11px] font-bold ${
        connected ? 'bg-white/20 text-white' : 'bg-amber-300/90 text-amber-900'
      }`}
    >
      {connected ? <Wifi size={12} /> : <WifiOff size={12} />}
      {connected ? '실시간 연결' : '다시 연결 중'}
    </span>
  );
};

const OnlineRoomComponent: React.FC<OnlineRoomProps> = ({
  currentPlayer,
  room,
  link,
  error,
  busy,
  onCreate,
  onJoin,
  onStart,
  onLeave,
  onClose
}) => {
  const [mode, setMode] = useState<'create' | 'join'>('create');
  const [codeInput, setCodeInput] = useState('');
  const [copied, setCopied] = useState(false);

  const isHost = !!room && room.host_id === currentPlayer.id;
  const guest = room?.players.find((p) => p.id !== currentPlayer.id) || null;
  const me = room?.players.find((p) => p.id === currentPlayer.id) || null;

  const copyCode = async () => {
    if (!room) return;
    try {
      await navigator.clipboard.writeText(room.code);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      /* ignore */
    }
  };

  return (
    <div className="fixed inset-0 z-[100] flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm">
      <motion.div
        initial={{ scale: 0.9, opacity: 0 }}
        animate={{ scale: 1, opacity: 1 }}
        className="bg-white rounded-3xl shadow-2xl max-w-md w-full overflow-hidden flex flex-col border-4 border-indigo-200"
      >
        {/* Header */}
        <div className="bg-gradient-to-r from-indigo-500 to-purple-500 p-6 text-white relative">
          <button
            onClick={onClose}
            className="absolute top-4 right-4 p-2 hover:bg-white/20 rounded-full transition-colors"
            aria-label="닫기"
          >
            <X size={24} />
          </button>
          <div className="flex items-center gap-3 mb-1">
            <Users className="w-7 h-7" />
            <h2 className="text-2xl font-black">온라인 대전</h2>
          </div>
          <p className="text-white/80 text-xs font-bold">같은 방 코드로 두 기기가 한 판을 함께 봅니다.</p>
          {room && (
            <div className="mt-3">
              <LinkBadge link={link} />
            </div>
          )}

          {!room && (
            <div className="flex gap-2 mt-4">
              <button
                onClick={() => setMode('create')}
                className={`px-5 py-2 rounded-xl font-bold transition-all ${
                  mode === 'create' ? 'bg-white text-indigo-600 shadow-lg' : 'bg-white/20 text-white hover:bg-white/30'
                }`}
              >
                방 만들기
              </button>
              <button
                onClick={() => setMode('join')}
                className={`px-5 py-2 rounded-xl font-bold transition-all ${
                  mode === 'join' ? 'bg-white text-indigo-600 shadow-lg' : 'bg-white/20 text-white hover:bg-white/30'
                }`}
              >
                초대코드 입력
              </button>
            </div>
          )}
        </div>

        {/* Content */}
        <div className="flex-1 p-6">
          <AnimatePresence mode="wait">
            {!room ? (
              <motion.div
                key="form"
                initial={{ opacity: 0, y: 16 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -16 }}
                className="space-y-4"
              >
                {mode === 'create' ? (
                  <>
                    <p className="text-slate-600 text-center">
                      방을 만들면 숫자 4자리 코드가 생겨요.
                      <br />
                      친구에게 코드를 알려 주세요.
                    </p>
                    <button
                      onClick={onCreate}
                      disabled={busy}
                      className="w-full bg-indigo-500 text-white font-bold py-4 rounded-xl shadow-lg hover:bg-indigo-600 disabled:opacity-50 transition-all flex items-center justify-center gap-2"
                    >
                      {busy ? (
                        <>
                          <Loader className="w-5 h-5 animate-spin" /> 만드는 중...
                        </>
                      ) : (
                        '방 만들기'
                      )}
                    </button>
                  </>
                ) : (
                  <>
                    <p className="text-slate-600 text-center">친구에게 받은 숫자 4자리 코드를 입력하세요.</p>
                    <input
                      type="text"
                      inputMode="numeric"
                      pattern="[0-9]*"
                      autoComplete="off"
                      value={codeInput}
                      onChange={(e) => setCodeInput(e.target.value.replace(/\D/g, '').slice(0, 4))}
                      placeholder="예: 4827"
                      maxLength={4}
                      className="w-full px-4 py-3 rounded-xl border-2 border-slate-300 focus:border-indigo-500 focus:outline-none text-center text-3xl font-black tracking-[0.4em] tabular-nums"
                    />
                    <button
                      onClick={() => onJoin(codeInput)}
                      disabled={busy || codeInput.length !== 4}
                      className="w-full bg-indigo-500 text-white font-bold py-4 rounded-xl shadow-lg hover:bg-indigo-600 disabled:opacity-50 transition-all flex items-center justify-center gap-2"
                    >
                      {busy ? (
                        <>
                          <Loader className="w-5 h-5 animate-spin" /> 들어가는 중...
                        </>
                      ) : (
                        '참가하기'
                      )}
                    </button>
                  </>
                )}

                {error && (
                  <motion.div
                    initial={{ opacity: 0, y: -8 }}
                    animate={{ opacity: 1, y: 0 }}
                    className="bg-rose-100 text-rose-700 px-4 py-3 rounded-xl text-sm font-bold"
                  >
                    {error}
                  </motion.div>
                )}
              </motion.div>
            ) : (
              <motion.div
                key="room"
                initial={{ opacity: 0, scale: 0.94 }}
                animate={{ opacity: 1, scale: 1 }}
                className="text-center space-y-6"
              >
                <div>
                  <p className="text-slate-500 text-sm font-bold mb-2">방 코드</p>
                  <div className="flex items-center justify-center gap-3">
                    <div className="bg-indigo-100 px-6 py-4 rounded-xl">
                      <p className="text-4xl font-black text-indigo-700 tracking-widest">{room.code}</p>
                    </div>
                    <button
                      onClick={copyCode}
                      className="p-3 bg-slate-100 hover:bg-slate-200 rounded-xl transition-colors"
                      title="복사"
                    >
                      {copied ? <Check className="w-6 h-6 text-green-600" /> : <Copy className="w-6 h-6 text-slate-600" />}
                    </button>
                  </div>
                </div>

                <div className="space-y-3">
                  {[1, 2].map((seat) => {
                    const player = room.players.find((p) => p.seat === seat);
                    return (
                      <div key={seat} className="bg-slate-50 p-3 rounded-xl flex items-center gap-3">
                        <div className="w-11 h-11 flex-shrink-0 flex items-center justify-center">
                          <Character player={seat as 1 | 2} />
                        </div>
                        <div className="flex-1 text-left">
                          <p className="font-bold text-slate-800">
                            {player
                              ? `${player.name}${player.id === currentPlayer.id ? ' (나)' : ''}`
                              : '기다리는 중...'}
                          </p>
                          <p className="text-xs text-slate-400 font-bold">
                            {seat === 1 ? 'Blue' : 'Red'}
                            {player && room.host_id === player.id ? ' · 방장' : ''}
                          </p>
                        </div>
                      </div>
                    );
                  })}
                </div>

                {isHost ? (
                  <div className="space-y-2">
                    <button
                      onClick={onStart}
                      disabled={!guest || busy}
                      className={`w-full font-bold py-4 rounded-xl shadow-lg transition-all flex items-center justify-center gap-2 ${
                        guest ? 'bg-green-500 text-white hover:bg-green-600' : 'bg-slate-200 text-slate-500'
                      }`}
                    >
                      <Play className="w-5 h-5" />
                      {guest ? '게임 시작' : '상대 입장 대기 중...'}
                    </button>
                    <p className="text-xs text-slate-400">
                      {guest ? '두 사람이 모두 들어왔어요. 시작하면 상대 화면도 함께 열려요.' : '코드를 알려 주면 상대가 들어옵니다.'}
                    </p>
                  </div>
                ) : (
                  <div className="bg-indigo-50 text-indigo-600 px-4 py-4 rounded-xl font-bold text-sm">
                    방장이 시작하기를 기다리는 중...
                  </div>
                )}

                {!me && (
                  <p className="text-xs text-rose-500 font-bold">이 방에 내 자리가 없어요. 다시 들어와 주세요.</p>
                )}

                <button onClick={onLeave} className="w-full text-slate-400 font-bold py-2 hover:text-slate-600 text-sm">
                  방 나가기
                </button>
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      </motion.div>
    </div>
  );
};

export default OnlineRoomComponent;
