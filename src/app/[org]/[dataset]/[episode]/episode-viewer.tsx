"use client";

import { useState, useEffect, useRef, useCallback } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { postParentMessageWithParams } from "@/utils/postParentMessage";
import { SimpleVideosPlayer } from "@/components/simple-videos-player";
import DataRecharts from "@/components/data-recharts";
import PlaybackBar from "@/components/playback-bar";
import { TimeProvider, useTime } from "@/context/time-context";
import Sidebar from "@/components/side-nav";
import Loading from "@/components/loading-component";
import { getAdjacentEpisodesVideoInfo } from "./fetch-data";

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
    task,
  } = data;

  const [videosReady, setVideosReady] = useState(!videosInfo.length);
  const [chartsReady, setChartsReady] = useState(false);
  const isLoading = !videosReady || !chartsReady;

  // Stable reference so React.memo(SimpleVideosPlayer) doesn't re-render (and
  // reset the readyCount) every time EpisodeViewerInner re-renders due to time
  // updates from useTime().
  const handleVideosReady = useCallback(() => setVideosReady(true), []);

  const router = useRouter();
  const searchParams = useSearchParams();

  // State
  // Use context for time sync
  const { currentTime, setCurrentTime, setIsPlaying, isPlaying, subscribe, duration } = useTime();

  // Keep refs to the latest time and play-state so keyboard handlers never
  // go stale without needing those values in the useEffect dep array.
  const latestTimeRef = useRef(0);
  useEffect(() => subscribe((t) => { latestTimeRef.current = t; }), [subscribe]);
  const isPlayingRef = useRef(isPlaying);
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
    // Don't steal arrow keys from inputs/textareas (e.g. the scrub slider)
    const tag = (e.target as HTMLElement).tagName;
    if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;

    const { key } = e;

    if (key === " ") {
      e.preventDefault();
      setIsPlaying((prev: boolean) => !prev);
    } else if (key === "ArrowLeft" || key === "ArrowRight") {
      e.preventDefault();
      const fps = datasetInfo?.fps || 30;
      // Paused → 1 frame precision; playing → 10 frames to stay ahead of playback
      const frames = isPlayingRef.current ? 10 : 1;
      const step = frames / fps;
      const newTime =
        key === "ArrowLeft"
          ? Math.max(0, latestTimeRef.current - step)
          : Math.min(duration, latestTimeRef.current + step);
      setCurrentTime(newTime);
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

        <div className="flex items-center justify-start my-4 gap-4">
          <a href="https://uma.bot" target="_blank" className="block shrink-0">
            <svg width="96" height="25" viewBox="0 0 802 210" fill="none" xmlns="http://www.w3.org/2000/svg" aria-label="UMA">
              <g clipPath="url(#uma-logo-clip)">
                <path d="M702.5 0C721.384 0 738.186 11.9873 744.33 29.8438L800.847 194.096C803.003 200.362 799.671 207.19 793.404 209.347C787.137 211.503 780.31 208.171 778.153 201.904L721.637 37.6533C718.826 29.4844 711.139 24 702.5 24C693.861 24 686.174 29.4844 683.363 37.6533L626.847 201.904C624.69 208.171 617.862 211.503 611.596 209.347C605.329 207.19 601.997 200.362 604.153 194.096L660.67 29.8438C666.814 11.9873 683.616 0 702.5 0Z" fill="white"/>
                <path d="M493.5 198V114.4C493.5 96.2807 493.491 83.4119 492.668 73.3418C491.857 63.4119 490.314 57.2641 487.832 52.3926C482.847 42.6082 474.892 34.6534 465.107 29.668C460.236 27.1858 454.088 25.6434 444.158 24.832C434.088 24.0093 421.219 24 403.1 24H398.9C380.781 24 367.912 24.0093 357.842 24.832C347.912 25.6434 341.764 27.1858 336.893 29.668C327.108 34.6534 319.153 42.6082 314.168 52.3926C311.686 57.2641 310.143 63.4119 309.332 73.3418C308.509 83.4119 308.5 96.2807 308.5 114.4V198C308.5 204.627 303.127 210 296.5 210C289.873 210 284.5 204.627 284.5 198V114.4C284.5 96.6767 284.491 82.6618 285.412 71.3877C286.345 59.9737 288.29 50.3157 292.783 41.4971C300.07 27.1968 311.697 15.5696 325.997 8.28321C334.816 3.78996 344.474 1.84468 355.888 0.912113C367.162 -0.00902075 381.177 3.3325e-06 398.9 3.3325e-06H403.1C420.823 3.3325e-06 434.838 -0.00902075 446.112 0.912113C457.526 1.84468 467.184 3.78996 476.003 8.28321C490.303 15.5696 501.93 27.1968 509.217 41.4971C513.71 50.3157 515.655 59.9737 516.588 71.3877C517.509 82.6618 517.5 96.6767 517.5 114.4V198C517.5 204.627 512.127 210 505.5 210C498.873 210 493.5 204.627 493.5 198Z" fill="white"/>
                <path d="M413.5 198C413.5 204.627 408.127 210 401.5 210C394.873 210 389.5 204.627 389.5 198L389.5 94C389.5 87.3726 394.873 82 401.5 82C408.127 82 413.5 87.3726 413.5 94L413.5 198Z" fill="white"/>
                <path d="M77 96.5C77 103.127 71.6274 108.5 65 108.5C58.3726 108.5 53 103.127 53 96.5L53 63C53 56.3726 58.3726 51 65 51C71.6274 51 77 56.3726 77 63L77 96.5Z" fill="white"/>
                <path d="M123 96.5C123 103.127 128.373 108.5 135 108.5C141.627 108.5 147 103.127 147 96.5L147 63C147 56.3726 141.627 51 135 51C128.373 51 123 56.3726 123 63L123 96.5Z" fill="white"/>
                <path d="M150 12.5H171C179.837 12.5 187 19.6634 187 28.5V111.25C187 159.437 147.937 198.5 99.75 198.5C51.5632 198.5 12.5 159.437 12.5 111.25V28.5C12.5 19.6634 19.6634 12.5 28.5 12.5H49" stroke="white" strokeWidth="24" strokeLinecap="round"/>
              </g>
              <defs>
                <clipPath id="uma-logo-clip">
                  <rect width="802" height="210" fill="white"/>
                </clipPath>
              </defs>
            </svg>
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

        {/* Language Instruction */}
        {task && (
          <div className="mb-6 p-4 bg-slate-800 rounded-lg border border-slate-600">
            <p className="text-slate-300">
              <span className="font-semibold text-slate-100">Language Instruction:</span>
            </p>
            <div className="mt-2 text-slate-300">
              {task.split('\n').map((instruction, index) => (
                <p key={index} className="mb-1">
                  {instruction}
                </p>
              ))}
            </div>
          </div>
        )}

        {/* Graph */}
        <div className="mb-4">
          <DataRecharts
            data={chartDataGroups}
            onChartsReady={() => setChartsReady(true)}
          />

        </div>

        <PlaybackBar />
      </div>
    </div>
  );
}
