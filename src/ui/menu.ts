import { CIRCUITS, CircuitData } from '../data/circuits';
import { TEAMS, TeamData, DriverData } from '../data/teams';
import { AssistsConfig, COMPOUND_PARAMS, TireCompound } from '../engine/physics';

export interface RaceConfig {
  teamId: string;
  driverId: string;
  circuitId: string;
  compound: TireCompound;
  laps: number;
  difficulty: number;
  gridPos: number; // 1, 10, 20
  assists: AssistsConfig;
}

function buildTrackSvgPath(circuit: CircuitData, w = 120, h = 72): string {
  const pts = circuit.points;
  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
  for (const p of pts) {
    minX = Math.min(minX, p.x);
    maxX = Math.max(maxX, p.x);
    minZ = Math.min(minZ, p.z);
    maxZ = Math.max(maxZ, p.z);
  }
  const pad = 10;
  const spanX = Math.max(1, maxX - minX);
  const spanZ = Math.max(1, maxZ - minZ);
  const sc = Math.min((w - pad * 2) / spanX, (h - pad * 2) / spanZ);
  const ox = (w - spanX * sc) * 0.5 - minX * sc;
  const oy = (h - spanZ * sc) * 0.5 - minZ * sc;

  return (
    pts
      .map((p, i) => `${i === 0 ? 'M' : 'L'}${(p.x * sc + ox).toFixed(1)},${(p.z * sc + oy).toFixed(1)}`)
      .join(' ') + ' Z'
  );
}

export class PaddockMenu {
  private el: HTMLElement;
  private activeTab: 'garage' | 'circuits' | 'setup' = 'garage';
  public config: RaceConfig = {
    teamId: 'ferrari',
    driverId: 'leclerc',
    circuitId: 'monza',
    compound: 'soft',
    laps: 3,
    difficulty: 0.88,
    gridPos: 10,
    assists: {
      abs: true,
      tractionControl: true,
      autoGearbox: true,
      racingLine: true,
    },
  };

  constructor(
    container: HTMLElement,
    private callbacks: {
      onCarChange: (team: TeamData, driver: DriverData, compound: TireCompound) => void;
      onStartRace: (config: RaceConfig) => void;
    }
  ) {
    this.el = document.createElement('div');
    this.el.className = 'menu-root';
    container.appendChild(this.el);
    this.render();
  }

  public show(visible: boolean): void {
    this.el.classList.toggle('hidden', !visible);
  }

  public getSelectedTeam(): TeamData {
    return TEAMS.find((t) => t.id === this.config.teamId) ?? TEAMS[0];
  }

  public getSelectedDriver(): DriverData {
    const team = this.getSelectedTeam();
    return team.drivers.find((d) => d.id === this.config.driverId) ?? team.drivers[0];
  }

  public getSelectedCircuit(): CircuitData {
    return CIRCUITS.find((c) => c.id === this.config.circuitId) ?? CIRCUITS[15];
  }

  private render(): void {
    const team = this.getSelectedTeam();
    const driver = this.getSelectedDriver();
    const circuit = this.getSelectedCircuit();

    this.el.innerHTML = `
      <header class="menu-header">
        <div class="brand">
          <div class="brand-mark"></div>
          <div>
            <div class="brand-title">APEX<span>GP</span></div>
            <div class="brand-sub">FORMULA 1 WORLD SIMULATOR · 2026 ACTIVE-AERO GRID</div>
          </div>
        </div>

        <nav class="menu-tabs">
          <button class="tab-btn ${this.activeTab === 'garage' ? 'active' : ''}" data-tab="garage">DRIVER &amp; CAR</button>
          <button class="tab-btn ${this.activeTab === 'circuits' ? 'active' : ''}" data-tab="circuits">24 CIRCUITS</button>
          <button class="tab-btn ${this.activeTab === 'setup' ? 'active' : ''}" data-tab="setup">RACE SETUP</button>
        </nav>

        <button class="start-cta" id="btn-start-gp">
          <span>START RACE</span>
          <small>R${circuit.round} · ${circuit.location.toUpperCase()}</small>
        </button>
      </header>

      <div class="menu-body">
        ${this.activeTab === 'garage' ? this.renderGarage(team, driver) : ''}
        ${this.activeTab === 'circuits' ? this.renderCircuits(circuit) : ''}
        ${this.activeTab === 'setup' ? this.renderSetup(circuit) : ''}
      </div>

      <footer class="menu-footer">
        <div class="foot-chip" style="border-left-color:${team.primaryColor}">
          <strong>#${driver.number} ${driver.firstName} ${driver.lastName.toUpperCase()}</strong>
          <span>${team.shortName} ${team.chassis}</span>
        </div>
        <div class="foot-chip">
          <strong>${circuit.name}</strong>
          <span>${circuit.lengthKm.toFixed(3)} km · ${circuit.turns} Turns · ${circuit.timeOfDay.toUpperCase()}</span>
        </div>
        <div class="foot-chip">
          <strong style="color:${COMPOUND_PARAMS[this.config.compound].color}">${COMPOUND_PARAMS[this.config.compound].label}</strong>
          <span>${this.config.laps} Laps · P${this.config.gridPos} Start</span>
        </div>
      </footer>
    `;

    // Tab switches
    this.el.querySelectorAll('.tab-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.activeTab = (btn as HTMLElement).dataset.tab as typeof this.activeTab;
        this.render();
      });
    });

    // Start race button
    this.el.querySelector('#btn-start-gp')!.addEventListener('click', () => {
      this.callbacks.onStartRace({ ...this.config, assists: { ...this.config.assists } });
    });

    // Bind tab-specific listeners
    if (this.activeTab === 'garage') {
      this.el.querySelectorAll('.team-card').forEach((card) => {
        card.addEventListener('click', () => {
          const tId = (card as HTMLElement).dataset.team!;
          const nextTeam = TEAMS.find((t) => t.id === tId)!;
          this.config.teamId = tId;
          this.config.driverId = nextTeam.drivers[0].id;
          this.callbacks.onCarChange(nextTeam, nextTeam.drivers[0], this.config.compound);
          this.render();
        });
      });

      this.el.querySelectorAll('.driver-pill').forEach((pill) => {
        pill.addEventListener('click', () => {
          const dId = (pill as HTMLElement).dataset.driver!;
          const t = this.getSelectedTeam();
          const d = t.drivers.find((x) => x.id === dId)!;
          this.config.driverId = dId;
          this.callbacks.onCarChange(t, d, this.config.compound);
          this.render();
        });
      });
    } else if (this.activeTab === 'circuits') {
      this.el.querySelectorAll('.circuit-card').forEach((card) => {
        card.addEventListener('click', () => {
          this.config.circuitId = (card as HTMLElement).dataset.circuit!;
          this.render();
        });
      });
    } else if (this.activeTab === 'setup') {
      this.el.querySelectorAll('[data-compound]').forEach((btn) => {
        btn.addEventListener('click', () => {
          this.config.compound = (btn as HTMLElement).dataset.compound as TireCompound;
          this.callbacks.onCarChange(this.getSelectedTeam(), this.getSelectedDriver(), this.config.compound);
          this.render();
        });
      });
      this.el.querySelectorAll('[data-laps]').forEach((btn) => {
        btn.addEventListener('click', () => {
          this.config.laps = Number((btn as HTMLElement).dataset.laps);
          this.render();
        });
      });
      this.el.querySelectorAll('[data-diff]').forEach((btn) => {
        btn.addEventListener('click', () => {
          this.config.difficulty = Number((btn as HTMLElement).dataset.diff);
          this.render();
        });
      });
      this.el.querySelectorAll('[data-grid]').forEach((btn) => {
        btn.addEventListener('click', () => {
          this.config.gridPos = Number((btn as HTMLElement).dataset.grid);
          this.render();
        });
      });
      this.el.querySelectorAll('[data-assist]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const key = (btn as HTMLElement).dataset.assist as keyof AssistsConfig;
          this.config.assists[key] = !this.config.assists[key];
          this.render();
        });
      });
    }
  }

  private renderGarage(team: TeamData, driver: DriverData): string {
    return `
      <aside class="garage-left">
        <div class="panel-label">CONSTRUCTORS (11 TEAMS · 2026)</div>
        <div class="team-list">
          ${TEAMS.map(
            (t) => `
            <button class="team-card ${t.id === team.id ? 'selected' : ''}" data-team="${t.id}" style="--tcol:${t.primaryColor}">
              <span class="team-stripe" style="background:${t.primaryColor}"></span>
              <div class="team-meta">
                <strong>${t.shortName}</strong>
                <span>${t.chassis} · ${t.powerUnit.split(' ')[0]}</span>
              </div>
            </button>
          `
          ).join('')}
        </div>
      </aside>

      <div class="garage-center-spacer">
        <div class="car-badge">
          <div class="car-num" style="color:${team.primaryColor}">#${driver.number}</div>
          <div class="car-driver-name">${driver.firstName} <span>${driver.lastName.toUpperCase()}</span></div>
          <div class="car-chassis">${team.name} · <strong>${team.chassis}</strong></div>
        </div>
      </div>

      <aside class="garage-right">
        <div class="panel-label">SELECT DRIVER</div>
        <div class="driver-row">
          ${team.drivers
            .map(
              (d) => `
            <button class="driver-pill ${d.id === driver.id ? 'selected' : ''}" data-driver="${d.id}" style="--dcol:${team.primaryColor}">
              <div class="helmet-dot" style="background:linear-gradient(135deg, ${d.helmetPrimary} 55%, ${d.helmetSecondary} 55%)"></div>
              <div class="dp-info">
                <strong>#${d.number} ${d.lastName}</strong>
                <span>${d.nationality} · ${d.tCamColor.toUpperCase()} T-CAM</span>
              </div>
            </button>
          `
            )
            .join('')}
        </div>

        <div class="panel-label mt">CHASSIS TELEMETRY — ${team.chassis}</div>
        <div class="stat-list">
          ${this.statBar('POWER UNIT', team.stats.power, team.primaryColor)}
          ${this.statBar('AERO DOWNFORCE', team.stats.aero, team.primaryColor)}
          ${this.statBar('MECH. GRIP', team.stats.grip, team.primaryColor)}
          ${this.statBar('BRAKING', team.stats.braking, team.primaryColor)}
        </div>

        <div class="panel-label mt">DRIVER RATING — ${driver.code}</div>
        <div class="stat-list">
          ${this.statBar('RACE PACE', Math.round(driver.pace * 100), '#ffffff')}
          ${this.statBar('RACECRAFT', driver.racecraft, '#ffffff')}
          ${this.statBar('CONSISTENCY', driver.consistency, '#ffffff')}
        </div>
      </aside>
    `;
  }

  private statBar(label: string, value: number, color: string): string {
    return `
      <div class="stat-item">
        <div class="stat-head"><span>${label}</span><strong>${value}</strong></div>
        <div class="stat-track"><div class="stat-fill" style="width:${value}%;background:${color}"></div></div>
      </div>
    `;
  }

  private renderCircuits(selected: CircuitData): string {
    return `
      <div class="circuits-panel">
        <div class="circuits-grid">
          ${CIRCUITS.map((c) => {
            const path = buildTrackSvgPath(c, 130, 74);
            const active = c.id === selected.id;
            return `
              <button class="circuit-card ${active ? 'selected' : ''}" data-circuit="${c.id}">
                <div class="cc-top">
                  <span class="cc-round">R${String(c.round).padStart(2, '0')}</span>
                  <span class="cc-tod ${c.timeOfDay}">${c.timeOfDay.toUpperCase()}</span>
                </div>
                <svg class="cc-svg" viewBox="0 0 130 74" width="130" height="74">
                  <path d="${path}" fill="none" stroke="${active ? '#e10600' : 'rgba(255,255,255,0.72)'}" stroke-width="4" stroke-linejoin="round"/>
                </svg>
                <div class="cc-name">${c.gpName.replace(' Grand Prix', ' GP')}</div>
                <div class="cc-loc">${c.location} · ${c.lengthKm.toFixed(2)} km</div>
              </button>
            `;
          }).join('')}
        </div>

        <aside class="circuit-detail">
          <div class="cd-kicker">ROUND ${selected.round} OF 24 · ${selected.country.toUpperCase()}</div>
          <h2 class="cd-title">${selected.gpName}</h2>
          <div class="cd-venue">${selected.name}</div>
          <svg class="cd-hero-svg" viewBox="0 0 180 106" width="100%" height="145">
            <path d="${buildTrackSvgPath(selected, 180, 106)}" fill="none" stroke="#e10600" stroke-width="5.5" stroke-linejoin="round"/>
          </svg>
          <p class="cd-desc">${selected.description}</p>
          <div class="cd-specs">
            <div><span>LENGTH</span><strong>${selected.lengthKm.toFixed(3)} km</strong></div>
            <div><span>TURNS</span><strong>${selected.turns}</strong></div>
            <div><span>DRS ZONES</span><strong>${selected.drsZones.length}</strong></div>
            <div><span>DOWNFORCE</span><strong>${selected.downforceLevel}</strong></div>
            <div><span>LAP RECORD</span><strong>${selected.lapRecord}</strong></div>
            <div><span>HOLDER</span><strong>${selected.lapRecordHolder}</strong></div>
          </div>
        </aside>
      </div>
    `;
  }

  private renderSetup(circuit: CircuitData): string {
    return `
      <div class="setup-panel">
        <div class="setup-card">
          <div class="panel-label">PIRELLI TIRE COMPOUND</div>
          <div class="choice-row">
            ${(['soft', 'medium', 'hard'] as TireCompound[])
              .map((c) => {
                const info = COMPOUND_PARAMS[c];
                return `
                  <button class="choice-btn ${this.config.compound === c ? 'active' : ''}" data-compound="${c}" style="--ccol:${info.color}">
                    <span class="tyre-ring" style="border-color:${info.color}">${info.short}</span>
                    <div>
                      <strong>${info.label}</strong>
                      <small>${c === 'soft' ? 'Peak Grip · Fast Wear' : c === 'medium' ? 'Balanced Pace & Life' : 'Maximum Stint Length'}</small>
                    </div>
                  </button>
                `;
              })
              .join('')}
          </div>

          <div class="panel-label mt">RACE DISTANCE — ${circuit.name.toUpperCase()}</div>
          <div class="chip-row">
            ${[1, 3, 5, 10, 20]
              .map((l) => `<button class="chip-btn ${this.config.laps === l ? 'active' : ''}" data-laps="${l}">${l} ${l === 1 ? 'LAP' : 'LAPS'}</button>`)
              .join('')}
          </div>

          <div class="panel-label mt">AI DIFFICULTY</div>
          <div class="chip-row">
            ${[
              { v: 0.76, label: 'ROOKIE (76%)' },
              { v: 0.88, label: 'PRO (88%)' },
              { v: 0.96, label: 'ELITE (96%)' },
              { v: 1.02, label: 'LEGEND (102%)' },
            ]
              .map((d) => `<button class="chip-btn ${this.config.difficulty === d.v ? 'active' : ''}" data-diff="${d.v}">${d.label}</button>`)
              .join('')}
          </div>

          <div class="panel-label mt">STARTING GRID POSITION</div>
          <div class="chip-row">
            ${[
              { v: 1, label: 'POLE (P1)' },
              { v: 6, label: 'TOP 6 (P6)' },
              { v: 11, label: 'MIDFIELD (P11)' },
              { v: 22, label: 'LAST (P22)' },
            ]
              .map((g) => `<button class="chip-btn ${this.config.gridPos === g.v ? 'active' : ''}" data-grid="${g.v}">${g.label}</button>`)
              .join('')}
          </div>
        </div>

        <div class="setup-card">
          <div class="panel-label">DRIVING ASSISTS &amp; PHYSICS</div>
          <div class="assist-list">
            ${this.assistRow('abs', 'ANTI-LOCK BRAKES (ABS)', 'Prevents front wheel lockups under 5G heavy braking', this.config.assists.abs)}
            ${this.assistRow('tractionControl', 'TRACTION CONTROL (TC)', 'Smooths rear V6 + ERS torque out of slow corners', this.config.assists.tractionControl)}
            ${this.assistRow('autoGearbox', 'AUTOMATIC 8-SPEED GEARBOX', 'Disable to shift manually with Q / Z keys', this.config.assists.autoGearbox)}
            ${this.assistRow('racingLine', 'DYNAMIC RACING LINE', 'Color-coded braking zone guide projected on asphalt', this.config.assists.racingLine)}
          </div>

          <div class="panel-label mt">CONTROLS</div>
          <div class="controls-grid">
            <div><kbd>W</kbd> / <kbd>↑</kbd> Throttle</div>
            <div><kbd>S</kbd> / <kbd>↓</kbd> Brake / Reverse</div>
            <div><kbd>A</kbd> <kbd>D</kbd> / <kbd>←</kbd> <kbd>→</kbd> Steer</div>
            <div><kbd>E</kbd> X/Z-Mode Aero</div>
            <div><kbd>Shift</kbd> / <kbd>F</kbd> 350kW Overtake</div>
            <div><kbd>1–4</kbd> ERS Mode</div>
            <div><kbd>Q</kbd> / <kbd>Z</kbd> Shift Up / Down</div>
            <div><kbd>R</kbd> Recover to Track</div>
            <div><kbd>Enter</kbd> Skip Formation Lap</div>
            <div><kbd>C</kbd> Camera View</div>
            <div><kbd>M</kbd> Mute Audio</div>
            <div><kbd>Esc</kbd> / <kbd>P</kbd> Pause</div>
          </div>
        </div>
      </div>
    `;
  }

  private assistRow(key: string, title: string, desc: string, on: boolean): string {
    return `
      <button class="assist-row ${on ? 'on' : ''}" data-assist="${key}">
        <div>
          <strong>${title}</strong>
          <small>${desc}</small>
        </div>
        <span class="toggle-pill">${on ? 'ON' : 'OFF'}</span>
      </button>
    `;
  }
}
