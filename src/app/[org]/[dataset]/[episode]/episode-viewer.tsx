"use client";

import { useState, useEffect, useRef, useCallback, useMemo } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { postParentMessageWithParams } from "@/utils/postParentMessage";
import { SimpleVideosPlayer } from "@/components/simple-videos-player";
import DataRecharts from "@/components/data-recharts";
import PlaybackBar from "@/components/playback-bar";
import { TimeProvider, usePlayback, useTime } from "@/context/time-context";
import Sidebar from "@/components/side-nav";
import Loading from "@/components/loading-component";
import { getAdjacentEpisodesVideoInfo, TaskTimelineEntry } from "./fetch-data";

/**
 * Binary search to find the current task based on timestamp.
 * Returns the last entry where timestamp <= currentTime.
 */
function findCurrentTask(
  taskTimeline: TaskTimelineEntry[],
  currentTime: number
): TaskTimelineEntry | null {
  if (taskTimeline.length === 0) return null;

  let left = 0;
  let right = taskTimeline.length - 1;
  let result: TaskTimelineEntry | null = null;

  while (left <= right) {
    const mid = Math.floor((left + right) / 2);
    if (taskTimeline[mid].timestamp <= currentTime) {
      result = taskTimeline[mid];
      left = mid + 1;
    } else {
      right = mid - 1;
    }
  }

  return result;
}

/**
 * Displays the current task dynamically based on playback time.
 * Highlights in orange when the task changes.
 */
function DynamicTaskDisplay({ taskTimeline }: { taskTimeline: TaskTimelineEntry[] }) {
  const { currentTime } = useTime();
  const [isHighlighted, setIsHighlighted] = useState(false);
  const prevTaskIndexRef = useRef<number | null>(null);
  const highlightTimeoutRef = useRef<NodeJS.Timeout | null>(null);

  // Find current task based on timestamp
  const currentTask = useMemo(
    () => findCurrentTask(taskTimeline, currentTime),
    [taskTimeline, currentTime]
  );

  // Detect task changes and trigger highlight
  useEffect(() => {
    if (!currentTask) return;

    const currentTaskIndex = currentTask.taskIndex;

    // Check if task changed (and it's not the initial render)
    if (prevTaskIndexRef.current !== null && prevTaskIndexRef.current !== currentTaskIndex) {
      setIsHighlighted(true);

      // Clear any existing timeout
      if (highlightTimeoutRef.current) {
        clearTimeout(highlightTimeoutRef.current);
      }

      // Fade highlight after 1.5 seconds
      highlightTimeoutRef.current = setTimeout(() => {
        setIsHighlighted(false);
      }, 1500);
    }

    prevTaskIndexRef.current = currentTaskIndex;

    return () => {
      if (highlightTimeoutRef.current) {
        clearTimeout(highlightTimeoutRef.current);
      }
    };
  }, [currentTask]);

  if (!currentTask) return null;

  const hasMultipleTasks = taskTimeline.length > 1;

  return (
    <div
      className={`mb-6 p-4 rounded-lg border transition-all duration-300 ${isHighlighted
          ? "bg-orange-900/50 border-orange-500 shadow-lg shadow-orange-500/20"
          : "bg-slate-800 border-slate-600"
        }`}
    >
      <div className="flex items-center gap-2">
        <p className="text-slate-300">
          <span className="font-semibold text-slate-100">Language Instruction:</span>
        </p>
        {hasMultipleTasks && (
          <span className={`text-xs px-2 py-0.5 rounded-full transition-colors duration-300 ${isHighlighted
              ? "bg-orange-600 text-white"
              : "bg-slate-700 text-slate-300"
            }`}>
            Task {currentTask.taskIndex + 1} of {taskTimeline.length}
          </span>
        )}
      </div>
      <div className="mt-2 text-slate-300">
        {currentTask.task.split('\n').map((instruction: string, index: number) => (
          <p key={index} className="mb-1">
            {instruction}
          </p>
        ))}
      </div>
    </div>
  );
}

export default function EpisodeViewer({
  data,
  error,
  org,
  dataset,
}: {
  data?: any;
  error?: string;
  org?: string;
  dataset?: string;
}) {
  if (error) {
    return (
      <div className="flex h-screen items-center justify-center bg-slate-950 text-red-400">
        <div className="max-w-xl p-8 rounded bg-slate-900 border border-red-500 shadow-lg">
          <h2 className="text-2xl font-bold mb-4">Something went wrong</h2>
          <p className="text-lg font-mono whitespace-pre-wrap mb-4">{error}</p>
        </div>
      </div>
    );
  }
  return (
    <TimeProvider duration={data.duration}>
      <EpisodeViewerInner data={data} org={org} dataset={dataset} />
    </TimeProvider>
  );
}

function EpisodeViewerInner({ data, org, dataset }: { data: any; org?: string; dataset?: string; }) {
  const {
    datasetInfo,
    episodeId,
    videosInfo,
    chartDataGroups,
    episodes,
    taskTimeline,
  } = data;

  const [videosReady, setVideosReady] = useState(!videosInfo.length);
  const [chartsReady, setChartsReady] = useState(false);
  const isLoading = !videosReady || !chartsReady;

  // Keep callbacks stable so children don't re-render / re-init on every time tick.
  const handleVideosReady = useCallback(() => {
    setVideosReady(true);
  }, [setVideosReady]);

  const handleChartsReady = useCallback(() => {
    setChartsReady(true);
  }, [setChartsReady]);

  const router = useRouter();
  const searchParams = useSearchParams();

  // State
  // Use context for time sync
  const { currentTime, setCurrentTime, subscribe, duration } = useTime();
  const { setIsPlaying, isPlaying } = usePlayback();

  // Refs so the keydown handler always reads fresh values without stale closures.
  const latestTimeRef = useRef(currentTime);
  const isPlayingRef = useRef(isPlaying);
  useEffect(() => {
    return subscribe((t) => { latestTimeRef.current = t; });
  }, [subscribe]);
  useEffect(() => { isPlayingRef.current = isPlaying; }, [isPlaying]);

  // Pagination state
  const pageSize = 100;
  const [currentPage, setCurrentPage] = useState(1);
  const totalPages = Math.ceil(episodes.length / pageSize);
  const paginatedEpisodes = episodes.slice(
    (currentPage - 1) * pageSize,
    currentPage * pageSize,
  );

  // Preload adjacent episodes' videos
  useEffect(() => {
    if (!org || !dataset) return;

    const preloadAdjacent = async () => {
      try {
        await getAdjacentEpisodesVideoInfo(org, dataset, episodeId, 2);
        // Preload adjacent episodes for smoother navigation
      } catch {
        // Skip preloading on error
      }
    };

    preloadAdjacent();
  }, [org, dataset, episodeId]);

  // Initialize based on URL time parameter
  useEffect(() => {
    const timeParam = searchParams.get("t");
    if (timeParam) {
      const timeValue = parseFloat(timeParam);
      if (!isNaN(timeValue)) {
        setCurrentTime(timeValue);
      }
    }
  }, []);

  // sync with parent window hf.co/spaces
  useEffect(() => {
    postParentMessageWithParams((params: URLSearchParams) => {
      params.set("path", window.location.pathname + window.location.search);
    });
  }, []);

  // Initialize based on URL time parameter
  useEffect(() => {
    // Initialize page based on current episode
    const episodeIndex = episodes.indexOf(episodeId);
    if (episodeIndex !== -1) {
      setCurrentPage(Math.floor(episodeIndex / pageSize) + 1);
    }

    // Add keyboard event listener
    window.addEventListener("keydown", handleKeyDown);
    return () => {
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [episodes, episodeId, pageSize, searchParams]);

  // Only update URL ?t= param when the integer second changes
  const lastUrlSecondRef = useRef<number>(-1);
  useEffect(() => {
    if (isPlaying) return;
    const currentSec = Math.floor(currentTime);
    if (currentTime > 0 && lastUrlSecondRef.current !== currentSec) {
      lastUrlSecondRef.current = currentSec;
      const newParams = new URLSearchParams(searchParams.toString());
      newParams.set("t", currentSec.toString());
      // Replace state instead of pushing to avoid navigation stack bloat
      window.history.replaceState(
        {},
        "",
        `${window.location.pathname}?${newParams.toString()}`,
      );
      postParentMessageWithParams((params: URLSearchParams) => {
        params.set("path", window.location.pathname + window.location.search);
      });
    }
  }, [isPlaying, currentTime, searchParams]);

  // Handle keyboard shortcuts
  const handleKeyDown = (e: KeyboardEvent) => {
    const tag = (e.target as HTMLElement).tagName;
    if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;

    const { key } = e;

    if (key === " ") {
      e.preventDefault();
      setIsPlaying((prev: boolean) => !prev);
    } else if (key === "ArrowLeft" || key === "ArrowRight") {
      e.preventDefault();
      const fps = datasetInfo.fps || 30;
      // 1 frame when paused for precise inspection, 10 frames when playing.
      const frames = isPlayingRef.current ? 10 : 1;
      const step = frames / fps;
      const delta = key === "ArrowRight" ? step : -step;
      setCurrentTime(Math.max(0, Math.min(duration, latestTimeRef.current + delta)));
    } else if (key === "ArrowDown" || key === "ArrowUp") {
      e.preventDefault();
      const nextEpisodeId = key === "ArrowDown" ? episodeId + 1 : episodeId - 1;
      const lowestEpisodeId = episodes[0];
      const highestEpisodeId = episodes[episodes.length - 1];

      if (
        nextEpisodeId >= lowestEpisodeId &&
        nextEpisodeId <= highestEpisodeId
      ) {
        router.push(`./episode_${nextEpisodeId}`);
      }
    }
  };

  // Pagination functions
  const nextPage = () => {
    if (currentPage < totalPages) {
      setCurrentPage((prev) => prev + 1);
    }
  };

  const prevPage = () => {
    if (currentPage > 1) {
      setCurrentPage((prev) => prev - 1);
    }
  };

  return (
    <div className="flex h-screen max-h-screen bg-slate-950 text-gray-200">
      {/* Sidebar */}
      <Sidebar
        datasetInfo={datasetInfo}
        paginatedEpisodes={paginatedEpisodes}
        episodeId={episodeId}
        totalPages={totalPages}
        currentPage={currentPage}
        prevPage={prevPage}
        nextPage={nextPage}
      />

      {/* Content */}
      <div
        className={`flex max-h-screen flex-col gap-4 p-4 md:flex-1 relative ${isLoading ? "overflow-hidden" : "overflow-y-auto"}`}
      >
        {isLoading && <Loading />}

        <div className="flex items-center justify-start my-4">
          <a
            href="https://github.com/huggingface/lerobot"
            target="_blank"
            className="block"
          >
            <img
              src="https://github.com/huggingface/lerobot/raw/main/media/lerobot-logo-thumbnail.png"
              alt="LeRobot Logo"
              className="w-32"
            />
          </a>

          <div>
            <a
              href={`https://huggingface.co/datasets/${datasetInfo.repoId}`}
              target="_blank"
            >
              <p className="text-lg font-semibold">{datasetInfo.repoId}</p>
            </a>

            <p className="font-mono text-lg font-semibold">
              episode {episodeId}
            </p>
          </div>
        </div>

        {/* Videos */}
        {videosInfo.length && (
          <SimpleVideosPlayer
            videosInfo={videosInfo}
            onVideosReady={handleVideosReady}
          />
        )}

        {/* Language Instruction - Dynamic display with task change highlighting */}
        {taskTimeline && taskTimeline.length > 0 && (
          <DynamicTaskDisplay taskTimeline={taskTimeline} />
        )}

        {/* Graph */}
        <div className="mb-4">
          <DataRecharts
            data={chartDataGroups}
            onChartsReady={handleChartsReady}
          />

        </div>

        <PlaybackBar />
      </div>
    </div>
  );
}
