import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Check, Link2 } from 'lucide-react';
import { soundService } from '../services/sound';

/**
 * 게임 링크 복사 버튼 (초경량)
 * - 외부 라이브러리 없이 navigator.clipboard.writeText + 구형 웹뷰용 textarea 폴백만 쓴다.
 * - 복사 대상은 해시·임시 파라미터를 뺀 깔끔한 주소(origin + pathname).
 */
const gameShareUrl = (): string => {
  if (typeof window === 'undefined') return '';
  return window.location.origin + window.location.pathname;
};

const legacyCopy = (text: string): boolean => {
  const ta = document.createElement('textarea');
  ta.value = text;
  ta.setAttribute('readonly', '');
  ta.style.position = 'fixed';
  ta.style.top = '-1000px';
  ta.style.opacity = '0';
  document.body.appendChild(ta);
  ta.select();
  try {
    ta.setSelectionRange(0, text.length);
  } catch {
    /* ignore */
  }
  let ok = false;
  try {
    ok = document.execCommand('copy');
  } catch {
    ok = false;
  }
  document.body.removeChild(ta);
  return ok;
};

const CopyLinkButton: React.FC = () => {
  const [copied, setCopied] = useState(false);
  const [manualUrl, setManualUrl] = useState('');
  const timer = useRef<number | null>(null);

  useEffect(
    () => () => {
      if (timer.current) window.clearTimeout(timer.current);
    },
    []
  );

  const flash = useCallback(() => {
    setManualUrl('');
    setCopied(true);
    if (timer.current) window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setCopied(false), 1600);
  }, []);

  const copy = useCallback(() => {
    const url = gameShareUrl();
    const fallback = () => {
      if (legacyCopy(url)) {
        flash();
      } else {
        setCopied(false);
        setManualUrl(url);
      }
    };
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(url).then(flash, fallback);
    } else {
      fallback();
    }
  }, [flash]);

  const handleClick = () => {
    soundService.playClick();
    copy();
  };

  return (
    <div className="flex flex-col items-center gap-1">
      <button
        type="button"
        onClick={handleClick}
        aria-label="게임 링크 복사"
        className={`inline-flex items-center gap-1.5 rounded-full px-3 py-2 text-xs font-bold transition-colors ${
          copied
            ? 'bg-indigo-100 text-indigo-600'
            : 'bg-slate-100 text-slate-500 hover:bg-slate-200 hover:text-slate-700'
        }`}
      >
        {copied ? <Check size={14} /> : <Link2 size={14} />}
        <span aria-live="polite">{copied ? '복사됨' : '링크 복사'}</span>
      </button>
      {manualUrl && (
        <span className="max-w-[240px] select-all break-all text-[10px] font-bold text-slate-400">
          {manualUrl}
        </span>
      )}
    </div>
  );
};

export default CopyLinkButton;
