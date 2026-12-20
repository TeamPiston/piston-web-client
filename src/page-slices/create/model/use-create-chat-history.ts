"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { ApiError } from "@/shared/api";
import type { ChatHistoryMessage, ChatHistoryOptions, ChatHistoryPage } from "@/entities/chat";
import type { ChatMessage } from "./types";

export type GetCreateHistory = (options: ChatHistoryOptions) => Promise<ChatHistoryPage>;

export function useCreateChatHistory(getHistory?: GetCreateHistory) {
  const [{ chats, pendingReplies, nextCursor, olderPageRevision }, setHistory] = useState<{
    chats: ChatHistoryMessage[];
    pendingReplies: ChatMessage[];
    nextCursor: string | null;
    olderPageRevision: number;
  }>({ chats: [], pendingReplies: [], nextCursor: null, olderPageRevision: 0 });
  const [{ loading, error, isOlderPage }, setRequest] = useState({ loading: !!getHistory, error: "", isOlderPage: false });
  const inFlight = useRef<AbortController | null>(null);
  const requestedCursor = useRef<string | undefined>(undefined);
  const usedCursors = useRef(new Set<string>());

  const load = useCallback(async (cursor?: string) => {
    if (!getHistory || inFlight.current) return;
    const controller = new AbortController();
    inFlight.current = controller;
    requestedCursor.current = cursor;
    let errorMessage = "";
    try {
      const page = await getHistory({ cursor, size: 30, signal: controller.signal });
      if (inFlight.current !== controller) return;
      if (page.hasNext && (!page.nextCursor?.trim() || page.nextCursor === cursor || usedCursors.current.has(page.nextCursor))) {
        throw new Error("Invalid chat continuation cursor");
      }
      if (cursor !== undefined) usedCursors.current.add(cursor);
      setHistory((previous) => {
        const combined = new Map(previous.chats.map((chat) => [chat.chatId, chat]));
        const overlaps = page.chats.some((chat) => combined.has(chat.chatId));
        for (const chat of page.chats) combined.set(chat.chatId, chat);
        const chats = Array.from(combined.values()).sort((a, b) =>
          Date.parse(a.createdAt) - Date.parse(b.createdAt) ||
          a.chatId.localeCompare(b.chatId, "en", { numeric: true }));
        return {
          chats,
          // Once GET confirms an assistant row, its POST fallback is no longer needed.
          pendingReplies: previous.pendingReplies.filter(({ id }) => !combined.has(id)),
          olderPageRevision: previous.olderPageRevision + (cursor === undefined ? 0 : 1),
          // A refreshed newest page can reuse the older cursor only when it overlaps the loaded range.
          nextCursor: !page.hasNext ? null : cursor === undefined && overlaps
            ? previous.nextCursor : page.nextCursor,
        };
      });
    } catch (cause) {
      if (inFlight.current !== controller) return;
      errorMessage = cause instanceof ApiError && cause.status === 401
        ? "로그인 상태를 확인한 뒤 채팅 기록을 다시 불러와 주세요."
        : "채팅 기록을 불러오지 못했어요.";
    } finally {
      if (inFlight.current === controller) {
        inFlight.current = null;
        setRequest({ loading: false, error: errorMessage, isOlderPage: cursor !== undefined });
      }
    }
  }, [getHistory]);

  useEffect(() => {
    let active = true;
    queueMicrotask(() => { if (active) void load(); });
    return () => {
      active = false;
      inFlight.current?.abort();
      inFlight.current = null;
    };
  }, [load]);

  const appendReply = useCallback((chatId: string, reply: string) => {
    setHistory((previous) => {
      if (previous.chats.some((chat) => chat.chatId === chatId)) return previous;
      return {
        ...previous,
        pendingReplies: [...previous.pendingReplies.filter(({ id }) => id !== chatId), {
          id: chatId, role: "assistant", content: reply,
        }],
      };
    });
  }, []);

  const refreshLatest = useCallback(() => {
    if (!getHistory) return;
    const previous = inFlight.current;
    inFlight.current = null;
    previous?.abort();
    usedCursors.current.clear();
    setRequest((previous) => ({ ...previous, loading: true, isOlderPage: false }));
    void load();
  }, [getHistory, load]);

  function loadPage(cursor?: string) {
    if (!getHistory || inFlight.current || (cursor !== undefined && usedCursors.current.has(cursor))) return;
    setRequest((previous) => ({ ...previous, loading: true, isOlderPage: cursor !== undefined }));
    void load(cursor);
  }

  return {
    chats, pendingReplies, appendReply, loading, error, hasMore: nextCursor !== null, olderPageRevision, refreshLatest,
    olderPageNotice: isOlderPage ? (loading ? "" : error) : null,
    loadMore: () => { if (nextCursor !== null) loadPage(nextCursor); },
    retry: () => { loadPage(requestedCursor.current); },
  };
}
