import { CircuitData } from '../data/circuits';
import { GridEntry } from '../data/teams';
import { COMPOUND_PARAMS, CarPhysicsState, PHYSICS_CONSTANTS, TrackSample } from '../engine/physics';
import { CAMERA_MODE_LABELS, CameraMode } from '../engine/scene';

export interface HudCarItem {
  entry: GridEntry;
  state: CarPhysicsState;
  isPlayer: boolean;
}

export function formatLapTime(sec: number | null): string {
  if (sec === null || !Number.isFinite(sec)) return '--:--.---';
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${m}:${s.toFixed(3).padStart(6, '0')}`;
}

export class RaceHud {
  private el: HTMLElement;
  private minimapCanvas!: HTMLCanvasElement;
  private minimapCtx!: CanvasRenderingContext2D;
  private timingBody!: HTMLElement;
  private speedEl!: HTMLElement;
  private gearEl!: HTMLElement;
  private rpmLeds: HTMLElement[] = [];
  private throttleBar!: HTMLElement;
  private brakeBar!: HTMLElement;
  private ersBar!: HTMLElement;
  private ersPctEl!: HTMLElement;
  private ersModeEl!: HTMLElement;
  private drsBadge!: HTMLElement;
  private lapCounterEl!: HTMLElement;
  private lapTimeEl!: HTMLElement;
  private bestLapEl!: HTMLElement;
  private posEl!: HTMLElement;
  private camBadgeEl!: HTMLElement;
  private startOverlayEl!: HTMLElement;
  private lightEls: HTMLElement[] = [];
  private alertEl!: HTMLElement;
  private tireEls: HTMLElement[] = [];
  private finishOverlayEl!: HTMLElement;
  private pauseOverlayEl!: HTMLElement;
  private gForceDot!: HTMLElement;

  private lastTimingUpdate = 0;

  constructor(
    container: HTMLElement,
    private callbacks: {
      onResume: () => void;
      onRestart: () => void;
      onQuitToMenu: () => void;
      onToggleMute: () => void;
      onSwitchCamera: () => void;
      onSkipFormation: () => void;
    }
  ) {
    this.el = document.createElement('div');
    this.el.className = 'hud-root hidden';
    this.el.innerHTML = `
      <!-- Top Left: Live F1 Timing Tower -->
      <div class="hud-tower">
        <div class="tower-head">
          <span class="f1-dot"></span>
          <span class="tower-title">LIVE TIMING</span>
          <span class="tower-lap" id="hud-lap">LAP 1/3</span>
        </div>
        <div class="tower-body" id="hud-timing-body"></div>
      </div>

      <!-- Top Center: Race Session Timer & Status Alert -->
      <div class="hud-top-center">
        <div class="hud-session-pill">
          <div class="pill-block">
            <span class="pill-lbl">POS</span>
            <span class="pill-val" id="hud-pos">P1/22</span>
          </div>
          <div class="pill-sep"></div>
          <div class="pill-block">
            <span class="pill-lbl">LAP TIME</span>
            <span class="pill-val mono" id="hud-laptime">0:00.000</span>
          </div>
          <div class="pill-sep"></div>
          <div class="pill-block">
            <span class="pill-lbl">BEST</span>
            <span class="pill-val mono best" id="hud-bestlap">--:--.---</span>
          </div>
        </div>
        <div class="hud-alert hidden" id="hud-alert"></div>
      </div>

      <!-- Top Right: Controls Mini Bar -->
      <div class="hud-top-right">
        <button class="hud-icon-btn hidden" id="hud-skip-form-btn" title="Skip formation lap (Enter)">SKIP FORM</button>
        <div class="hud-cam-pill" id="hud-cam-btn" title="Switch camera (C)">
          <span id="hud-cam-label">${CAMERA_MODE_LABELS.tcam}</span>
        </div>
        <button class="hud-icon-btn" id="hud-mute-btn" title="Toggle audio (M)">VOL</button>
        <button class="hud-icon-btn" id="hud-pause-btn" title="Pause (Esc)">II</button>
      </div>

      <!-- Bottom Left: Track Minimap + Tire Temps -->
      <div class="hud-bottom-left">
        <canvas id="hud-minimap" width="190" height="150"></canvas>
        <div class="hud-tires">
          <div class="tire-box" id="tire-0"><span>FL</span><strong>86°</strong></div>
          <div class="tire-box" id="tire-1"><span>FR</span><strong>86°</strong></div>
          <div class="tire-box" id="tire-2"><span>RL</span><strong>88°</strong></div>
          <div class="tire-box" id="tire-3"><span>RR</span><strong>88°</strong></div>
        </div>
      </div>

      <!-- Bottom Right: F1 Broadcast Telemetry Cluster -->
      <div class="hud-telemetry">
        <div class="rpm-strip" id="hud-rpm-strip"></div>
        <div class="tele-main">
          <div class="tele-pedals">
            <div class="pedal-track"><div class="pedal-fill brake" id="hud-brake"></div></div>
            <div class="pedal-track"><div class="pedal-fill throttle" id="hud-throttle"></div></div>
          </div>
          <div class="tele-gear-wrap">
            <div class="tele-gear" id="hud-gear">1</div>
            <div class="tele-gforce"><div class="g-dot" id="hud-gdot"></div></div>
          </div>
          <div class="tele-speed-wrap">
            <div class="tele-speed" id="hud-speed">0</div>
            <div class="tele-unit">KM/H</div>
          </div>
        </div>
        <div class="tele-systems">
          <div class="sys-drs" id="hud-drs">Z-MODE</div>
          <div class="sys-ers">
            <div class="ers-head">
              <span id="hud-ers-mode">BALANCED</span>
              <span id="hud-ers-pct">100%</span>
            </div>
            <div class="ers-bar-bg"><div class="ers-bar-fill" id="hud-ers-bar"></div></div>
          </div>
        </div>
        <div class="tele-hints">
          <span>W/S Gas/Brake</span>
          <span>A/D Steer</span>
          <span>E X/Z-Aero</span>
          <span>F/Shift Overtake</span>
          <span>R Recover</span>
          <span>C Cam</span>
        </div>
      </div>

      <!-- 5-Red-Light Start Sequence Overlay -->
      <div class="start-lights-overlay hidden" id="hud-start-lights">
        <div class="lights-pod">
          <div class="light-col"><span class="l-bulb"></span><span class="l-bulb"></span></div>
          <div class="light-col"><span class="l-bulb"></span><span class="l-bulb"></span></div>
          <div class="light-col"><span class="l-bulb"></span><span class="l-bulb"></span></div>
          <div class="light-col"><span class="l-bulb"></span><span class="l-bulb"></span></div>
          <div class="light-col"><span class="l-bulb"></span><span class="l-bulb"></span></div>
        </div>
      </div>

      <!-- Pause Modal -->
      <div class="hud-modal hidden" id="hud-pause">
        <div class="modal-card">
          <div class="modal-kicker">SESSION PAUSED</div>
          <h2 class="modal-title">RACE CONTROL</h2>
          <div class="modal-actions">
            <button class="btn-primary" id="btn-resume">RESUME RACE</button>
            <button class="btn-secondary" id="btn-restart">RESTART GRAND PRIX</button>
            <button class="btn-ghost" id="btn-quit">RETURN TO PADDOCK</button>
          </div>
        </div>
      </div>

      <!-- Finish Classification Modal -->
      <div class="hud-modal hidden" id="hud-finish">
        <div class="modal-card wide">
          <div class="modal-kicker">CHEQUERED FLAG</div>
          <h2 class="modal-title" id="finish-headline">RACE CLASSIFICATION</h2>
          <div class="finish-results" id="finish-table"></div>
          <div class="modal-actions row">
            <button class="btn-primary" id="btn-finish-restart">RACE AGAIN</button>
            <button class="btn-secondary" id="btn-finish-menu">BACK TO GARAGE</button>
          </div>
        </div>
      </div>
    `;
    container.appendChild(this.el);

    this.minimapCanvas = this.el.querySelector('#hud-minimap')!;
    this.minimapCtx = this.minimapCanvas.getContext('2d')!;
    this.timingBody = this.el.querySelector('#hud-timing-body')!;
    this.speedEl = this.el.querySelector('#hud-speed')!;
    this.gearEl = this.el.querySelector('#hud-gear')!;
    this.throttleBar = this.el.querySelector('#hud-throttle')!;
    this.brakeBar = this.el.querySelector('#hud-brake')!;
    this.ersBar = this.el.querySelector('#hud-ers-bar')!;
    this.ersPctEl = this.el.querySelector('#hud-ers-pct')!;
    this.ersModeEl = this.el.querySelector('#hud-ers-mode')!;
    this.drsBadge = this.el.querySelector('#hud-drs')!;
    this.lapCounterEl = this.el.querySelector('#hud-lap')!;
    this.lapTimeEl = this.el.querySelector('#hud-laptime')!;
    this.bestLapEl = this.el.querySelector('#hud-bestlap')!;
    this.posEl = this.el.querySelector('#hud-pos')!;
    this.camBadgeEl = this.el.querySelector('#hud-cam-label')!;
    this.startOverlayEl = this.el.querySelector('#hud-start-lights')!;
    this.alertEl = this.el.querySelector('#hud-alert')!;
    this.finishOverlayEl = this.el.querySelector('#hud-finish')!;
    this.pauseOverlayEl = this.el.querySelector('#hud-pause')!;
    this.gForceDot = this.el.querySelector('#hud-gdot')!;

    this.el.querySelectorAll('.light-col').forEach((col) => this.lightEls.push(col as HTMLElement));
    for (let i = 0; i < 4; i++) this.tireEls.push(this.el.querySelector(`#tire-${i}`)!);

    // Build 15 authentic F1 shift LEDs
    const rpmStrip = this.el.querySelector('#hud-rpm-strip')!;
    for (let i = 0; i < 15; i++) {
      const led = document.createElement('span');
      led.className = 'rpm-led ' + (i < 5 ? 'g' : i < 10 ? 'r' : 'b');
      rpmStrip.appendChild(led);
      this.rpmLeds.push(led);
    }

    // Bind buttons
    this.el.querySelector('#hud-pause-btn')!.addEventListener('click', () => this.callbacks.onResume());
    this.el.querySelector('#hud-mute-btn')!.addEventListener('click', () => this.callbacks.onToggleMute());
    this.el.querySelector('#hud-cam-btn')!.addEventListener('click', () => this.callbacks.onSwitchCamera());
    this.el.querySelector('#hud-skip-form-btn')!.addEventListener('click', () => this.callbacks.onSkipFormation());
    this.el.querySelector('#btn-resume')!.addEventListener('click', () => this.callbacks.onResume());
    this.el.querySelector('#btn-restart')!.addEventListener('click', () => this.callbacks.onRestart());
    this.el.querySelector('#btn-quit')!.addEventListener('click', () => this.callbacks.onQuitToMenu());
    this.el.querySelector('#btn-finish-restart')!.addEventListener('click', () => this.callbacks.onRestart());
    this.el.querySelector('#btn-finish-menu')!.addEventListener('click', () => this.callbacks.onQuitToMenu());
  }

  public show(visible: boolean): void {
    this.el.classList.toggle('hidden', !visible);
  }

  public setMutedLabel(muted: boolean): void {
    const b = this.el.querySelector('#hud-mute-btn');
    if (b) b.textContent = muted ? 'OFF' : 'VOL';
  }

  public setCameraLabel(mode: CameraMode): void {
    this.camBadgeEl.textContent = CAMERA_MODE_LABELS[mode];
  }

  public setFormationMode(active: boolean): void {
    const b = this.el.querySelector('#hud-skip-form-btn');
    if (b) b.classList.toggle('hidden', !active);
  }

  public setStartLights(count: number, visible: boolean): void {
    this.startOverlayEl.classList.toggle('hidden', !visible);
    this.lightEls.forEach((col, i) => col.classList.toggle('on', i < count));
  }

  public setPaused(paused: boolean): void {
    this.pauseOverlayEl.classList.toggle('hidden', !paused);
  }

  public showAlert(text: string | null, tone: 'info' | 'warn' | 'good' = 'info'): void {
    if (!text) {
      this.alertEl.classList.add('hidden');
      return;
    }
    this.alertEl.className = `hud-alert ${tone}`;
    this.alertEl.textContent = text;
  }

  public showFinish(
    circuit: CircuitData,
    sorted: HudCarItem[],
    playerPos: number
  ): void {
    this.finishOverlayEl.classList.remove('hidden');
    const headline = this.el.querySelector('#finish-headline')!;
    headline.textContent = `P${playerPos} — ${circuit.gpName.toUpperCase()}`;

    const table = this.el.querySelector('#finish-table')!;
    table.innerHTML = sorted
      .slice(0, 12)
      .map(
        (c, i) => `
        <div class="fin-row ${c.isPlayer ? 'player' : ''}">
          <span class="fin-pos">${i + 1}</span>
          <span class="fin-bar" style="background:${c.entry.team.primaryColor}"></span>
          <span class="fin-name">${c.entry.driver.firstName} <strong>${c.entry.driver.lastName.toUpperCase()}</strong></span>
          <span class="fin-team">${c.entry.team.shortName}${c.state.penaltySeconds > 0 ? ` <b style="color:#ff4d4f">+${c.state.penaltySeconds}s</b>` : ''}</span>
          <span class="fin-best">${formatLapTime(c.state.bestLapTime)}</span>
        </div>`
      )
      .join('');
  }

  public hideFinish(): void {
    this.finishOverlayEl.classList.add('hidden');
  }

  public update(
    cars: HudCarItem[],
    player: CarPhysicsState,
    totalLaps: number,
    samples: TrackSample[],
    bounds: { minX: number; maxX: number; minZ: number; maxZ: number },
    nowMs: number
  ): void {
    // Primary telemetry (every frame)
    this.speedEl.textContent = String(Math.round(player.speedKmh));
    this.gearEl.textContent = player.gear === -1 ? 'R' : player.gear === 0 ? 'N' : String(player.gear);
    this.throttleBar.style.height = `${Math.round(player.throttleOut * 100)}%`;
    this.brakeBar.style.height = `${Math.round(player.brakeOut * 100)}%`;

    // Shift LEDs
    const rpmFrac = Math.max(0, (player.rpm - 8800) / (PHYSICS_CONSTANTS.MAX_RPM - 8800));
    const litCount = Math.round(rpmFrac * 15);
    this.rpmLeds.forEach((led, i) => led.classList.toggle('lit', i < litCount));

    // ERS & DRS
    const ersPct = Math.round(player.ersBattery * 100);
    this.ersBar.style.width = `${ersPct}%`;
    this.ersBar.classList.toggle('deploying', player.ersDeploying);
    this.ersBar.classList.toggle('regen', !player.ersDeploying && player.ersRegen);
    this.ersPctEl.textContent = `${ersPct}%`;
    this.ersModeEl.textContent = player.ersDeploying ? 'DEPLOY' : player.ersMode.toUpperCase();

    this.drsBadge.textContent = player.aeroMode === 'X' ? 'X-MODE' : 'Z-MODE';
    this.drsBadge.classList.toggle('avail', player.drsAvailable && player.aeroMode !== 'X');
    this.drsBadge.classList.toggle('active', player.aeroMode === 'X');

    // G-Force indicator dot
    const gx = Math.max(-1, Math.min(1, player.latG / 5.5)) * 14;
    const gy = Math.max(-1, Math.min(1, -player.longG / 5.5)) * 14;
    this.gForceDot.style.transform = `translate(${gx}px, ${gy}px)`;

    // Top bar lap & timers
    this.lapCounterEl.textContent = `LAP ${Math.min(totalLaps, player.lap)}/${totalLaps}`;
    this.lapTimeEl.textContent = formatLapTime(player.lapTime);
    this.lapTimeEl.classList.toggle('invalid', player.lapInvalid);
    this.bestLapEl.textContent = formatLapTime(player.bestLapTime);

    // Tire temperatures
    for (let i = 0; i < 4; i++) {
      const temp = Math.round(player.tireTemp[i]);
      const wearPct = Math.round((1 - player.tireWear[i]) * 100);
      const cls = temp < 78 ? 'cold' : temp > 112 ? 'hot' : 'opt';
      this.tireEls[i].className = `tire-box ${cls}`;
      this.tireEls[i].innerHTML = `<span>${['FL', 'FR', 'RL', 'RR'][i]} ${wearPct}%</span><strong>${temp}°</strong>`;
    }

    // Timing tower & position (throttled to ~6Hz for smooth DOM efficiency)
    if (nowMs - this.lastTimingUpdate > 160) {
      this.lastTimingUpdate = nowMs;
      const sorted = [...cars].sort((a, b) => b.state.totalProgress - a.state.totalProgress);
      const playerIdx = sorted.findIndex((c) => c.isPlayer);
      this.posEl.textContent = `P${playerIdx + 1}/${cars.length}`;

      const leaderProg = sorted[0]?.state.totalProgress ?? 0;
      const visibleCount = Math.min(10, sorted.length);
      let rows: HudCarItem[] = sorted.slice(0, visibleCount);
      if (playerIdx >= visibleCount) {
        rows = [...sorted.slice(0, visibleCount - 2), sorted[playerIdx - 1], sorted[playerIdx]];
      }

      this.timingBody.innerHTML = rows
        .map((item) => {
          const rank = sorted.indexOf(item) + 1;
          const comp = COMPOUND_PARAMS[item.state.compound];
          const gapMeters = Math.max(0, (leaderProg - item.state.totalProgress) * 5200);
          const gapSec = gapMeters / 68;
          const gapText = item.state.penaltySeconds > 0 ? `+${item.state.penaltySeconds}sP` : rank === 1 ? 'LEADER' : `+${gapSec.toFixed(1)}s`;
          return `
            <div class="t-row ${item.isPlayer ? 'player' : ''}">
              <span class="t-pos">${rank}</span>
              <span class="t-col" style="background:${item.entry.team.primaryColor}"></span>
              <span class="t-code">${item.entry.driver.code}</span>
              <span class="t-gap">${gapText}</span>
              <span class="t-tyre" style="color:${comp.color};border-color:${comp.color}">${comp.short}</span>
            </div>
          `;
        })
        .join('');
    }

    // Draw live Track Minimap
    this.drawMinimap(cars, samples, bounds);
  }

  private drawMinimap(
    cars: HudCarItem[],
    samples: TrackSample[],
    bounds: { minX: number; maxX: number; minZ: number; maxZ: number }
  ): void {
    const ctx = this.minimapCtx;
    const w = this.minimapCanvas.width;
    const h = this.minimapCanvas.height;
    ctx.clearRect(0, 0, w, h);

    const pad = 16;
    const spanX = Math.max(1, bounds.maxX - bounds.minX);
    const spanZ = Math.max(1, bounds.maxZ - bounds.minZ);
    const scale = Math.min((w - pad * 2) / spanX, (h - pad * 2) / spanZ);
    const offX = (w - spanX * scale) * 0.5 - bounds.minX * scale;
    const offZ = (h - spanZ * scale) * 0.5 - bounds.minZ * scale;

    const toX = (x: number) => x * scale + offX;
    const toY = (z: number) => z * scale + offZ;

    // Base track silhouette
    ctx.strokeStyle = 'rgba(255,255,255,0.28)';
    ctx.lineWidth = 4.5;
    ctx.beginPath();
    for (let i = 0; i < samples.length; i += 3) {
      const s = samples[i];
      if (i === 0) ctx.moveTo(toX(s.x), toY(s.z));
      else ctx.lineTo(toX(s.x), toY(s.z));
    }
    ctx.closePath();
    ctx.stroke();

    // Highlight DRS zones in emerald green
    ctx.strokeStyle = '#00e676';
    ctx.lineWidth = 4.5;
    ctx.beginPath();
    let inSeg = false;
    for (let i = 0; i < samples.length; i += 2) {
      const s = samples[i];
      if (s.inDrsZone) {
        if (!inSeg) {
          ctx.moveTo(toX(s.x), toY(s.z));
          inSeg = true;
        } else {
          ctx.lineTo(toX(s.x), toY(s.z));
        }
      } else {
        inSeg = false;
      }
    }
    ctx.stroke();

    // S/F line marker
    const s0 = samples[0];
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(toX(s0.x) - 3, toY(s0.z) - 3, 6, 6);

    // AI car dots
    for (const c of cars) {
      if (c.isPlayer) continue;
      ctx.fillStyle = c.entry.team.primaryColor;
      ctx.beginPath();
      ctx.arc(toX(c.state.x), toY(c.state.z), 3.2, 0, Math.PI * 2);
      ctx.fill();
    }

    // Player dot (pulsing white ring + team color core)
    const p = cars.find((c) => c.isPlayer);
    if (p) {
      const px = toX(p.state.x);
      const py = toY(p.state.z);
      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.arc(px, py, 6, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = p.entry.team.primaryColor;
      ctx.beginPath();
      ctx.arc(px, py, 3.8, 0, Math.PI * 2);
      ctx.fill();
    }
  }
}
