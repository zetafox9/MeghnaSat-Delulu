import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  AlertTriangle,
  ArrowUpRight,
  ChevronDown,
  Clock,
  Eye,
  Gauge,
  Minus,
  Pause,
  Play,
  Plus,
  RotateCcw,
  ShieldCheck,
} from 'lucide-react';
import {
  DEBRIS_SIM_ITEMS,
  SAT_COLLAPSE_SEC,
  SIM_TOTAL_DURATION_SEC,
  computeDebrisSpeedTelemetry,
  evaluateDebrisSnapshot,
} from '../lib/debrisSimulation';
import { ONE_BURN_LIFE_MONTHS } from '../lib/orbital';
import type { ProjectedDebrisItem } from '../three/OrbitScene';
import { ScrollUpButton } from './ScrollUpButton';
import { AnimatedPanel } from './AnimatedPanel';

const SPEED_OPTIONS = [0.5, 1, 2, 3] as const;

export type SpeedOverlayUpdater = (items: ProjectedDebrisItem[]) => void;

export type DebrisDecisionMode =
  | 'default'
  | 'move-safe'
  | 'move-unsafe'
  | 'stay-miss'
  | 'stay-hit'
  | 'wait';

interface DebrisSimPageProps {
  simSec: number;
  simSpeed: number;
  isPlaying: boolean;
  visionaryMode: boolean;
  speedCheckMode: boolean;
  decisionMode: DebrisDecisionMode;
  decisionMessage: string | null;
  radarHour: number;
  fuelPct: number;
  floodMapping: boolean;
  floodHour: number;
  pcRaw: string;
  onDecisionMove: () => void;
  onDecisionWait: () => void;
  onDecisionStay: () => void;
  onShowWorstCase: () => void;
  onOpenAlerts: () => void;
  onToggleVisionary: () => void;
  onToggleSpeedCheck: () => void;
  onRegisterSpeedUpdater: (updater: SpeedOverlayUpdater | undefined) => void;
  onTogglePlay: () => void;
  onSpeedChange: (speed: number) => void;
  onScrub: (sec: number) => void;
  onScrubStart: () => void;
  onScrubEnd: () => void;
  onReplay: () => void;
  onZoomIn: () => void;
  onZoomOut: () => void;
  onResetView: () => void;
}

export function DebrisSimPage({
  simSec,
  simSpeed,
  isPlaying,
  visionaryMode,
  speedCheckMode,
  decisionMode,
  decisionMessage,
  radarHour,
  fuelPct,
  floodMapping,
  floodHour,
  pcRaw,
  onDecisionMove,
  onDecisionWait,
  onDecisionStay,
  onShowWorstCase,
  onOpenAlerts,
  onToggleVisionary,
  onToggleSpeedCheck,
  onRegisterSpeedUpdater,
  onTogglePlay,
  onSpeedChange,
  onScrub,
  onScrubStart,
  onScrubEnd,
  onReplay,
  onZoomIn,
  onZoomOut,
  onResetView,
}: DebrisSimPageProps) {
  const [showScrollUp, setShowScrollUp] = useState(false);
  const [isDragging, setIsDragging] = useState(false);
  const [scrolledPastHero, setScrolledPastHero] = useState(false);
  const trackRef = useRef<HTMLDivElement | null>(null);

  const labelRefs = useRef<Record<string, HTMLDivElement | null>>({});
  const speedValRefs = useRef<Record<string, HTMLSpanElement | null>>({});
  const speedKmhRefs = useRef<Record<string, HTMLSpanElement | null>>({});
  const impactNoteRefs = useRef<Record<string, HTMLDivElement | null>>({});
  const lastTextUpdateSec = useRef<Record<string, number>>({});

  const allowImpact = decisionMode === 'stay-hit';
  const passMode =
    decisionMode === 'stay-hit'
      ? 'hit'
      : decisionMode === 'move-safe'
        ? 'far'
        : 'close';
  const decisionModeRef = useRef(decisionMode);
  decisionModeRef.current = decisionMode;

  // Register high-frequency zero-React-setState DOM updater for 3D-projected debris labels
  useEffect(() => {
    const updater: SpeedOverlayUpdater = (items) => {
      for (let i = 0; i < items.length; i++) {
        const entry = items[i];
        const el = labelRefs.current[entry.id];
        if (!el) continue;

        if (!entry.visible) {
          el.style.opacity = '0';
          continue;
        }

        const vw = window.innerWidth || 1280;
        const vh = window.innerHeight || 720;
        const safeHalfW = entry.id === 'DEB-02' ? 128 : 88;
        const safeX = Math.max(safeHalfW, Math.min(vw - safeHalfW, entry.x));
        const nearTopControls = Math.abs(safeX - vw * 0.5) < 340;
        const minTopY = nearTopControls ? 268 : 132;
        const safeY = Math.max(minTopY, Math.min(vh - 134, entry.y - 18));

        el.style.opacity = '1';
        el.style.transform = `translate3d(${safeX.toFixed(1)}px, ${safeY.toFixed(1)}px, 0) translate(-50%, -100%)`;

        // Update readout strings at ~20 Hz for crisp legibility & minimal layout churn
        const lastSec = lastTextUpdateSec.current[entry.id] ?? -1;
        if (Math.abs(entry.simSec - lastSec) >= 0.04 || lastSec < 0) {
          lastTextUpdateSec.current[entry.id] = entry.simSec;
          const item = DEBRIS_SIM_ITEMS[i];
          const tel = computeDebrisSpeedTelemetry(item, entry.simSec);

          const spdEl = speedValRefs.current[entry.id];
          if (spdEl) spdEl.textContent = `${tel.currentSpeedKms.toFixed(2)} km/s`;

          const kmhEl = speedKmhRefs.current[entry.id];
          if (kmhEl) kmhEl.textContent = `${tel.currentSpeedKmh.toLocaleString('en-US')} km/h`;

          if (item.hitsSatellite) {
            const noteEl = impactNoteRefs.current[entry.id];
            if (noteEl) {
              const mode = decisionModeRef.current;
              if (mode === 'move-safe') {
                noteEl.textContent = 'Avoidance burn safe — passes far (not to scale)';
                noteEl.style.color = '#7ef7c9';
              } else if (mode === 'move-unsafe') {
                noteEl.textContent = 'Still at risk — burn not safe (not to scale)';
                noteEl.style.color = '#ff85a1';
              } else if (mode === 'stay-miss') {
                noteEl.textContent = 'No collision in this draw (smooth pass)';
                noteEl.style.color = '#7ef7c9';
              } else if (tel.impactOccurred && mode === 'stay-hit') {
                noteEl.textContent = `Collision (illustrative) @ ${SAT_COLLAPSE_SEC.toFixed(1)}s`;
                noteEl.style.color = '#ff85a1';
              } else {
                noteEl.textContent = `Orbital pass ~${tel.orbitalSpeedKms.toFixed(2)} km/s · TCA @ ${SAT_COLLAPSE_SEC.toFixed(1)}s`;
                noteEl.style.color = '#ffd275';
              }
            }
          }
        }
      }
    };

    onRegisterSpeedUpdater(updater);
    return () => {
      onRegisterSpeedUpdater(undefined);
    };
  }, [onRegisterSpeedUpdater]);

  // Hide floating speed overlay tags when user scrolls down into breakdown section
  useEffect(() => {
    const sync = () => {
      setScrolledPastHero(window.scrollY > window.innerHeight * 0.42);
    };
    sync();
    window.addEventListener('scroll', sync, { passive: true });
    return () => window.removeEventListener('scroll', sync);
  }, []);

  const satHit = allowImpact && simSec >= SAT_COLLAPSE_SEC;
  const passByCount = DEBRIS_SIM_ITEMS.filter((item) => {
    if (item.hitsSatellite) return false;
    return evaluateDebrisSnapshot(item, simSec, passMode).passedClosest;
  }).length;
  const isComplete = simSec >= SIM_TOTAL_DURATION_SEC - 0.05;

  const progressPct = Math.max(
    0,
    Math.min(100, (simSec / SIM_TOTAL_DURATION_SEC) * 100)
  );
  const impactPct = (SAT_COLLAPSE_SEC / SIM_TOTAL_DURATION_SEC) * 100;

  const seekFromClientX = useCallback(
    (clientX: number) => {
      const el = trackRef.current;
      if (!el) return;
      const rect = el.getBoundingClientRect();
      if (rect.width <= 0) return;
      const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
      onScrub(ratio * SIM_TOTAL_DURATION_SEC);
    },
    [onScrub]
  );

  useEffect(() => {
    if (!isDragging) return;
    const onMove = (e: PointerEvent) => {
      seekFromClientX(e.clientX);
    };
    const onUp = () => {
      setIsDragging(false);
      onScrubEnd();
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
    return () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
    };
  }, [isDragging, seekFromClientX, onScrubEnd]);

  const handleTrackPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragging(true);
    onScrubStart();
    seekFromClientX(e.clientX);
  };

  const handleTrackKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'ArrowRight' || e.key === 'ArrowUp') {
      e.preventDefault();
      onScrub(Math.min(SIM_TOTAL_DURATION_SEC, simSec + (e.shiftKey ? 1 : 0.25)));
    } else if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') {
      e.preventDefault();
      onScrub(Math.max(0, simSec - (e.shiftKey ? 1 : 0.25)));
    } else if (e.key === 'Home') {
      e.preventDefault();
      onScrub(0);
    } else if (e.key === 'End') {
      e.preventDefault();
      onScrub(SIM_TOTAL_DURATION_SEC);
    } else if (e.key === ' ') {
      e.preventDefault();
      onTogglePlay();
    }
  };

  const handleScrollDown = () => {
    setShowScrollUp(true);
    const el = document.getElementById('debris-sim-details');
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  };

  const parsedPc = pcRaw.trim() === '' ? NaN : Number(pcRaw.trim());
  const pcValid = Number.isFinite(parsedPc) && parsedPc >= 0 && parsedPc <= 1;

  const speedOverlayNode = (
    <AnimatedPanel
      open={speedCheckMode && !scrolledPastHero}
      enterClass="og-fade-enter"
      exitClass="og-fade-exit"
      durationMs={180}
      className="pointer-events-none fixed inset-0 z-20 overflow-hidden"
    >
      <div
        aria-hidden="true"
        data-testid="speed-overlay-layer"
        className="pointer-events-none h-full w-full"
      >
        {DEBRIS_SIM_ITEMS.map((item) => {
          const initialTel = computeDebrisSpeedTelemetry(item, simSec);
          return (
            <div
              key={item.id}
              ref={(el) => {
                labelRefs.current[item.id] = el;
              }}
              data-testid={`speed-tag-${item.id}`}
              style={{ opacity: 0, willChange: 'transform, opacity' }}
              className={`absolute left-0 top-0 rounded-lg border px-2 py-1 shadow-[0_6px_18px_rgba(0,0,0,0.72)] transition-opacity duration-100 whitespace-nowrap ${
                item.hitsSatellite
                  ? 'border-[#ff073a]/80 bg-[#1a0510]/90 text-[#ffe8ee]'
                  : 'border-[#7a00b8]/70 bg-[#08061c]/90 text-[#f1eaff]'
              }`}
            >
              <div className="flex items-center gap-1.5 leading-tight">
                <span
                  className={`h-1.5 w-1.5 rounded-full ${
                    item.hitsSatellite
                      ? 'bg-[#ff073a] shadow-[0_0_8px_#ff073a]'
                      : 'bg-[#39ff14] shadow-[0_0_6px_#39ff14]'
                  }`}
                />
                <span className="font-mono-num text-[10.5px] font-semibold tracking-tight">
                  {item.displayName}
                </span>
                <span
                  ref={(el) => {
                    speedValRefs.current[item.id] = el;
                  }}
                  className="font-mono-num text-[10.5px] font-bold text-[#ff85a1]"
                >
                  {initialTel.currentSpeedKms.toFixed(2)} km/s
                </span>
              </div>
              <div className="mt-0.5 flex items-center gap-1.5 text-[9.5px] leading-tight text-[#cfc0e0] font-mono-num">
                <span
                  ref={(el) => {
                    speedKmhRefs.current[item.id] = el;
                  }}
                >
                  {initialTel.currentSpeedKmh.toLocaleString('en-US')} km/h
                </span>
              </div>
              {item.hitsSatellite && (
                <div
                  ref={(el) => {
                    impactNoteRefs.current[item.id] = el;
                  }}
                  data-testid="speed-tag-deb02-delta"
                  className="mt-0.5 border-t border-white/10 pt-0.5 font-mono-num text-[9.5px] font-semibold leading-tight text-[#ffd275]"
                >
                  {decisionMode === 'move-safe'
                    ? 'Avoidance burn safe — passes far (not to scale)'
                    : decisionMode === 'move-unsafe'
                      ? 'Still at risk — burn not safe (not to scale)'
                      : decisionMode === 'stay-miss'
                        ? 'No collision in this draw (smooth pass)'
                        : initialTel.impactOccurred && allowImpact
                          ? `Collision (illustrative) @ ${SAT_COLLAPSE_SEC.toFixed(1)}s`
                          : `Orbital pass ~${initialTel.orbitalSpeedKms.toFixed(2)} km/s · TCA @ ${SAT_COLLAPSE_SEC.toFixed(1)}s`}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </AnimatedPanel>
  );

  return (
    <div className="relative">
      {/* Real-time 3D-projected debris velocity tags portaled outside data-ui-hidden so Hide UI keeps speeds visible */}
      {typeof document !== 'undefined' ? createPortal(speedOverlayNode, document.body) : null}

      {/* Full-screen interactive 3D Debris Simulation viewport */}
      <section
        data-free-view-zone
        data-testid="debris-sim-view"
        className="relative flex h-[calc(100svh-76px)] min-h-[540px] w-full flex-col justify-between pt-3 pb-3"
      >
        {/* Top floating controls + Illustration label + Decision buttons */}
        <div className="pointer-events-auto relative z-30 flex w-full flex-col items-center gap-2 pt-0.5 sm:pt-1.5">
          <div className="flex flex-wrap items-center justify-center gap-2">
            <span
              data-ui-panel
              data-testid="debris-illustration-label"
              className="floating-control-pill inline-flex items-center gap-1.5 rounded-full border border-[#ffd275]/50 px-3 py-1 text-[11px] font-semibold text-[#ffe3a3]"
            >
              Illustration — not to scale · sizes, paths &amp; timing exaggerated for clarity
            </span>
          </div>

          <div className="og-pill-enter flex flex-wrap items-center justify-center gap-2 sm:gap-2.5">
            <button
              type="button"
              onClick={onToggleVisionary}
              aria-pressed={visionaryMode}
              data-ui-panel
              data-testid="visionary-view-btn"
              className={`floating-control-pill inline-flex h-10 items-center gap-2 rounded-2xl border px-3.5 sm:px-4 text-[13px] font-medium active:scale-[0.97] cursor-pointer whitespace-nowrap ${
                visionaryMode
                  ? 'visionary-active text-[#ffe3ea]'
                  : 'text-[#efe8fa] hover:border-[#ff0055] hover:text-white'
              }`}
            >
              <Eye
                className={`h-4 w-4 transition-colors ${
                  visionaryMode ? 'text-[#ff073a]' : 'text-[#d2a8ff]'
                }`}
                aria-hidden="true"
              />
              <span>Visionary View</span>
            </button>

            <button
              type="button"
              onClick={onToggleSpeedCheck}
              aria-pressed={speedCheckMode}
              data-ui-panel
              data-testid="check-speed-btn"
              className={`floating-control-pill inline-flex h-10 items-center gap-2 rounded-2xl border px-3.5 sm:px-4 text-[13px] font-medium active:scale-[0.97] cursor-pointer whitespace-nowrap ${
                speedCheckMode
                  ? 'speed-active text-white'
                  : 'text-[#efe8fa] hover:border-[#ff0055] hover:text-white'
              }`}
            >
              <Gauge
                className={`h-4 w-4 transition-colors ${
                  speedCheckMode ? 'text-[#ff5c93]' : 'text-[#d2a8ff]'
                }`}
                aria-hidden="true"
              />
              <span>Check Speed</span>
            </button>

            <div
              data-ui-panel
              className="floating-control-pill inline-flex h-10 items-center gap-1 rounded-2xl border border-[#7a00b8]/50 px-1.5"
            >
              <button
                type="button"
                onClick={onZoomOut}
                aria-label="Zoom out"
                data-testid="debris-zoom-out"
                className="inline-flex h-7 w-9 items-center justify-center rounded-xl text-[#efe8fa] transition-colors hover:bg-white/[0.08] hover:text-white cursor-pointer"
              >
                <Minus className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={onZoomIn}
                aria-label="Zoom in"
                data-testid="debris-zoom-in"
                className="inline-flex h-7 w-9 items-center justify-center rounded-xl text-[#efe8fa] transition-colors hover:bg-white/[0.08] hover:text-white cursor-pointer"
              >
                <Plus className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={onResetView}
                aria-label="Reset camera view"
                data-testid="debris-zoom-reset"
                className="inline-flex h-7 w-9 items-center justify-center rounded-xl text-[#efe8fa] transition-colors hover:bg-white/[0.08] hover:text-white cursor-pointer"
              >
                <RotateCcw className="h-4 w-4" />
              </button>
            </div>
          </div>

          {/* Decision controls connected to Alerts */}
          <div
            data-ui-panel
            data-testid="debris-decision-bar"
            className="floating-control-pill flex flex-wrap items-center justify-center gap-2 rounded-2xl border border-[#7a00b8]/55 px-3 py-2"
          >
            <button
              type="button"
              onClick={onDecisionMove}
              data-testid="debris-decision-move"
              className={`inline-flex items-center gap-1.5 rounded-full border px-3.5 py-1.5 text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                decisionMode === 'move-safe'
                  ? 'border-[#49e3a8]/80 bg-[#49e3a8]/20 text-[#b4ffdf]'
                  : decisionMode === 'move-unsafe'
                    ? 'border-[#ff073a]/70 bg-[#ff073a]/20 text-[#ffb3c2]'
                    : 'border-[#49e3a8]/45 bg-[#091815]/80 text-[#9dfad3] hover:border-[#49e3a8]'
              }`}
            >
              <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
              Move
            </button>

            <button
              type="button"
              onClick={onDecisionWait}
              data-testid="debris-decision-wait"
              className={`inline-flex items-center gap-1.5 rounded-full border px-3.5 py-1.5 text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                decisionMode === 'wait'
                  ? 'border-[#ffd275]/80 bg-[#ffd275]/20 text-[#ffebb8]'
                  : 'border-[#ffd275]/45 bg-[#1b1507]/80 text-[#ffe09a] hover:border-[#ffd275]'
              }`}
            >
              <Clock className="h-3.5 w-3.5" aria-hidden="true" />
              Wait (to hour {radarHour})
            </button>

            <button
              type="button"
              onClick={onDecisionStay}
              data-testid="debris-decision-stay"
              className={`inline-flex items-center gap-1.5 rounded-full border px-3.5 py-1.5 text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap ${
                decisionMode === 'stay-miss' || decisionMode === 'stay-hit'
                  ? 'border-[#ff5c93]/80 bg-[#ff5c93]/20 text-[#ffd1e1]'
                  : 'border-[#ff5c93]/45 bg-[#1b0712]/80 text-[#ff9bc0] hover:border-[#ff5c93]'
              }`}
            >
              <AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" />
              Stay (roll Pc)
            </button>

            <button
              type="button"
              onClick={onShowWorstCase}
              data-testid="debris-show-worst-case"
              className="inline-flex items-center gap-1.5 rounded-full border border-[#ff073a]/60 bg-[#ff073a]/15 px-3.5 py-1.5 text-xs font-semibold text-[#ff9db1] transition-colors hover:bg-[#ff073a]/28 cursor-pointer whitespace-nowrap"
            >
              Show worst case
            </button>
          </div>

          {decisionMessage && (
            <div
              data-ui-panel
              data-testid="debris-decision-message"
              className="floating-control-pill flex max-w-[780px] flex-wrap items-center justify-center gap-2 rounded-2xl border border-[#7a00b8]/55 px-4 py-2 text-center text-xs text-[#f2eafc]"
            >
              <span>{decisionMessage}</span>
              {decisionMode === 'wait' && (
                <button
                  type="button"
                  onClick={onOpenAlerts}
                  className="inline-flex items-center gap-1 font-semibold text-[#ffd275] underline underline-offset-2 hover:text-white cursor-pointer"
                >
                  Update Pc in Alerts
                  <ArrowUpRight className="h-3 w-3" aria-hidden="true" />
                </button>
              )}
            </div>
          )}

          {/* Clean floating legend shown ONLY when Visionary View is ON */}
          <AnimatedPanel
            open={visionaryMode}
            enterClass="og-pill-enter"
            exitClass="og-pill-exit"
            durationMs={200}
          >
            <div
              data-ui-panel
              data-testid="visionary-legend"
              className="floating-control-pill inline-flex items-center gap-4 rounded-full border border-[#7a00b8]/45 px-4 py-1.5 text-[11.5px] font-medium text-[#f5effa]"
            >
              <span className="inline-flex items-center gap-1.5">
                <span
                  aria-hidden="true"
                  className="h-2.5 w-2.5 rounded-full bg-[#ff073a] shadow-[0_0_10px_#ff073a]"
                />
                {decisionMode === 'move-safe'
                  ? 'Avoided Track (not to scale)'
                  : decisionMode === 'move-unsafe'
                    ? 'Still at risk (not to scale)'
                    : 'Conjunction Track'}
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span
                  aria-hidden="true"
                  className="h-2.5 w-2.5 rounded-full bg-[#39ff14] shadow-[0_0_10px_#39ff14]"
                />
                Missed / Non-hit
              </span>
            </div>
          </AnimatedPanel>
        </div>

        {/* Bottom dock: sleek video-style Timeline Scrubber / Playback Progress Bar */}
        <div className="og-drawer-up-enter og-stagger-1 pointer-events-auto relative z-30 flex flex-col items-center gap-2">
          <div
            data-ui-panel
            data-testid="debris-sim-controls"
            className="floating-control-pill w-full max-w-[880px] rounded-full border border-[#7a00b8]/45 px-3.5 py-2.5 sm:px-5"
          >
            <div className="flex items-center gap-3 sm:gap-4">
              {/* Play / Pause button */}
              <button
                type="button"
                onClick={() => {
                  if (isComplete && !isPlaying) {
                    onReplay();
                  } else {
                    onTogglePlay();
                  }
                }}
                aria-label={isPlaying ? 'Pause simulation' : isComplete ? 'Replay simulation' : 'Play simulation'}
                data-testid="debris-sim-play-btn"
                className="og-gradient-btn inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-white/25 text-white transition-transform hover:scale-105 cursor-pointer"
              >
                {isPlaying ? (
                  <Pause className="h-4 w-4 fill-current" aria-hidden="true" />
                ) : (
                  <Play className="h-4 w-4 translate-x-[1px] fill-current" aria-hidden="true" />
                )}
              </button>

              {/* Interactive seek bar / scrubber track */}
              <div
                ref={trackRef}
                role="slider"
                tabIndex={0}
                aria-label="Debris simulation timeline scrubber"
                aria-valuemin={0}
                aria-valuemax={SIM_TOTAL_DURATION_SEC}
                aria-valuenow={Number(simSec.toFixed(2))}
                aria-valuetext={`${simSec.toFixed(1)} of ${SIM_TOTAL_DURATION_SEC.toFixed(1)} seconds`}
                data-testid="debris-sim-scrubber"
                onPointerDown={handleTrackPointerDown}
                onKeyDown={handleTrackKeyDown}
                className="group relative flex h-8 flex-1 cursor-pointer touch-none items-center select-none"
              >
                {/* Unfilled track */}
                <div className="relative h-1.5 w-full rounded-full bg-white/15">
                  {/* Filled glowing gradient progress track */}
                  <div
                    className="og-gradient-track h-full rounded-full"
                    style={{ width: `${progressPct}%` }}
                  />
                  {/* Subtle marker for closest approach moment (5.2s) */}
                  <span
                    aria-hidden="true"
                    title="Closest approach (5.2s)"
                    className="pointer-events-none absolute top-1/2 h-3 w-[2px] -translate-x-1/2 -translate-y-1/2 rounded-full bg-[#ffd275]/90 shadow-[0_0_6px_rgba(255,210,117,0.9)]"
                    style={{ left: `${impactPct}%` }}
                  />
                </div>

                {/* Draggable glowing thumb */}
                <span
                  aria-hidden="true"
                  className={`pointer-events-none absolute top-1/2 h-4 w-4 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-[#ff0055] bg-white shadow-[0_0_14px_rgba(255,0,85,0.9)] transition-transform duration-150 ${
                    isDragging ? 'scale-125' : 'group-hover:scale-125'
                  }`}
                  style={{ left: `${progressPct}%` }}
                />
              </div>

              {/* Timestamp / total duration readout */}
              <span
                data-testid="debris-sim-time-readout"
                className="shrink-0 font-mono-num text-[11.5px] font-medium text-[#efe8fa] whitespace-nowrap sm:text-xs"
              >
                t = {simSec.toFixed(1)}s / {SIM_TOTAL_DURATION_SEC.toFixed(1)}s
              </span>

              {/* Replay icon button */}
              <button
                type="button"
                onClick={onReplay}
                aria-label="Replay simulation from start"
                data-testid="debris-sim-replay-btn"
                className="hidden h-8 w-8 shrink-0 items-center justify-center rounded-full border border-[#7a00b8]/45 bg-[#0b0820]/85 text-[#dfd0f0] transition-colors hover:border-[#ff0055] hover:text-white cursor-pointer sm:inline-flex"
              >
                <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </div>
          </div>

          {/* Compact secondary row: speed presets + Scroll for details */}
          <div className="flex flex-wrap items-center justify-center gap-2">
            <div
              className="floating-control-pill inline-flex items-center gap-1 rounded-full border border-[#7a00b8]/40 px-2 py-1"
              role="group"
              aria-label="Simulation speed presets"
            >
              {SPEED_OPTIONS.map((preset) => {
                const active = Math.abs(simSpeed - preset) < 0.01;
                return (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => onSpeedChange(preset)}
                    data-testid={`debris-sim-preset-${preset}`}
                    className={`rounded-full px-2.5 py-0.5 font-mono-num text-[11px] font-semibold transition-all cursor-pointer whitespace-nowrap ${
                      active
                        ? 'og-gradient-btn text-white'
                        : 'text-[#d0bee4] hover:text-white'
                    }`}
                  >
                    {preset}×
                  </button>
                );
              })}
            </div>

            <button
              type="button"
              onClick={handleScrollDown}
              data-testid="debris-sim-scroll-btn"
              className="floating-control-pill inline-flex items-center gap-1.5 rounded-full border border-[#7a00b8]/45 px-4 py-1 text-[11.5px] font-medium text-[#efe8fa] transition-colors hover:border-[#ff0055] hover:text-white cursor-pointer"
            >
              <ChevronDown className="h-3.5 w-3.5 text-[#ff5c93]" aria-hidden="true" />
              Scroll for details
            </button>
          </div>
        </div>
      </section>

      {/* Scroll-down technical breakdown */}
      <section
        id="debris-sim-details"
        data-testid="debris-sim-details"
        className="pointer-events-auto relative z-10 -mx-4 sm:-mx-6 lg:-mx-7 space-y-5 border-t border-[#7a00b8]/35 bg-[#040310] px-4 sm:px-6 lg:px-7 pt-10 pb-24"
      >
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          <div
            data-ui-panel
            className="rounded-2xl border border-[#7a00b8]/55 bg-[var(--panel-solid)] p-5"
          >
            <h2 className="text-base font-semibold text-[var(--ink)]">
              Connecting decision choices to the 3D scene
            </h2>
            <p className="mt-2.5 text-sm leading-relaxed text-[var(--dim)]">
              This is an illustrative visualization (not to scale)—orbital speeds stay at realistic Low Earth Orbit levels (at or below 7.6 km/s at 540 km altitude). Choose <strong className="text-[#7ef7c9]">Move</strong> to simulate the burn planned in Alerts (fuel currently {fuelPct.toFixed(0)}%, one burn costs about {ONE_BURN_LIFE_MONTHS} months of mission life{floodMapping ? `, and may affect the hour ${floodHour} flood-mapping pass` : ''}). Choose <strong className="text-[#ff9bc0]">Stay</strong> to draw an outcome with probability Pc ({pcValid ? parsedPc.toExponential(2) : 'invalid'}), or <strong className="text-[#ff85a1]">Show worst case</strong> to visualize the illustrative collision at t = {SAT_COLLAPSE_SEC.toFixed(1)} s.
            </p>
          </div>

          <div
            data-ui-panel
            className="rounded-2xl border border-[#7a00b8]/55 bg-[var(--panel-solid)] p-5"
          >
            <h2 className="text-base font-semibold text-[var(--ink)]">
              Visionary View &amp; Check Speed
            </h2>
            <p className="mt-2.5 text-sm leading-relaxed text-[var(--dim)]">
              Toggle <strong className="text-[#ff073a]">Visionary View</strong> to highlight the
              conjunction fragment in neon red and the 6 passing fragments in neon green along
              with glowing trajectory paths. Toggle <strong className="text-[#ff5c93]">Check Speed</strong>{' '}
              to overlay illustrative LEO orbital speed readouts (km/s &amp; km/h) directly on every debris object.
            </p>
          </div>
        </div>

        {/* Per-debris flyby breakdown table */}
        <div
          data-ui-panel
          className="rounded-2xl border border-[#7a00b8]/55 bg-[var(--panel-solid)] p-5 overflow-x-auto"
        >
          <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-base font-semibold text-[var(--ink)]">
              Debris encounter breakdown (illustration)
            </h2>
            <span className="font-mono-num text-xs text-[var(--dim)]">
              Sat hit: {satHit ? '1/1' : '0/1'} · Flybys: {passByCount}/6
            </span>
          </div>
          <table className="w-full min-w-[740px] border-collapse text-left text-xs">
            <thead>
              <tr className="border-b border-[#7a00b8]/30 text-[var(--dim)]">
                <th className="py-2.5 pr-4 font-semibold">Object</th>
                <th className="py-2.5 pr-4 font-semibold">Satellite encounter</th>
                <th className="py-2.5 pr-4 font-semibold">Orbital speed (LEO)</th>
                <th className="py-2.5 pr-4 font-semibold">Pass path &amp; region</th>
                <th className="py-2.5 pr-4 font-semibold">Closest pass</th>
                <th className="py-2.5 font-semibold">Status</th>
              </tr>
            </thead>
            <tbody>
              {DEBRIS_SIM_ITEMS.map((item) => {
                const snap = evaluateDebrisSnapshot(item, simSec, passMode);
                const tel = computeDebrisSpeedTelemetry(item, simSec);
                const avoided =
                  item.hitsSatellite && (decisionMode === 'move-safe' || decisionMode === 'stay-miss');
                const stillAtRisk = item.hitsSatellite && decisionMode === 'move-unsafe';
                const statusLabel =
                  item.hitsSatellite && avoided
                    ? decisionMode === 'move-safe'
                      ? 'Safe pass (not to scale)'
                      : 'Missed (Pc draw)'
                    : stillAtRisk
                      ? 'Still at risk'
                      : snap.satHitActive && allowImpact
                        ? 'Collision (illustrative)'
                        : item.hitsSatellite
                          ? 'Approaching TCA'
                          : snap.passedClosest
                            ? 'Passed Safely'
                            : snap.phase === 'closest'
                              ? 'Closest Pass'
                              : 'Approaching';
                const statusTone =
                  item.hitsSatellite && avoided
                    ? 'border-[#49e3a8]/55 bg-[#49e3a8]/12 text-[#b4ffdf]'
                    : stillAtRisk || (snap.satHitActive && allowImpact)
                      ? 'border-[#ff073a]/60 bg-[#ff073a]/15 text-[#ff9bb0]'
                      : item.hitsSatellite
                        ? 'border-[#ffd275]/50 bg-[#ffd275]/15 text-[#ffe1a1]'
                        : 'border-[#39ff14]/45 bg-[#39ff14]/10 text-[#b8ffab]';

                return (
                  <tr
                    key={item.id}
                    className="border-b border-[#7a00b8]/18 align-top last:border-b-0"
                  >
                    <td className="py-3 pr-4">
                      <p className="font-mono-num font-semibold text-[var(--ink)]">{item.displayName}</p>
                      <p className="mt-0.5 text-[11px] text-[var(--dim)]">{item.label}</p>
                    </td>
                    <td className="py-3 pr-4">
                      <p className="font-medium text-[#f1eaff]">
                        {item.hitsSatellite
                          ? decisionMode === 'move-safe'
                            ? 'Passes far (not to scale)'
                            : decisionMode === 'move-unsafe'
                              ? 'Passes close — Still at risk'
                              : decisionMode === 'stay-miss'
                                ? 'Smooth pass (no impact)'
                                : `Closest pass at ${SAT_COLLAPSE_SEC.toFixed(1)} s`
                          : 'Passes safely (misses)'}
                      </p>
                      <p className="mt-0.5 text-[11px] text-[var(--dim)]">{item.missReason}</p>
                    </td>
                    <td className="py-3 pr-4 font-mono-num">
                      <p className="font-semibold text-[#f5effa]">
                        {tel.currentSpeedKms.toFixed(2)} km/s
                      </p>
                      <p className="mt-0.5 text-[10.5px] text-[var(--dim)]">
                        {tel.currentSpeedKmh.toLocaleString('en-US')} km/h
                      </p>
                      {item.hitsSatellite && (
                        <p className="mt-0.5 text-[10.5px] text-[#d2a8ff]">
                          Nominal LEO {tel.orbitalSpeedKms.toFixed(2)} km/s
                        </p>
                      )}
                    </td>
                    <td className="py-3 pr-4">
                      <p className="text-[#ebe0f8]">
                        {item.trajectoryType} · {item.passRegion}
                      </p>
                      <p className="mt-0.5 text-[11px] text-[var(--dim)]">{item.trajectorySummary}</p>
                    </td>
                    <td className="py-3 pr-4 font-mono-num text-[#ebe0f8]">
                      {item.closestApproachRadius.toFixed(2)} R⊕
                    </td>
                    <td className="py-3">
                      <span
                        className={`inline-flex rounded-full border px-2.5 py-0.5 text-[11px] font-semibold whitespace-nowrap ${statusTone}`}
                      >
                        {statusLabel}
                      </span>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      <ScrollUpButton visible={showScrollUp} />
    </div>
  );
}
