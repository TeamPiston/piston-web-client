"use client";

import { Check, ChevronDown, Globe } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { getLocale, LOCALES, setLocale, t } from "@/shared/i18n";

export function LanguageSelect() {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const locale = getLocale();
  const current = LOCALES.find(({ code }) => code === locale);

  useEffect(() => {
    if (!open) return;
    function closeOutside(event: Event) {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    }
    function closeOnEscape(event: KeyboardEvent) {
      if (event.key !== "Escape") return;
      setOpen(false);
      triggerRef.current?.focus();
    }
    document.addEventListener("pointerdown", closeOutside);
    document.addEventListener("focusin", closeOutside);
    document.addEventListener("keydown", closeOnEscape);
    return () => {
      document.removeEventListener("pointerdown", closeOutside);
      document.removeEventListener("focusin", closeOutside);
      document.removeEventListener("keydown", closeOnEscape);
    };
  }, [open]);

  return (
    <div ref={rootRef} className="relative">
      <button
        ref={triggerRef}
        type="button"
        aria-label={`${t("언어 선택")}: ${current?.label}`}
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
        className={`flex h-9 items-center gap-1.5 whitespace-nowrap rounded-full px-3 text-sm font-medium transition-colors hover:bg-gray-100 focus-visible:outline-2 focus-visible:outline-[#5a7bff] ${open ? "bg-gray-100 text-gray-950" : "text-gray-600"}`}
      >
        <Globe className="h-4 w-4 shrink-0" aria-hidden="true" />
        {current?.label}
        <ChevronDown className={`h-3.5 w-3.5 shrink-0 transition-transform ${open ? "rotate-180" : ""}`} aria-hidden="true" />
      </button>
      {open && (
        <ul className="absolute right-0 top-full z-50 mt-2 w-36 rounded-xl border border-gray-200 bg-white p-1.5 shadow-lg">
          {LOCALES.map(({ code, label }) => (
            <li key={code}>
              <button
                type="button"
                lang={code}
                aria-current={code === locale ? "true" : undefined}
                onClick={() => (code === locale ? setOpen(false) : setLocale(code))}
                className={`flex h-10 w-full items-center justify-between rounded-lg px-3 text-sm transition-colors hover:bg-gray-100 focus-visible:outline-2 focus-visible:outline-[#5a7bff] ${code === locale ? "font-semibold text-[#5a7bff]" : "text-gray-700"}`}
              >
                {label}
                {code === locale && <Check className="h-4 w-4" aria-hidden="true" />}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
