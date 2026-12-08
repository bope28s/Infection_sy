import React from 'react';
import { CellState, Move, Player, Position } from '../types';
import Character from './Character';
import { motion, AnimatePresence } from 'framer-motion';

interface BoardProps {
  board: CellState[][];
  selectedPos: Position | null;
  validMoves: Move[];
  onCellClick: (pos: Position) => void;
}

const Board: React.FC<BoardProps> = ({
  board,
  selectedPos,
  validMoves,
  onCellClick,
}) => {
  // 방금 감염(전염)되어 편이 바뀐 칸만 따로 기억한다.
  // (보드 전체가 아니라 실제로 바뀐 칸에만 팝 모션을 준다)
  const prevBoardRef = React.useRef<CellState[][] | null>(null);
  const [infecting, setInfecting] = React.useState<string[]>([]);

  React.useEffect(() => {
    const prev = prevBoardRef.current;
    prevBoardRef.current = board;

    // 새 판(리셋)이나 복원처럼 말 수가 크게 달라진 경우에는 감염 연출을 하지 않는다.
    const countOf = (b: CellState[][]) => b.reduce((n, row) => n + row.filter((v) => v === 1 || v === 2).length, 0);
    const reset =
      !prev ||
      prev.length !== board.length ||
      Math.abs(countOf(board) - countOf(prev)) > 1;

    if (reset) {
      setInfecting((old) => (old.length ? [] : old));
      return;
    }

    const flipped: string[] = [];
    for (let r = 0; r < board.length; r++) {
      for (let c = 0; c < board[r].length; c++) {
        const now = board[r][c];
        const was = prev[r][c];
        if ((now === 1 || now === 2) && (was === 1 || was === 2) && now !== was) {
          flipped.push(`${r}-${c}`);
        }
      }
    }

    if (!flipped.length) {
      setInfecting((old) => (old.length ? [] : old));
      return;
    }

    setInfecting(flipped);
    const timer = window.setTimeout(() => setInfecting([]), 380);
    return () => window.clearTimeout(timer);
  }, [board]);

  const getMoveTypeForCell = (r: number, c: number): 'clone' | 'jump' | null => {
    if (!selectedPos) return null;
    const move = validMoves.find(
      (m) => m.from.r === selectedPos.r && m.from.c === selectedPos.c && m.to.r === r && m.to.c === c
    );
    return move ? move.type : null;
  };

  return (
    <div className="relative p-2 bg-indigo-900/40 rounded-xl shadow-2xl border-4 border-indigo-300/30">
      <div
        className="grid gap-1 sm:gap-2"
        style={{
          gridTemplateColumns: `repeat(${board.length}, minmax(0, 1fr))`,
        }}
      >
        {board.map((row, r) =>
          row.map((cellState, c) => {
            const isSelected = selectedPos?.r === r && selectedPos?.c === c;
            const moveType = getMoveTypeForCell(r, c);

            // Highlight possible moves
            const isCloneTarget = moveType === 'clone';
            const isJumpTarget = moveType === 'jump';
            const showMoveHighlight = isCloneTarget || isJumpTarget;

            // 점령 칸 파스텔 틴트 (P1=연한 하늘색, P2=연한 분홍색)
            // 이동 하이라이트가 뜬 칸에서는 기존 하이라이트가 우선 보이도록 틴트를 끈다.
            const occupiedTint = showMoveHighlight
              ? isCloneTarget
                ? 'bg-green-50 border-green-200'
                : 'bg-yellow-50 border-yellow-200'
              : cellState === 1
                ? 'bg-sky-100 border-sky-200'
                : cellState === 2
                  ? 'bg-rose-100 border-rose-200'
                  : (r + c) % 2 === 0
                    ? 'bg-indigo-100 border-indigo-200'
                    : 'bg-white border-slate-200';

            return (
              <div
                key={`${r}-${c}`}
                onClick={() => onCellClick({ r, c })}
                className={`
                  aspect-square rounded-lg sm:rounded-xl relative cursor-pointer
                  transition-[background-color,border-color,transform] duration-200 border-b-4
                  ${occupiedTint}
                  ${isSelected ? 'ring-4 ring-yellow-400 z-10 scale-105' : ''}
                  ${isCloneTarget ? 'ring-4 ring-green-400' : ''}
                  ${isJumpTarget ? 'ring-4 ring-yellow-400' : ''}
                  hover:brightness-95
                `}
              >
                {/* Move Hint Indicators */}
                {isCloneTarget && (
                  <div className="absolute inset-0 flex items-center justify-center opacity-40">
                    <div className="w-[80%] h-[80%] border-2 border-dashed border-green-500 rounded-full animate-pulse"></div>
                  </div>
                )}
                {isJumpTarget && (
                  <div className="absolute inset-0 flex items-center justify-center opacity-40">
                    <div className="w-[80%] h-[80%] border-2 border-dashed border-yellow-500 rounded-full animate-pulse"></div>
                  </div>
                )}

                <div className="w-full h-full flex items-center justify-center">
                  <AnimatePresence initial={false}>
                    {cellState !== 0 && cellState !== -1 && (
                      <motion.div
                        key={`${r}-${c}`}
                        initial={{ scale: 0 }}
                        animate={{ scale: 1 }}
                        exit={{ scale: 0 }}
                        transition={{ type: 'spring', stiffness: 500, damping: 30 }}
                        className="w-full h-full flex items-center justify-center"
                      >
                        <Character
                          player={cellState as Player}
                          isSelected={isSelected}
                          isInfecting={infecting.includes(`${r}-${c}`)}
                        />
                      </motion.div>
                    )}
                  </AnimatePresence>
                </div>
              </div>
            );
          })
        )}
      </div>
    </div>
  );
};

export default React.memo(Board);
