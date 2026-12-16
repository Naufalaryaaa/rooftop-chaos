import {
  FLOPPINESS_PRESETS,
  PLAYER_COLOR_OPTIONS,
  type DifficultyKey,
  type FloppinessKey,
  type GameMode,
  type HitPopupEvent,
  type PlayerColorKey,
  type PowerUpType,
  type RoundHudSnapshot,
} from '../types';

interface CornerElements {
  root: HTMLDivElement;
  avatar: HTMLSpanElement;
  nameText: HTMLSpanElement;
  roleText: HTMLSpanElement;
  stars: HTMLSpanElement;
  koChip: HTMLSpanElement;
  buffChip: HTMLSpanElement;
  status: HTMLSpanElement;
  meterFill: HTMLDivElement;
  rageFill: HTMLDivElement;
  lastVisible: boolean;
  lastName: string;
  lastRole: string;
  lastColor: string;
  lastEmoji: string;
  lastAlive: boolean;
  lastWins: number;
  lastKos: number;
  lastBuff: string;
  lastStatus: string;
  lastPillClass: string;
  lastMeterPct: number;
  lastMeterColor: string;
  lastRagePct: number;
  lastHitFlash: boolean;
}

export interface HudCallbacks {
  onStart: () => void;
  onNextRound: () => void;
  onResetRound: () => void;
  onReturnToTitle: () => void;
  onTogglePause: () => void;
  onChangeFloppiness: (key: FloppinessKey) => void;
  onChangeMode: (mode: GameMode) => void;
  onChangeDifficulty: (diff: DifficultyKey) => void;
  onChangePlayerColor: (color: PlayerColorKey) => void;
  onToggleMute: () => boolean;
}

const BUFF_BADGE: Record<PowerUpType, { icon: string; label: string; color: string }> = {
  giant: { icon: '🍙', label: 'RAKSASA', color: '#f59e0b' },
  spicy: { icon: '🌶️', label: 'PEDAS TURBO', color: '#ef4444' },
  rage: { icon: '⚡', label: 'RAGE MAX', color: '#eab308' },
  iron: { icon: '🛡️', label: 'BAJA', color: '#0284c7' },
};

export class Hud {
  private readonly corners: CornerElements[] = [];
  private readonly hitVignette: HTMLDivElement;
  private readonly hitPopupsLayer: HTMLDivElement;
  private readonly timerPill: HTMLDivElement;
  private readonly roundLabel: HTMLSpanElement;
  private readonly timerVal: HTMLSpanElement;
  private readonly streakChip: HTMLSpanElement;
  private readonly chaosBanner: HTMLDivElement;
  private readonly koToast: HTMLDivElement;
  private readonly countdownBanner: HTMLDivElement;
  private readonly comboBadge: HTMLDivElement;
  private readonly actionPrompt: HTMLDivElement;

  private readonly playerDock: HTMLDivElement;
  private readonly rageBarFill: HTMLDivElement;
  private readonly rageLabel: HTMLSpanElement;
  private readonly playerBuffPill: HTMLDivElement;
  private readonly playerChargeWrap: HTMLDivElement;
  private readonly playerChargeFill: HTMLDivElement;

  private readonly startOverlay: HTMLDivElement;
  private readonly bestStreakEl: HTMLDivElement;
  private readonly pauseOverlay: HTMLDivElement;
  private readonly winnerBanner: HTMLDivElement;
  private readonly winnerKicker: HTMLDivElement;
  private readonly winnerName: HTMLHeadingElement;
  private readonly winnerStats: HTMLDivElement;
  private readonly winnerNextBtn: HTMLButtonElement;

  private readonly flopButtons = new Map<FloppinessKey, HTMLButtonElement>();
  private readonly modeButtons = new Map<GameMode, HTMLButtonElement>();
  private readonly diffButtons = new Map<DifficultyKey, HTMLButtonElement>();
  private readonly colorButtons = new Map<PlayerColorKey, HTMLButtonElement>();
  private readonly muteBtn: HTMLButtonElement;
  private readonly pauseBtn: HTMLButtonElement;

  private lastPhase = '';
  private lastRound = -1;
  private lastMode: GameMode | '' = '';
  private lastSudden: boolean | null = null;
  private lastTimerText = '';
  private lastPromptText = '';
  private lastPromptClass = '';
  private lastFeedText = '';
  private lastChaosText = '';
  private lastCountdown = '';
  private lastCombo = 0;
  private lastStreak = -1;
  private lastBestStreak = -1;
  private lastVignetteRounded = -1;
  private lastRagePct = -1;
  private lastRageReady: boolean | null = null;
  private lastChargePct = -1;
  private lastPlayerBuffKey = '';
  private lastWinnerKey = '';

  constructor(root: HTMLElement, callbacks: HudCallbacks) {
    root.innerHTML = '';

    // 1. Fullscreen Red Impact Vignette when player gets hit
    this.hitVignette = document.createElement('div');
    this.hitVignette.className = 'hit-vignette';
    root.appendChild(this.hitVignette);

    // 2. World-to-screen comic hit popups layer
    this.hitPopupsLayer = document.createElement('div');
    this.hitPopupsLayer.className = 'hit-popups-layer';
    root.appendChild(this.hitPopupsLayer);

    // 3. Top center timer pill
    this.timerPill = document.createElement('div');
    this.timerPill.className = 'timer-pill';
    this.roundLabel = document.createElement('span');
    this.roundLabel.className = 'round-label';
    this.roundLabel.textContent = 'RONDE 1 • TURNAMEN';
    this.timerVal = document.createElement('span');
    this.timerVal.className = 'timer-val';
    this.timerVal.textContent = '1:00';
    this.streakChip = document.createElement('span');
    this.streakChip.className = 'streak-chip hidden';
    this.timerPill.append(this.roundLabel, this.timerVal, this.streakChip);
    root.appendChild(this.timerPill);

    // 4. Rooftop Chaos Alert Banner (Wind Gust / Events)
    this.chaosBanner = document.createElement('div');
    this.chaosBanner.className = 'chaos-banner hidden';
    root.appendChild(this.chaosBanner);

    // 5. Live KO / Event Feed Toast
    this.koToast = document.createElement('div');
    this.koToast.className = 'ko-toast hidden';
    root.appendChild(this.koToast);

    // 6. 3-2-1 HAKKEYOI! Center Countdown Banner
    this.countdownBanner = document.createElement('div');
    this.countdownBanner.className = 'countdown-banner hidden';
    root.appendChild(this.countdownBanner);

    // 7. Player Live Combo Counter Badge
    this.comboBadge = document.createElement('div');
    this.comboBadge.className = 'combo-badge hidden';
    root.appendChild(this.comboBadge);

    // 8. Contextual live action prompt
    this.actionPrompt = document.createElement('div');
    this.actionPrompt.className = 'action-prompt hidden';
    root.appendChild(this.actionPrompt);

    // 9. 4 Corner Sumo Fighter Cards (dynamically hides 2 in 1v1 Duel)
    for (let i = 0; i < 4; i++) {
      const card = document.createElement('div');
      card.className = `hud-corner corner-${i}`;

      const topRow = document.createElement('div');
      topRow.className = 'badge-row';

      const idSpan = document.createElement('span');
      idSpan.className = 'badge-id';
      const avatar = document.createElement('span');
      avatar.className = 'avatar-chip';
      const nameText = document.createElement('span');
      idSpan.append(avatar, nameText);

      const rightMeta = document.createElement('span');
      rightMeta.className = 'badge-meta';
      const buffChip = document.createElement('span');
      buffChip.className = 'buff-mini hidden';
      const koChip = document.createElement('span');
      koChip.className = 'ko-mini hidden';
      const stars = document.createElement('span');
      stars.className = 'wins-stars';
      rightMeta.append(buffChip, koChip, stars);

      topRow.append(idSpan, rightMeta);

      const statusRow = document.createElement('div');
      statusRow.className = 'status-row';
      const roleText = document.createElement('span');
      const status = document.createElement('span');
      status.className = 'status-pill';
      status.textContent = 'SIAP';
      statusRow.append(roleText, status);

      const meterTrack = document.createElement('div');
      meterTrack.className = 'meter-track';
      const meterFill = document.createElement('div');
      meterFill.className = 'meter-fill';
      meterTrack.appendChild(meterFill);

      const rageTrack = document.createElement('div');
      rageTrack.className = 'rage-mini-track';
      const rageFill = document.createElement('div');
      rageFill.className = 'rage-mini-fill';
      rageTrack.appendChild(rageFill);

      card.append(topRow, statusRow, meterTrack, rageTrack);
      root.appendChild(card);

      this.corners.push({
        root: card,
        avatar,
        nameText,
        roleText,
        stars,
        koChip,
        buffChip,
        status,
        meterFill,
        rageFill,
        lastVisible: true,
        lastName: '',
        lastRole: '',
        lastColor: '',
        lastEmoji: '',
        lastAlive: true,
        lastWins: -1,
        lastKos: -1,
        lastBuff: '',
        lastStatus: '',
        lastPillClass: '',
        lastMeterPct: -1,
        lastMeterColor: '',
        lastRagePct: -1,
        lastHitFlash: false,
      });
    }

    // 10. Player Bottom-Center Ultimate Shiko Rage + Charge + Active Buff Dock
    this.playerDock = document.createElement('div');
    this.playerDock.className = 'player-dock hidden';

    this.playerBuffPill = document.createElement('div');
    this.playerBuffPill.className = 'player-buff-pill hidden';

    this.playerChargeWrap = document.createElement('div');
    this.playerChargeWrap.className = 'player-charge-wrap hidden';
    const chargeLbl = document.createElement('span');
    chargeLbl.className = 'charge-mini-lbl';
    chargeLbl.textContent = 'CHARGE';
    const chargeTrack = document.createElement('div');
    chargeTrack.className = 'charge-bar-track';
    this.playerChargeFill = document.createElement('div');
    this.playerChargeFill.className = 'charge-bar-fill';
    chargeTrack.appendChild(this.playerChargeFill);
    this.playerChargeWrap.append(chargeLbl, chargeTrack);

    const rageBox = document.createElement('div');
    rageBox.className = 'rage-dock-box';
    this.rageLabel = document.createElement('span');
    this.rageLabel.className = 'rage-dock-label';
    this.rageLabel.textContent = '⚡ GEMPA SHIKO (0%)';
    const rageBarTrack = document.createElement('div');
    rageBarTrack.className = 'rage-bar-track';
    this.rageBarFill = document.createElement('div');
    this.rageBarFill.className = 'rage-bar-fill';
    rageBarTrack.appendChild(this.rageBarFill);
    rageBox.append(this.rageLabel, rageBarTrack);

    this.playerDock.append(this.playerBuffPill, this.playerChargeWrap, rageBox);
    root.appendChild(this.playerDock);

    // 11. Sleek Bottom Controls Bar
    const bottomBar = document.createElement('div');
    bottomBar.className = 'bottom-bar';

    const flopPanel = document.createElement('div');
    flopPanel.className = 'floppiness-panel';
    const flopLabel = document.createElement('span');
    flopLabel.className = 'flop-label';
    flopLabel.textContent = 'Fisika:';
    flopPanel.appendChild(flopLabel);

    (['kenyal', 'lemas', 'karet'] as FloppinessKey[]).forEach((key) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `flop-btn${key === 'karet' ? ' active' : ''}`;
      btn.textContent = FLOPPINESS_PRESETS[key].label;
      btn.addEventListener('click', () => {
        callbacks.onChangeFloppiness(key);
        for (const [k, b] of this.flopButtons.entries()) {
          b.classList.toggle('active', k === key);
        }
      });
      flopPanel.appendChild(btn);
      this.flopButtons.set(key, btn);
    });

    const controlsRight = document.createElement('div');
    controlsRight.className = 'controls-right';
    const hint = document.createElement('span');
    hint.className = 'hint-text';
    hint.innerHTML =
      '<span class="kbd">WASD</span> Gerak • <span class="kbd">Klik/J</span> Tampar • <span class="kbd">Kanan/E</span> Peluk • <span class="kbd">F</span> Tangkis/Parry • <span class="kbd">Q</span> Gempa • <span class="kbd">SPACE</span> Dash • <span class="kbd">Shift</span> Lompat';

    this.pauseBtn = document.createElement('button');
    this.pauseBtn.type = 'button';
    this.pauseBtn.className = 'mute-btn';
    this.pauseBtn.textContent = '⏸ Pause';
    this.pauseBtn.addEventListener('click', () => callbacks.onTogglePause());

    this.muteBtn = document.createElement('button');
    this.muteBtn.type = 'button';
    this.muteBtn.className = 'mute-btn';
    this.muteBtn.textContent = '🔊';
    this.muteBtn.title = 'Suara On/Off';
    this.muteBtn.addEventListener('click', () => {
      const muted = callbacks.onToggleMute();
      this.muteBtn.textContent = muted ? '🔇' : '🔊';
    });

    controlsRight.append(hint, this.pauseBtn, this.muteBtn);
    bottomBar.append(flopPanel, controlsRight);
    root.appendChild(bottomBar);

    // 12. Polished Title Screen Modal
    this.startOverlay = document.createElement('div');
    this.startOverlay.className = 'overlay';
    this.startOverlay.innerHTML = `
      <div class="modal-card">
        <div class="modal-kicker">APT. SUNSET • ROOFTOP CHAOS EDITION</div>
        <h1 class="modal-title">ROOFTOP SUMO</h1>
        <p class="modal-sub">Adu tampar, tangkis parry, gempa shiko, rebutan power-up, dan lempar rival keluar rooftop!</p>

        <div class="setup-section">
          <div class="setup-row">
            <span class="setup-label">Mode</span>
            <div class="pill-group" id="mode-group"></div>
          </div>
          <div class="setup-row">
            <span class="setup-label">Bot AI</span>
            <div class="pill-group" id="diff-group"></div>
          </div>
          <div class="setup-row">
            <span class="setup-label">Mawashi</span>
            <div class="swatch-group" id="color-group"></div>
          </div>
        </div>

        <div class="best-streak-line hidden" id="best-streak-line"></div>

        <div class="control-grid">
          <div class="ctrl-item"><strong>👋 TAMPAR &amp; COMBO</strong><b>Klik Kiri / J</b> combo 3× (tahan = <b>Haymaker KO!</b>)</div>
          <div class="ctrl-item"><strong>🛡️ TANGKIS &amp; PARRY</strong>Tahan <b>F</b> untuk tahan pukul, tap pas kena = <b>PARRY!</b></div>
          <div class="ctrl-item"><strong>🤗 PELUK &amp; LEMPAR</strong>Tahan <b>Klik Kanan / E</b> lalu <b>Klik Kiri / SPACE</b> untuk lempar!</div>
          <div class="ctrl-item"><strong>🌊 GEMPA SHIKO &amp; DASH</strong>Penuhi Rage lalu tekan <b>Q</b>! <b>SPACE</b> Seruduk, <b>Shift</b> Lompat.</div>
        </div>
        <button type="button" class="primary-btn" id="btn-start-game">🥁 MAIN SEKARANG</button>
      </div>
    `;
    root.appendChild(this.startOverlay);

    this.bestStreakEl = this.startOverlay.querySelector('#best-streak-line') as HTMLDivElement;

    // Populate Mode pills
    const modeGroup = this.startOverlay.querySelector('#mode-group')!;
    const modeDefs: Array<{ key: GameMode; label: string }> = [
      { key: 'tournament', label: '👑 Turnamen (3 Win)' },
      { key: 'survival', label: '🔥 Survival' },
      { key: 'duel', label: '⚔️ Duel 1v1' },
    ];
    modeDefs.forEach(({ key, label }) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = `choice-btn${key === 'tournament' ? ' active' : ''}`;
      b.textContent = label;
      b.addEventListener('click', () => {
        callbacks.onChangeMode(key);
        for (const [k, btn] of this.modeButtons.entries()) btn.classList.toggle('active', k === key);
      });
      modeGroup.appendChild(b);
      this.modeButtons.set(key, b);
    });

    // Populate Difficulty pills
    const diffGroup = this.startOverlay.querySelector('#diff-group')!;
    const diffDefs: Array<{ key: DifficultyKey; label: string }> = [
      { key: 'santai', label: 'Santai' },
      { key: 'seru', label: 'Seru' },
      { key: 'ganas', label: 'Ganas!' },
    ];
    diffDefs.forEach(({ key, label }) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = `choice-btn${key === 'seru' ? ' active' : ''}`;
      b.textContent = label;
      b.addEventListener('click', () => {
        callbacks.onChangeDifficulty(key);
        for (const [k, btn] of this.diffButtons.entries()) btn.classList.toggle('active', k === key);
      });
      diffGroup.appendChild(b);
      this.diffButtons.set(key, b);
    });

    // Populate Mawashi Color Swatches
    const colorGroup = this.startOverlay.querySelector('#color-group')!;
    PLAYER_COLOR_OPTIONS.forEach((opt) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = `swatch-btn${opt.key === 'red' ? ' active' : ''}`;
      b.style.background = opt.cssColor;
      b.title = `Mawashi ${opt.label}`;
      b.addEventListener('click', () => {
        callbacks.onChangePlayerColor(opt.key);
        for (const [k, btn] of this.colorButtons.entries()) {
          btn.classList.toggle('active', k === opt.key);
        }
      });
      colorGroup.appendChild(b);
      this.colorButtons.set(opt.key, b);
    });

    this.startOverlay
      .querySelector('#btn-start-game')!
      .addEventListener('click', () => callbacks.onStart());

    // 13. Pause Overlay
    this.pauseOverlay = document.createElement('div');
    this.pauseOverlay.className = 'overlay hidden';
    this.pauseOverlay.innerHTML = `
      <div class="modal-card pause-card">
        <div class="modal-kicker">PERMAINAN DIJEDA</div>
        <h2 class="modal-title">PAUSE</h2>
        <div class="pause-actions">
          <button type="button" class="primary-btn" id="btn-resume">▶️ LANJUTKAN (ESC)</button>
          <button type="button" class="secondary-btn" id="btn-restart-round">🔄 ULANGI RONDE (R)</button>
          <button type="button" class="secondary-btn" id="btn-back-title">🏠 KEMBALI KE MENU</button>
        </div>
      </div>
    `;
    root.appendChild(this.pauseOverlay);
    this.pauseOverlay.querySelector('#btn-resume')!.addEventListener('click', () => callbacks.onTogglePause());
    this.pauseOverlay.querySelector('#btn-restart-round')!.addEventListener('click', () => callbacks.onResetRound());
    this.pauseOverlay.querySelector('#btn-back-title')!.addEventListener('click', () => callbacks.onReturnToTitle());

    // 14. Winner / Match Champion Banner
    this.winnerBanner = document.createElement('div');
    this.winnerBanner.className = 'winner-banner hidden';
    this.winnerKicker = document.createElement('div');
    this.winnerKicker.className = 'winner-kicker';
    this.winnerName = document.createElement('h2');
    this.winnerName.className = 'winner-name';
    this.winnerStats = document.createElement('div');
    this.winnerStats.className = 'winner-stats';

    const winnerActions = document.createElement('div');
    winnerActions.className = 'winner-actions';
    this.winnerNextBtn = document.createElement('button');
    this.winnerNextBtn.type = 'button';
    this.winnerNextBtn.className = 'primary-btn';
    this.winnerNextBtn.textContent = 'RONDE BERIKUTNYA (SPACE)';
    this.winnerNextBtn.addEventListener('click', () => callbacks.onNextRound());

    const menuBtn = document.createElement('button');
    menuBtn.type = 'button';
    menuBtn.className = 'secondary-btn';
    menuBtn.textContent = '🏠 MENU UTAMA';
    menuBtn.addEventListener('click', () => callbacks.onReturnToTitle());

    winnerActions.append(this.winnerNextBtn, menuBtn);
    this.winnerBanner.append(this.winnerKicker, this.winnerName, this.winnerStats, winnerActions);
    root.appendChild(this.winnerBanner);
  }

  /** Spawns a crisp comic-arcade floating hit popup projected from 3D world space! */
  public spawnHitPopup(evt: HitPopupEvent): void {
    const el = document.createElement('div');
    el.className = `hit-popup${evt.isCrit ? ' crit' : ''}`;
    const jitterX = (Math.random() - 0.5) * 34;
    const jitterY = (Math.random() - 0.5) * 18;
    const clampedX = Math.max(70, Math.min(window.innerWidth - 70, evt.screenX + jitterX));
    const clampedY = Math.max(85, Math.min(window.innerHeight - 110, evt.screenY + jitterY));
    el.style.left = `${clampedX}px`;
    el.style.top = `${clampedY}px`;
    el.style.color = evt.color;
    el.style.setProperty('--pop-scale', String(evt.scale ?? 1));

    const mainSpan = document.createElement('span');
    mainSpan.className = 'hit-popup-main';
    mainSpan.textContent = evt.text;
    el.appendChild(mainSpan);

    if (evt.subtext) {
      const subSpan = document.createElement('span');
      subSpan.className = 'hit-popup-sub';
      subSpan.textContent = evt.subtext;
      el.appendChild(subSpan);
    }

    this.hitPopupsLayer.appendChild(el);
    window.setTimeout(() => {
      el.remove();
    }, 760);
  }

  public update(snapshot: RoundHudSnapshot): void {
    const isPlayingUi =
      snapshot.phase === 'playing' ||
      snapshot.phase === 'countdown' ||
      snapshot.phase === 'paused';

    if (snapshot.phase !== this.lastPhase) {
      this.lastPhase = snapshot.phase;
      this.startOverlay.classList.toggle('hidden', snapshot.phase !== 'title');
      this.pauseOverlay.classList.toggle('hidden', snapshot.phase !== 'paused');
      const isOver = snapshot.phase === 'roundOver' || snapshot.phase === 'matchOver';
      this.winnerBanner.classList.toggle('hidden', !isOver);
      this.playerDock.classList.toggle('hidden', !isPlayingUi);
      this.pauseBtn.disabled = snapshot.phase !== 'playing' && snapshot.phase !== 'paused';
    }

    // Best KO streak on title screen
    if (snapshot.bestKoStreak !== this.lastBestStreak) {
      this.lastBestStreak = snapshot.bestKoStreak;
      if (snapshot.bestKoStreak > 0) {
        this.bestStreakEl.textContent = `🏆 REKOR KO STREAK KAMU: ${snapshot.bestKoStreak} KO`;
        this.bestStreakEl.classList.remove('hidden');
      } else {
        this.bestStreakEl.classList.add('hidden');
      }
    }

    // Red impact vignette when player gets hit
    const vigRounded = Math.round(snapshot.playerHitVignette * 20);
    if (vigRounded !== this.lastVignetteRounded) {
      this.lastVignetteRounded = vigRounded;
      this.hitVignette.style.opacity = String(snapshot.playerHitVignette.toFixed(2));
    }

    // Top timer header & Survival streak chip
    if (snapshot.roundNumber !== this.lastRound || snapshot.gameMode !== this.lastMode) {
      this.lastRound = snapshot.roundNumber;
      this.lastMode = snapshot.gameMode;
      const modeName =
        snapshot.gameMode === 'duel'
          ? 'DUEL 1v1'
          : snapshot.gameMode === 'survival'
            ? 'SURVIVAL'
            : `TURNAMEN • ${snapshot.targetWins} WIN`;
      this.roundLabel.textContent = `RONDE ${snapshot.roundNumber} • ${modeName}`;
    }

    if (snapshot.playerKoStreak !== this.lastStreak) {
      this.lastStreak = snapshot.playerKoStreak;
      if (snapshot.playerKoStreak >= 2) {
        this.streakChip.textContent = `🔥 ${snapshot.playerKoStreak} KO STREAK`;
        this.streakChip.classList.remove('hidden');
      } else {
        this.streakChip.classList.add('hidden');
      }
    }

    if (snapshot.suddenDeath !== this.lastSudden) {
      this.lastSudden = snapshot.suddenDeath;
      this.timerPill.classList.toggle('sudden', snapshot.suddenDeath);
    }

    let nextTimerText: string;
    if (snapshot.suddenDeath) {
      nextTimerText = 'SUDDEN DEATH!';
    } else {
      const sec = Math.ceil(snapshot.timeRemaining);
      const m = Math.floor(sec / 60);
      const s = sec % 60;
      nextTimerText = `${m}:${s.toString().padStart(2, '0')}`;
    }
    if (nextTimerText !== this.lastTimerText) {
      this.lastTimerText = nextTimerText;
      this.timerVal.textContent = nextTimerText;
    }

    // 3-2-1 HAKKEYOI! Countdown Banner
    const cd = snapshot.countdownText ?? '';
    if (cd !== this.lastCountdown) {
      this.lastCountdown = cd;
      if (cd) {
        this.countdownBanner.textContent = cd;
        this.countdownBanner.className = `countdown-banner${cd === 'HAKKEYOI!!' ? ' go' : ''}`;
        this.countdownBanner.style.animation = 'none';
        void this.countdownBanner.offsetWidth;
        this.countdownBanner.style.animation = '';
      } else {
        this.countdownBanner.className = 'countdown-banner hidden';
      }
    }

    // Rooftop Chaos Event Banner (Wind Gust Warning / Active)
    const chaos = snapshot.chaosEventText ?? '';
    if (chaos !== this.lastChaosText) {
      this.lastChaosText = chaos;
      if (chaos) {
        this.chaosBanner.textContent = chaos;
        this.chaosBanner.className = 'chaos-banner';
      } else {
        this.chaosBanner.className = 'chaos-banner hidden';
      }
    }

    // Live Event Feed Toast
    const nextFeed = snapshot.eventFeed ?? '';
    if (nextFeed !== this.lastFeedText) {
      this.lastFeedText = nextFeed;
      if (nextFeed) {
        this.koToast.textContent = nextFeed;
        this.koToast.className = 'ko-toast';
      } else {
        this.koToast.className = 'ko-toast hidden';
      }
    }

    // Live Player Combo Counter Badge
    if (snapshot.playerCombo !== this.lastCombo) {
      this.lastCombo = snapshot.playerCombo;
      if (snapshot.playerCombo >= 2 && snapshot.phase === 'playing') {
        const tier =
          snapshot.playerCombo >= 5
            ? '🔥 KOMBO GILA!'
            : snapshot.playerCombo >= 3
              ? '⚡ SUPER COMBO!'
              : 'COMBO!';
        this.comboBadge.innerHTML = `<span class="combo-num">${snapshot.playerCombo}×</span><span class="combo-txt">${tier}</span>`;
        this.comboBadge.className = `combo-badge${snapshot.playerCombo >= 4 ? ' hot' : ''}`;
      } else {
        this.comboBadge.className = 'combo-badge hidden';
      }
    }

    // Player Rage Ultimate + Charge + Active Buff Dock
    const ragePct = Math.round(snapshot.playerRageRatio * 100);
    if (ragePct !== this.lastRagePct || snapshot.playerRageReady !== this.lastRageReady) {
      this.lastRagePct = ragePct;
      this.lastRageReady = snapshot.playerRageReady;
      this.rageBarFill.style.width = `${ragePct}%`;
      this.playerDock.classList.toggle('rage-ready', snapshot.playerRageReady);
      this.rageLabel.textContent = snapshot.playerRageReady
        ? '🌊 GEMPA SHIKO SIAP! TEKAN [Q]'
        : `⚡ GEMPA SHIKO (${ragePct}%)`;
    }

    const chargePct = Math.round(snapshot.playerChargeRatio * 100);
    if (chargePct !== this.lastChargePct) {
      this.lastChargePct = chargePct;
      if (chargePct > 2) {
        this.playerChargeWrap.classList.remove('hidden');
        this.playerChargeFill.style.width = `${chargePct}%`;
      } else {
        this.playerChargeWrap.classList.add('hidden');
      }
    }

    const buffKey = snapshot.playerActiveBuff
      ? `${snapshot.playerActiveBuff}:${Math.ceil(snapshot.playerBuffRatio * 10)}`
      : '';
    if (buffKey !== this.lastPlayerBuffKey) {
      this.lastPlayerBuffKey = buffKey;
      if (snapshot.playerActiveBuff) {
        const meta = BUFF_BADGE[snapshot.playerActiveBuff];
        this.playerBuffPill.textContent = `${meta.icon} ${meta.label} AKTIF!`;
        this.playerBuffPill.style.background = meta.color;
        this.playerBuffPill.classList.remove('hidden');
      } else {
        this.playerBuffPill.classList.add('hidden');
      }
    }

    // Contextual player action prompt
    let nextPromptText = '';
    let nextPromptClass = 'action-prompt hidden';
    if (snapshot.phase === 'playing') {
      if (snapshot.playerStunned) {
        nextPromptText = '💫 PUSING! Spam WASD / SPACE untuk bangun cepat!';
        nextPromptClass = 'action-prompt warn';
      } else if (snapshot.playerNearEdge) {
        nextPromptText = '⚠️ AWAS TEPI ATAP! Lompat (Shift) atau Dash (SPACE) masuk ke tengah!';
        nextPromptClass = 'action-prompt warn';
      } else if (snapshot.playerGrabMode === 'carry') {
        nextPromptText = '💪 MENGANGKAT! Arahkan ke tepi atap & tekan KLIK KIRI / SPACE untuk LEMPAR!';
        nextPromptClass = 'action-prompt ready';
      } else if (snapshot.playerGrabMode === 'hug') {
        nextPromptText = '🤗 MEMELUK! Tahan terus untuk ANGKAT, atau tekan KLIK KIRI / SPACE untuk LEMPAR!';
        nextPromptClass = 'action-prompt';
      }
    }
    if (nextPromptText !== this.lastPromptText) {
      this.lastPromptText = nextPromptText;
      if (nextPromptText) this.actionPrompt.textContent = nextPromptText;
    }
    if (nextPromptClass !== this.lastPromptClass) {
      this.lastPromptClass = nextPromptClass;
      this.actionPrompt.className = nextPromptClass;
    }

    // Round Over / Match Champion Banner
    if (snapshot.phase === 'roundOver' || snapshot.phase === 'matchOver') {
      const wKey = `${snapshot.phase}:${snapshot.roundNumber}:${snapshot.winnerName}:${snapshot.roundStats.playerKos}:${snapshot.roundStats.maxCombo}:${snapshot.roundStats.parries}`;
      if (wKey !== this.lastWinnerKey) {
        this.lastWinnerKey = wKey;
        const isMatch = snapshot.phase === 'matchOver';
        this.winnerKicker.textContent = isMatch
          ? '👑 TURNAMEN SELESAI • JUARA ROOFTOP!'
          : `RONDE ${snapshot.roundNumber} SELESAI`;
        if (snapshot.winnerName === 'SERI!') {
          this.winnerName.textContent = 'SERI!';
          this.winnerName.style.color = '#1e293b';
        } else {
          this.winnerName.textContent = snapshot.winnerIsPlayer
            ? isMatch
              ? '🏆 KAMU JUARA YOKOZUNA!'
              : '🏆 KAMU MENANG!'
            : isMatch
              ? `👑 ${snapshot.winnerName} JUARA!`
              : `${snapshot.winnerName} MENANG!`;
          this.winnerName.style.color = snapshot.winnerColor ?? '#f59e0b';
        }
        this.winnerStats.innerHTML = `
          <div class="stat-pill"><span>KO Kamu</span><strong>${snapshot.roundStats.playerKos}</strong></div>
          <div class="stat-pill"><span>Max Combo</span><strong>${snapshot.roundStats.maxCombo}×</strong></div>
          <div class="stat-pill"><span>Parry</span><strong>${snapshot.roundStats.parries}</strong></div>
        `;
        this.winnerNextBtn.textContent = isMatch
          ? '🥁 MAIN TURNAMEN BARU (SPACE)'
          : 'RONDE BERIKUTNYA (SPACE)';
      }
    }

    // Dynamic Fighter Corner Cards
    for (let i = 0; i < this.corners.length; i++) {
      const c = this.corners[i];
      const f = snapshot.fighters[i];
      const shouldShow = Boolean(f);
      if (shouldShow !== c.lastVisible) {
        c.lastVisible = shouldShow;
        c.root.classList.toggle('hidden', !shouldShow);
      }
      if (!f) continue;

      if (f.name !== c.lastName) {
        c.lastName = f.name;
        c.nameText.textContent = f.name;
      }
      if (f.roleLabel !== c.lastRole) {
        c.lastRole = f.roleLabel;
        c.roleText.textContent = f.roleLabel;
      }
      if (f.cssColor !== c.lastColor) {
        c.lastColor = f.cssColor;
        c.avatar.style.background = f.cssColor;
      }
      if (f.badgeEmoji !== c.lastEmoji) {
        c.lastEmoji = f.badgeEmoji;
        c.avatar.textContent = f.badgeEmoji;
      }
      if (f.alive !== c.lastAlive) {
        c.lastAlive = f.alive;
        c.root.classList.toggle('ko', !f.alive);
      }
      if (f.hitFlashing !== c.lastHitFlash) {
        c.lastHitFlash = f.hitFlashing;
        c.root.classList.toggle('hit-pulse', f.hitFlashing);
      }
      if (f.wins !== c.lastWins) {
        c.lastWins = f.wins;
        c.stars.textContent = f.wins > 0 ? '★'.repeat(Math.min(5, f.wins)) : '';
      }
      if (f.kos !== c.lastKos) {
        c.lastKos = f.kos;
        if (f.kos > 0) {
          c.koChip.textContent = `💥${f.kos}`;
          c.koChip.classList.remove('hidden');
        } else {
          c.koChip.classList.add('hidden');
        }
      }

      const bKey = f.activeBuff ?? '';
      if (bKey !== c.lastBuff) {
        c.lastBuff = bKey;
        if (f.activeBuff) {
          c.buffChip.textContent = BUFF_BADGE[f.activeBuff].icon;
          c.buffChip.classList.remove('hidden');
        } else {
          c.buffChip.classList.add('hidden');
        }
      }

      if (f.status !== c.lastStatus) {
        c.lastStatus = f.status;
        c.status.textContent = f.status;
      }

      let pillClass = 'status-pill';
      if (f.status === 'PUSING!' || f.status === 'TERTANGKAP' || f.status === 'OLENG!') {
        pillClass += ' stun';
      } else if (f.status === 'KO') {
        pillClass += ' ko';
      } else if (f.status === 'TANGKIS') {
        pillClass += ' guard';
      } else if (f.status === 'PARRY!' || f.status === 'GEMPA!') {
        pillClass += ' super';
      } else if (f.status === 'ANGKAT!' || f.status === 'LEMPAR!' || f.status === 'MUKUL!') {
        pillClass += ' action';
      }
      if (pillClass !== c.lastPillClass) {
        c.lastPillClass = pillClass;
        c.status.className = pillClass;
      }

      let meterPct = 0;
      let meterColor = f.cssColor;
      if (f.stunRatio > 0) {
        meterPct = Math.round(f.stunRatio * 100);
        meterColor = '#f59e0b';
      } else if (f.chargeRatio > 0) {
        meterPct = Math.round(f.chargeRatio * 100);
        meterColor = f.cssColor;
      } else if (f.koMeterRatio > 0) {
        meterPct = Math.round(f.koMeterRatio * 100);
        meterColor = '#fb7185';
      }
      if (meterPct !== c.lastMeterPct) {
        c.lastMeterPct = meterPct;
        c.meterFill.style.width = `${meterPct}%`;
      }
      if (meterColor !== c.lastMeterColor) {
        c.lastMeterColor = meterColor;
        c.meterFill.style.background = meterColor;
      }

      const fRagePct = Math.round(f.rageRatio * 100);
      if (fRagePct !== c.lastRagePct) {
        c.lastRagePct = fRagePct;
        c.rageFill.style.width = `${fRagePct}%`;
      }
    }
  }
}
