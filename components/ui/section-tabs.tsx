"use client";

import { useEffect, useRef, type KeyboardEvent, type ReactNode } from "react";
import { cn } from "@/lib/utils";

type TabItem<Key extends string = string> = { key: Key; label: string; icon?: ReactNode };

const surface = "min-w-0 max-w-full";
const viewport = "overflow-x-auto [scrollbar-width:thin]";
const strip = "flex w-max gap-5 sm:gap-7";
const itemStyle = "relative inline-flex min-h-11 shrink-0 items-center gap-2 whitespace-nowrap px-0.5 py-2.5 text-sm font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-ring";
const activeStyle = "font-semibold text-foreground after:pointer-events-none after:absolute after:inset-x-0 after:bottom-0 after:h-0.5 after:rounded-full after:bg-primary";
const inactiveStyle = "text-muted-foreground hover:text-foreground";

function useVisibleSelection(active: string) {
  const track = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const container = track.current;
    const selected = container?.querySelector('[aria-selected="true"]');
    if (!container || !selected) return;
    const parent = container.getBoundingClientRect();
    const child = selected.getBoundingClientRect();
    if (child.left < parent.left) container.scrollLeft += child.left - parent.left;
    else if (child.right > parent.right) container.scrollLeft += child.right - parent.right;
  }, [active]);
  return track;
}

export function ContentTabs<Key extends string>({ id, label, items, active, onChange, className }: {
  id: string; label: string; items: TabItem<Key>[]; active: Key; onChange: (key: Key) => void; className?: string;
}) {
  const track = useVisibleSelection(active);

  function navigate(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    const destination = {
      ArrowLeft: (index + items.length - 1) % items.length,
      ArrowRight: (index + 1) % items.length,
      Home: 0,
      End: items.length - 1,
    }[event.key];
    if (destination === undefined) return;
    event.preventDefault();
    const next = items[destination];
    onChange(next.key);
    document.getElementById(`${id}-${next.key}`)?.focus();
  }

  return <div className={cn(surface, className)}>
    <div ref={track} className={viewport}>
      <div role="tablist" aria-label={label} className={strip}>
        {items.map((item, index) => {
          const current = item.key === active;
          return <button key={item.key} id={`${id}-${item.key}`} type="button" role="tab" aria-selected={current}
            aria-controls={`${id}-panel`} tabIndex={current ? 0 : -1}
            onKeyDown={(event) => navigate(event, index)} onClick={() => onChange(item.key)}
            className={cn(itemStyle, current ? activeStyle : inactiveStyle)}>
            {item.icon}{item.label}
          </button>;
        })}
      </div>
    </div>
  </div>;
}
