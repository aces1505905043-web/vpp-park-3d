import { useCallback, useEffect, useRef, useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';

export interface ScrollableTabItem {
  id: string;
  label: string;
  badge?: string | number;
}

export interface ScrollableTabBarProps {
  tabs: ScrollableTabItem[];
  activeId: string;
  onChange: (id: string) => void;
  isDaytime: boolean;
  className?: string;
}

/**
 * ISA-101 窄栏单行横向翻页 Tab 组件：
 * - 左侧 < 箭头 + 中间隐藏原生滚动条的单行 Tab 槽 + 右侧 > 箭头
 * - 严守 whitespace-nowrap shrink-0，绝不折行、绝不撑宽父容器
 * - 点击 < / > 切换上下一项或平滑步进翻页，激活项自动 scrollIntoView
 */
export function ScrollableTabBar({
  tabs,
  activeId,
  onChange,
  isDaytime,
  className = '',
}: ScrollableTabBarProps) {
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const tabBtnRefs = useRef<Record<string, HTMLButtonElement | null>>({});

  const [canScrollLeft, setCanScrollLeft] = useState(false);
  const [canScrollRight, setCanScrollRight] = useState(false);

  const activeIdx = Math.max(
    0,
    tabs.findIndex((t) => t.id === activeId)
  );

  const updateScrollEdges = useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;
    const maxScroll = Math.max(0, el.scrollWidth - el.clientWidth);
    setCanScrollLeft(el.scrollLeft > 2);
    setCanScrollRight(maxScroll - el.scrollLeft > 2);
  }, []);

  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    updateScrollEdges();

    const ro = new ResizeObserver(() => updateScrollEdges());
    ro.observe(el);
    el.addEventListener('scroll', updateScrollEdges, { passive: true });

    return () => {
      ro.disconnect();
      el.removeEventListener('scroll', updateScrollEdges);
    };
  }, [tabs, updateScrollEdges]);

  // 激活项自动平滑滚入可视区
  useEffect(() => {
    const btn = tabBtnRefs.current[activeId];
    if (btn) {
      btn.scrollIntoView({
        inline: 'nearest',
        block: 'nearest',
        behavior: 'smooth',
      });
    }
    const timer = window.setTimeout(updateScrollEdges, 220);
    return () => window.clearTimeout(timer);
  }, [activeId, updateScrollEdges]);

  const handlePrev = () => {
    if (activeIdx > 0) {
      onChange(tabs[activeIdx - 1].id);
      return;
    }
    if (canScrollLeft && scrollRef.current) {
      scrollRef.current.scrollBy({ left: -120, behavior: 'smooth' });
    }
  };

  const handleNext = () => {
    if (activeIdx < tabs.length - 1) {
      onChange(tabs[activeIdx + 1].id);
      return;
    }
    if (canScrollRight && scrollRef.current) {
      scrollRef.current.scrollBy({ left: 120, behavior: 'smooth' });
    }
  };

  const prevDisabled = activeIdx <= 0 && !canScrollLeft;
  const nextDisabled = activeIdx >= tabs.length - 1 && !canScrollRight;

  const trackCls = isDaytime
    ? 'bg-slate-900/[0.06] border border-slate-900/[0.06]'
    : 'bg-white/[0.06] border border-white/[0.08]';

  const arrowBtnCls = (disabled: boolean) =>
    `w-6 h-7 rounded-lg flex items-center justify-center shrink-0 transition-all ${
      disabled
        ? isDaytime
          ? 'text-slate-300 cursor-not-allowed'
          : 'text-slate-600 cursor-not-allowed'
        : isDaytime
          ? 'text-slate-600 hover:bg-white/90 hover:text-slate-900 active:scale-95'
          : 'text-slate-300 hover:bg-white/15 hover:text-white active:scale-95'
    }`;

  return (
    <div
      className={`flex items-center gap-1 p-0.5 rounded-xl min-w-0 select-none ${trackCls} ${className}`}
    >
      <button
        type="button"
        onClick={handlePrev}
        disabled={prevDisabled}
        aria-label="上一页标签"
        title="切换上一个标签"
        className={arrowBtnCls(prevDisabled)}
      >
        <ChevronLeft className="w-3.5 h-3.5" />
      </button>

      <div
        ref={scrollRef}
        role="tablist"
        onWheel={(e) => {
          if (Math.abs(e.deltaY) > Math.abs(e.deltaX) && scrollRef.current) {
            scrollRef.current.scrollLeft += e.deltaY;
          }
        }}
        style={{ scrollbarWidth: 'none', msOverflowStyle: 'none' }}
        className="flex-1 min-w-0 flex items-center gap-1 overflow-x-auto whitespace-nowrap [&::-webkit-scrollbar]:hidden"
      >
        {tabs.map((tab) => {
          const active = tab.id === activeId;
          return (
            <button
              key={tab.id}
              ref={(node) => {
                tabBtnRefs.current[tab.id] = node;
              }}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => onChange(tab.id)}
              className={`h-7 px-2.5 rounded-lg text-[11px] font-semibold whitespace-nowrap shrink-0 inline-flex items-center justify-center gap-1 transition-all duration-200 ${
                active
                  ? isDaytime
                    ? 'bg-white text-slate-900 shadow-sm'
                    : 'bg-sky-500 text-white shadow-[0_0_12px_rgba(14,165,233,0.32)]'
                  : isDaytime
                    ? 'text-slate-600 hover:text-slate-900 hover:bg-white/55'
                    : 'text-slate-300 hover:text-white hover:bg-white/10'
              }`}
            >
              <span>{tab.label}</span>
              {tab.badge !== undefined && tab.badge !== '' && (
                <span
                  className={`inline-flex items-center justify-center min-w-[15px] h-[15px] px-1 rounded-full text-[9px] font-bold vpp-tabular leading-none ${
                    active
                      ? isDaytime
                        ? 'bg-sky-500/15 text-sky-700'
                        : 'bg-white/25 text-white'
                      : isDaytime
                        ? 'bg-rose-500/15 text-rose-600'
                        : 'bg-rose-500/25 text-rose-300'
                  }`}
                >
                  {tab.badge}
                </span>
              )}
            </button>
          );
        })}
      </div>

      <button
        type="button"
        onClick={handleNext}
        disabled={nextDisabled}
        aria-label="下一页标签"
        title="切换下一个标签"
        className={arrowBtnCls(nextDisabled)}
      >
        <ChevronRight className="w-3.5 h-3.5" />
      </button>
    </div>
  );
}

export default ScrollableTabBar;
