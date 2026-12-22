"use client";

import { useEffect, useRef, type CSSProperties, type ReactNode } from "react";

interface RevealItemProps {
  delay: number;
  className: string;
  children: ReactNode;
}

// 화면에 들어오면 한 번 떠오른다. 스크립트가 없거나 움직임을 줄인 환경에서는 처음부터 보인다.
export function RevealItem({ delay, className, children }: RevealItemProps) {
  const ref = useRef<HTMLLIElement>(null);

  useEffect(() => {
    const element = ref.current;
    if (!element || window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      return;
    }

    element.dataset.reveal = "wait";
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting) {
          element.dataset.reveal = "show";
          observer.disconnect();
        }
      },
      { threshold: 0.2 },
    );
    observer.observe(element);

    return () => {
      observer.disconnect();
      delete element.dataset.reveal;
    };
  }, []);

  return (
    <li ref={ref} className={className} style={{ "--delay": `${delay}ms` } as CSSProperties}>
      {children}
    </li>
  );
}
