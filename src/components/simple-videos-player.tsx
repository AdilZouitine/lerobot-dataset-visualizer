"use client";

import React, { useEffect, useRef } from "react";
import { usePlayback, useTimeControl } from "../context/time-context";
import { FaExpand, FaCompress, FaTimes, FaEye } from "react-icons/fa";

/**
 * Convert a HuggingFace video URL to use the local proxy for authentication.
 * This allows private dataset videos to be played in the browser.
 */
function getProxiedVideoUrl(url: string): string {
  if (url.startsWith("https://huggingface.co/")) {
    return `/api/video-proxy?url=${encodeURIComponent(url)}`;
  }
  return url;
}

type VideoInfo = {
  filename: string;
  url: string;
  isSegmented?: boolean;
  segmentStart?: number;
  segmentEnd?: number;
  segmentDuration?: number;
};

type VideoPlayerProps = {
  videosInfo: VideoInfo[];
  onVideosReady?: () => void;
};

// Sync thresholds — loose during playback to prevent the Chrome feedback loop
// (seeking triggers onTimeUpdate → setCurrentTime → sync effect → seek → loop).
// Tight when paused so manual frame-stepping is frame-accurate.
const VIDEO_SYNC_PLAYING = 1.0;
const VIDEO_SYNC_PAUSED = 0.05;

export const SimpleVideosPlayer = ({
  videosInfo,
  onVideosReady,
}: VideoPlayerProps) => {
  const { setCurrentTime, subscribe } = useTimeControl();
  const { isPlaying, setIsPlaying } = usePlayback();
  const videoRefs = useRef<(HTMLVideoElement | null)[]>([]);
  const hasSignaledReadyRef = useRef(false);

  // Kept in a ref so the subscribe callback always reads the current play state
  // without needing to re-subscribe whenever isPlaying changes.
  const isPlayingRef = useRef(isPlaying);
  useEffect(() => { isPlayingRef.current = isPlaying; }, [isPlaying]);
  const [hiddenVideos, setHiddenVideos] = React.useState<string[]>([]);
  const [enlargedVideo, setEnlargedVideo] = React.useState<string | null>(null);
  const [showHiddenMenu, setShowHiddenMenu] = React.useState(false);
  const [videosReady, setVideosReady] = React.useState(false);

  const firstVisibleIdx = videosInfo.findIndex(
    (video) => !hiddenVideos.includes(video.filename)
  );

  // Initialize video refs array
  useEffect(() => {
    videoRefs.current = videoRefs.current.slice(0, videosInfo.length);
  }, [videosInfo.length]);

  // Track failed videos for UI display
  const [failedVideos, setFailedVideos] = React.useState<Set<string>>(new Set());

  // Handle videos ready
  useEffect(() => {
    hasSignaledReadyRef.current = false;
    setVideosReady(false);
    let readyCount = 0;
    const videoStatuses = new Map<number, 'pending' | 'ready' | 'failed'>();

    const markVideoReady = (index: number, status: 'ready' | 'failed') => {
      if (videoStatuses.get(index) !== 'pending') return; // Already processed
      videoStatuses.set(index, status);
      readyCount++;

      if (status === 'failed') {
        const info = videosInfo[index];
        setFailedVideos(prev => new Set(prev).add(info.filename));
      }

      const hasSuccessfulVideo = Array.from(videoStatuses.values()).some(
        (s) => s === 'ready',
      );
      const allProcessed = readyCount === videosInfo.length;
      const shouldSignalReady =
        !hasSignaledReadyRef.current && (hasSuccessfulVideo || allProcessed);

      if (shouldSignalReady && onVideosReady) {
        hasSignaledReadyRef.current = true;
        setVideosReady(true);
        onVideosReady();
        // Auto-play only if at least one video loaded successfully
        if (hasSuccessfulVideo) setIsPlaying(true);
      }
    };

    // Timeout to detect videos that never load (private dataset auth failure)
    // Increased to 120 seconds because HuggingFace can be slow for first loads
    const VIDEO_LOAD_TIMEOUT = 120000; // 120 seconds
    const timeoutIds: NodeJS.Timeout[] = [];

    // Capture cleanups in the closure so each effect run removes exactly the
    // listeners it added — correct under React Strict Mode double-invocation
    // (the _segmentHandlers property approach loses the first run's cleanup).
    const cleanups: (() => void)[] = [];

    videoRefs.current.forEach((video, index) => {
      if (!video) return;
      const info = videosInfo[index];
      videoStatuses.set(index, 'pending');

      // Timeout for videos that never load (auth failure on private datasets).
      // Don't fail if still actively loading or already has data.
      const timeoutId = setTimeout(() => {
        if (videoStatuses.get(index) === 'pending') {
          if (video.networkState === 2 || video.readyState > 0) return;
          markVideoReady(index, 'failed');
        }
      }, VIDEO_LOAD_TIMEOUT);
      timeoutIds.push(timeoutId);

      const handleError = () => { markVideoReady(index, 'failed'); };
      video.addEventListener('error', handleError);
      cleanups.push(() => video.removeEventListener('error', handleError));

      if (info.isSegmented) {
        const segmentStart = info.segmentStart || 0;

        const handleTimeUpdate = () => {
          const segmentEnd = info.segmentEnd || video.duration;
          if (video.currentTime >= segmentEnd - 0.05) {
            video.currentTime = segmentStart;
            if (index === firstVisibleIdx) setCurrentTime(0);
          }
        };

        const handleLoadedData = () => {
          video.currentTime = segmentStart;
          markVideoReady(index, 'ready');
        };

        video.addEventListener('timeupdate', handleTimeUpdate);
        cleanups.push(() => video.removeEventListener('timeupdate', handleTimeUpdate));

        // If the video already has frame data (navigating back to the same URL,
        // or React Strict Mode re-run after a fast camera loaded), loadeddata
        // will not fire again — call the handler immediately.
        if (video.readyState >= 2) {
          handleLoadedData();
        } else {
          video.addEventListener('loadeddata', handleLoadedData);
          cleanups.push(() => video.removeEventListener('loadeddata', handleLoadedData));
        }
      } else {
        const handleEnded = () => {
          video.currentTime = 0;
          if (index === firstVisibleIdx) setCurrentTime(0);
        };

        video.addEventListener('ended', handleEnded);
        cleanups.push(() => video.removeEventListener('ended', handleEnded));

        if (video.readyState >= 4) {
          markVideoReady(index, 'ready');
        } else {
          const handleCanPlayThrough = () => { markVideoReady(index, 'ready'); };
          video.addEventListener('canplaythrough', handleCanPlayThrough, { once: true });
          cleanups.push(() => video.removeEventListener('canplaythrough', handleCanPlayThrough));
        }
      }
    });

    return () => {
      timeoutIds.forEach(id => clearTimeout(id));
      cleanups.forEach(fn => fn());
    };
  }, [videosInfo, onVideosReady, setIsPlaying, firstVisibleIdx, setCurrentTime]);

  // Handle play/pause
  useEffect(() => {
    if (!videosReady) return;

    videoRefs.current.forEach((video, idx) => {
      if (!video) return;
      if (hiddenVideos.includes(videosInfo[idx].filename)) return;

      if (!isPlaying) {
        video.pause();
        return;
      }

      video.play().catch(e => {
        if (e.name !== 'AbortError') {
          console.error("Error playing video");
        }
      });
    });
  }, [isPlaying, videosReady, hiddenVideos, videosInfo]);

  // Sync video times via subscribe rather than a currentTime useEffect.
  // subscribe fires synchronously on every setCurrentTime call without going
  // through React's render cycle, which eliminates the Chrome feedback loop:
  //   onTimeUpdate → setCurrentTime → React re-render → sync effect
  //   → video.currentTime = t → onTimeUpdate → ... (infinite loop)
  // Adaptive threshold: loose (1 s) during playback, tight (0.05 s) when paused.
  useEffect(() => {
    if (!videosReady) return;

    return subscribe((t) => {
      videoRefs.current.forEach((video, index) => {
        if (!video || hiddenVideos.includes(videosInfo[index].filename)) return;

        const info = videosInfo[index];
        const targetTime = info.isSegmented ? (info.segmentStart || 0) + t : t;
        const threshold = isPlayingRef.current ? VIDEO_SYNC_PLAYING : VIDEO_SYNC_PAUSED;

        if (Math.abs(video.currentTime - targetTime) > threshold) {
          video.currentTime = targetTime;
        }
      });
    });
  }, [subscribe, videosInfo, videosReady, hiddenVideos]);

  // Handle time update from first visible video
  const handleTimeUpdate = (e: React.SyntheticEvent<HTMLVideoElement>) => {
    const video = e.target as HTMLVideoElement;
    const videoIndex = videoRefs.current.findIndex(ref => ref === video);
    const info = videosInfo[videoIndex];

    if (info) {
      let globalTime = video.currentTime;
      if (info.isSegmented) {
        globalTime = video.currentTime - (info.segmentStart || 0);
      }
      setCurrentTime(globalTime);
    }
  };

  // Handle play click for segmented videos
  const handlePlay = (video: HTMLVideoElement, info: VideoInfo) => {
    if (info.isSegmented) {
      const segmentStart = info.segmentStart || 0;
      const segmentEnd = info.segmentEnd || video.duration;

      if (video.currentTime < segmentStart || video.currentTime >= segmentEnd) {
        video.currentTime = segmentStart;
      }
    }
    video.play();
  };

  return (
    <>
      {/* Hidden videos menu */}
      {hiddenVideos.length > 0 && (
        <div className="relative mb-4">
          <button
            className="flex items-center gap-2 rounded bg-slate-800 px-3 py-2 text-sm text-slate-100 hover:bg-slate-700 border border-slate-500"
            onClick={() => setShowHiddenMenu(!showHiddenMenu)}
          >
            <FaEye /> Show Hidden Videos ({hiddenVideos.length})
          </button>
          {showHiddenMenu && (
            <div className="absolute left-0 mt-2 w-max rounded border border-slate-500 bg-slate-900 shadow-lg p-2 z-50">
              <div className="mb-2 text-xs text-slate-300">
                Restore hidden videos:
              </div>
              {hiddenVideos.map((filename) => (
                <button
                  key={filename}
                  className="block w-full text-left px-2 py-1 rounded hover:bg-slate-700 text-slate-100"
                  onClick={() => setHiddenVideos(prev => prev.filter(v => v !== filename))}
                >
                  {filename}
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Videos */}
      <div className="flex flex-wrap gap-x-2 gap-y-6">
        {videosInfo.map((info, idx) => {
          if (hiddenVideos.includes(info.filename)) return null;

          const isEnlarged = enlargedVideo === info.filename;
          const isFirstVisible = idx === firstVisibleIdx;

          return (
            <div
              key={info.filename}
              className={`${isEnlarged
                ? "z-40 fixed inset-0 bg-black bg-opacity-90 flex flex-col items-center justify-center"
                : "max-w-96"
                }`}
            >
              <p className="truncate w-full rounded-t-xl bg-gray-800 px-2 text-sm text-gray-300 flex items-center justify-between">
                <span>{info.filename}</span>
                <span className="flex gap-1">
                  <button
                    title={isEnlarged ? "Minimize" : "Enlarge"}
                    className="ml-2 p-1 hover:bg-slate-700 rounded"
                    onClick={() => setEnlargedVideo(isEnlarged ? null : info.filename)}
                  >
                    {isEnlarged ? <FaCompress /> : <FaExpand />}
                  </button>
                  <button
                    title="Hide Video"
                    className="ml-1 p-1 hover:bg-slate-700 rounded"
                    onClick={() => setHiddenVideos(prev => [...prev, info.filename])}
                    disabled={videosInfo.filter(v => !hiddenVideos.includes(v.filename)).length === 1}
                  >
                    <FaTimes />
                  </button>
                </span>
              </p>
              {failedVideos.has(info.filename) ? (
                <div className={`w-full flex flex-col items-center justify-center bg-slate-800 text-slate-300 p-4 ${isEnlarged ? "max-h-[90vh] max-w-[90vw] min-h-[300px]" : "min-h-[200px]"}`}>
                  <svg className="w-12 h-12 mb-2 text-slate-500" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z" />
                  </svg>
                  <p className="text-sm font-medium mb-1">Video unavailable</p>
                  <p className="text-xs text-slate-400 text-center">This video requires authentication.<br />Private dataset videos cannot be displayed in the browser.</p>
                </div>
              ) : (
                <video
                  ref={(el) => {
                    videoRefs.current[idx] = el;
                  }}
                  className={`w-full object-contain ${isEnlarged ? "max-h-[90vh] max-w-[90vw]" : ""}`}
                  muted
                  preload="auto"
                  onPlay={(e) => handlePlay(e.currentTarget, info)}
                  onTimeUpdate={isFirstVisible ? handleTimeUpdate : undefined}
                >
                  <source src={getProxiedVideoUrl(info.url)} type="video/mp4" />
                  Your browser does not support the video tag.
                </video>
              )}
            </div>
          );
        })}
      </div>
    </>
  );
};

export default SimpleVideosPlayer;
