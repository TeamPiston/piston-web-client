"use client";

import { t } from "@/shared/i18n";
import { useCallback, useEffect, useRef, useState } from "react";
import { ApiError } from "@/shared/api";
import type { ChatHistoryMessage, ChatHistoryOptions, ChatHistoryPage } from "@/entities/chat";
import type { ChatMessage } from "./types";
import { reconcileSubmittedInputs, type SubmittedInput } from "./create-chat-messages";

export type GetCreateHistory = (options: ChatHistoryOptions) => Promise<ChatHistoryPage>;

export function useCreateChatHistory(getHistory?: GetCreateHistory) {
  const [{ chats, pendingReplies, submittedInputs, nextCursor, olderPageRevision }, setHistory] = useState<{
    chats: ChatHistoryMessage[];
    pendingReplies: ChatMessage[];
    submittedInputs: SubmittedInput[];
    /** null이면 가장 오래된 기록까지 받았고, undefined면 아직 한 번도 받지 못했다. */
    nextCursor: string | null | undefined;
    olderPageRevision: number;
  }>({ chats: [], pendingReplies: [], submittedInputs: [], nextCursor: undefined, olderPageRevision: 0 });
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
          submittedInputs: reconcileSubmittedInputs(previous.submittedInputs, chats),
          olderPageRevision: previous.olderPageRevision + (cursor === undefined ? 0 : 1),
          // A refreshed newest page can reuse the older cursor only when it overlaps the loaded range.
          nextCursor: !page.hasNext ? null : cursor === undefined && overlaps
            ? previous.nextCursor : page.nextCursor,
        };
      });
    } catch (cause) {
      if (inFlight.current !== controller) return;
      errorMessage = cause instanceof ApiError && cause.status === 401
        ? t("로그인 상태를 확인한 뒤 채팅 기록을 다시 불러와 주세요.")
        : t("채팅 기록을 불러오지 못했어요.");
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

  const appendInput = useCallback((message: ChatMessage, kind: SubmittedInput["kind"]) => {
    setHistory((previous) => ({
      ...previous,
      submittedInputs: [...previous.submittedInputs, {
        message,
        kind,
        knownUserIds: previous.chats.filter((chat) => chat.role === "USER" &&
          (kind === "chat" ? chat.message === message.content : chat.jobId !== null)).map(({ chatId }) => chatId),
      }],
    }));
  }, []);

  const appendReply = useCallback((chatId: string, reply: string, inputId?: string) => {
    setHistory((previous) => ({
      ...previous,
      pendingReplies: previous.chats.some((chat) => chat.chatId === chatId) ? previous.pendingReplies :
        [...previous.pendingReplies.filter(({ id }) => id !== chatId), { id: chatId, role: "assistant", content: reply }],
      submittedInputs: reconcileSubmittedInputs(previous.submittedInputs.map((input) =>
        input.message.id === inputId ? { ...input, replyId: chatId } : input), previous.chats),
    }));
  }, []);

  const acknowledgeModel = useCallback((inputId: string, taskId: string) => {
    setHistory((previous) => ({
      ...previous,
      submittedInputs: reconcileSubmittedInputs(previous.submittedInputs.map((input) =>
        input.message.id === inputId ? { ...input, taskId } : input), previous.chats),
    }));
  }, []);

  /** 접수 여부를 몰랐던 입력이 서버 기록에 있으면 그 메시지로 바꾼다. */
  const confirmInput = useCallback((inputId: string, chatId: string) => {
    setHistory((previous) => ({
      ...previous,
      submittedInputs: reconcileSubmittedInputs(previous.submittedInputs.map((input) =>
        input.message.id === inputId ? { ...input, canonicalId: chatId } : input), previous.chats),
    }));
  }, []);

  const markInput = useCallback((inputId: string, deliveryNote: string) => {
    setHistory((previous) => ({
      ...previous,
      submittedInputs: previous.submittedInputs.map((input) =>
        input.message.id === inputId ? { ...input, message: { ...input.message, deliveryNote } } : input),
    }));
  }, []);

  const clearLocalInputs = useCallback(() => {
    setHistory((previous) => ({ ...previous, submittedInputs: [], pendingReplies: [] }));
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
    chats, pendingReplies, submittedInputs, appendInput, appendReply, acknowledgeModel, confirmInput, markInput, clearLocalInputs, loading, error, hasMore: Boolean(nextCursor), isComplete: nextCursor === null, olderPageRevision, refreshLatest,
    olderPageNotice: isOlderPage ? (loading ? "" : error) : null,
    loadMore: () => { if (nextCursor) loadPage(nextCursor); },
    retry: () => { loadPage(requestedCursor.current); },
  };
}
