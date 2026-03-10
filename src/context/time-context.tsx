import React, {
  createContext,
  useContext,
  useRef,
  useState,
  useCallback,
  useEffect,
  useMemo,
} from "react";

// ── Volatile time context ─────────────────────────────────────────────────────
// Re-renders every consumer on each throttled tick. Only use when you genuinely
// need currentTime as React state (e.g. URL sync, conditional rendering).
type TimeContextType = {
  currentTime: number;
  setCurrentTime: (t: number) => void;
  subscribe: (cb: (t: number) => void) => () => void;
  duration: number;
  setDuration: React.Dispatch<React.SetStateAction<number>>;
};

// ── Stable time-control context ───────────────────────────────────────────────
// Never re-renders on time updates — only changes when duration changes.
// Use for components that only write time or subscribe imperatively.
type TimeControlContextType = {
  setCurrentTime: (t: number) => void;
  subscribe: (cb: (t: number) => void) => () => void;
  duration: number;
  setDuration: React.Dispatch<React.SetStateAction<number>>;
};

type PlaybackContextType = {
  isPlaying: boolean;
  setIsPlaying: React.Dispatch<React.SetStateAction<boolean>>;
};

const TimeContext = createContext<TimeContextType | undefined>(undefined);
const TimeControlContext = createContext<TimeControlContextType | undefined>(undefined);
const PlaybackContext = createContext<PlaybackContextType | undefined>(undefined);

/** Volatile — re-renders on every throttled time update. */
export const useTime = (): TimeContextType => {
  const ctx = useContext(TimeContext);
  if (!ctx) throw new Error("useTime must be used within a TimeProvider");
  return ctx;
};

/** Stable — never re-renders on time updates. Use subscribe() for imperative
 *  time-driven updates (video sync, slider position, chart cursor). */
export const useTimeControl = (): TimeControlContextType => {
  const ctx = useContext(TimeControlContext);
  if (!ctx) throw new Error("useTimeControl must be used within a TimeProvider");
  return ctx;
};

export const usePlayback = (): PlaybackContextType => {
  const ctx = useContext(PlaybackContext);
  if (!ctx) throw new Error("usePlayback must be used within a TimeProvider");
  return ctx;
};

const TIME_RENDER_THROTTLE_MS = 80;

export const TimeProvider: React.FC<{
  children: React.ReactNode;
  duration: number;
}> = ({ children, duration: initialDuration }) => {
  const [currentTime, setCurrentTimeState] = useState(0);
  const [duration, setDuration] = useState(initialDuration);
  const [isPlaying, setIsPlaying] = useState(false);
  const listeners = useRef<Set<(t: number) => void>>(new Set());

  // Keep the authoritative time in a ref so subscribers always see the latest
  // value without waiting for a React render cycle.
  const timeRef = useRef(0);
  const rafId = useRef<number | null>(null);
  const lastRenderTime = useRef(0);

  const updateTime = useCallback((t: number) => {
    timeRef.current = t;
    listeners.current.forEach((fn) => fn(t));

    // Throttle React state updates — during playback, timeupdate fires ~4×/sec.
    // Coalescing with rAF + a minimum interval avoids cascading re-renders.
    if (rafId.current === null) {
      rafId.current = requestAnimationFrame(() => {
        rafId.current = null;
        const now = performance.now();
        if (now - lastRenderTime.current >= TIME_RENDER_THROTTLE_MS) {
          lastRenderTime.current = now;
          setCurrentTimeState(timeRef.current);
        }
      });
    }
  }, []);

  useEffect(() => {
    return () => {
      if (rafId.current !== null) cancelAnimationFrame(rafId.current);
    };
  }, []);

  // When playback stops, flush the exact final time so the UI matches.
  useEffect(() => {
    if (!isPlaying) setCurrentTimeState(timeRef.current);
  }, [isPlaying]);

  const subscribe = useCallback((cb: (t: number) => void) => {
    listeners.current.add(cb);
    return () => listeners.current.delete(cb);
  }, []);

  // Stable control value — only re-creates when duration changes, never on
  // time updates. Components using useTimeControl() are insulated from the
  // high-frequency setCurrentTimeState calls above.
  const controlValue = useMemo(
    () => ({ setCurrentTime: updateTime, subscribe, duration, setDuration }),
    [updateTime, subscribe, duration],
  );

  const timeValue = useMemo(
    () => ({
      currentTime,
      setCurrentTime: updateTime,
      subscribe,
      duration,
      setDuration,
    }),
    [currentTime, updateTime, subscribe, duration],
  );

  const playbackValue = useMemo(
    () => ({ isPlaying, setIsPlaying }),
    [isPlaying],
  );

  return (
    <TimeControlContext.Provider value={controlValue}>
      <TimeContext.Provider value={timeValue}>
        <PlaybackContext.Provider value={playbackValue}>
          {children}
        </PlaybackContext.Provider>
      </TimeContext.Provider>
    </TimeControlContext.Provider>
  );
};
