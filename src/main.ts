import './style.css';
import RAPIER from '@dimforge/rapier3d-compat';
import { loadGameAssets } from './game/AssetLoader';
import { GameEngine } from './game/GameEngine';
import { Hud } from './ui/Hud';
import type { HitPopupEvent, RoundHudSnapshot } from './types';

async function bootstrap(): Promise<void> {
  const canvas = document.getElementById('game-canvas') as HTMLCanvasElement;
  const hudRoot = document.getElementById('hud-root') as HTMLElement;

  hudRoot.innerHTML =
    '<div class="overlay"><div class="modal-card"><div class="modal-kicker">MEMUAT ASET 3D BLENDER</div><h1 class="modal-title">ROOFTOP SUMO</h1><p class="modal-sub">Menyiapkan arena rooftop apartemen &amp; pegulat Sumo...</p></div></div>';

  const [, assets] = await Promise.all([RAPIER.init(), loadGameAssets()]);

  let hud: Hud | null = null;
  let engine: GameEngine | null = null;

  const onHudUpdate = (snapshot: RoundHudSnapshot) => {
    hud?.update(snapshot);
  };

  const onHitPopup = (popup: HitPopupEvent) => {
    hud?.spawnHitPopup(popup);
  };

  engine = new GameEngine(canvas, assets, onHudUpdate, onHitPopup);
  hud = new Hud(hudRoot, {
    onStart: () => engine?.startGame(),
    onNextRound: () => engine?.nextRound(),
    onResetRound: () => engine?.resetRound(true),
    onReturnToTitle: () => engine?.returnToTitle(),
    onTogglePause: () => engine?.togglePause(),
    onChangeFloppiness: (key) => engine?.setFloppiness(key),
    onChangeMode: (mode) => engine?.setGameMode(mode),
    onChangeDifficulty: (diff) => engine?.setDifficulty(diff),
    onChangePlayerColor: (color) => engine?.setPlayerColor(color),
    onToggleMute: () => engine?.toggleMute() ?? false,
  });
  engine.syncHud();
}

void bootstrap();
