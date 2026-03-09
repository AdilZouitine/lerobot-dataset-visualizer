"use client";

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useTimeControl } from "../context/time-context";
import {
  LineChart,
  Line,
  XAxis,
  YAxis,
  CartesianGrid,
  ResponsiveContainer,
} from "recharts";

import React from "react";

type DataGraphProps = {
  data: Array<Array<Record<string, number>>>;
  onChartsReady?: () => void;
};

const SERIES_NAME_DELIMITER = " | ";

// DataRecharts no longer manages a time-driven displayTime state. Each
// SingleDataGraph subscribes to time changes internally and updates its cursor
// and legend values via direct DOM manipulation — this avoids triggering
// Recharts SVG re-renders (which are expensive) on every timeupdate.
export const DataRecharts = React.memo(
  ({ data, onChartsReady }: DataGraphProps) => {
    // Shared hover state across charts (user-initiated, infrequent)
    const [hoveredTime, setHoveredTime] = useState<number | null>(null);

    useEffect(() => {
      if (typeof onChartsReady === "function") onChartsReady();
    }, [onChartsReady]);

    if (!Array.isArray(data) || data.length === 0) return null;

    return (
      <div className="grid md:grid-cols-2 grid-cols-1 gap-4">
        {data.map((group, idx) => (
          <SingleDataGraph
            key={idx}
            data={group}
            hoveredTime={hoveredTime}
            setHoveredTime={setHoveredTime}
          />
        ))}
      </div>
    );
  },
);

// ─── helpers ─────────────────────────────────────────────────────────────────

function flattenRow(row: Record<string, any>, prefix = ""): Record<string, number> {
  const result: Record<string, number> = {};
  for (const [key, value] of Object.entries(row)) {
    if (typeof value === "number") {
      result[prefix ? `${prefix}${SERIES_NAME_DELIMITER}${key}` : key] = value;
    } else if (value !== null && typeof value === "object" && !Array.isArray(value)) {
      Object.assign(result, flattenRow(value, prefix ? `${prefix}${SERIES_NAME_DELIMITER}${key}` : key));
    }
  }
  if ("timestamp" in row) result["timestamp"] = row["timestamp"];
  return result;
}

function groupKeys(keys: string[]) {
  const groups: Record<string, string[]> = {};
  const singles: string[] = [];
  for (const key of keys) {
    const parts = key.split(SERIES_NAME_DELIMITER);
    if (parts.length > 1) {
      const g = parts[0];
      (groups[g] ??= []).push(key);
    } else {
      singles.push(key);
    }
  }
  return { groups, singles };
}

function makeColorMap(keys: string[]): Record<string, string> {
  const map: Record<string, string> = {};
  keys.forEach((k, i) => { map[k] = `hsl(${i * (360 / keys.length)}, 100%, 50%)`; });
  return map;
}

// ─── SingleDataGraph ──────────────────────────────────────────────────────────

const SingleDataGraph = React.memo(
  ({
    data,
    hoveredTime,
    setHoveredTime,
  }: {
    data: Array<Record<string, number>>;
    hoveredTime: number | null;
    setHoveredTime: (t: number | null) => void;
  }) => {
    const { subscribe, setCurrentTime } = useTimeControl();

    const chartData = useMemo(() => data.map((row) => flattenRow(row)), [data]);

    const [dataKeys, setDataKeys] = useState<string[]>([]);
    const [visibleKeys, setVisibleKeys] = useState<string[]>([]);
    useEffect(() => {
      if (!chartData.length) return;
      const keys = Object.keys(chartData[0]).filter((k) => k !== "timestamp");
      setDataKeys(keys);
      setVisibleKeys(keys);
    }, [chartData]);

    const { groups, singles } = useMemo(() => groupKeys(dataKeys), [dataKeys]);
    const allGroups = useMemo(() => [...Object.keys(groups), ...singles], [groups, singles]);
    const groupColorMap = useMemo(() => makeColorMap(allGroups), [allGroups]);

    // ── imperative cursor positioning ───────────────────────────────────────
    const containerRef = useRef<HTMLDivElement>(null);
    const cursorRef = useRef<HTMLDivElement>(null);
    // Cached plot-area bounds (left offset from container edge, and width)
    const plotBoundsRef = useRef({ left: 0, width: 0, top: 0, height: 0 });

    const minTime = useMemo(() => chartData[0]?.timestamp ?? 0, [chartData]);
    const maxTime = useMemo(() => chartData[chartData.length - 1]?.timestamp ?? 1, [chartData]);
    const minTimeRef = useRef(minTime);
    const maxTimeRef = useRef(maxTime);
    useEffect(() => { minTimeRef.current = minTime; maxTimeRef.current = maxTime; }, [minTime, maxTime]);

    const chartDataRef = useRef(chartData);
    useEffect(() => { chartDataRef.current = chartData; }, [chartData]);

    const findClosestIndex = useCallback((time: number) => {
      const d = chartDataRef.current;
      if (!d.length) return 0;
      const i = d.findIndex((p) => p.timestamp >= time);
      return i !== -1 ? i : d.length - 1;
    }, []);

    // Measure the cartesian-grid bounding rect to know where the plot area is
    const measurePlot = useCallback(() => {
      const cont = containerRef.current;
      if (!cont) return;
      // recharts-cartesian-grid covers exactly the plot area
      const grid = cont.querySelector(".recharts-cartesian-grid");
      if (!grid) return;
      const gr = grid.getBoundingClientRect();
      const cr = cont.getBoundingClientRect();
      plotBoundsRef.current = {
        left: gr.left - cr.left,
        width: gr.width,
        top: gr.top - cr.top,
        height: gr.height,
      };
    }, []);

    // Measure after the chart has painted
    useLayoutEffect(() => {
      const id = setTimeout(measurePlot, 50);
      return () => clearTimeout(id);
    }, [measurePlot, chartData, dataKeys]);

    // Re-measure on container resize (e.g. sidebar toggle, window resize)
    useEffect(() => {
      const el = containerRef.current;
      if (!el) return;
      const ro = new ResizeObserver(measurePlot);
      ro.observe(el);
      return () => ro.disconnect();
    }, [measurePlot]);

    // ── legend value refs ────────────────────────────────────────────────────
    // Map from data key → the <span> that shows its current value
    const legendValueRefs = useRef(new Map<string, HTMLSpanElement | null>());
    const hoveredTimeRef = useRef(hoveredTime);
    useEffect(() => { hoveredTimeRef.current = hoveredTime; }, [hoveredTime]);

    const updateLegendValues = useCallback((time: number) => {
      const idx = findClosestIndex(time);
      const row = chartDataRef.current[idx] || {};
      legendValueRefs.current.forEach((el, key) => {
        if (el) el.textContent = typeof row[key] === "number" ? (row[key] as number).toFixed(3) : "--";
      });
    }, [findClosestIndex]);

    // Update legend when hover changes reactively (hover is infrequent)
    useEffect(() => {
      if (hoveredTime !== null) updateLegendValues(hoveredTime);
    }, [hoveredTime, updateLegendValues]);

    // ── main subscription: cursor + legend, no React re-renders ─────────────
    const latestTimeRef = useRef(0);
    const settleTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

    useEffect(() => {
      return subscribe((t) => {
        latestTimeRef.current = t;

        // Move the cursor overlay imperatively
        if (cursorRef.current && plotBoundsRef.current.width > 0) {
          const { left, width, top, height } = plotBoundsRef.current;
          const tMin = minTimeRef.current;
          const tMax = maxTimeRef.current;
          const p = tMax > tMin ? Math.max(0, Math.min(1, (t - tMin) / (tMax - tMin))) : 0;
          const x = left + p * width;
          const cur = cursorRef.current;
          cur.style.left = `${x}px`;
          cur.style.top = `${top}px`;
          cur.style.height = `${height}px`;
          cur.style.display = "block";
        }

        // Update legend values imperatively (skip during hover — hover re-render handles it)
        if (hoveredTimeRef.current === null) {
          updateLegendValues(t);
        }

        // Settle: snap to precise position 100 ms after movement stops
        if (settleTimerRef.current) clearTimeout(settleTimerRef.current);
        settleTimerRef.current = setTimeout(() => {
          if (cursorRef.current && plotBoundsRef.current.width > 0) {
            const { left, width, top, height } = plotBoundsRef.current;
            const tMin = minTimeRef.current;
            const tMax = maxTimeRef.current;
            const p = tMax > tMin ? Math.max(0, Math.min(1, (latestTimeRef.current - tMin) / (tMax - tMin))) : 0;
            cursorRef.current.style.left = `${left + p * width}px`;
            cursorRef.current.style.top = `${top}px`;
            cursorRef.current.style.height = `${height}px`;
          }
          if (hoveredTimeRef.current === null) updateLegendValues(latestTimeRef.current);
        }, 100);
      });
    }, [subscribe, updateLegendValues]);

    // ── event handlers ───────────────────────────────────────────────────────
    const handleMouseLeave = () => setHoveredTime(null);

    const handleClick = (e: any) => {
      const ts = e?.activePayload?.[0]?.payload?.timestamp;
      if (ts != null) setCurrentTime(ts);
    };

    const handleMouseMove = (state: any) => {
      const ts = state?.activePayload?.[0]?.payload?.timestamp ?? state?.activeLabel ?? null;
      setHoveredTime(ts);
    };

    // ── legend ───────────────────────────────────────────────────────────────
    const isGroupChecked = (g: string) => groups[g].every((k) => visibleKeys.includes(k));
    const isGroupIndeterminate = (g: string) =>
      groups[g].some((k) => visibleKeys.includes(k)) && !isGroupChecked(g);

    const toggleGroup = (g: string) => {
      if (isGroupChecked(g)) {
        setVisibleKeys((prev) => prev.filter((k) => !groups[g].includes(k)));
      } else {
        setVisibleKeys((prev) => Array.from(new Set([...prev, ...groups[g]])));
      }
    };

    const toggleKey = (key: string) =>
      setVisibleKeys((prev) =>
        prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key],
      );

    return (
      <div className="w-full">
        {/* Chart with imperative cursor overlay */}
        <div
          className="relative w-full h-80"
          ref={containerRef}
          onMouseLeave={handleMouseLeave}
        >
          {/* Cursor line — positioned imperatively via cursorRef */}
          <div
            ref={cursorRef}
            className="absolute w-0.5 bg-orange-400 pointer-events-none"
            style={{ display: "none", position: "absolute", transform: "translateX(-50%)" }}
          />

          <ResponsiveContainer width="100%" height="100%">
            <LineChart
              data={chartData}
              syncId="episode-sync"
              margin={{ top: 24, right: 16, left: 0, bottom: 16 }}
              onClick={handleClick}
              onMouseMove={handleMouseMove}
              onMouseLeave={handleMouseLeave}
            >
              <CartesianGrid strokeDasharray="3 3" stroke="#444" />
              <XAxis
                dataKey="timestamp"
                type="number"
                scale="linear"
                domain={[minTime, maxTime]}
                tickFormatter={(v: number) => v.toFixed(1)}
                label={{ value: "time (s)", position: "insideBottomRight", offset: -4, fill: "#cbd5e1", fontSize: 11 }}
                stroke="#cbd5e1"
                tick={{ fill: "#cbd5e1", fontSize: 11 }}
                tickLine={{ stroke: "#cbd5e1" }}
                allowDataOverflow={true}
              />
              <YAxis
                domain={["auto", "auto"]}
                stroke="#cbd5e1"
                tick={{ fill: "#cbd5e1", fontSize: 11 }}
                tickLine={{ stroke: "#cbd5e1" }}
                allowDataOverflow={true}
                width={52}
              />

              {visibleKeys.map((key) => {
                const group = key.includes(SERIES_NAME_DELIMITER)
                  ? key.split(SERIES_NAME_DELIMITER)[0]
                  : key;
                const color = groupColorMap[group] ?? groupColorMap[key];
                const idxInGroup = groups[group]?.indexOf(key) ?? 0;
                const strokeDasharray = idxInGroup > 0 ? "5 5" : undefined;
                return (
                  <Line
                    key={key}
                    type="monotone"
                    dataKey={key}
                    stroke={color}
                    strokeDasharray={strokeDasharray}
                    dot={false}
                    activeDot={false}
                    strokeWidth={1.5}
                    isAnimationActive={false}
                  />
                );
              })}
            </LineChart>
          </ResponsiveContainer>
        </div>

        {/* Legend with imperative value spans */}
        <div className="grid grid-cols-[repeat(auto-fit,250px)] gap-4 mx-8 mt-2">
          {Object.entries(groups).map(([group, children]) => {
            const color = groupColorMap[group];
            return (
              <div key={group} className="mb-2">
                <label className="flex gap-2 cursor-pointer select-none font-semibold">
                  <input
                    type="checkbox"
                    checked={isGroupChecked(group)}
                    ref={(el) => { if (el) el.indeterminate = isGroupIndeterminate(group); }}
                    onChange={() => toggleGroup(group)}
                    className="size-3.5 mt-1"
                    style={{ accentColor: color }}
                  />
                  <span className="text-sm w-40 text-white">{group}</span>
                </label>
                <div className="pl-7 flex flex-col gap-1 mt-1">
                  {children.map((key) => (
                    <label key={key} className="flex gap-2 cursor-pointer select-none">
                      <input
                        type="checkbox"
                        checked={visibleKeys.includes(key)}
                        onChange={() => toggleKey(key)}
                        className="size-3.5 mt-1"
                        style={{ accentColor: color }}
                      />
                      <span
                        className={`text-xs break-all w-36 ${visibleKeys.includes(key) ? "text-white" : "text-gray-400"}`}
                      >
                        {key.slice(group.length + SERIES_NAME_DELIMITER.length)}
                      </span>
                      <span
                        ref={(el) => legendValueRefs.current.set(key, el)}
                        className={`text-xs font-mono ml-auto tabular-nums ${visibleKeys.includes(key) ? "text-orange-300" : "text-gray-500"}`}
                      >
                        --
                      </span>
                    </label>
                  ))}
                </div>
              </div>
            );
          })}

          {singles.map((key) => {
            const color = groupColorMap[key];
            return (
              <label key={key} className="flex gap-2 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={visibleKeys.includes(key)}
                  onChange={() => toggleKey(key)}
                  className="size-3.5 mt-1"
                  style={{ accentColor: color }}
                />
                <span
                  className={`text-sm break-all w-40 ${visibleKeys.includes(key) ? "text-white" : "text-gray-400"}`}
                >
                  {key}
                </span>
                <span
                  ref={(el) => legendValueRefs.current.set(key, el)}
                  className={`text-sm font-mono ml-auto tabular-nums ${visibleKeys.includes(key) ? "text-orange-300" : "text-gray-500"}`}
                >
                  --
                </span>
              </label>
            );
          })}
        </div>
      </div>
    );
  },
);

SingleDataGraph.displayName = "SingleDataGraph";
DataRecharts.displayName = "DataGraph";
export default DataRecharts;
