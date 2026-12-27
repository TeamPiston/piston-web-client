import { getWebcamSnapshot } from "../api/webcam";

/** 사진을 이 간격으로 다시 받는다. 프린터실 노트북과 터널을 거치므로 화면마다 따로 받지 않는다. */
export const WEBCAM_REFRESH_MS = 2000;

export interface WebcamFrame {
  /** 마지막으로 받은 사진의 blob URL. 아직 못 받았으면 null. */
  src: string | null;
  receivedAt: number;
  /** 마지막 시도가 실패했으면 그 시각. 끊긴 동안 "N분 전"이 계속 갱신되게 실패할 때마다 새로 담는다. */
  failedAt: number | null;
}

const EMPTY_FRAME: WebcamFrame = { src: null, receivedAt: 0, failedAt: null };

let frame = EMPTY_FRAME;
let settledAt: number | null = null;
let running: AbortController | null = null;
let timer: ReturnType<typeof setTimeout> | undefined;
const listeners = new Set<() => void>();
const watchers = new Set<symbol>();

export const getWebcamFrame = () => frame;
export const getServerWebcamFrame = () => EMPTY_FRAME;

/** 사진이 바뀔 때 알린다. 아무도 쓰지 않으면 마지막 사진을 지운다. */
export function subscribeWebcam(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
    if (listeners.size > 0) return;
    if (frame.src) URL.revokeObjectURL(frame.src);
    frame = EMPTY_FRAME;
    settledAt = null;
  };
}

/** 카메라가 화면에 보이는 동안 부른다. 보이는 카메라가 몇 개든 새로고침은 하나만 돈다. */
export function watchWebcam() {
  const watcher = Symbol();
  if (watchers.size === 0) document.addEventListener("visibilitychange", updateLoop);
  watchers.add(watcher);
  updateLoop();
  return () => {
    if (!watchers.delete(watcher)) return;
    if (watchers.size === 0) document.removeEventListener("visibilitychange", updateLoop);
    updateLoop();
  };
}

function updateLoop() {
  const shouldRun = watchers.size > 0 && !document.hidden;
  if (shouldRun === (running !== null)) return;
  if (!shouldRun) {
    running?.abort();
    running = null;
    clearTimeout(timer);
    return;
  }
  const controller = new AbortController();
  running = controller;
  // 스크롤이나 탭 전환을 반복해도 정해진 간격보다 자주 받지 않는다.
  const wait = settledAt === null ? 0 : settledAt + WEBCAM_REFRESH_MS - Date.now();
  if (wait > 0) timer = setTimeout(() => void refresh(controller), Math.min(wait, WEBCAM_REFRESH_MS));
  else void refresh(controller);
}

async function refresh(controller: AbortController) {
  let next: WebcamFrame;
  try {
    const blob = await getWebcamSnapshot(controller.signal);
    if (controller.signal.aborted) return;
    next = { src: URL.createObjectURL(blob), receivedAt: Date.now(), failedAt: null };
    if (frame.src) URL.revokeObjectURL(frame.src);
  } catch {
    if (controller.signal.aborted) return;
    next = { ...frame, failedAt: Date.now() };
  }
  frame = next;
  settledAt = Date.now();
  timer = setTimeout(() => void refresh(controller), WEBCAM_REFRESH_MS);
  for (const listener of [...listeners]) listener();
}
