import {
  FLOPPINESS_PRESETS,
  type FloppinessKey,
  type RoundHudSnapshot,
} from '../types';

interface CornerElements {
  root: HTMLDivElement;
  stars: HTMLSpanElement;
  status: HTMLSpanElement;
  meterFill: HTMLDivElement;
  lastAlive: boolean;
  lastWins: number;
  lastStatus: string;
  lastPillClass: string;
  lastMeterPct: number;
  lastMeterColor: string;
}

export interface HudCallbacks {
  onStart: () => void;
  onNextRound: () => void;
  onChangeFloppiness: (key: FloppinessKey) => void;
  onToggleMute: () => boolean;
}

export class Hud {
  private readonly corners: CornerElements[] = [];
  private readonly timerPill: HTMLDivElement;
  private readonly roundLabel: HTMLSpanElement;
  private readonly timerVal: HTMLSpanElement;
  private readonly koToast: HTMLDivElement;
  private readonly actionPrompt: HTMLDivElement;
  private readonly startOverlay: HTMLDivElement;
  private readonly winnerBanner: HTMLDivElement;
  private readonly winnerKicker: HTMLDivElement;
  private readonly winnerName: HTMLHeadingElement;
  private readonly flopButtons = new Map<FloppinessKey, HTMLButtonElement>();
  private readonly muteBtn: HTMLButtonElement;
  private lastPhase = '';
  private lastRound = -1;
  private lastSudden: boolean | null = null;
  private lastTimerText = '';
  private lastPromptText = '';
  private lastPromptClass = '';
  private lastFeedText = '';
  private lastWinnerKey = '';

  constructor(root: HTMLElement, callbacks: HudCallbacks) {
    root.innerHTML = '';

    // Timer pill
    this.timerPill = document.createElement('div');
    this.timerPill.className = 'timer-pill';
    this.roundLabel = document.createElement('span');
    this.roundLabel.className = 'round-label';
    this.roundLabel.textContent = 'RONDE 1 • APT. SUNSET';
    this.timerVal = document.createElement('span');
    this.timerVal.className = 'timer-val';
    this.timerVal.textContent = '1:15';
    this.timerPill.append(this.roundLabel, this.timerVal);
    root.appendChild(this.timerPill);

    // Live KO / Elimination Event Toast right beneath timer
    this.koToast = document.createElement('div');
    this.koToast.className = 'ko-toast hidden';
    root.appendChild(this.koToast);

    // Contextual live action prompt (when hugging, carrying overhead, teetering, or dizzy)
    this.actionPrompt = document.createElement('div');
    this.actionPrompt.className = 'action-prompt hidden';
    root.appendChild(this.actionPrompt);

    // 4 Corner Sumo wrestler badges
    const initialFighters = [
      { name: 'YOU', emoji: '🔴', color: '#dc2626', role: 'SUMO MERAH • KAMU' },
      { name: 'TAKOYAKI', emoji: '🔵', color: '#2563eb', role: 'SUMO BIRU • BOT' },
      { name: 'WASABI', emoji: '🟢', color: '#16a34a', role: 'SUMO HIJAU • BOT' },
      { name: 'MOCHI', emoji: '🟡', color: '#d97706', role: 'SUMO EMAS • BOT' },
    ];

    for (let i = 0; i < initialFighters.length; i++) {
      const init = initialFighters[i];
      const card = document.createElement('div');
      card.className = `hud-corner corner-${i}`;

      const topRow = document.createElement('div');
      topRow.className = 'badge-row';

      const idSpan = document.createElement('span');
      idSpan.className = 'badge-id';
      const avatar = document.createElement('span');
      avatar.className = 'avatar-chip';
      avatar.style.background = init.color;
      avatar.textContent = init.emoji;
      const nameNode = document.createTextNode(init.name);
      idSpan.append(avatar, nameNode);

      const stars = document.createElement('span');
      stars.className = 'wins-stars';

      topRow.append(idSpan, stars);

      const statusRow = document.createElement('div');
      statusRow.className = 'status-row';
      const subLabel = document.createElement('span');
      subLabel.textContent = init.role;
      const status = document.createElement('span');
      status.className = 'status-pill';
      status.textContent = 'SIAP';
      statusRow.append(subLabel, status);

      const meterTrack = document.createElement('div');
      meterTrack.className = 'meter-track';
      const meterFill = document.createElement('div');
      meterFill.className = 'meter-fill';
      meterFill.style.background = init.color;
      meterTrack.appendChild(meterFill);

      card.append(topRow, statusRow, meterTrack);
      root.appendChild(card);

      this.corners.push({
        root: card,
        stars,
        status,
        meterFill,
        lastAlive: true,
        lastWins: -1,
        lastStatus: '',
        lastPillClass: '',
        lastMeterPct: -1,
        lastMeterColor: '',
      });
    }

    // Bottom bar
    const bottomBar = document.createElement('div');
    bottomBar.className = 'bottom-bar';

    const flopPanel = document.createElement('div');
    flopPanel.className = 'floppiness-panel';
    const flopLabel = document.createElement('span');
    flopLabel.className = 'flop-label';
    flopLabel.textContent = 'Kelenturan:';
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
      '<span class="kbd">WASD</span> Gerak • <span class="kbd">Shift/C</span> Lompat (+Mukul=Terjang) • <span class="kbd">Klik Kiri/J</span> Mukul (3×=Dorong 2 Tangan) • <span class="kbd">Klik Kanan/E</span> Peluk &amp; Angkat • <span class="kbd">SPACE</span> Seruduk/Lempar • <span class="kbd">R</span> Reset';
    this.muteBtn = document.createElement('button');
    this.muteBtn.type = 'button';
    this.muteBtn.className = 'mute-btn';
    this.muteBtn.textContent = '🔊 Suara';
    this.muteBtn.addEventListener('click', () => {
      const muted = callbacks.onToggleMute();
      this.muteBtn.textContent = muted ? '🔇 Bisu' : '🔊 Suara';
    });
    controlsRight.append(hint, this.muteBtn);

    bottomBar.append(flopPanel, controlsRight);
    root.appendChild(bottomBar);

    // Start overlay
    this.startOverlay = document.createElement('div');
    this.startOverlay.className = 'overlay';
    this.startOverlay.innerHTML = `
      <div class="modal-card">
        <div class="modal-kicker">APT. SUNSET • ROOFTOP 20×16M</div>
        <h1 class="modal-title">ROOFTOP SUMO</h1>
        <p class="modal-sub">Adu tampar, peluk, angkat, dan lempar pegulat Sumo lentur jatuh melewati tepi rooftop apartemen!</p>
        <div class="control-grid">
          <div class="ctrl-item"><strong>👋 TAMPAR / MUKUL</strong>Tap <b>Klik Kiri / J</b> untuk combo cepat. Tahan untuk <b>Tamparan KO!</b></div>
          <div class="ctrl-item"><strong>🤗 PELUK &amp; ANGKAT</strong>Tahan <b>Klik Kanan / E</b> untuk memeluk &amp; mengangkat Sumo lawan ke atas kepala!</div>
          <div class="ctrl-item"><strong>🚀 LEMPAR KE TEPI!</strong>Saat memeluk/mengangkat, arahkan ke tepi atap &amp; tekan <b>Klik Kiri / J / Q / SPACE</b>!</div>
          <div class="ctrl-item"><strong>💨 LOMPAT, TERJANG &amp; SERUDUK</strong><b>Shift / C</b> Lompat (tekan <b>Mukul</b> di udara untuk Terjang!). Tahan <b>SPACE</b> untuk Dash!</div>
        </div>
        <button type="button" class="primary-btn" id="btn-start-game">MAIN SEKARANG</button>
      </div>
    `;
    root.appendChild(this.startOverlay);
    this.startOverlay
      .querySelector('#btn-start-game')!
      .addEventListener('click', () => callbacks.onStart());

    // Winner banner
    this.winnerBanner = document.createElement('div');
    this.winnerBanner.className = 'winner-banner hidden';
    this.winnerKicker = document.createElement('div');
    this.winnerKicker.className = 'winner-kicker';
    this.winnerName = document.createElement('h2');
    this.winnerName.className = 'winner-name';
    const nextBtn = document.createElement('button');
    nextBtn.type = 'button';
    nextBtn.className = 'primary-btn';
    nextBtn.textContent = 'RONDE BERIKUTNYA (SPACE)';
    nextBtn.addEventListener('click', () => callbacks.onNextRound());
    this.winnerBanner.append(this.winnerKicker, this.winnerName, nextBtn);
    root.appendChild(this.winnerBanner);
  }

  public update(snapshot: RoundHudSnapshot): void {
    if (snapshot.phase !== this.lastPhase) {
      this.lastPhase = snapshot.phase;
      this.startOverlay.classList.toggle('hidden', snapshot.phase !== 'title');
      this.winnerBanner.classList.toggle('hidden', snapshot.phase !== 'roundOver');
    }

    if (snapshot.roundNumber !== this.lastRound) {
      this.lastRound = snapshot.roundNumber;
      this.roundLabel.textContent = `RONDE ${snapshot.roundNumber} • APT. SUNSET`;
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

    // Live KO / Round Event Feed Toast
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

    // Contextual player action prompt (dirty-checked to avoid per-frame DOM thrashing)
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
        nextPromptText = '💪 MENGANGKAT! Arahkan ke tepi atap & tekan KLIK KIRI / J / SPACE untuk LEMPAR!';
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

    if (snapshot.phase === 'roundOver') {
      const wKey = `${snapshot.roundNumber}:${snapshot.winnerName}:${snapshot.winnerIsPlayer}`;
      if (wKey !== this.lastWinnerKey) {
        this.lastWinnerKey = wKey;
        this.winnerKicker.textContent = `RONDE ${snapshot.roundNumber} SELESAI`;
        if (snapshot.winnerName === 'SERI!') {
          this.winnerName.textContent = 'SERI!';
          this.winnerName.style.color = '#1e293b';
        } else {
          this.winnerName.textContent = snapshot.winnerIsPlayer
            ? '🏆 KAMU MENANG!'
            : `${snapshot.winnerName} MENANG!`;
          this.winnerName.style.color = snapshot.winnerColor ?? '#f59e0b';
        }
      }
    }

    for (let i = 0; i < snapshot.fighters.length; i++) {
      const f = snapshot.fighters[i];
      const c = this.corners[i];
      if (!c) continue;

      if (f.alive !== c.lastAlive) {
        c.lastAlive = f.alive;
        c.root.classList.toggle('ko', !f.alive);
      }
      if (f.wins !== c.lastWins) {
        c.lastWins = f.wins;
        c.stars.textContent = f.wins > 0 ? '★'.repeat(Math.min(5, f.wins)) : '';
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
      } else if (f.status === 'ANGKAT!' || f.status === 'LEMPAR!' || f.status === 'MUKUL!') {
        pillClass += ' action';
      }
      if (pillClass !== c.lastPillClass) {
        c.lastPillClass = pillClass;
        c.status.className = pillClass;
      }

      // Meter shows Stun countdown, or active Charge, or KO dizziness buildup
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
    }
  }
}
