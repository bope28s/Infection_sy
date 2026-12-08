import React, { useMemo } from 'react';
import { motion } from 'framer-motion';

interface CharacterProps {
  player: 1 | 2;
  isSelected?: boolean;
  /** 방금 상대편에서 내 편으로 감염된 칸: 짧게 '톡' 커졌다 돌아온다 */
  isInfecting?: boolean;
  /** 우승 연출: 방긋 웃는 입 */
  happy?: boolean;
  /** 우승 연출: 금색 왕관 */
  crown?: boolean;
  /** 우승 연출: 통통 튀기 */
  bounce?: boolean;
}

const Character: React.FC<CharacterProps> = ({
  player,
  isSelected,
  isInfecting,
  happy,
  crown,
  bounce,
}) => {
  const isP1 = player === 1;

  // 애니메이션 delay를 컴포넌트 마운트 시 한 번만 생성 (리렌더링 시 유지)
  const animationDelay = useMemo(() => Math.random() * 2, []);

  // 3D Gradients and Colors
  // P1 (Blue): Cyan/Teal mix
  // P2 (Red): Rose/Red mix
  const bodyClass = isP1
    ? 'bg-[radial-gradient(circle_at_30%_30%,_#67e8f9_0%,_#06b6d4_50%,_#0e7490_100%)] shadow-[inset_-4px_-4px_6px_rgba(0,0,0,0.2)]'
    : 'bg-[radial-gradient(circle_at_30%_30%,_#fda4af_0%,_#f43f5e_50%,_#be123c_100%)] shadow-[inset_-4px_-4px_6px_rgba(0,0,0,0.2)]';

  const shadowColor = isP1 ? 'bg-cyan-900/20' : 'bg-rose-900/20';

  const floating = !isSelected && !bounce;

  return (
    <motion.div
      className={`relative w-full h-full flex items-center justify-center z-10${floating ? ' anim-germ-float' : ''}`}
      initial={{ scale: 1 }}
      animate={{
        scale: isInfecting ? [1, 1.22, 1] : isSelected ? 1.15 : 1,
        y: bounce ? [0, -7, 0] : isSelected ? -8 : 0,
        rotate: isSelected ? [0, -5, 5, 0] : 0,
      }}
      transition={{
        scale: isInfecting
          ? { duration: 0.3, times: [0, 0.45, 1], ease: 'easeOut' }
          : { type: 'spring', stiffness: 300, damping: 15 },
        y: bounce
          ? { duration: 0.9, repeat: Infinity, ease: 'easeInOut' }
          : { duration: 0.2 },
        rotate: isSelected ? { repeat: Infinity, duration: 0.4, ease: 'easeInOut' } : { duration: 0 },
        default: { duration: 0.3 },
      }}
      style={
        floating
          ? { animationDelay: `${animationDelay}s` }
          : undefined
      }
      // 부유 효과는 전역 CSS(index.css)의 키프레임을 클래스로만 사용한다.
    >
      {/* Shadow Blob (Grounding) */}
      {!isSelected && (
        <div
          className={`absolute bottom-0 w-2/3 h-1.5 rounded-full ${shadowColor} anim-germ-shadow`}
          style={{
            transform: 'translateY(150%)',
            animationDelay: `${animationDelay}s`,
          }}
        />
      )}

      {/* Main Body Container - Simplified without appendages */}
      <div className="relative w-[75%] h-[75%]">
        {/* 우승 왕관 */}
        {crown && <Crown />}

        {/* The Sphere */}
        <div
          className={`relative w-full h-full rounded-full ${bodyClass} z-10 overflow-hidden border-2 border-white/10 ring-1 ring-black/5`}
        >
          {/* Specular Highlight (Gloss) */}
          <div className="absolute top-[13%] left-[14%] w-[42%] h-[26%] bg-gradient-to-br from-white/55 to-white/5 rounded-full rotate-[-42deg]" />
          <div className="absolute top-[19%] left-[20%] w-[16%] h-[11%] bg-white/75 rounded-full" />

          {/* Face */}
          <div className="absolute inset-0 flex flex-col items-center justify-center pt-1 pointer-events-none">
            {/* Eyes */}
            <div className="flex gap-1.5 z-20">
              <Eye />
              <Eye />
            </div>

            {/* Mouth */}
            <div className="mt-0.5">
              {isSelected || happy ? (
                <div className="w-3 h-2 bg-slate-900 rounded-b-full overflow-hidden">
                  <div className="w-full h-1.5 bg-rose-400 mt-1 rounded-t-full"></div>
                </div>
              ) : (
                <SmileMouth />
              )}
            </div>
          </div>
        </div>
      </div>
    </motion.div>
  );
};

// 기본(미선택) 표정: 무표정 일자 입 대신 살짝 미소 짓는 곡선
const SmileMouth = () => (
  <svg viewBox="0 0 20 9" className="w-3.5 h-2 overflow-visible" aria-hidden="true">
    <path
      d="M2.5 1.6 Q10 8.4 17.5 1.6"
      fill="none"
      stroke="#0f172a"
      strokeOpacity="0.78"
      strokeWidth="2.2"
      strokeLinecap="round"
    />
  </svg>
);

// 금색 왕관 (깔끔한 단색 SVG)
const Crown = () => (
  <svg
    viewBox="0 0 28 20"
    className="absolute -top-[26%] left-1/2 -translate-x-1/2 w-[52%] h-auto z-20 overflow-visible"
    aria-hidden="true"
  >
    <path
      d="M3.2 15.2 L4.6 5.4 L9.6 10.1 L14 3.2 L18.4 10.1 L23.4 5.4 L24.8 15.2 Z"
      fill="#facc15"
      stroke="#b45309"
      strokeWidth="1.4"
      strokeLinejoin="round"
    />
    <rect x="3.6" y="15" width="20.8" height="3.2" rx="1.4" fill="#eab308" stroke="#b45309" strokeWidth="1.2" />
    <circle cx="14" cy="2.6" r="1.5" fill="#fef08a" stroke="#b45309" strokeWidth="0.9" />
    <circle cx="4.4" cy="4.8" r="1.3" fill="#fef08a" stroke="#b45309" strokeWidth="0.9" />
    <circle cx="23.6" cy="4.8" r="1.3" fill="#fef08a" stroke="#b45309" strokeWidth="0.9" />
  </svg>
);

// Sub-component for eyes
const Eye = () => {
  return (
    <div className="w-3.5 h-4 bg-white rounded-full relative shadow-[inset_0_1px_2px_rgba(0,0,0,0.2)] border border-slate-100 flex items-center justify-center overflow-hidden">
      {/* Pupil */}
      <div className="w-2 h-2 bg-slate-900 rounded-full relative">
        {/* Reflection in eye */}
        <div className="absolute top-0.5 right-0.5 w-0.5 h-0.5 bg-white rounded-full"></div>
      </div>
    </div>
  );
};

export default React.memo(Character);
