import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, ChevronUp, Eye, EyeOff, Info } from 'lucide-react';
import {
  ACTION_PC_THRESHOLD,
  BASE_ORBIT_RADIUS,
  BURN_ORBIT_RADIUS,
  BurnDirection,
  CameraMode,
  CONJUNCTION_HOUR,
  DEFAULT_CDM_PC_RAW,
  DEFAULT_DEADLINE_HOUR,
  DEFAULT_FLOOD_HOUR,
  DEFAULT_FUEL_PCT,
  DEFAULT_MISS_DISTANCE_M,
  DEFAULT_RADAR_HOUR,
  DEFAULT_SATELLITE_SPEED,
  DEFAULT_UNCERTAINTY_M,
  NavTarget,
  ONE_BURN_LIFE_MONTHS,
  TEAM_INFO,
  clampHour,
  computeAvoidanceBurn,
  evaluateDecision,
  findSmallestSafeBurn,
  parseHashRoute,
  routeToHash,
} from './lib/orbital';
import { OrbitSceneController } from './three/OrbitScene';
import { Sidebar } from './components/Sidebar';
import { TimerPill } from './components/TimerPill';
import { ViewportControls } from './components/ViewportControls';
import { SatellitesPage } from './components/SatellitesPage';
import { EncounterSection } from './components/EncounterSection';
import { DecisionSection } from './components/DecisionSection';
import { LoadingScreen } from './components/LoadingScreen';
import { OrbitJoystick } from './components/OrbitJoystick';
import { HomepageStorySections } from './components/HomepageStorySections';
import {
  DebrisSimPage,
  type DebrisDecisionMode,
  type SpeedOverlayUpdater,
} from './components/DebrisSimPage';
import { AnimatedPanel } from './components/AnimatedPanel';

const DASHBOARD_BG_URL = `${import.meta.env.BASE_URL}assets/aistudio/image_22f7c0e0.png`;

export default function App() {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const controllerRef = useRef<OrbitSceneController | null>(null);
  const speedUpdaterRef = useRef<SpeedOverlayUpdater | undefined>(undefined);

  const autostart =
    typeof window !== 'undefined' &&
    new URLSearchParams(window.location.search).get('autostart') === '1';

  const [showLoader, setShowLoader] = useState(!autostart);
  const [texturesReady, setTexturesReady] = useState(false);
  const [loadProgress, setLoadProgress] = useState(autostart ? 100 : 1);
  const [uiHidden, setUiHidden] = useState(false);

  // Hash-based routing across the 6 active pages
  const [route, setRoute] = useState(() =>
    parseHashRoute(typeof window !== 'undefined' ? window.location.hash : '')
  );

  // Shared state across all 7 pages (official CDM-2026-884 defaults)
  const [trackingMode, setTrackingMode] = useState<CameraMode>('orbit');
  const [burnPreview, setBurnPreview] = useState(false);
  const [isPlaying, setIsPlaying] = useState(false);
  const [satelliteSpeed, setSatelliteSpeed] = useState(DEFAULT_SATELLITE_SPEED);
  const [timeHours, setTimeHours] = useState(0);
  const [missDistanceM, setMissDistanceM] = useState(DEFAULT_MISS_DISTANCE_M);
  const [sigmaM, setSigmaM] = useState(DEFAULT_UNCERTAINTY_M);
  const [pcRaw, setPcRaw] = useState(DEFAULT_CDM_PC_RAW);
  const [radarHour, setRadarHour] = useState(DEFAULT_RADAR_HOUR);
  const [deadlineHour, setDeadlineHour] = useState(DEFAULT_DEADLINE_HOUR);
  const [fuelPct, setFuelPct] = useState(DEFAULT_FUEL_PCT);
  const [floodMapping, setFloodMapping] = useState(true);
  const [floodHour, setFloodHour] = useState(DEFAULT_FLOOD_HOUR);
  const [updatedPcConfirmed, setUpdatedPcConfirmed] = useState(false);
  const [burnDeltaVCmS, setBurnDeltaVCmS] = useState(0);
  const [burnDirection, setBurnDirection] = useState<BurnDirection>('prograde');
  const [burnHour, setBurnHour] = useState(DEFAULT_DEADLINE_HOUR);
  const [burnApplied, setBurnApplied] = useState(false);

  const [dockCollapsed, setDockCollapsed] = useState(false);
  const [assumptionsCollapsed, setAssumptionsCollapsed] = useState(false);
  const [reducedMotion, setReducedMotion] = useState(false);
  const [debrisSimSpeed, setDebrisSimSpeed] = useState(1);
  const [debrisSimSec, setDebrisSimSec] = useState(0);
  const [debrisSimPlaying, setDebrisSimPlaying] = useState(false);
  const [debrisScrubbing, setDebrisScrubbing] = useState(false);
  const [debrisDecision, setDebrisDecision] = useState<DebrisDecisionMode>('default');
  const [debrisDecisionMsg, setDebrisDecisionMsg] = useState<string | null>(null);
  const [visionaryMode, setVisionaryMode] = useState(false);
  const [speedCheckMode, setSpeedCheckMode] = useState(false);

  const timeHoursRef = useRef(timeHours);
  timeHoursRef.current = timeHours;
  const lastClockTickMsRef = useRef(performance.now());

  // Listen to hash changes (back/forward browser navigation or direct URL hash)
  useEffect(() => {
    const onHashChange = () => {
      setRoute(parseHashRoute(window.location.hash));
    };
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, []);

  const decision = useMemo(() => {
    const trimmed = pcRaw.trim();
    const parsedPc = trimmed === '' ? NaN : Number(trimmed);
    const minH = clampHour(timeHours);
    const maxH = Math.max(minH, clampHour(deadlineHour));
    const effectiveBurnHour = Math.max(minH, Math.min(maxH, burnHour));
    const smallest =
      Number.isFinite(parsedPc) && parsedPc >= 0 && parsedPc <= 1
        ? findSmallestSafeBurn(missDistanceM, sigmaM, parsedPc, effectiveBurnHour, burnDirection)
        : null;
    return evaluateDecision({
      pcRaw,
      radarHour,
      deadlineHour,
      currentHour: timeHours,
      fuelPct,
      floodMapping,
      floodHour,
      updatedPcConfirmed,
      smallestSafeBurnCmS: smallest ? smallest.deltaVCmS : null,
    });
  }, [
    pcRaw,
    radarHour,
    deadlineHour,
    timeHours,
    fuelPct,
    floodMapping,
    floodHour,
    updatedPcConfirmed,
    missDistanceM,
    sigmaM,
    burnHour,
    burnDirection,
  ]);

  // Active 3D camera mode driven by current page
  const effectiveMode: CameraMode =
    route.page === 'satellites'
      ? 'satellite'
      : route.page === 'tracking'
        ? trackingMode
        : 'orbit';

  // Map current page to persistent 3D scene choreography
  const sceneIndex =
    route.page === 'analytics'
      ? 1
      : route.page === 'dashboard'
        ? 3
        : route.page === 'homepage'
          ? 5
          : route.page === 'debris-sim'
            ? 6
            : 0;

  const navigateTo = useCallback((target: NavTarget) => {
    const nextHash = routeToHash(target);
    if (window.location.hash !== nextHash) {
      window.location.hash = nextHash;
    }
    setRoute(parseHashRoute(nextHash));
    window.scrollTo({ top: 0, behavior: 'auto' });
  }, []);

  // Constant-speed linear 1% -> 100% progress via requestAnimationFrame (never pauses, jumps, or sticks)
  useEffect(() => {
    if (!showLoader) return;
    let cancelled = false;
    let rafId = 0;
    let exitTimer = 0;
    let lastMs = performance.now();
    let elapsedMs = 0;
    const durationMs = 4000;

    const step = (now: number) => {
      if (cancelled) return;
      const dt = Math.min(50, Math.max(0, now - lastMs));
      lastMs = now;
      elapsedMs += dt;
      const ratio = Math.min(1, elapsedMs / durationMs);
      const nextPct = 1 + ratio * 99;
      setLoadProgress(nextPct);
      if (ratio < 1) {
        rafId = window.requestAnimationFrame(step);
      } else {
        setLoadProgress(100);
        exitTimer = window.setTimeout(() => {
          if (!cancelled) setShowLoader(false);
        }, 260);
      }
    };

    rafId = window.requestAnimationFrame(step);

    return () => {
      cancelled = true;
      window.cancelAnimationFrame(rafId);
      if (exitTimer) window.clearTimeout(exitTimer);
    };
  }, [showLoader]);

  // Detect user reduced-motion preference & sync root class
  useEffect(() => {
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    setReducedMotion(mq.matches);
    document.documentElement.classList.toggle('og-reduced-motion', mq.matches);
    const onChange = (e: MediaQueryListEvent) => {
      setReducedMotion(e.matches);
      document.documentElement.classList.toggle('og-reduced-motion', e.matches);
    };
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  // Initialize isolated Three.js WebGL scene once (never torn down on page switch)
  useEffect(() => {
    const el = mountRef.current;
    if (!el) return;
    let ctrl: OrbitSceneController | null = null;
    try {
      ctrl = new OrbitSceneController(
        el,
        {
          mode: effectiveMode,
          timeHours: 0,
          burnPreview: false,
          radarHour: DEFAULT_RADAR_HOUR,
          deadlineHour: DEFAULT_DEADLINE_HOUR,
          missDistanceM: DEFAULT_MISS_DISTANCE_M,
          sigmaM: DEFAULT_UNCERTAINTY_M,
          sectionIndex: sceneIndex,
          reducedMotion: window.matchMedia('(prefers-reduced-motion: reduce)').matches,
          satelliteSpeed: DEFAULT_SATELLITE_SPEED,
          debrisSatRadius: BASE_ORBIT_RADIUS,
          debrisAllowImpact: false,
          isPlaying: true,
          sidebarOffsetPx: 0,
        },
        () => setTexturesReady(true)
      );
      ctrl.setSpeedOverlayCallback((items) => {
        speedUpdaterRef.current?.(items);
      });
      controllerRef.current = ctrl;
    } catch (err) {
      console.error('WebGL initialization failed:', err);
      setTexturesReady(true);
    }
    return () => {
      if (ctrl) {
        ctrl.setSpeedOverlayCallback(undefined);
        ctrl.dispose();
      }
      controllerRef.current = null;
    };
  }, []);

  // Push latest React state into the persistent Three.js controller
  useEffect(() => {
    controllerRef.current?.updateState({
      mode: effectiveMode,
      burnPreview,
      radarHour,
      deadlineHour,
      missDistanceM,
      sigmaM,
      sectionIndex: sceneIndex,
      reducedMotion,
      satelliteSpeed: isPlaying ? satelliteSpeed : 0,
      debrisSimSpeed: debrisSimPlaying && !debrisScrubbing ? debrisSimSpeed : 0,
      visionaryMode,
      speedCheckMode,
      debrisSatRadius:
        debrisDecision === 'move-safe'
          ? BURN_ORBIT_RADIUS
          : debrisDecision === 'move-unsafe'
            ? 1.35
            : BASE_ORBIT_RADIUS,
      debrisAllowImpact: debrisDecision === 'stay-hit',
      debrisPassMode:
        debrisDecision === 'stay-hit'
          ? 'hit'
          : debrisDecision === 'move-safe'
            ? 'far'
            : 'close',
      isPlaying,
      sidebarOffsetPx: 0,
    });
  }, [
    effectiveMode,
    burnPreview,
    radarHour,
    deadlineHour,
    missDistanceM,
    sigmaM,
    sceneIndex,
    reducedMotion,
    satelliteSpeed,
    debrisSimSpeed,
    debrisSimPlaying,
    debrisScrubbing,
    debrisDecision,
    visionaryMode,
    speedCheckMode,
    isPlaying,
  ]);

  // Authoritative orbital clock that keeps running on Dashboard, Alerts, Team & scrolled views (stops at hour 26)
  useEffect(() => {
    lastClockTickMsRef.current = performance.now();
    if (!isPlaying || satelliteSpeed <= 0) return;

    const id = window.setInterval(() => {
      const now = performance.now();
      const dt = Math.min(0.25, Math.max(0, (now - lastClockTickMsRef.current) / 1000));
      lastClockTickMsRef.current = now;
      if (dt <= 0) return;

      const next = Math.min(
        CONJUNCTION_HOUR,
        timeHoursRef.current + (dt / 2.4) * satelliteSpeed
      );
      if (Math.abs(next - timeHoursRef.current) > 0.0001) {
        timeHoursRef.current = next;
        controllerRef.current?.setTimeHours(next);
        setTimeHours(next);
      }
      if (next >= CONJUNCTION_HOUR) {
        setIsPlaying(false);
      }
    }, 100);

    return () => window.clearInterval(id);
  }, [isPlaying, satelliteSpeed]);

  // Sync Debris Simulation clock (no audio)
  useEffect(() => {
    if (route.page !== 'debris-sim') {
      return;
    }
    setDebrisSimSec(0);
    setDebrisSimPlaying(false);
    controllerRef.current?.resetDebrisSim();
    const id = window.setInterval(() => {
      const ctrl = controllerRef.current;
      if (!ctrl) return;
      const t = ctrl.getDebrisSimSec();
      setDebrisSimSec((prev) => (Math.abs(t - prev) > 0.04 ? t : prev));
    }, 100);
    return () => {
      window.clearInterval(id);
    };
  }, [route.page]);

  // Pause WebGL completely on covered full-page views or when scrolled past the top free-view hero
  useEffect(() => {
    const syncOverlayPause = () => {
      const covered =
        route.page === 'homepage' ||
        route.page === 'dashboard' ||
        route.page === 'alerts' ||
        ((route.page === 'analytics' ||
          route.page === 'satellites' ||
          route.page === 'debris-sim') &&
          window.scrollY > window.innerHeight * 0.92);
      controllerRef.current?.setOverlayPaused(covered);
      if (!covered) {
        controllerRef.current?.setTimeHours(timeHoursRef.current);
      }
    };
    syncOverlayPause();
    if (
      route.page !== 'homepage' &&
      route.page !== 'dashboard' &&
      route.page !== 'alerts' &&
      route.page !== 'analytics' &&
      route.page !== 'satellites' &&
      route.page !== 'debris-sim'
    ) {
      return;
    }
    window.addEventListener('scroll', syncOverlayPause, { passive: true });
    window.addEventListener('resize', syncOverlayPause, { passive: true });
    return () => {
      window.removeEventListener('scroll', syncOverlayPause);
      window.removeEventListener('resize', syncOverlayPause);
    };
  }, [route.page]);

  // Keyboard shortcut 'H' to collapse/expand bottom control dock
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      if (e.key === 'h' || e.key === 'H') {
        setDockCollapsed((c) => !c);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const handleModeChange = useCallback(
    (nextMode: CameraMode) => {
      if (nextMode === 'satellite') {
        navigateTo('satellites');
      } else {
        setTrackingMode(nextMode);
      }
    },
    [navigateTo]
  );

  const handleSpeedChange = useCallback((nextSpeed: number) => {
    setSatelliteSpeed(nextSpeed);
    setIsPlaying(nextSpeed > 0);
  }, []);

  const handleResetView = useCallback(() => {
    controllerRef.current?.resetCamera();
  }, []);

  const handleZoomIn = useCallback(() => {
    controllerRef.current?.zoomBy(0.82);
  }, []);

  const handleZoomOut = useCallback(() => {
    controllerRef.current?.zoomBy(1.22);
  }, []);

  const handleEarthRotate = useCallback((dx: number, dy: number) => {
    controllerRef.current?.rotateEarthBy(dx, dy);
  }, []);

  const handleSatelliteRotate = useCallback((dx: number, dy: number) => {
    controllerRef.current?.rotateSatelliteBy(dx, dy);
  }, []);

  const handleTogglePlay = useCallback(() => {
    setIsPlaying((prev) => {
      if (prev) return false;
      if (satelliteSpeed <= 0) {
        setSatelliteSpeed(DEFAULT_SATELLITE_SPEED);
      }
      if (timeHoursRef.current >= CONJUNCTION_HOUR - 0.01) {
        timeHoursRef.current = 0;
        controllerRef.current?.setTimeHours(0);
        setTimeHours(0);
      }
      lastClockTickMsRef.current = performance.now();
      return true;
    });
  }, [satelliteSpeed]);

  const handleTimeChange = useCallback((nextHours: number) => {
    const clamped = clampHour(nextHours);
    timeHoursRef.current = clamped;
    controllerRef.current?.setTimeHours(clamped);
    setTimeHours(clamped);
    if (clamped >= CONJUNCTION_HOUR) {
      setIsPlaying(false);
    }
  }, []);

  const handleSatelliteMove = useCallback((deltaHours: number) => {
    const next = clampHour(timeHoursRef.current + deltaHours);
    timeHoursRef.current = next;
    controllerRef.current?.setTimeHours(next);
    setTimeHours(next);
    if (next >= CONJUNCTION_HOUR) {
      setIsPlaying(false);
    }
  }, []);

  const handleRequestSatelliteView = useCallback(() => {
    navigateTo('satellites');
  }, [navigateTo]);

  const handleReplayDebrisSim = useCallback(() => {
    controllerRef.current?.resetDebrisSim();
    setDebrisSimSec(0);
    setDebrisSimPlaying(true);
    if (debrisSimSpeed === 0) {
      setDebrisSimSpeed(1);
    }
  }, [debrisSimSpeed]);

  const handleDebrisTogglePlay = useCallback(() => {
    setDebrisSimPlaying((prev) => {
      if (prev) return false;
      if (debrisSimSpeed <= 0) {
        setDebrisSimSpeed(1);
      }
      return true;
    });
  }, [debrisSimSpeed]);

  const handleScrubDebrisSim = useCallback((sec: number) => {
    setDebrisSimSec(sec);
    controllerRef.current?.setDebrisSimSec(sec);
  }, []);

  const handleResetCdmDefaults = useCallback(() => {
    setMissDistanceM(DEFAULT_MISS_DISTANCE_M);
    setSigmaM(DEFAULT_UNCERTAINTY_M);
    setPcRaw(DEFAULT_CDM_PC_RAW);
    setRadarHour(DEFAULT_RADAR_HOUR);
    setDeadlineHour(DEFAULT_DEADLINE_HOUR);
    setFuelPct(DEFAULT_FUEL_PCT);
    setFloodMapping(true);
    setFloodHour(DEFAULT_FLOOD_HOUR);
    setUpdatedPcConfirmed(false);
    setBurnDeltaVCmS(0);
    setBurnDirection('prograde');
    setBurnHour(DEFAULT_DEADLINE_HOUR);
    setBurnApplied(false);
    timeHoursRef.current = 0;
    controllerRef.current?.setTimeHours(0);
    setTimeHours(0);
  }, []);

  const handleDebrisMove = useCallback(() => {
    const trimmed = pcRaw.trim();
    const parsedPc = trimmed === '' ? NaN : Number(trimmed);
    const pcValid = Number.isFinite(parsedPc) && parsedPc >= 0 && parsedPc <= 1;
    if (!pcValid) {
      setDebrisDecision('move-unsafe');
      setDebrisDecisionMsg(
        'Check the Pc in Alerts first — invalid or empty Pc cannot be used for an avoidance burn. Still at risk (not to scale).'
      );
      return;
    }
    if (timeHours > deadlineHour) {
      setDebrisDecision('move-unsafe');
      setDebrisDecisionMsg(
        `Past upload deadline (hour ${deadlineHour}) — avoidance burn unavailable. Still at risk (not to scale).`
      );
      return;
    }
    if (fuelPct <= 0) {
      setDebrisDecision('move-unsafe');
      setDebrisDecisionMsg(
        'Fuel remaining is 0% — avoidance burn unavailable. Still at risk (not to scale).'
      );
      return;
    }

    const minH = clampHour(timeHours);
    const maxH = Math.max(minH, clampHour(deadlineHour));
    const effectiveBurnHour = Math.max(minH, Math.min(maxH, burnHour));
    const burn = computeAvoidanceBurn({
      missDistanceM,
      sigmaM,
      cdmPc: parsedPc,
      burnHour: effectiveBurnHour,
      deltaVCmS: burnDeltaVCmS,
      direction: burnDirection,
    });

    setBurnApplied(true);
    setBurnPreview(burn.safe);
    setDebrisDecision(burn.safe ? 'move-safe' : 'move-unsafe');
    controllerRef.current?.resetDebrisSim();
    setDebrisSimSec(0);
    setDebrisSimPlaying(true);
    if (debrisSimSpeed <= 0) setDebrisSimSpeed(1);
    const floodNote = floodMapping
      ? ` Flood-mapping pass at hour ${floodHour} may be affected.`
      : '';
    if (burn.safe) {
      setDebrisDecisionMsg(
        `Safe (not to scale): ${burn.deltaVCmS.toFixed(2)} cm/s ${burn.direction} burn at hour ${effectiveBurnHour.toFixed(1)} raises miss to ${Math.round(burn.newMissM)} m (Pc ${burn.newPc.toExponential(2)}). One burn costs about ${ONE_BURN_LIFE_MONTHS} months of mission life.${floodNote} Request a new CDM to check for new debris.`
      );
    } else {
      setDebrisDecisionMsg(
        `Still at risk (not to scale): ${burn.deltaVCmS.toFixed(2)} cm/s ${burn.direction} burn at hour ${effectiveBurnHour.toFixed(1)} only gives ${Math.round(burn.newMissM)} m (Pc ${burn.newPc.toExponential(2)} — Not safe). One burn costs about ${ONE_BURN_LIFE_MONTHS} months of mission life.${floodNote} Request a new CDM to check for new debris.`
      );
    }
  }, [
    burnDeltaVCmS,
    burnDirection,
    burnHour,
    deadlineHour,
    debrisSimSpeed,
    floodHour,
    floodMapping,
    fuelPct,
    missDistanceM,
    pcRaw,
    sigmaM,
    timeHours,
  ]);

  const handleDebrisWait = useCallback(() => {
    const nextHour = clampHour(radarHour);
    setDebrisDecision('wait');
    setUpdatedPcConfirmed(false);
    timeHoursRef.current = nextHour;
    controllerRef.current?.setTimeHours(nextHour);
    setTimeHours(nextHour);
    setIsPlaying(false);
    setDebrisSimPlaying(false);
    setDebrisDecisionMsg(
      `Clock advanced to radar hour ${nextHour}. Enter and confirm the updated official CDM Pc in Alerts before choosing Move or Stay.`
    );
  }, [radarHour]);

  const handleDebrisStay = useCallback(() => {
    const trimmed = pcRaw.trim();
    const parsed = trimmed === '' ? NaN : Number(trimmed);
    const valid = Number.isFinite(parsed) && parsed >= 0 && parsed <= 1;
    if (!valid) {
      setDebrisDecision('stay-miss');
      setDebrisDecisionMsg('Check the Pc in Alerts first — invalid or empty Pc cannot be simulated.');
      return;
    }
    const collided = Math.random() < parsed;
    setDebrisDecision(collided ? 'stay-hit' : 'stay-miss');
    setBurnPreview(false);
    controllerRef.current?.resetDebrisSim();
    setDebrisSimSec(0);
    setDebrisSimPlaying(true);
    if (debrisSimSpeed <= 0) setDebrisSimSpeed(1);
    setDebrisDecisionMsg(
      collided
        ? `Random draw (Pc = ${parsed.toExponential(2)}): collision occurred (illustrative, not to scale).`
        : `Random draw (Pc = ${parsed.toExponential(2)}): no collision — SL-16 DEB passes smoothly beside Meghna-Sat 1 (not to scale). Click "Show worst case" to view the illustrative collision.`
    );
  }, [debrisSimSpeed, pcRaw]);

  const handleShowWorstCase = useCallback(() => {
    setDebrisDecision('stay-hit');
    setBurnPreview(false);
    controllerRef.current?.resetDebrisSim();
    setDebrisSimSec(0);
    setDebrisSimPlaying(true);
    if (debrisSimSpeed <= 0) setDebrisSimSpeed(1);
    setDebrisDecisionMsg(
      'Showing worst-case illustration (not to scale): SL-16 DEB intersects Meghna-Sat 1 at t = 5.2 s.'
    );
  }, [debrisSimSpeed]);

  const handleRegisterSpeedUpdater = useCallback((updater: SpeedOverlayUpdater | undefined) => {
    speedUpdaterRef.current = updater;
  }, []);

  const verdictColor =
    decision.key === 'stay'
      ? 'text-[var(--sat)]'
      : decision.key === 'escalate' || decision.key === 'move'
        ? 'text-[var(--deb)]'
        : 'text-[var(--sun)]';

  const trimmedPcRaw = pcRaw.trim();
  const parsedPc = trimmedPcRaw === '' ? NaN : Number(trimmedPcRaw);
  const pcValid = Number.isFinite(parsedPc) && parsedPc >= 0 && parsedPc <= 1;
  const pcFormatted = pcValid ? parsedPc.toExponential(1) : 'Check Pc';
  const pcHigh = pcValid && parsedPc >= ACTION_PC_THRESHOLD;
  const hoursRemaining = Math.max(0, CONJUNCTION_HOUR - timeHours);

  const assumptionsCard = (
    <div
      data-ui-panel
      className="w-full rounded-xl border border-[var(--line)]/50 bg-[var(--panel-solid)] p-4 sm:p-5"
    >
      <div className="flex items-center justify-between gap-3">
        <h2 className="text-[1.05rem] font-semibold leading-[1.25] text-[var(--ink)]">
          Assumptions
        </h2>
        <button
          type="button"
          onClick={() => setAssumptionsCollapsed((c) => !c)}
          aria-expanded={!assumptionsCollapsed}
          className="inline-flex shrink-0 items-center gap-1 rounded-full border border-[var(--line)]/45 bg-[var(--well)] px-2.5 py-1 text-[10.5px] font-medium text-[var(--dim)] transition-colors hover:border-[var(--sun)] hover:text-[var(--ink)] cursor-pointer whitespace-nowrap"
        >
          {assumptionsCollapsed ? <ChevronDown className="h-3 w-3" /> : <ChevronUp className="h-3 w-3" />}
          {assumptionsCollapsed ? 'Show' : 'Hide'}
        </button>
      </div>
      <AnimatedPanel open={!assumptionsCollapsed} durationMs={220}>
        <p className="mt-2.5 text-[11px] leading-[1.65] text-[var(--dim)]">
          The action threshold is 10⁻⁴, and agencies differ. At least 2 hours must remain between the radar update and the upload deadline. Orbit height and burn size are exaggerated on screen. The tool advises and a person decides.
        </p>
      </AnimatedPanel>
    </div>
  );

  const hideScene =
    route.page === 'homepage' || route.page === 'dashboard' || route.page === 'alerts';

  return (
    <div
      className={`relative w-full overflow-x-clip ${
        route.page === 'dashboard'
          ? 'h-[100svh] overflow-hidden bg-[#03030d]'
          : route.page === 'homepage'
            ? 'min-h-screen bg-[#03030d]'
            : 'min-h-screen bg-[#03030d]'
      }`}
    >
      {/* Loading screen with falling-from-space re-entry illusion */}
      <LoadingScreen
        visible={showLoader}
        progress={loadProgress}
        ready={texturesReady}
        onEnter={() => setShowLoader(false)}
      />

      {/* Persistent full-viewport WebGL 3D background with deep blue-purple-magenta nebula */}
      <div
        ref={mountRef}
        data-testid="scene-container"
        aria-hidden={hideScene}
        className={`fixed inset-0 h-full w-full z-0 ${
          hideScene ? 'invisible pointer-events-none' : ''
        }`}
        style={{
          background:
            'radial-gradient(ellipse at 20% 74%, rgba(0, 82, 255, 0.22) 0%, rgba(3, 3, 13, 0) 48%), radial-gradient(ellipse at 52% 48%, rgba(75, 0, 130, 0.16) 0%, rgba(3, 3, 13, 0) 52%), radial-gradient(ellipse at 82% 24%, rgba(255, 0, 85, 0.16) 0%, rgba(3, 3, 13, 0) 44%), #03030d',
        }}
      />

      {/* Dashboard-only static background photo filling the full viewport */}
      {route.page === 'dashboard' && (
        <div
          data-testid="dashboard-bg"
          aria-hidden="true"
          className="og-bg-fade fixed inset-0 z-0 bg-cover bg-center bg-no-repeat"
          style={{ backgroundImage: `url(${DASHBOARD_BG_URL})` }}
        />
      )}

      {/* Sleek single-row 6-item floating horizontal pill navigation bar & presentation timer */}
      <div
        data-ui-hidden={uiHidden && !hideScene ? 'true' : undefined}
        className={`fixed inset-0 z-40 pointer-events-none transition-[opacity,transform] duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] will-change-[opacity,transform] ${
          uiHidden && !hideScene
            ? 'opacity-0 -translate-y-1.5'
            : 'opacity-100 translate-y-0'
        }`}
      >
        <Sidebar activeNav={route.nav} onNavigate={navigateTo} />
        <TimerPill visible={route.page === 'tracking'} />
      </div>

      {/* Tiny always-reachable Hide / Show UI toggle button on 3D views */}
      {!hideScene && (
        <button
          type="button"
          data-testid="toggle-ui-visibility"
          aria-pressed={uiHidden}
          aria-label={uiHidden ? 'Show labels and UI buttons' : 'Hide labels and UI buttons'}
          title={uiHidden ? 'Show UI' : 'Hide UI'}
          onClick={() => setUiHidden((h) => !h)}
          className={`fixed right-3.5 sm:right-5 z-[45] inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1.5 text-[11px] font-medium whitespace-nowrap shrink-0 cursor-pointer transition-[opacity,transform,background-color,border-color,color] duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] ${
            route.page === 'tracking'
              ? 'top-[62px] lg:top-[122px]'
              : route.page === 'analytics'
                ? 'top-[132px]'
                : 'top-[62px] lg:top-[76px]'
          } ${
            uiHidden
              ? 'border-white/20 bg-[#070516]/45 text-white/75 backdrop-blur-md opacity-70 hover:opacity-100 hover:bg-[#070516]/80 hover:border-[#a855f7]/60 hover:text-white'
              : 'floating-control-pill text-[var(--ink)] hover:border-[var(--sun)]'
          }`}
        >
          {uiHidden ? (
            <>
              <Eye className="h-3.5 w-3.5" aria-hidden="true" />
              <span>UI</span>
            </>
          ) : (
            <>
              <EyeOff className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Hide UI</span>
            </>
          )}
        </button>
      )}

      {/* Full-width main content area cleanly below the floating top navigation bar */}
      <main
        data-ui-hidden={uiHidden && !hideScene ? 'true' : undefined}
        className={`relative z-10 w-full max-w-none px-4 sm:px-6 lg:px-7 pointer-events-none transition-[opacity,transform] duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] will-change-[opacity,transform] ${
          route.page === 'dashboard' ? 'pt-[64px] lg:pt-[74px] h-full' : 'pt-[64px] lg:pt-[74px]'
        } ${
          uiHidden && !hideScene ? 'opacity-0 translate-y-1.5 scale-[0.992]' : 'opacity-100 translate-y-0 scale-100'
        }`}
      >
        <div
          key={route.page}
          className={route.page === 'dashboard' ? 'h-full og-page-enter' : 'og-page-enter'}
        >
        {/* PAGE 1: Homepage */}
        {route.page === 'homepage' && (
          <>
            <section className="pt-2 pb-6">
              <div
                data-ui-panel
                data-testid="mission-team-card"
                className="pointer-events-auto flex min-h-[calc(100svh-104px)] w-full flex-col items-center justify-center rounded-3xl border border-[#7a00b8]/70 bg-[#0b0820] px-8 py-14 text-center shadow-[0_0_34px_rgba(122,0,184,0.28),0_0_16px_rgba(255,0,85,0.16)] sm:px-14"
              >
                <p className="text-base sm:text-lg font-semibold tracking-wide bg-gradient-to-r from-[#5ca8ff] via-[#d275ff] to-[#ff4d88] bg-clip-text text-transparent mb-4">
                  Mission team
                </p>
                <h1 className="text-[clamp(2.8rem,7vw,5.4rem)] font-bold leading-[1.04] tracking-[-0.03em] text-[var(--ink)]">
                  {TEAM_INFO.teamName}
                </h1>
                <p className="mt-6 max-w-2xl text-lg sm:text-2xl font-medium leading-[1.5] text-[var(--dim)]">
                  Meghna-Sat 1 Conjunction Decision Simulator
                </p>
              </div>
            </section>

            <div className="-mx-4 sm:-mx-6 lg:-mx-7">
              <HomepageStorySections reducedMotion={reducedMotion} />
            </div>
          </>
        )}

        {/* PAGE 2: Dashboard */}
        {route.page === 'dashboard' && (
          <div
            data-testid="dashboard-screen"
            className="flex h-full w-full items-center justify-center overflow-auto pb-6 pt-2 lg:py-8"
          >
            <div className="pointer-events-auto flex w-full max-w-[1040px] flex-col gap-3 sm:gap-5">
              <div className="grid w-full grid-cols-2 sm:grid-cols-3 gap-3 sm:gap-5 lg:gap-6">
                <div
                  data-ui-panel
                  data-testid="kpi-pc"
                  className="og-panel-enter og-stagger-1 flex min-h-[clamp(6.2rem,16svh,10.5rem)] flex-col items-center justify-center rounded-2xl border border-[var(--line)]/50 bg-[var(--panel-solid)] px-4 py-4 text-center sm:px-6 sm:py-6 lg:px-8 lg:py-8"
                >
                  <p className="text-[clamp(0.75rem,1.25vw,1rem)] text-[var(--dim)]">Current Pc</p>
                  <p
                    className={`mt-1.5 font-mono-num text-[clamp(1.2rem,2.3vw,2.05rem)] font-bold leading-tight ${
                      !pcValid ? 'text-[var(--sun)]' : pcHigh ? 'text-[var(--deb)]' : 'text-[var(--sat)]'
                    }`}
                  >
                    {pcFormatted}
                  </p>
                </div>

                <div
                  data-ui-panel
                  data-testid="kpi-miss"
                  className="og-panel-enter og-stagger-2 flex min-h-[clamp(6.2rem,16svh,10.5rem)] flex-col items-center justify-center rounded-2xl border border-[var(--line)]/50 bg-[var(--panel-solid)] px-4 py-4 text-center sm:px-6 sm:py-6 lg:px-8 lg:py-8"
                >
                  <p className="text-[clamp(0.75rem,1.25vw,1rem)] text-[var(--dim)]">Miss distance</p>
                  <p className="mt-1.5 font-mono-num text-[clamp(1.2rem,2.3vw,2.05rem)] font-bold leading-tight text-[var(--ink)]">
                    {missDistanceM} m
                  </p>
                </div>

                <div
                  data-ui-panel
                  data-testid="kpi-sigma"
                  className="og-panel-enter og-stagger-3 flex min-h-[clamp(6.2rem,16svh,10.5rem)] flex-col items-center justify-center rounded-2xl border border-[var(--line)]/50 bg-[var(--panel-solid)] px-4 py-4 text-center sm:px-6 sm:py-6 lg:px-8 lg:py-8"
                >
                  <p className="text-[clamp(0.75rem,1.25vw,1rem)] text-[var(--dim)]">Uncertainty (1σ)</p>
                  <p className="mt-1.5 font-mono-num text-[clamp(1.2rem,2.3vw,2.05rem)] font-bold leading-tight text-[var(--ink)]">
                    ±{sigmaM} m
                  </p>
                </div>

                <div
                  data-ui-panel
                  data-testid="kpi-hours"
                  className="og-panel-enter og-stagger-4 flex min-h-[clamp(6.2rem,16svh,10.5rem)] flex-col items-center justify-center rounded-2xl border border-[var(--line)]/50 bg-[var(--panel-solid)] px-4 py-4 text-center sm:px-6 sm:py-6 lg:px-8 lg:py-8"
                >
                  <p className="text-[clamp(0.75rem,1.25vw,1rem)] text-[var(--dim)]">Closest approach</p>
                  <p className="mt-1.5 font-mono-num text-[clamp(1.2rem,2.3vw,2.05rem)] font-bold leading-tight text-[var(--sun)]">
                    {hoursRemaining.toFixed(1)} hours
                  </p>
                </div>

                <div
                  data-ui-panel
                  data-testid="kpi-deadline"
                  className="og-panel-enter og-stagger-5 flex min-h-[clamp(6.2rem,16svh,10.5rem)] flex-col items-center justify-center rounded-2xl border border-[var(--line)]/50 bg-[var(--panel-solid)] px-4 py-4 text-center sm:px-6 sm:py-6 lg:px-8 lg:py-8"
                >
                  <p className="text-[clamp(0.75rem,1.25vw,1rem)] text-[var(--dim)]">Upload deadline</p>
                  <p className="mt-1.5 font-mono-num text-[clamp(1.2rem,2.3vw,2.05rem)] font-bold leading-tight text-[var(--ink)]">
                    Hour {deadlineHour}
                  </p>
                </div>

                <div
                  data-ui-panel
                  data-testid="kpi-verdict"
                  className="og-panel-enter og-stagger-6 flex min-h-[clamp(6.2rem,16svh,10.5rem)] flex-col items-center justify-center rounded-2xl border border-[var(--line)]/50 bg-[var(--panel-solid)] px-4 py-4 text-center sm:px-6 sm:py-6 lg:px-8 lg:py-8"
                >
                  <p className="text-[clamp(0.75rem,1.25vw,1rem)] text-[var(--dim)]">Verdict</p>
                  <p
                    data-testid="dashboard-verdict"
                    className={`mt-1.5 text-[clamp(1.05rem,2.05vw,1.85rem)] font-bold leading-tight ${verdictColor}`}
                  >
                    {decision.verdict}
                  </p>
                </div>
              </div>

              <div
                data-ui-panel
                data-testid="dashboard-reason-banner"
                className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[var(--line)]/50 bg-[var(--panel-solid)] px-5 py-3.5"
              >
                <p data-testid="dashboard-reason" className="text-xs sm:text-sm text-[var(--ink)]">
                  <span className="font-semibold text-[var(--dim)]">Reason: </span>
                  {decision.reason}
                </p>
                <button
                  type="button"
                  onClick={() => navigateTo('alerts')}
                  className="shrink-0 rounded-full border border-[#7a00b8]/60 bg-[#0e0926] px-3.5 py-1.5 text-xs font-semibold text-[#d688ff] transition-colors hover:border-[#ff0055] hover:text-white cursor-pointer"
                >
                  Open Alerts →
                </button>
              </div>
            </div>
          </div>
        )}

        {/* PAGE: Alerts & Decision Console */}
        {route.page === 'alerts' && (
          <DecisionSection
            missDistanceM={missDistanceM}
            sigmaM={sigmaM}
            pcRaw={pcRaw}
            radarHour={radarHour}
            deadlineHour={deadlineHour}
            currentHour={timeHours}
            fuelPct={fuelPct}
            floodMapping={floodMapping}
            floodHour={floodHour}
            updatedPcConfirmed={updatedPcConfirmed}
            decision={decision}
            onMissChange={setMissDistanceM}
            onSigmaChange={setSigmaM}
            onPcRawChange={(next) => {
              setPcRaw(next);
              setUpdatedPcConfirmed(false);
            }}
            onRadarHourChange={(h) => setRadarHour(clampHour(h))}
            onDeadlineHourChange={(h) => setDeadlineHour(clampHour(h))}
            onCurrentHourChange={handleTimeChange}
            onFuelPctChange={setFuelPct}
            onFloodMappingChange={setFloodMapping}
            onFloodHourChange={(h) => setFloodHour(clampHour(h))}
            onConfirmUpdatedPc={() => setUpdatedPcConfirmed(true)}
            onResetDefaults={handleResetCdmDefaults}
            onOpenDebrisSim={() => navigateTo('debris-sim')}
            onOpenTracking={() => navigateTo('tracking')}
            burnDeltaVCmS={burnDeltaVCmS}
            burnDirection={burnDirection}
            burnHour={burnHour}
            burnApplied={burnApplied}
            onBurnDeltaVChange={(dv) => {
              setBurnDeltaVCmS(dv);
              setBurnApplied(false);
            }}
            onBurnDirectionChange={(dir) => {
              setBurnDirection(dir);
              setBurnApplied(false);
            }}
            onBurnHourChange={(h) => {
              setBurnHour(clampHour(h));
              setBurnApplied(false);
            }}
            onApplyBurnToSim={() => {
              handleDebrisMove();
              navigateTo('debris-sim');
            }}
          />
        )}

        {/* PAGE 3: Satellites (Onboard Chase POV with ego-motion cues) */}
        {route.page === 'satellites' && (
          <SatellitesPage
            missDistanceM={missDistanceM}
            sigmaM={sigmaM}
            timeHours={timeHours}
            burnPreview={burnPreview}
            isPlaying={isPlaying}
            onTogglePlay={handleTogglePlay}
            satelliteSpeed={satelliteSpeed}
            onSpeedChange={handleSpeedChange}
            onToggleBurn={() => setBurnPreview((b) => !b)}
            onZoomIn={handleZoomIn}
            onZoomOut={handleZoomOut}
            onResetView={handleResetView}
          />
        )}

        {/* PAGE 4: Live Tracking */}
        {route.page === 'tracking' && (
          <section
            data-section-index="0"
            className="min-h-[calc(100svh-76px)] flex flex-col justify-between pt-2 pb-16 lg:pb-5"
          >
            <div className="pointer-events-auto flex flex-wrap items-center gap-2.5">
              <div
                data-ui-panel
                data-testid="simulation-notice"
                className="og-pill-enter og-stagger-1 inline-flex items-center gap-2 rounded-xl border border-[var(--sun)]/50 bg-[var(--panel-solid)] px-3 py-1.5 text-xs font-semibold text-[var(--sun)]"
              >
                <Info className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                Simulation
              </div>

              <div
                data-ui-panel
                data-testid="tracking-time-remaining"
                className="og-pill-enter og-stagger-2 inline-flex items-center gap-2 rounded-xl border border-[var(--line)]/50 bg-[var(--panel-solid)] px-3 py-1.5 text-xs text-[var(--ink)] font-mono-num"
              >
                <span className="text-[var(--dim)] font-sans">Time remaining:</span>
                <strong>{hoursRemaining.toFixed(1)} h</strong>
              </div>
            </div>

            <div className="pointer-events-auto mt-auto pt-4 flex flex-col gap-3">
              <ViewportControls
                mode={effectiveMode}
                onModeChange={handleModeChange}
                burnPreview={burnPreview}
                onToggleBurn={() => setBurnPreview((b) => !b)}
                isPlaying={isPlaying}
                onTogglePlay={handleTogglePlay}
                satelliteSpeed={satelliteSpeed}
                onSpeedChange={handleSpeedChange}
                timeHours={timeHours}
                onTimeChange={handleTimeChange}
                radarHour={radarHour}
                deadlineHour={deadlineHour}
                onZoomIn={handleZoomIn}
                onZoomOut={handleZoomOut}
                onResetView={handleResetView}
                collapsed={dockCollapsed}
                onToggleCollapse={() => setDockCollapsed((c) => !c)}
              />
              <OrbitJoystick
                cameraMode={effectiveMode}
                onRequestSatelliteView={handleRequestSatelliteView}
                onEarthRotate={handleEarthRotate}
                onSatelliteRotate={handleSatelliteRotate}
                onSatelliteMove={handleSatelliteMove}
              />
            </div>
          </section>
        )}

        {/* PAGE 3: Debris Simulation */}
        {route.page === 'debris-sim' && (
          <DebrisSimPage
            simSec={debrisSimSec}
            simSpeed={debrisSimSpeed}
            isPlaying={debrisSimPlaying}
            visionaryMode={visionaryMode}
            speedCheckMode={speedCheckMode}
            decisionMode={debrisDecision}
            decisionMessage={debrisDecisionMsg}
            radarHour={radarHour}
            fuelPct={fuelPct}
            floodMapping={floodMapping}
            floodHour={floodHour}
            pcRaw={pcRaw}
            onDecisionMove={handleDebrisMove}
            onDecisionWait={handleDebrisWait}
            onDecisionStay={handleDebrisStay}
            onShowWorstCase={handleShowWorstCase}
            onOpenAlerts={() => navigateTo('alerts')}
            onToggleVisionary={() => setVisionaryMode((v) => !v)}
            onToggleSpeedCheck={() => setSpeedCheckMode((s) => !s)}
            onRegisterSpeedUpdater={handleRegisterSpeedUpdater}
            onTogglePlay={handleDebrisTogglePlay}
            onSpeedChange={(spd) => {
              setDebrisSimSpeed(spd);
              if (spd > 0) setDebrisSimPlaying(true);
            }}
            onScrub={handleScrubDebrisSim}
            onScrubStart={() => setDebrisScrubbing(true)}
            onScrubEnd={() => setDebrisScrubbing(false)}
            onReplay={handleReplayDebrisSim}
            onZoomIn={handleZoomIn}
            onZoomOut={handleZoomOut}
            onResetView={handleResetView}
          />
        )}

        {/* PAGE 6: Data & Analytics */}
        {route.page === 'analytics' && (
          <EncounterSection
            missDistanceM={missDistanceM}
            sigmaM={sigmaM}
            pcRaw={pcRaw}
            onMissChange={setMissDistanceM}
            onSigmaChange={setSigmaM}
            radarHour={radarHour}
            deadlineHour={deadlineHour}
            currentHour={timeHours}
            floodMapping={floodMapping}
            assumptionsSlot={assumptionsCard}
            onZoomIn={handleZoomIn}
            onZoomOut={handleZoomOut}
            onResetView={handleResetView}
          />
        )}
        </div>
      </main>
    </div>
  );
}
