"use client";

import { useEffect, useRef, type ComponentPropsWithoutRef } from "react";

type ResizableTableProps = ComponentPropsWithoutRef<"table"> & {
  storageKey?: string;
  minimumColumnWidth?: number;
};

export function ResizableTable({ storageKey, minimumColumnWidth = 96, children, className = "", ...props }: ResizableTableProps) {
  const tableRef = useRef<HTMLTableElement>(null);

  useEffect(() => {
    const table = tableRef.current;
    if (!table) return;
    const headers = Array.from(table.querySelectorAll<HTMLTableCellElement>("thead th"));
    if (!headers.length) return;

    let savedWidths: number[] = [];
    if (storageKey) {
      try {
        const value = window.localStorage.getItem(`doclyn:table-widths:${storageKey}`);
        savedWidths = value ? JSON.parse(value) : [];
      } catch {
        savedWidths = [];
      }
    }

    if (savedWidths.length === headers.length) {
      headers.forEach((header, index) => {
        const width = Math.max(minimumColumnWidth, Number(savedWidths[index]) || minimumColumnWidth);
        header.style.width = `${width}px`;
        header.style.minWidth = `${width}px`;
      });
      const savedTableWidth = savedWidths.reduce((total, width) => total + Math.max(minimumColumnWidth, Number(width) || 0), 0);
      table.style.width = `max(100%, ${savedTableWidth}px)`;
    }

    const cleanups = headers.map((header) => {
      header.classList.add("group/resize", "relative");
      const handle = document.createElement("span");
      handle.setAttribute("role", "separator");
      handle.setAttribute("aria-orientation", "vertical");
      handle.setAttribute("aria-label", "Redimensionner la colonne");
      handle.className = "absolute -right-px top-0 z-10 h-full w-2 cursor-col-resize touch-none select-none after:absolute after:bottom-2 after:left-1/2 after:top-2 after:w-px after:-translate-x-1/2 after:bg-slate-300 after:opacity-0 after:transition-opacity hover:after:bg-blue-600 hover:after:opacity-100 group-hover/resize:after:opacity-100";
      header.appendChild(handle);

      const onPointerDown = (event: PointerEvent) => {
        event.preventDefault();
        event.stopPropagation();
        const startX = event.clientX;
        const startWidth = header.getBoundingClientRect().width;
        const startTableWidth = table.getBoundingClientRect().width;
        document.body.style.cursor = "col-resize";
        document.body.style.userSelect = "none";

        const onPointerMove = (moveEvent: PointerEvent) => {
          const nextWidth = Math.max(minimumColumnWidth, startWidth + moveEvent.clientX - startX);
          header.style.width = `${nextWidth}px`;
          header.style.minWidth = `${nextWidth}px`;
          table.style.width = `max(100%, ${Math.max(minimumColumnWidth, startTableWidth + nextWidth - startWidth)}px)`;
        };

        const onPointerUp = () => {
          document.body.style.cursor = "";
          document.body.style.userSelect = "";
          window.removeEventListener("pointermove", onPointerMove);
          window.removeEventListener("pointerup", onPointerUp);
          if (storageKey) {
            const widths = headers.map((item) => Math.round(item.getBoundingClientRect().width));
            window.localStorage.setItem(`doclyn:table-widths:${storageKey}`, JSON.stringify(widths));
          }
        };

        window.addEventListener("pointermove", onPointerMove);
        window.addEventListener("pointerup", onPointerUp, { once: true });
      };

      handle.addEventListener("pointerdown", onPointerDown);
      return () => {
        handle.removeEventListener("pointerdown", onPointerDown);
        handle.remove();
      };
    });

    return () => cleanups.forEach((cleanup) => cleanup());
  }, [minimumColumnWidth, storageKey, children]);

  return (
    <table
      ref={tableRef}
      className={`table-fixed border-collapse bg-white text-left text-slate-700 dark:bg-slate-950 dark:text-slate-200
        [&_thead]:bg-slate-50 [&_thead]:dark:bg-slate-900
        [&_th]:border-x-0 [&_th]:border-b [&_th]:border-slate-200 [&_th]:px-4 [&_th]:py-3.5
        [&_th]:text-[11px] [&_th]:font-semibold [&_th]:uppercase [&_th]:tracking-[0.06em] [&_th]:text-slate-600
        [&_th]:dark:border-slate-800 [&_th]:dark:text-slate-300
        [&_td]:border-x-0 [&_td]:border-b [&_td]:border-slate-100 [&_td]:px-4 [&_td]:py-3.5
        [&_td]:align-middle [&_td]:text-sm [&_td]:leading-5 [&_td]:dark:border-slate-900
        [&_tbody_tr]:transition-colors [&_tbody_tr:hover]:bg-slate-50/80 [&_tbody_tr:hover]:dark:bg-slate-900/60
        ${className}`}
      {...props}
    >
      {children}
    </table>
  );
}
