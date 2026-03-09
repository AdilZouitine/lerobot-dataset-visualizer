import React, {
  createContext,
  useContext,
  useRef,
  useState,
  useCallback,
} from "react";

// Volatile context — re-renders every consumer on each time update.
// Only subscribe to this if you genuinely need currentTime as React state.
type TimeValueContextType = { currentTime: number };
const TimeValueContext = createContext<TimeValueContextType>({ currentTime: 0 });

// Stable context — values here change only rarely (play/pause, duration).
// Subscribe to this to avoid re-rendering on every timeupdate.
type TimeControlContextType = {
  setCurrentTime: (t: number) => void;
  /** Imperatively subscribe to every time update without causing re-renders. */
  subscribe: (cb: (t: number) => void) => () => void;
  isPlaying: boolean;
  setIsPlaying: React.Dispatch<React.SetStateAction<boolean>>;
  duration: number;
  setDuration: React.Dispatch<React.SetStateAction<number>>;
};
const TimeControlContext = createContext<TimeControlContextType | undefined>(
  undefined,
);

/** Full context — re-renders on every time update. Use only when you need
 *  currentTime as React state (e.g. URL sync). */
export const useTime = () => {
  const value = useContext(TimeValueContext);
  const control = useContext(TimeControlContext);
  if (!control) throw new Error("useTime must be used within a TimeProvider");
  return { ...value, ...control };
};

/** Stable context — never re-renders due to time updates. Use subscribe()
 *  for imperative time-driven updates (video sync, slider position, etc.). */
export const useTimeControl = () => {
  const control = useContext(TimeControlContext);
  if (!control)
    throw new Error("useTimeControl must be used within a TimeProvider");
  return control;
};

export const TimeProvider: React.FC<{
  children: React.ReactNode;
  duration: number;
}> = ({ children, duration: initialDuration }) => {
  const [currentTime, setCurrentTimeState] = useState(0);
  const [isPlaying, setIsPlaying] = useState(false);
  const [duration, setDuration] = useState(initialDuration);
  const listeners = useRef<Set<(t: number) => void>>(new Set());

  const setCurrentTime = useCallback((t: number) => {
    setCurrentTimeState(t);
    listeners.current.forEach((fn) => fn(t));
  }, []);

  const subscribe = useCallback((cb: (t: number) => void) => {
    listeners.current.add(cb);
    return () => listeners.current.delete(cb);
  }, []);

  // Stable control value — only re-creates when isPlaying/duration change,
  // not on every time update.
  const controlValue = React.useMemo(
    () => ({ setCurrentTime, subscribe, isPlaying, setIsPlaying, duration, setDuration }),
    [setCurrentTime, subscribe, isPlaying, duration],
  );

  return (
    <TimeControlContext.Provider value={controlValue}>
      <TimeValueContext.Provider value={{ currentTime }}>
        {children}
      </TimeValueContext.Provider>
    </TimeControlContext.Provider>
  );
};
