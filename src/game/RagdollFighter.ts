import RAPIER from '@dimforge/rapier3d-compat';
import * as THREE from 'three';
import * as SkeletonUtils from 'three/examples/jsm/utils/SkeletonUtils.js';
import type { SoundEngine } from '../audio/SoundEngine';
import {
  applyOrientationSpring,
  clampBodyVelocities,
  makeCollisionGroups,
} from '../physics/pdController';
import type {
  FighterConfig,
  FighterStatusText,
  FloppinessConfig,
  GrabMode,
  InputState,
  PowerUpType,
  TileState,
} from '../types';
import type { Arena } from './Arena';
import type { Particles } from './Particles';
import { getMawashiSilkWeaveMap } from './ProceduralTextures';

export type PunchVariant = 'hook' | 'uppercut' | 'tsuppari' | 'haymaker';
export type HitOutcome = 'hit' | 'knockdown' | 'guard' | 'parry';

const RAY_TILE_FILTER = makeCollisionGroups(0xffff, 0x0001);
const MAX_CHARGE = 1.05;
const AUTO_RELEASE_CHARGE = 1.45;
const DASH_COOLDOWN = 1.1;
const DASH_ACTIVE_DURATION = 0.44;
const RECOVERY_DURATION = 0.9;
const JUMP_COOLDOWN = 0.55;

const PUNCH_MIN_WINDUP = 0.13;
const PUNCH_HEAVY_THRESHOLD = 0.28;
const PUNCH_HEAVY_MAX = 0.92;
const PUNCH_HEAVY_AUTORELEASE = 1.32;
const THROW_ANIM_DURATION = 0.48;

const SUMO_VISUAL_SCALE = 1.04;
const HIPS_REST_Y = 0.72;
// Calibrated so bare soles plant firmly flat ON y = 0.000 concrete with natural relaxed knees (ZERO float gap!)
const RIDE_HEIGHT = 0.735;
const GRAVITY_MAG = 32.0;

const Q_IDENTITY = new THREE.Quaternion();
const qTmp = new THREE.Quaternion();
const qDelta = new THREE.Quaternion();
const qDelta2 = new THREE.Quaternion();
const qAnimTarget = new THREE.Quaternion();
const qUprightFix = new THREE.Quaternion();
const eulerTmp = new THREE.Euler(0, 0, 0, 'YXZ');
const qPelvis = new THREE.Quaternion();
const qPelvisInv = new THREE.Quaternion();
const qTorso = new THREE.Quaternion();
const qHead = new THREE.Quaternion();
const qArmL = new THREE.Quaternion();
const qArmR = new THREE.Quaternion();
const qLegL = new THREE.Quaternion();
const qLegR = new THREE.Quaternion();
const qUpRef = new THREE.Quaternion();
const qTorsoTarget = new THREE.Quaternion();
const qHeadTarget = new THREE.Quaternion();
const qArmTarget = new THREE.Quaternion();
const qLegTarget = new THREE.Quaternion();

const qRelTorso = new THREE.Quaternion();
const qSpineDelta = new THREE.Quaternion();
const qRelHead = new THREE.Quaternion();
const qNeckDelta = new THREE.Quaternion();
const qHipsChar = new THREE.Quaternion();
const qSpineChar = new THREE.Quaternion();
const qChestChar = new THREE.Quaternion();
const qNeckChar = new THREE.Quaternion();
const qHeadChar = new THREE.Quaternion();
const qShoulderChar = new THREE.Quaternion();
const qUpperChar = new THREE.Quaternion();
const qLowerChar = new THREE.Quaternion();
const qHandChar = new THREE.Quaternion();
const qThighChar = new THREE.Quaternion();
const qShinChar = new THREE.Quaternion();
const qFootChar = new THREE.Quaternion();
const qArmRel = new THREE.Quaternion();
const qLegRel = new THREE.Quaternion();
const qShoulderDelta = new THREE.Quaternion();

const qArmRestCancelL = new THREE.Quaternion().setFromAxisAngle(
  new THREE.Vector3(0, 0, 1),
  0.52,
);
const qArmRestCancelR = new THREE.Quaternion().setFromAxisAngle(
  new THREE.Vector3(0, 0, 1),
  -0.52,
);
const qArmRestCancelLInv = qArmRestCancelL.clone().invert();
const qArmRestCancelRInv = qArmRestCancelR.clone().invert();

const vPelvisInterp = new THREE.Vector3();
const vHeadInterp = new THREE.Vector3();
const vTmp = new THREE.Vector3();
const vHandLocal = new THREE.Vector3(0, -0.34, 0);

function shortestAngleDiff(from: number, to: number): number {
  let diff = ((to - from + Math.PI) % (Math.PI * 2)) - Math.PI;
  if (diff < -Math.PI) diff += Math.PI * 2;
  return diff;
}

function easeOutBack(t: number): number {
  const c1 = 1.70158;
  const c3 = c1 + 1;
  const x = Math.max(0, Math.min(1, t));
  return 1 + c3 * Math.pow(x - 1, 3) + c1 * Math.pow(x - 1, 2);
}

function clampQuatAngleFrom(
  q: THREE.Quaternion,
  ref: THREE.Quaternion,
  maxRad: number,
  out: THREE.Quaternion,
): THREE.Quaternion {
  const dot = Math.min(1, Math.max(-1, Math.abs(q.dot(ref))));
  const angle = 2 * Math.acos(dot);
  if (angle <= maxRad || angle < 1e-5) {
    return out.copy(q);
  }
  return out.slerpQuaternions(ref, q, maxRad / angle);
}

/**
 * Realistic sunlit human skin subsurface-rim shader on MeshStandardMaterial.
 * Adds warm athletic skin glow around muscle curves & shoulders at near-zero GPU cost.
 */
function enhanceSumoSkinMaterial(mat: THREE.MeshStandardMaterial): void {
  mat.customProgramCacheKey = () => 'sumo-real-athlete-sss-v2';
  mat.onBeforeCompile = (shader) => {
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <opaque_fragment>',
      `
      float sumoRim = pow(1.0 - saturate(dot(normal, geometryViewDir)), 2.5);
      float sumoUp = saturate(normal.y * 0.5 + 0.5);
      outgoingLight += diffuseColor.rgb * vec3(0.46, 0.19, 0.12) * sumoRim * (0.28 + 0.44 * sumoUp);
      #include <opaque_fragment>
      `,
    );
  };
}

/**
 * Lightweight satin-cotton fabric sheen enhancement on Sumo Mawashi belt!
 */
function enhanceMawashiFabricMaterial(mat: THREE.MeshStandardMaterial): void {
  mat.customProgramCacheKey = () => 'sumo-mawashi-sheen-v1';
  mat.onBeforeCompile = (shader) => {
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <opaque_fragment>',
      `
      float clothSheen = pow(1.0 - saturate(dot(normal, geometryViewDir)), 2.0);
      outgoingLight += (diffuseColor.rgb * 0.35 + vec3(0.18)) * clothSheen * 0.42;
      #include <opaque_fragment>
      `,
    );
  };
}

export class RagdollFighter {
  public readonly config: FighterConfig;
  public readonly membershipBit: number;
  private readonly normalGroups: number;
  private readonly legWalkGroups: number;
  private readonly totalMass: number;
  private readonly visualScale: number;
  private readonly skinMat: THREE.MeshStandardMaterial;
  private readonly mawashiMat: THREE.MeshStandardMaterial;
  private readonly fistGlowMat: THREE.MeshBasicMaterial;

  // True 7-Body Full-Human Active Ragdoll!
  public readonly pelvis: RAPIER.RigidBody;
  public readonly torso: RAPIER.RigidBody;
  public readonly head: RAPIER.RigidBody;
  public readonly armL: RAPIER.RigidBody;
  public readonly armR: RAPIER.RigidBody;
  public readonly legL: RAPIER.RigidBody;
  public readonly legR: RAPIER.RigidBody;

  private readonly pelvisCollider: RAPIER.Collider;
  private readonly torsoCollider: RAPIER.Collider;
  private readonly legLCollider: RAPIER.Collider;
  private readonly legRCollider: RAPIER.Collider;

  private readonly rootGroup = new THREE.Group();
  private readonly rigOffset = new THREE.Group();
  private readonly sumoRig: THREE.Object3D;
  private readonly bones = new Map<string, THREE.Bone>();
  private readonly restWorldQuats = new Map<string, THREE.Quaternion>();
  private readonly smoothBoneDeltas = new Map<string, THREE.Quaternion>();

  // Fixed-timestep sub-frame interpolation snapshots for all 7 physical bodies + animation clocks
  private readonly prevPelvisPos = new THREE.Vector3();
  private readonly currPelvisPos = new THREE.Vector3();
  private readonly prevHeadPos = new THREE.Vector3();
  private readonly currHeadPos = new THREE.Vector3();
  private readonly prevPelvisQ = new THREE.Quaternion();
  private readonly currPelvisQ = new THREE.Quaternion();
  private readonly prevTorsoQ = new THREE.Quaternion();
  private readonly currTorsoQ = new THREE.Quaternion();
  private readonly prevHeadQ = new THREE.Quaternion();
  private readonly currHeadQ = new THREE.Quaternion();
  private readonly prevArmLQ = new THREE.Quaternion();
  private readonly currArmLQ = new THREE.Quaternion();
  private readonly prevArmRQ = new THREE.Quaternion();
  private readonly currArmRQ = new THREE.Quaternion();
  private readonly prevLegLQ = new THREE.Quaternion();
  private readonly currLegLQ = new THREE.Quaternion();
  private readonly prevLegRQ = new THREE.Quaternion();
  private readonly currLegRQ = new THREE.Quaternion();
  private prevWalkPhase = 0;
  private currWalkPhase = 0;
  private prevIdleClock = 0;
  private currIdleClock = 0;
  private prevMoveBlend = 0;
  private currMoveBlend = 0;
  private prevPunchTimer = 0;
  private currPunchTimer = 0;
  private prevStaggerTimer = 0;
  private currStaggerTimer = 0;
  private prevRecoveryTimer = RECOVERY_DURATION;
  private currRecoveryTimer = RECOVERY_DURATION;
  private prevElbowLagL = 0;
  private currElbowLagL = 0;
  private prevElbowLagR = 0;
  private currElbowLagR = 0;
  private prevKneeLagL = 0;
  private currKneeLagL = 0;
  private prevKneeLagR = 0;
  private currKneeLagR = 0;

  // Dynamic Face Parts (blinking eyes, expressive brows, comedic gasp mouth!)
  private browsMesh: THREE.Object3D | null = null;
  private browLMesh: THREE.Object3D | null = null;
  private browRMesh: THREE.Object3D | null = null;
  private eyeLMesh: THREE.Object3D | null = null;
  private eyeRMesh: THREE.Object3D | null = null;
  private pupilLMesh: THREE.Object3D | null = null;
  private pupilRMesh: THREE.Object3D | null = null;
  private mouthMesh: THREE.Object3D | null = null;
  private readonly browsBasePos = new THREE.Vector3();
  private readonly browLBasePos = new THREE.Vector3();
  private readonly browRBasePos = new THREE.Vector3();
  private readonly mouthBaseScale = new THREE.Vector3(1, 1, 1);

  private readonly dizzyGroup = new THREE.Group();
  private readonly fistGlowL: THREE.Mesh;
  private readonly fistGlowR: THREE.Mesh;
  private readonly throwAimArrow: THREE.Mesh | null = null;
  private readonly playerMarker: THREE.Mesh | null = null;

  private readonly ownedMaterials: THREE.Material[] = [];
  private readonly ownedGeometries: THREE.BufferGeometry[] = [];

  private readonly scene: THREE.Scene;
  private readonly world: RAPIER.World;

  public alive = true;
  public facingYaw = 0;
  public lookYawOffset = 0;
  public isCelebrating = false;
  public grounded = true;
  public stunTimer = 0;
  public staggerTimer = 0;
  public koMeter = 0;
  public dashActiveTimer = 0;
  public dashPower = 0;
  public chargeRatio = 0;
  public diveActiveTimer = 0;
  public lastAttackerId: number | null = null;
  public lastAttackerTimer = 0;
  public isTeeteringOnEdge = false;

  // Combat depth: Guard / Perfect Parry, Yokozuna Shiko Ultimate, Power-Up Buffs & Wind!
  public rageMeter = 0;
  public isGuarding = false;
  public parryWindowTimer = 0;
  public parrySuccessTimer = 0;
  public shikoAnimTimer = 0;
  private shikoImpactReady = false;
  private shikoImpactFired = false;
  public activeBuff: PowerUpType | null = null;
  public buffTimer = 0;
  public buffMaxDuration = 8;
  private currentScaleMult = 1.0;
  public kos = 0;
  public externalWindX = 0;
  public externalWindZ = 0;

  // Grab / Hug / Carry / Throw state
  public grabMode: GrabMode = 'none';
  public isReachingGrab = false;
  public isBeingGrabbed = false;
  public isBeingCarried = false;
  public throwAnimTimer = 0;
  public throwWasOverhead = false;
  public thrownTimer = 0;

  // 4-Style Varied Punch / Harite Slap / Rising Uppercut / Double-Palm Tsuppari / Haymaker state
  public punchPhase: 'none' | 'windup' | 'strike' | 'recover' = 'none';
  public punchVariant: PunchVariant = 'hook';
  public punchHand: 'L' | 'R' = 'R';
  public punchIsHeavy = false;
  public punchIsDoublePalm = false;
  public punchPower = 0;
  public punchChargeRatio = 0;
  public readonly punchHitSet = new Set<number>();
  public readonly hitSet = new Set<number>();

  private walkPhase = 0;
  private idleClock = 0;
  private moveBlend = 0;
  private airborneTime = 0;
  private coyoteTime = 0;
  private jumpCooldown = 0;
  private jumpBufferTimer = 0;
  private punchBufferTimer = 0;
  private hitFlashTimer = 0;
  private hitFlashDuration = 0.18;
  private hitFlashIsGold = false;
  private hitJiggleTimer = 0;
  private trailSparkClock = 0;
  private skidDustClock = 0;
  private groundY = 0;
  private chargeTime = 0;
  private wasDashHeld = false;
  private dashCooldown = 0;
  private recoveryTimer = RECOVERY_DURATION;
  private wasRagdoll = false;
  private legRagdollBlend = 0;
  private squashTimer = 0;
  private squashStrength = 0;
  private wasGrounded = true;
  private prevPelvisVy = 0;
  private bodyImpactCooldown = 0;
  private staggerDuration = 0.36;
  private staggerDirX = 0;
  private staggerDirZ = 0;
  private staggerSide = 1;
  private prevFootSign = 1;
  private tileStateUnder: TileState = 'intact';
  private dizzySpin = 0;
  private blinkTimer = 2.2 + Math.random() * 2.5;
  private blinkDur = 0;

  // True 2nd-order secondary spring inertia for forearms & knees!
  private elbowLagL = 0;
  private elbowLagVelL = 0;
  private elbowLagR = 0;
  private elbowLagVelR = 0;
  private kneeLagL = 0;
  private kneeLagVelL = 0;
  private kneeLagR = 0;
  private kneeLagVelR = 0;

  private punchTimer = 0;
  private punchChargeTime = 0;
  private punchStrikeDur = 0.24;
  private punchRecoverDur = 0.19;
  private punchCooldown = 0;
  private punchComboStep = 0;
  private punchComboResetTimer = 0;

  private targetArmPitchL = -0.26;
  private targetArmPitchR = -0.26;
  private targetArmRollL = -0.34;
  private targetArmRollR = 0.34;
  private targetArmYawL = 0.08;
  private targetArmYawR = -0.08;

  constructor(
    scene: THREE.Scene,
    world: RAPIER.World,
    config: FighterConfig,
    sumoTemplate: THREE.Object3D,
  ) {
    this.scene = scene;
    this.world = world;
    this.config = config;

    this.membershipBit = 1 << (config.id + 1);
    const filterBits = 0xffff ^ this.membershipBit;
    this.normalGroups = makeCollisionGroups(this.membershipBit, filterBits);
    // While upright-walking, physical legs ignore floor (0x0001) so hover-capsule never snags;
    // the moment the Sumo gets slapped/stunned/thrown, legs enable full floor collision & catch/fold like a real human!
    this.legWalkGroups = makeCollisionGroups(this.membershipBit, filterBits & ~0x0001);

    this.facingYaw = Math.atan2(-config.spawnX, 1.0 - config.spawnZ);
    const initQuat = new THREE.Quaternion().setFromAxisAngle(
      new THREE.Vector3(0, 1, 0),
      this.facingYaw,
    );

    const sx = config.spawnX;
    const sy = RIDE_HEIGHT;
    const sz = config.spawnZ;

    // 1. Flattened Round-Box Pelvis (near-zero restitution + minimal air drag = authentic 160kg human weight!)
    this.pelvis = world.createRigidBody(
      RAPIER.RigidBodyDesc.dynamic()
        .setTranslation(sx, sy, sz)
        .setRotation({ x: initQuat.x, y: initQuat.y, z: initQuat.z, w: initQuat.w })
        .setLinearDamping(0.08)
        .setAngularDamping(2.6)
        .setCcdEnabled(true),
    );
    this.pelvisCollider = world.createCollider(
      RAPIER.ColliderDesc.roundCuboid(0.22, 0.14, 0.14, 0.12)
        .setTranslation(0, -0.04, 0)
        .setMass(2.6)
        .setFriction(0.06)
        .setRestitution(0.03)
        .setCollisionGroups(this.normalGroups),
      this.pelvis,
    );

    // 2. Flattened Round-Box Human Torso (splats heavily on concrete, ZERO beach-ball bouncing!)
    this.torso = world.createRigidBody(
      RAPIER.RigidBodyDesc.dynamic()
        .setTranslation(sx, sy + 0.44, sz)
        .setRotation({ x: initQuat.x, y: initQuat.y, z: initQuat.z, w: initQuat.w })
        .setLinearDamping(0.08)
        .setAngularDamping(1.85),
    );
    this.torsoCollider = world.createCollider(
      RAPIER.ColliderDesc.roundCuboid(0.23, 0.21, 0.17, 0.14)
        .setMass(1.0)
        .setFriction(0.5)
        .setRestitution(0.03)
        .setCollisionGroups(this.normalGroups),
      this.torso,
    );

    // 3. Head Body
    this.head = world.createRigidBody(
      RAPIER.RigidBodyDesc.dynamic()
        .setTranslation(sx, sy + 0.86, sz)
        .setRotation({ x: initQuat.x, y: initQuat.y, z: initQuat.z, w: initQuat.w })
        .setLinearDamping(0.08)
        .setAngularDamping(1.3),
    );
    world.createCollider(
      RAPIER.ColliderDesc.ball(0.23)
        .setMass(0.42)
        .setFriction(0.55)
        .setRestitution(0.04)
        .setCollisionGroups(this.normalGroups),
      this.head,
    );

    // 4. Left & Right Arms (relaxed symmetrical ready guard!)
    const armOffsetL = new THREE.Vector3(-0.46, -0.04, 0.08).applyQuaternion(initQuat);
    const armOffsetR = new THREE.Vector3(0.46, -0.04, 0.08).applyQuaternion(initQuat);
    const initArmLQuat = initQuat
      .clone()
      .multiply(new THREE.Quaternion().setFromEuler(new THREE.Euler(-0.26, 0.08, -0.34, 'YXZ')));
    const initArmRQuat = initQuat
      .clone()
      .multiply(new THREE.Quaternion().setFromEuler(new THREE.Euler(-0.26, -0.08, 0.34, 'YXZ')));

    this.armL = world.createRigidBody(
      RAPIER.RigidBodyDesc.dynamic()
        .setTranslation(sx + armOffsetL.x, sy + 0.44 + armOffsetL.y, sz + armOffsetL.z)
        .setRotation({
          x: initArmLQuat.x,
          y: initArmLQuat.y,
          z: initArmLQuat.z,
          w: initArmLQuat.w,
        })
        .setLinearDamping(0.08)
        .setAngularDamping(1.15),
    );
    world.createCollider(
      RAPIER.ColliderDesc.capsule(0.2, 0.125)
        .setMass(0.25)
        .setFriction(0.65)
        .setRestitution(0.03)
        .setCollisionGroups(this.normalGroups),
      this.armL,
    );

    this.armR = world.createRigidBody(
      RAPIER.RigidBodyDesc.dynamic()
        .setTranslation(sx + armOffsetR.x, sy + 0.44 + armOffsetR.y, sz + armOffsetR.z)
        .setRotation({
          x: initArmRQuat.x,
          y: initArmRQuat.y,
          z: initArmRQuat.z,
          w: initArmRQuat.w,
        })
        .setLinearDamping(0.08)
        .setAngularDamping(1.15),
    );
    world.createCollider(
      RAPIER.ColliderDesc.capsule(0.2, 0.125)
        .setMass(0.25)
        .setFriction(0.65)
        .setRestitution(0.03)
        .setCollisionGroups(this.normalGroups),
      this.armR,
    );

    // 5. TRUE PHYSICAL HUMAN LEGS (legL & legR)! Catch floor, splay, and fold on ragdoll knockouts!
    const legOffsetL = new THREE.Vector3(-0.19, -0.34, 0).applyQuaternion(initQuat);
    const legOffsetR = new THREE.Vector3(0.19, -0.34, 0).applyQuaternion(initQuat);

    this.legL = world.createRigidBody(
      RAPIER.RigidBodyDesc.dynamic()
        .setTranslation(sx + legOffsetL.x, sy + legOffsetL.y, sz + legOffsetL.z)
        .setRotation({ x: initQuat.x, y: initQuat.y, z: initQuat.z, w: initQuat.w })
        .setLinearDamping(0.08)
        .setAngularDamping(1.1),
    );
    this.legLCollider = world.createCollider(
      RAPIER.ColliderDesc.capsule(0.21, 0.125)
        .setMass(0.34)
        .setFriction(0.84)
        .setRestitution(0.03)
        .setCollisionGroups(this.legWalkGroups),
      this.legL,
    );

    this.legR = world.createRigidBody(
      RAPIER.RigidBodyDesc.dynamic()
        .setTranslation(sx + legOffsetR.x, sy + legOffsetR.y, sz + legOffsetR.z)
        .setRotation({ x: initQuat.x, y: initQuat.y, z: initQuat.z, w: initQuat.w })
        .setLinearDamping(0.08)
        .setAngularDamping(1.1),
    );
    this.legRCollider = world.createCollider(
      RAPIER.ColliderDesc.capsule(0.21, 0.125)
        .setMass(0.34)
        .setFriction(0.84)
        .setRestitution(0.03)
        .setCollisionGroups(this.legWalkGroups),
      this.legR,
    );

    // Compute exact dynamic sum of all 7 body masses for ZERO steady-state hover overshoot!
    this.totalMass = this.getAllBodies().reduce((sum, b) => sum + b.mass(), 0);

    // Spherical Active-Ragdoll Joints (all 6 human joint chains!)
    world
      .createImpulseJoint(
        RAPIER.JointData.spherical({ x: 0, y: 0.22, z: 0 }, { x: 0, y: -0.22, z: 0 }),
        this.pelvis,
        this.torso,
        true,
      )
      .setContactsEnabled(false);

    world
      .createImpulseJoint(
        RAPIER.JointData.spherical({ x: 0, y: 0.24, z: 0 }, { x: 0, y: -0.18, z: 0 }),
        this.torso,
        this.head,
        true,
      )
      .setContactsEnabled(false);

    world
      .createImpulseJoint(
        RAPIER.JointData.spherical({ x: -0.44, y: 0.08, z: 0 }, { x: 0.06, y: 0.2, z: 0 }),
        this.torso,
        this.armL,
        true,
      )
      .setContactsEnabled(false);

    world
      .createImpulseJoint(
        RAPIER.JointData.spherical({ x: 0.44, y: 0.08, z: 0 }, { x: -0.06, y: 0.2, z: 0 }),
        this.torso,
        this.armR,
        true,
      )
      .setContactsEnabled(false);

    world
      .createImpulseJoint(
        RAPIER.JointData.spherical({ x: -0.19, y: -0.09, z: 0 }, { x: 0, y: 0.25, z: 0 }),
        this.pelvis,
        this.legL,
        true,
      )
      .setContactsEnabled(false);

    world
      .createImpulseJoint(
        RAPIER.JointData.spherical({ x: 0.19, y: -0.09, z: 0 }, { x: 0, y: 0.25, z: 0 }),
        this.pelvis,
        this.legR,
        true,
      )
      .setContactsEnabled(false);

    // =========================================================================
    // CLONE SEAMLESS SUMO WRESTLER + POLISHED PIXAR SSS SKIN & WOVEN MAWASHI!
    // =========================================================================
    this.sumoRig = SkeletonUtils.clone(sumoTemplate);
    this.sumoRig.updateMatrixWorld(true);
    this.visualScale = config.visualScale ?? SUMO_VISUAL_SCALE;

    const mawashiWeave = getMawashiSilkWeaveMap();

    // Realistic sunlit Japanese wrestler skin + layered silk weave mawashi (zero bump-derivative GPU cost!)
    const skinMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: config.skinTint,
        vertexColors: true,
        roughness: 0.44,
        metalness: 0.02,
        emissive: new THREE.Color(0x2e100a),
        emissiveIntensity: 0.12,
      }),
    );
    enhanceSumoSkinMaterial(skinMat);
    this.skinMat = skinMat;

    const mawashiMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: config.mawashiColor,
        vertexColors: true,
        map: mawashiWeave,
        roughness: 0.52,
        metalness: 0.06,
      }),
    );
    enhanceMawashiFabricMaterial(mawashiMat);
    this.mawashiMat = mawashiMat;

    const sagariMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xf4e6cd,
        vertexColors: true,
        roughness: 0.56,
        metalness: 0.02,
      }),
    );

    const hairMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x18171f,
        roughness: 0.19,
        metalness: 0.16,
        envMapIntensity: 1.5,
      }),
    );

    const scleraMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xffffff,
        roughness: 0.08,
        envMapIntensity: 1.4,
      }),
    );

    const pupilMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x100e14,
        roughness: 0.04,
        metalness: 0.1,
        envMapIntensity: 1.8,
      }),
    );

    const mouthMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0x5c1f22,
        roughness: 0.48,
      }),
    );

    const matLookup: Record<string, THREE.Material> = {
      Mat_SumoSkin: skinMat,
      Mat_Mawashi: mawashiMat,
      Mat_SagariCord: sagariMat,
      Mat_SumoHair: hairMat,
      Mat_EyeSclera: scleraMat,
      Mat_EyePupil: pupilMat,
      Mat_MouthDark: mouthMat,
    };

    this.sumoRig.traverse((obj) => {
      if (obj instanceof THREE.Bone) {
        this.bones.set(obj.name, obj);
        this.restWorldQuats.set(obj.name, obj.getWorldQuaternion(new THREE.Quaternion()));
        this.smoothBoneDeltas.set(obj.name, new THREE.Quaternion());
      }

      if (obj.name === 'Sumo_Brows') {
        this.browsMesh = obj;
        this.browsBasePos.copy(obj.position);
      } else if (obj.name === 'Sumo_Brow_L') {
        this.browLMesh = obj;
        this.browLBasePos.copy(obj.position);
      } else if (obj.name === 'Sumo_Brow_R') {
        this.browRMesh = obj;
        this.browRBasePos.copy(obj.position);
      } else if (obj.name === 'Sumo_Eye_L') {
        this.eyeLMesh = obj;
      } else if (obj.name === 'Sumo_Eye_R') {
        this.eyeRMesh = obj;
      } else if (obj.name === 'Sumo_Pupil_L') {
        this.pupilLMesh = obj;
      } else if (obj.name === 'Sumo_Pupil_R') {
        this.pupilRMesh = obj;
      } else if (obj.name === 'Sumo_Mouth') {
        this.mouthMesh = obj;
        this.mouthBaseScale.copy(obj.scale);
      }

      if (obj instanceof THREE.Mesh) {
        // Only the main seamless body casts dynamic shadow (saves shadow-map tris & draw calls!)
        obj.castShadow = obj instanceof THREE.SkinnedMesh && obj.name === 'Sumo_Body';
        obj.receiveShadow = true;
        if (obj instanceof THREE.SkinnedMesh) {
          obj.frustumCulled = false;
        }
        const swap = (m: THREE.Material) => matLookup[m.name] ?? m;
        if (Array.isArray(obj.material)) {
          obj.material = obj.material.map(swap);
        } else if (obj.material) {
          obj.material = swap(obj.material);
        }
      }
    });

    this.rigOffset.position.set(0, -HIPS_REST_Y, 0);
    this.rigOffset.add(this.sumoRig);
    this.rootGroup.add(this.rigOffset);
    this.rootGroup.scale.setScalar(this.visualScale);

    // Orbiting Dizzy Stars above Sumo head
    const starGeo = this.trackGeo(new THREE.OctahedronGeometry(0.075, 0));
    const starMat = this.trackMat(
      new THREE.MeshStandardMaterial({
        color: 0xfde047,
        emissive: 0xf59e0b,
        emissiveIntensity: 0.95,
        roughness: 0.22,
      }),
    );
    for (let i = 0; i < 4; i++) {
      const a = (i / 4) * Math.PI * 2;
      const star = new THREE.Mesh(starGeo, starMat);
      star.position.set(Math.cos(a) * 0.36, 0, Math.sin(a) * 0.36);
      this.dizzyGroup.add(star);
    }
    this.dizzyGroup.visible = false;

    // Heavy Sumo Slap / Charge / Parry Glow Halo on hands (replaces ground circle cleanly!)
    const fistGlowGeo = this.trackGeo(new THREE.SphereGeometry(0.22, 10, 8));
    this.fistGlowMat = this.trackMat(
      new THREE.MeshBasicMaterial({
        color: 0xfde047,
        transparent: true,
        opacity: 0.58,
        depthWrite: false,
      }),
    );
    this.fistGlowL = new THREE.Mesh(fistGlowGeo, this.fistGlowMat);
    this.fistGlowR = new THREE.Mesh(fistGlowGeo, this.fistGlowMat);
    this.fistGlowL.visible = false;
    this.fistGlowR.visible = false;

    if (config.isPlayer) {
      const markerGeo = this.trackGeo(new THREE.ConeGeometry(0.16, 0.26, 4));
      const markerMat = this.trackMat(
        new THREE.MeshStandardMaterial({
          color: 0xfef08a,
          emissive: 0xf59e0b,
          emissiveIntensity: 0.65,
          roughness: 0.25,
        }),
      );
      this.playerMarker = new THREE.Mesh(markerGeo, markerMat);
      this.playerMarker.rotation.x = Math.PI;
      scene.add(this.playerMarker);

      const arrowShape = new THREE.Shape();
      arrowShape.moveTo(0, 0.55);
      arrowShape.lineTo(0.32, 0.08);
      arrowShape.lineTo(0.13, 0.08);
      arrowShape.lineTo(0.13, -0.3);
      arrowShape.lineTo(-0.13, -0.3);
      arrowShape.lineTo(-0.13, 0.08);
      arrowShape.lineTo(-0.32, 0.08);
      arrowShape.closePath();
      const arrowGeo = this.trackGeo(new THREE.ShapeGeometry(arrowShape));
      arrowGeo.rotateX(Math.PI * 0.5);
      const arrowMat = this.trackMat(
        new THREE.MeshBasicMaterial({
          color: 0xf97316,
          side: THREE.DoubleSide,
          transparent: true,
          opacity: 0.85,
          depthWrite: false,
        }),
      );
      this.throwAimArrow = new THREE.Mesh(arrowGeo, arrowMat);
      this.throwAimArrow.visible = false;
      scene.add(this.throwAimArrow);
    }

    scene.add(this.rootGroup, this.dizzyGroup, this.fistGlowL, this.fistGlowR);

    this.captureCurrTransforms();
    this.capturePrevTransforms();
    this.syncVisuals(0.016, 1.0);
  }

  public getAllBodies(): RAPIER.RigidBody[] {
    return [this.pelvis, this.torso, this.head, this.armL, this.armR, this.legL, this.legR];
  }

  public capturePrevTransforms(): void {
    this.prevPelvisPos.copy(this.currPelvisPos);
    this.prevHeadPos.copy(this.currHeadPos);
    this.prevPelvisQ.copy(this.currPelvisQ);
    this.prevTorsoQ.copy(this.currTorsoQ);
    this.prevHeadQ.copy(this.currHeadQ);
    this.prevArmLQ.copy(this.currArmLQ);
    this.prevArmRQ.copy(this.currArmRQ);
    this.prevLegLQ.copy(this.currLegLQ);
    this.prevLegRQ.copy(this.currLegRQ);
    this.prevWalkPhase = this.currWalkPhase;
    this.prevIdleClock = this.currIdleClock;
    this.prevMoveBlend = this.currMoveBlend;
    this.prevPunchTimer = this.currPunchTimer;
    this.prevStaggerTimer = this.currStaggerTimer;
    this.prevRecoveryTimer = this.currRecoveryTimer;
    this.prevElbowLagL = this.currElbowLagL;
    this.prevElbowLagR = this.currElbowLagR;
    this.prevKneeLagL = this.currKneeLagL;
    this.prevKneeLagR = this.currKneeLagR;
  }

  public captureCurrTransforms(): void {
    const pp = this.pelvis.translation();
    this.currPelvisPos.set(pp.x, pp.y, pp.z);
    const hp = this.head.translation();
    this.currHeadPos.set(hp.x, hp.y, hp.z);

    const pr = this.pelvis.rotation();
    this.currPelvisQ.set(pr.x, pr.y, pr.z, pr.w).normalize();
    const tr = this.torso.rotation();
    this.currTorsoQ.set(tr.x, tr.y, tr.z, tr.w).normalize();
    const hr = this.head.rotation();
    this.currHeadQ.set(hr.x, hr.y, hr.z, hr.w).normalize();
    const alr = this.armL.rotation();
    this.currArmLQ.set(alr.x, alr.y, alr.z, alr.w).normalize();
    const arr = this.armR.rotation();
    this.currArmRQ.set(arr.x, arr.y, arr.z, arr.w).normalize();
    const llr = this.legL.rotation();
    this.currLegLQ.set(llr.x, llr.y, llr.z, llr.w).normalize();
    const lrr = this.legR.rotation();
    this.currLegRQ.set(lrr.x, lrr.y, lrr.z, lrr.w).normalize();

    this.currWalkPhase = this.walkPhase;
    this.currIdleClock = this.idleClock;
    this.currMoveBlend = this.moveBlend;
    this.currPunchTimer = this.punchTimer;
    this.currStaggerTimer = this.staggerTimer;
    this.currRecoveryTimer = this.recoveryTimer;
    this.currElbowLagL = this.elbowLagL;
    this.currElbowLagR = this.elbowLagR;
    this.currKneeLagL = this.kneeLagL;
    this.currKneeLagR = this.kneeLagR;
  }

  public get isGrabbing(): boolean {
    return this.grabMode !== 'none';
  }

  public isPunchHitWindowActive(): boolean {
    return (
      this.alive &&
      this.punchPhase === 'strike' &&
      this.punchTimer >= 0.025 &&
      this.punchTimer <= this.punchStrikeDur * 0.85
    );
  }

  public getActivePunchWorldPos(out = vTmp): THREE.Vector3 {
    const handBone = this.bones.get(this.punchHand === 'L' ? 'Hand_L' : 'Hand_R');
    if (handBone) {
      handBone.getWorldPosition(out);
      return out;
    }
    const body = this.punchHand === 'L' ? this.armL : this.armR;
    const t = body.translation();
    const r = body.rotation();
    qTmp.set(r.x, r.y, r.z, r.w).normalize();
    out.copy(vHandLocal).applyQuaternion(qTmp);
    out.x += t.x;
    out.y += t.y;
    out.z += t.z;
    return out;
  }

  public stepPhysics(
    dt: number,
    input: InputState,
    floppiness: FloppinessConfig,
    arena: Arena,
    sound: SoundEngine,
    particles: Particles,
  ): void {
    if (!this.alive) return;

    // Clear persistent continuous forces on ALL bodies every tick (upright spinal support only applies when standing!)
    this.pelvis.resetForces(true);
    this.torso.resetForces(true);
    this.head.resetForces(true);
    this.armL.resetForces(true);
    this.armR.resetForces(true);

    this.idleClock += dt;
    const pos = this.pelvis.translation();
    if (pos.y < -8.0) {
      this.alive = false;
      this.chargeTime = 0;
      this.chargeRatio = 0;
      this.punchPhase = 'none';
      this.punchChargeRatio = 0;
      this.diveActiveTimer = 0;
      this.isGuarding = false;
      this.shikoAnimTimer = 0;
      if (this.throwAimArrow) this.throwAimArrow.visible = false;
      if (this.config.isPlayer) sound.stopCharge();
      sound.playKO();
      particles.spawnKOBurst(pos.x, -5.0, pos.z, this.config.color);
      return;
    }

    if (this.koMeter > 0 && this.stunTimer <= 0) {
      this.koMeter = Math.max(0, this.koMeter - dt * 0.18);
    }
    if (this.lastAttackerTimer > 0) {
      this.lastAttackerTimer = Math.max(0, this.lastAttackerTimer - dt);
      if (this.lastAttackerTimer <= 0) this.lastAttackerId = null;
    }
    if (this.hitFlashTimer > 0) {
      this.hitFlashTimer = Math.max(0, this.hitFlashTimer - dt);
    }
    if (this.hitJiggleTimer > 0) {
      this.hitJiggleTimer = Math.max(0, this.hitJiggleTimer - dt);
    }
    if (this.parryWindowTimer > 0) {
      this.parryWindowTimer = Math.max(0, this.parryWindowTimer - dt);
    }
    if (this.parrySuccessTimer > 0) {
      this.parrySuccessTimer = Math.max(0, this.parrySuccessTimer - dt);
    }
    if (this.buffTimer > 0) {
      this.buffTimer = Math.max(0, this.buffTimer - dt);
      if (this.buffTimer <= 0) {
        this.activeBuff = null;
      }
    }
    if (this.shikoAnimTimer > 0) {
      this.shikoAnimTimer = Math.max(0, this.shikoAnimTimer - dt);
      if (!this.shikoImpactFired && this.shikoAnimTimer <= 0.34) {
        this.shikoImpactFired = true;
        this.shikoImpactReady = true;
        this.triggerSquash(0.14);
      }
    }
    if (input.punchJustPressed) {
      this.punchBufferTimer = 0.16;
    } else if (this.punchBufferTimer > 0) {
      this.punchBufferTimer = Math.max(0, this.punchBufferTimer - dt);
    }
    if (input.jumpJustPressed) {
      this.jumpBufferTimer = 0.14;
    } else if (this.jumpBufferTimer > 0) {
      this.jumpBufferTimer = Math.max(0, this.jumpBufferTimer - dt);
    }

    // Apply Rooftop Wind Gust chaos force (reduced when guarding, giant, or iron-buffered!)
    if (Math.abs(this.externalWindX) > 0.01 || Math.abs(this.externalWindZ) > 0.01) {
      const resist =
        this.isGuarding || this.activeBuff === 'iron'
          ? 0.25
          : this.activeBuff === 'giant'
            ? 0.55
            : 1.0;
      this.pelvis.addForce(
        { x: this.externalWindX * resist, y: 0, z: this.externalWindZ * resist },
        true,
      );
      this.torso.addForce(
        { x: this.externalWindX * 0.45 * resist, y: 0, z: this.externalWindZ * 0.45 * resist },
        true,
      );
    }

    // Update true acceleration-driven secondary spring lag on forearms & knees
    this.stepSecondaryLimbSprings(dt);

    const rayOriginY = pos.y + 0.12;
    const ray = new RAPIER.Ray({ x: pos.x, y: rayOriginY, z: pos.z }, { x: 0, y: -1, z: 0 });
    const hit = this.world.castRay(ray, 1.45, true, undefined, RAY_TILE_FILTER);
    this.tileStateUnder = arena.getTileStateAt(pos.x, pos.z);

    let currentH = 99;
    if (hit !== null) {
      this.groundY = rayOriginY - hit.timeOfImpact;
      currentH = pos.y - this.groundY;
    }
    this.grounded =
      !this.isBeingCarried &&
      this.diveActiveTimer <= 0 &&
      hit !== null &&
      currentH <= 1.24 &&
      pos.y > -0.25 &&
      this.tileStateUnder === 'intact';

    if (this.grounded) {
      this.airborneTime = 0;
      this.coyoteTime = 0.28;
    } else {
      this.airborneTime += dt;
      this.coyoteTime = Math.max(0, this.coyoteTime - dt);
    }

    this.isTeeteringOnEdge =
      this.grounded &&
      this.stunTimer <= 0 &&
      this.grabMode === 'none' &&
      this.dashActiveTimer <= 0 &&
      arena.isNearDropEdge(pos.x, pos.z, 1.35);

    if (this.bodyImpactCooldown > 0) {
      this.bodyImpactCooldown = Math.max(0, this.bodyImpactCooldown - dt);
    }
    if (this.staggerTimer > 0) {
      this.staggerTimer = Math.max(0, this.staggerTimer - dt);
    }

    const lvPre = this.pelvis.linvel();
    const isHardLanding =
      this.bodyImpactCooldown <= 0 &&
      hit !== null &&
      this.prevPelvisVy < -3.2 &&
      ((this.grounded && !this.wasGrounded) ||
        ((this.stunTimer > 0 || this.thrownTimer > 0 || this.diveActiveTimer > 0) &&
          currentH < 0.7 &&
          lvPre.y > this.prevPelvisVy + 2.2));
    if (isHardLanding) {
      const thudPower = THREE.MathUtils.clamp((-this.prevPelvisVy - 2.4) / 9.5, 0.28, 1.15);
      sound.playBodyThud(thudPower);
      particles.spawnDust(pos.x, this.groundY + 0.04, pos.z, thudPower > 0.65 ? 6 : 3);
      this.triggerSquash(Math.min(0.085, thudPower * 0.075));
      this.bodyImpactCooldown = 0.28;
    } else if (this.grounded && !this.wasGrounded) {
      particles.spawnDust(pos.x, this.groundY + 0.04, pos.z, 2);
      this.triggerSquash(0.055);
    }
    this.wasGrounded = this.grounded;

    if (this.jumpCooldown > 0) this.jumpCooldown = Math.max(0, this.jumpCooldown - dt);
    if (this.dashCooldown > 0) this.dashCooldown = Math.max(0, this.dashCooldown - dt);
    if (this.dashActiveTimer > 0) {
      this.dashActiveTimer = Math.max(0, this.dashActiveTimer - dt);
      if (this.dashActiveTimer <= 0) this.hitSet.clear();
    }
    if (this.diveActiveTimer > 0) {
      this.diveActiveTimer = Math.max(0, this.diveActiveTimer - dt);
      if (this.diveActiveTimer <= 0) {
        this.hitSet.clear();
        // Quick hilarious belly-flop bounce recovery!
        this.stunTimer = Math.max(this.stunTimer, 0.38);
      }
    }
    if (this.throwAnimTimer > 0) {
      this.throwAnimTimer = Math.max(0, this.throwAnimTimer - dt);
    }
    if (this.thrownTimer > 0) {
      this.thrownTimer = Math.max(0, this.thrownTimer - dt);
      if (this.grounded && this.thrownTimer < 0.7) {
        this.thrownTimer = 0;
      }
    }
    if (this.punchCooldown > 0) this.punchCooldown = Math.max(0, this.punchCooldown - dt);
    if (this.punchComboResetTimer > 0) {
      this.punchComboResetTimer = Math.max(0, this.punchComboResetTimer - dt);
      if (this.punchComboResetTimer <= 0) this.punchComboStep = 0;
    }

    // --- STATE 1: BEING CARRIED OVERHEAD (Full 7-body dangling human ragdoll!) ---
    if (this.isBeingCarried) {
      this.chargeTime = 0;
      this.chargeRatio = 0;
      this.punchPhase = 'none';
      this.punchChargeRatio = 0;
      this.isReachingGrab = false;
      this.moveBlend = 0;
      if (this.config.isPlayer) sound.stopCharge();

      if (this.stunTimer > 0) {
        this.stunTimer = Math.max(0, this.stunTimer - dt);
        if (input.wiggleTap) this.stunTimer = Math.max(0, this.stunTimer - 0.16);
      }

      if (!this.wasRagdoll) {
        this.setHumanRagdollMode(true);
        this.wasRagdoll = true;
      }

      // Flailing kicking torque impulses on physical legs when carried!
      const k = Math.sin(this.idleClock * 13) * 0.45;
      this.legL.applyTorqueImpulse({ x: k * dt * 8, y: 0, z: 0 }, true);
      this.legR.applyTorqueImpulse({ x: -k * dt * 8, y: 0, z: 0 }, true);

      this.applyLimbSprings(floppiness, 0.03, input, dt);
      this.clampAll();
      this.prevPelvisVy = this.pelvis.linvel().y;
      return;
    }

    // --- STATE 2: STUNNED / KNOCKED DOWN — TRUE 7-BODY HUMAN RAGDOLL (HEAVY SPLAT, ZERO BALLOON BOUNCE!) ---
    if (this.stunTimer > 0) {
      this.stunTimer = Math.max(0, this.stunTimer - dt);
      this.staggerTimer = 0;
      this.chargeTime = 0;
      this.chargeRatio = 0;
      this.punchPhase = 'none';
      this.punchChargeRatio = 0;
      this.isReachingGrab = false;
      this.moveBlend = 0;
      if (this.config.isPlayer) sound.stopCharge();

      if (input.wiggleTap) {
        this.stunTimer = Math.max(0, this.stunTimer - 0.22);
        // Squirming human wriggle on concrete (trying to roll over & push up!)
        this.torso.applyTorqueImpulse(
          {
            x: (Math.random() - 0.5) * 2.1,
            y: (Math.random() - 0.5) * 2.4,
            z: (Math.random() - 0.5) * 2.1,
          },
          true,
        );
        this.legL.applyImpulse({ x: 0, y: 0.9, z: 0 }, true);
        this.legR.applyImpulse({ x: 0, y: 0.9, z: 0 }, true);
        if (hit !== null && currentH < 0.95) {
          this.pelvis.applyImpulse({ x: 0, y: 1.6, z: 0 }, true);
        }
      }

      if (!this.wasRagdoll) {
        this.setHumanRagdollMode(true);
        this.wasRagdoll = true;
      }

      // Heavy concrete splat friction: stops bowling-ball spinning so fallen Sumo settles flat like a human!
      if (hit !== null && currentH < 0.72) {
        const pav = this.pelvis.angvel();
        this.pelvis.setAngvel({ x: pav.x * 0.88, y: pav.y * 0.9, z: pav.z * 0.88 }, true);
        const tav = this.torso.angvel();
        this.torso.setAngvel({ x: tav.x * 0.88, y: tav.y * 0.9, z: tav.z * 0.88 }, true);

        // Skidding dust trail when sliding across concrete after getting knocked out!
        const slideSpeed = Math.hypot(lvPre.x, lvPre.z);
        if (slideSpeed > 2.6) {
          this.skidDustClock += dt;
          if (this.skidDustClock >= 0.07) {
            this.skidDustClock = 0;
            particles.spawnDust(pos.x, this.groundY + 0.05, pos.z, 2);
          }
        }
      }
      this.isGuarding = false;

      // Almost-zero springs so all 7 body parts flop, fold, splay & drag completely organically!
      this.applyLimbSprings(floppiness, 0.015, input, dt);
      this.clampAll();
      this.prevPelvisVy = this.pelvis.linvel().y;
      return;
    }

    // --- STATE 3: FLYING SUMO BELLY-FLOP DIVE ---
    if (this.diveActiveTimer > 0) {
      if (!this.wasRagdoll) {
        this.setHumanRagdollMode(true);
        this.wasRagdoll = true;
      }
      // Horizontal Superman belly-flop orientation!
      eulerTmp.set(1.25, this.facingYaw, 0, 'YXZ');
      qTmp.setFromEuler(eulerTmp);
      applyOrientationSpring(this.pelvis, qTmp, 16, 0.8, 160, dt);
      this.applyLimbSprings(floppiness, 0.45, input, dt);
      this.clampAll();
      this.prevPelvisVy = this.pelvis.linvel().y;
      return;
    }

    // --- STATE 4: CLUMSY WOBBLY STAND-UP FROM FLOOR ---
    if (this.wasRagdoll) {
      this.setHumanRagdollMode(false);
      this.wasRagdoll = false;
      this.recoveryTimer = 0;
    }
    if (this.recoveryTimer < RECOVERY_DURATION) {
      this.recoveryTimer = Math.min(RECOVERY_DURATION, this.recoveryTimer + dt);
    }
    const recoveryBlend = this.recoveryTimer / RECOVERY_DURATION;

    // Movement input
    let mx = input.moveX;
    let mz = input.moveZ;
    const moveMag = Math.hypot(mx, mz);
    if (moveMag > 1e-4) {
      const inv = moveMag > 1 ? 1 / moveMag : 1;
      mx *= inv;
      mz *= inv;
      const targetYaw = Math.atan2(mx, mz);
      const diff = shortestAngleDiff(this.facingYaw, targetYaw);
      const turnSpeed =
        this.punchPhase === 'strike'
          ? 2.8
          : this.grabMode === 'carry'
            ? 3.8
            : this.grabMode === 'hug'
              ? 4.2
              : 5.6;
      this.facingYaw += diff * Math.min(1, dt * turnSpeed);
    }
    const clampedMove = Math.min(1, moveMag);

    // --- YOKOZUNA SHIKO EARTHQUAKE ULTIMATE (Press Q when Rage 100%!) ---
    if (
      input.ultimatePressed &&
      this.rageMeter >= 1.0 &&
      this.grounded &&
      this.grabMode === 'none' &&
      this.shikoAnimTimer <= 0
    ) {
      this.rageMeter = 0;
      this.shikoAnimTimer = 0.62;
      this.shikoImpactReady = false;
      this.shikoImpactFired = false;
      this.punchPhase = 'none';
      this.punchChargeRatio = 0;
      this.chargeTime = 0;
      this.chargeRatio = 0;
      this.isGuarding = false;
      this.hitFlashTimer = 0.28;
      this.hitFlashDuration = 0.28;
      this.hitFlashIsGold = true;
      if (this.config.isPlayer) sound.stopCharge();
      sound.playLift();
    }

    // --- SUMO GUARD & PERFECT PARRY (Hold F = Brace, Tap F right on impact = Perfect Parry!) ---
    const canGuard =
      this.grounded &&
      this.grabMode === 'none' &&
      this.dashActiveTimer <= 0 &&
      this.punchPhase === 'none' &&
      this.throwAnimTimer <= 0 &&
      this.shikoAnimTimer <= 0 &&
      this.staggerTimer <= 0;

    if (input.guardJustPressed && canGuard) {
      this.parryWindowTimer = 0.24;
    }
    this.isGuarding = input.guardHeld && canGuard;

    // --- JUMP (Shift / C, with crisp 0.14s input buffer) & MID-AIR FLYING BELLY-FLOP DIVE! ---
    if (
      this.jumpBufferTimer > 0 &&
      (this.grounded || this.coyoteTime > 0) &&
      this.jumpCooldown <= 0 &&
      this.grabMode !== 'hug' &&
      this.shikoAnimTimer <= 0
    ) {
      this.jumpBufferTimer = 0;
      this.isGuarding = false;
      this.performJump(sound, particles);
    } else if (
      !this.grounded &&
      this.airborneTime > 0.1 &&
      this.grabMode === 'none' &&
      this.diveActiveTimer <= 0 &&
      (input.punchJustPressed || input.dashHeld)
    ) {
      this.performBellyFlopDive(sound, particles);
      return;
    }

    this.isReachingGrab =
      input.grabHeld &&
      !this.isGuarding &&
      this.shikoAnimTimer <= 0 &&
      this.grabMode === 'none' &&
      this.dashActiveTimer <= 0 &&
      this.punchPhase === 'none' &&
      this.throwAnimTimer <= 0;

    // --- PUNCH / SLAP / DOUBLE-PALM TSUPPARI ---
    this.stepPunchState(dt, input, sound, particles);

    // --- CHARGE & SUMO TACHIAI DASH ---
    const canDash =
      (this.grounded || this.coyoteTime > 0) &&
      !this.isGuarding &&
      this.shikoAnimTimer <= 0 &&
      this.dashCooldown <= 0 &&
      this.dashActiveTimer <= 0 &&
      this.grabMode === 'none' &&
      this.punchPhase === 'none' &&
      this.throwAnimTimer <= 0;

    if (input.dashHeld && canDash) {
      if (!this.wasDashHeld && this.config.isPlayer) {
        sound.startCharge();
      }
      this.chargeTime += dt;
      this.chargeRatio = Math.min(1, this.chargeTime / MAX_CHARGE);
      if (this.config.isPlayer) {
        sound.updateCharge(this.chargeRatio);
      }
      if (!this.grounded && this.coyoteTime > 0) {
        this.chargeRatio = 0.55;
        this.fireDash(sound, particles);
      } else if (this.chargeTime >= AUTO_RELEASE_CHARGE) {
        this.fireDash(sound, particles);
      }
    } else if (this.wasDashHeld && this.chargeTime > 0) {
      if ((this.grounded || this.coyoteTime > 0) && this.grabMode === 'none') {
        this.fireDash(sound, particles);
      } else {
        this.chargeTime = 0;
        this.chargeRatio = 0;
        if (this.config.isPlayer) sound.stopCharge();
      }
    } else {
      this.chargeTime = 0;
      this.chargeRatio = 0;
    }
    this.wasDashHeld = input.dashHeld;

    // --- WEIGHTY, LIQUID-SMOOTH SUMO LOCOMOTION (DISTRIBUTED FORCE -> ZERO HORIZONTAL JOINT SAWTOOTH!) ---
    const lv = this.pelvis.linvel();
    const tv = this.torso.linvel();
    const hv = this.head.linvel();
    const mP = this.pelvis.mass();
    const mT = this.torso.mass();
    const mH = this.head.mass();
    const mCore = mP + mT + mH;
    const comVx = (lv.x * mP + tv.x * mT + hv.x * mH) / mCore;
    const comVz = (lv.z * mP + tv.z * mT + hv.z * mH) / mCore;
    const horizSpeed = Math.hypot(comVx, comVz);
    const targetMoveBlend = this.grounded ? Math.min(1, horizSpeed / 2.2) : 0;
    this.moveBlend += (targetMoveBlend - this.moveBlend) * Math.min(1, dt * 8.5);

    if (this.grounded && this.dashActiveTimer <= 0) {
      const spicyBoost = this.activeBuff === 'spicy' ? 1.38 : 1.0;
      let maxSpeed = 3.85 * spicyBoost;
      if (this.shikoAnimTimer > 0) maxSpeed = 0.6;
      else if (this.isGuarding) maxSpeed = 1.65;
      else if (this.staggerTimer > 0) maxSpeed = 1.65;
      else if (this.recoveryTimer < RECOVERY_DURATION * 0.6) maxSpeed = 1.25;
      else if (this.chargeTime > 0) maxSpeed = 1.45;
      else if (this.punchPhase === 'windup') maxSpeed = this.punchIsHeavy ? 1.55 : 2.15;
      else if (this.punchPhase === 'strike') maxSpeed = 2.25;
      else if (this.isBeingGrabbed) maxSpeed = 1.75;
      else if (this.grabMode === 'carry') maxSpeed = 2.65 * spicyBoost;
      else if (this.grabMode === 'hug') maxSpeed = 2.15 * spicyBoost;
      else if (this.isReachingGrab) maxSpeed = 3.3 * spicyBoost;

      const desiredVx = mx * maxSpeed;
      const desiredVz = mz * maxSpeed;
      // Smooth continuous acceleration force distributed by exact body mass -> ZERO sawtooth yank!
      const accelRate =
        this.staggerTimer > 0
          ? 3.2
          : clampedMove > 0.08
            ? this.chargeTime > 0
              ? 7.5
              : 10.5
            : 10.0;
      const ax = (desiredVx - comVx) * accelRate;
      const az = (desiredVz - comVz) * accelRate;
      const massGain = this.totalMass / mCore;
      this.pelvis.addForce({ x: ax * mP * massGain, y: 0, z: az * mP * massGain }, true);
      this.torso.addForce({ x: ax * mT * massGain, y: 0, z: az * mT * massGain }, true);
      this.head.addForce({ x: ax * mH * massGain, y: 0, z: az * mH * massGain }, true);
    } else if (!this.grounded) {
      this.pelvis.addForce({ x: mx * 7.5, y: 0, z: mz * 7.5 }, true);
    }

    if (this.grounded && horizSpeed > 0.26) {
      const freq = Math.max(3.8, Math.min(9.8, horizSpeed * 2.4));
      this.walkPhase += dt * freq;
      // Sync footstep dust directly to actual bare-foot plant moments!
      const footSign = Math.sin(this.walkPhase) >= 0 ? 1 : -1;
      if (footSign !== this.prevFootSign) {
        this.prevFootSign = footSign;
        particles.spawnDust(pos.x, this.groundY + 0.03, pos.z, this.activeBuff === 'giant' ? 3 : 1);
      }
    } else {
      this.walkPhase += dt * 0.85;
    }

    // Skidding dust while staggered backward after taking a punch!
    if (this.staggerTimer > 0 && this.grounded && horizSpeed > 1.8) {
      this.skidDustClock += dt;
      if (this.skidDustClock >= 0.08) {
        this.skidDustClock = 0;
        particles.spawnDust(pos.x, this.groundY + 0.04, pos.z, 2);
      }
    }

    // Rising energy sparks during Dash/Heavy Charge, Spicy Turbo, or Full Rage (replaces old ground circle!)
    const activeCharge = Math.max(this.chargeRatio, this.punchIsHeavy ? this.punchChargeRatio : 0);
    if (
      activeCharge > 0.08 ||
      this.activeBuff === 'spicy' ||
      this.rageMeter >= 1.0 ||
      this.shikoAnimTimer > 0
    ) {
      this.trailSparkClock += dt;
      const interval = activeCharge > 0.08 || this.shikoAnimTimer > 0 ? 0.065 : 0.13;
      if (this.trailSparkClock >= interval) {
        this.trailSparkClock = 0;
        const sparkCol =
          this.shikoAnimTimer > 0 || this.rageMeter >= 1.0
            ? 0xfacc15
            : this.activeBuff === 'spicy'
              ? 0xf97316
              : this.punchIsHeavy
                ? 0xfef08a
                : this.config.color;
        particles.spawnTrailSpark(pos.x, this.groundY + 0.35, pos.z, sparkCol);
      }
    }

    // --- CRITICALLY DAMPED GROUNDED LEG SUSPENSION (EXACT SOLE CONTACT, ZERO FLOATING!) ---
    if (this.grounded && this.thrownTimer <= 0 && this.jumpCooldown < JUMP_COOLDOWN - 0.14) {
      const getUpHeightFactor =
        recoveryBlend < 0.45
          ? THREE.MathUtils.lerp(0.68, 0.84, recoveryBlend / 0.45)
          : THREE.MathUtils.lerp(0.84, 1.0, (recoveryBlend - 0.45) / 0.55);

      let targetH = RIDE_HEIGHT * getUpHeightFactor;
      // Weight-transfer stride compression (dips DOWN -2.6cm on wide stance so bare feet stay GLUED to concrete!)
      targetH -= 0.026 * Math.pow(Math.sin(this.walkPhase), 2) * this.moveBlend;
      // Subtle calm breathing settle (±5mm only — never hovers!)
      targetH += Math.sin(this.idleClock * 2.2 + this.config.id) * 0.005 * (1 - this.moveBlend);

      if (this.staggerTimer > 0) {
        targetH -= 0.068 * (this.staggerTimer / this.staggerDuration);
      } else if (this.shikoAnimTimer > 0) {
        targetH += this.shikoAnimTimer > 0.34 ? 0.04 : -0.11;
      } else if (this.isGuarding) {
        targetH -= 0.095;
      } else if (this.chargeTime > 0) {
        targetH -= 0.13 * this.chargeRatio;
      } else if (this.punchPhase === 'windup') {
        if (this.punchVariant === 'tsuppari') targetH -= 0.13;
        else if (this.punchVariant === 'uppercut') targetH -= 0.085;
        else targetH -= this.punchIsHeavy ? 0.1 * this.punchChargeRatio : 0.04;
      } else if (this.punchPhase === 'strike' && this.punchVariant === 'tsuppari') {
        targetH += 0.01;
      } else if (this.grabMode === 'hug') {
        targetH -= 0.075;
      } else if (this.grabMode === 'carry') {
        targetH -= 0.035;
      }

      const hErr = targetH - currentH;
      const hoverScale = Math.max(0.45, recoveryBlend);
      // Distribute anti-gravity spinal posture support across torso, head & arms while standing upright
      // so -32 m/s^2 gravity NEVER collapses the torso upside-down over the waist joint!
      // (Cleared immediately via resetForces() whenever stunned, airborne, thrown, or diving -> 100% heavy gravity!)
      const spineSupport = hoverScale * (this.staggerTimer > 0 ? 0.82 : 1.0);
      const tLift = this.torso.mass() * GRAVITY_MAG * 0.96 * spineSupport;
      const hLift = this.head.mass() * GRAVITY_MAG * 0.96 * spineSupport;
      const aLift = this.armL.mass() * GRAVITY_MAG * 0.82 * spineSupport;
      const hoverKp = 320 * hoverScale;
      const hoverKd = 62 * hoverScale;
      const rawPelvisFy =
        (this.totalMass * GRAVITY_MAG * hoverScale - tLift - hLift - 2 * aLift) +
        hErr * hoverKp -
        lv.y * hoverKd;
      const clampedPelvisFy = THREE.MathUtils.clamp(rawPelvisFy, -95, 420);
      this.pelvis.addForce({ x: 0, y: clampedPelvisFy, z: 0 }, true);
      this.torso.addForce({ x: 0, y: tLift, z: 0 }, true);
      this.head.addForce({ x: 0, y: hLift, z: 0 }, true);
      this.armL.addForce({ x: 0, y: aLift, z: 0 }, true);
      this.armR.addForce({ x: 0, y: aLift, z: 0 }, true);
    }

    // --- PROUD UPRIGHT PELVIS SPRING + STAGGER REEL + CLUMSY GET-UP WOBBLE ---
    let forwardLean = 0.04 * this.moveBlend;
    let waddleRoll = Math.cos(this.walkPhase) * floppiness.waddleAmp * this.moveBlend;
    let uprightScale = recoveryBlend;

    if (this.staggerTimer > 0) {
      const stRatio = this.staggerTimer / this.staggerDuration;
      // Project hit direction into fighter local axes so he genuinely reels AWAY from the slap!
      const fwdX = Math.sin(this.facingYaw);
      const fwdZ = Math.cos(this.facingYaw);
      const hitAlongFwd = this.staggerDirX * fwdX + this.staggerDirZ * fwdZ;
      forwardLean = hitAlongFwd * 0.36 * stRatio;
      waddleRoll =
        this.staggerSide * 0.22 * stRatio + Math.sin(this.idleClock * 18) * 0.12 * stRatio;
      uprightScale *= 0.68;
    } else if (recoveryBlend < 1.0) {
      // Stage 1: lean forward pushing off floor; Stage 2: shaky balance wobble standing up!
      if (recoveryBlend < 0.45) {
        forwardLean = 0.36 * (1 - recoveryBlend / 0.45);
      } else {
        const wProg = (recoveryBlend - 0.45) / 0.55;
        waddleRoll += Math.sin(wProg * Math.PI * 2) * 0.18 * (1 - wProg);
      }
    } else if (this.dashActiveTimer > 0) {
      forwardLean = 0.22;
    } else if (this.throwAnimTimer > 0) {
      forwardLean = 0.2 * (this.throwAnimTimer / THROW_ANIM_DURATION);
    } else if (this.chargeTime > 0) {
      forwardLean = -0.08 * this.chargeRatio;
    } else if (this.grabMode === 'carry') {
      forwardLean = -0.09;
      waddleRoll = waddleRoll * 1.18 + Math.sin(this.idleClock * 4.8 + this.config.id) * 0.11;
    } else if (this.isReachingGrab || this.grabMode === 'hug') {
      forwardLean = 0.1;
      if (this.grabMode === 'hug') {
        waddleRoll += Math.sin(this.idleClock * 6.5 + this.config.id) * 0.08;
      }
    } else if (this.punchPhase === 'strike') {
      forwardLean = this.punchVariant === 'tsuppari' ? 0.16 : 0.11;
    } else if (this.isTeeteringOnEdge) {
      forwardLean = -0.14;
      waddleRoll += Math.sin(this.idleClock * 9.5) * 0.15;
    } else if (this.moveBlend < 0.1) {
      // Subtle relaxed Sumo idle weight-shift left/right!
      waddleRoll += Math.sin(this.idleClock * 1.45 + this.config.id * 2.1) * 0.032;
    }

    eulerTmp.set(forwardLean, this.facingYaw, waddleRoll, 'YXZ');
    qTmp.setFromEuler(eulerTmp);
    applyOrientationSpring(
      this.pelvis,
      qTmp,
      floppiness.pelvisKp * uprightScale,
      floppiness.pelvisKd,
      550,
      dt,
    );

    this.applyLimbSprings(floppiness, recoveryBlend, input, dt);
    this.clampAll();
    this.prevPelvisVy = this.pelvis.linvel().y;
  }

  private stepSecondaryLimbSprings(dt: number): void {
    const alAv = this.armL.angvel();
    const arAv = this.armR.angvel();
    const llAv = this.legL.angvel();
    const lrAv = this.legR.angvel();
    const isLimp = this.stunTimer > 0 || this.isBeingCarried || this.thrownTimer > 0;
    const armGain = isLimp ? 0.085 : 0.042;
    const armLim = isLimp ? 0.85 : 0.42;

    const targetElbowL = THREE.MathUtils.clamp((alAv.x + alAv.z) * armGain, -armLim, armLim);
    const targetElbowR = THREE.MathUtils.clamp((arAv.x - arAv.z) * armGain, -armLim, armLim);
    const targetKneeL = THREE.MathUtils.clamp(
      0.34 + Math.hypot(llAv.x, llAv.z) * 0.13,
      0.08,
      1.5,
    );
    const targetKneeR = THREE.MathUtils.clamp(
      0.34 + Math.hypot(lrAv.x, lrAv.z) * 0.13,
      0.08,
      1.5,
    );

    const k = 46;
    const d = 7.4;
    this.elbowLagVelL += ((targetElbowL - this.elbowLagL) * k - this.elbowLagVelL * d) * dt;
    this.elbowLagL = THREE.MathUtils.clamp(this.elbowLagL + this.elbowLagVelL * dt, -0.85, 0.85);

    this.elbowLagVelR += ((targetElbowR - this.elbowLagR) * k - this.elbowLagVelR * d) * dt;
    this.elbowLagR = THREE.MathUtils.clamp(this.elbowLagR + this.elbowLagVelR * dt, -0.85, 0.85);

    this.kneeLagVelL += ((targetKneeL - this.kneeLagL) * 38 - this.kneeLagVelL * 6.0) * dt;
    this.kneeLagL = THREE.MathUtils.clamp(this.kneeLagL + this.kneeLagVelL * dt, 0.05, 1.6);

    this.kneeLagVelR += ((targetKneeR - this.kneeLagR) * 38 - this.kneeLagVelR * 6.0) * dt;
    this.kneeLagR = THREE.MathUtils.clamp(this.kneeLagR + this.kneeLagVelR * dt, 0.05, 1.6);
  }

  private performJump(sound: SoundEngine, particles: Particles): void {
    // Calibrated for -32 m/s^2 gravity: crisp weighty ~0.70s hop, ZERO floaty moon hang-time!
    const jumpVel = this.grabMode === 'carry' ? 8.8 : 11.4;
    for (const b of this.getAllBodies()) {
      const bv = b.linvel();
      b.setLinvel({ x: bv.x, y: Math.max(bv.y, jumpVel), z: bv.z }, true);
    }
    this.jumpCooldown = JUMP_COOLDOWN;
    this.coyoteTime = 0;
    this.grounded = false;
    this.triggerSquash(0.08);
    const p = this.pelvis.translation();
    particles.spawnDust(p.x, this.groundY + 0.04, p.z, 5);
    sound.playLift();
  }

  private performBellyFlopDive(sound: SoundEngine, particles: Particles): void {
    const dirX = Math.sin(this.facingYaw);
    const dirZ = Math.cos(this.facingYaw);
    for (const b of this.getAllBodies()) {
      b.setLinvel({ x: dirX * 11.4, y: 3.8, z: dirZ * 11.4 }, true);
    }
    this.diveActiveTimer = 0.54;
    this.dashPower = 0.88;
    this.hitSet.clear();
    this.punchPhase = 'none';
    this.chargeTime = 0;
    this.chargeRatio = 0;
    this.triggerSquash(0.085);
    const p = this.pelvis.translation();
    particles.spawnDust(p.x, p.y, p.z, 5);
    sound.playDash();
  }

  private stepPunchState(
    dt: number,
    input: InputState,
    sound: SoundEngine,
    particles: Particles,
  ): void {
    if (
      this.grabMode !== 'none' ||
      this.dashActiveTimer > 0 ||
      this.throwAnimTimer > 0 ||
      this.isGuarding ||
      this.shikoAnimTimer > 0 ||
      this.staggerTimer > 0.14
    ) {
      this.punchPhase = 'none';
      this.punchChargeRatio = 0;
      this.punchIsDoublePalm = false;
      return;
    }

    if (this.punchPhase === 'none') {
      this.punchChargeRatio = 0;
      if (this.punchBufferTimer > 0 && this.punchCooldown <= 0 && this.chargeTime <= 0) {
        this.punchBufferTimer = 0;
        this.punchPhase = 'windup';
        this.punchTimer = 0;
        this.punchChargeTime = 0;
        this.punchIsHeavy = false;
        // Cycle 3 distinct authentic Sumo combo attacks!
        if (this.punchComboStep === 0) {
          this.punchVariant = 'hook';
          this.punchHand = 'R';
          this.punchIsDoublePalm = false;
        } else if (this.punchComboStep === 1) {
          this.punchVariant = 'uppercut';
          this.punchHand = 'L';
          this.punchIsDoublePalm = false;
        } else {
          this.punchVariant = 'tsuppari';
          this.punchHand = 'R';
          this.punchIsDoublePalm = true;
        }
      }
      return;
    }

    this.punchTimer += dt;

    if (this.punchPhase === 'windup') {
      if (input.punchHeld) {
        this.punchChargeTime += dt;
        if (this.punchChargeTime >= PUNCH_HEAVY_THRESHOLD) {
          this.punchIsHeavy = true;
          this.punchVariant = 'haymaker';
          this.punchIsDoublePalm = false;
          this.punchChargeRatio = Math.min(
            1,
            (this.punchChargeTime - PUNCH_HEAVY_THRESHOLD) /
              (PUNCH_HEAVY_MAX - PUNCH_HEAVY_THRESHOLD),
          );
        }
      }

      const released = !input.punchHeld && this.punchTimer >= PUNCH_MIN_WINDUP;
      const autoFire = this.punchChargeTime >= PUNCH_HEAVY_AUTORELEASE;
      if (released || autoFire) {
        this.firePunch(sound, particles);
      }
      return;
    }

    if (this.punchPhase === 'strike') {
      if (this.punchTimer >= this.punchStrikeDur) {
        this.punchPhase = 'recover';
        this.punchTimer = 0;
      }
      return;
    }

    if (this.punchPhase === 'recover') {
      if (this.punchTimer >= this.punchRecoverDur) {
        this.punchPhase = 'none';
        this.punchTimer = 0;
        this.punchChargeRatio = 0;
        this.punchIsDoublePalm = false;
        this.punchCooldown = this.activeBuff === 'spicy' ? 0.05 : 0.12;
      }
    }
  }

  private firePunch(sound: SoundEngine, particles: Particles): void {
    const isFinisher = !this.punchIsHeavy && this.punchVariant === 'tsuppari';
    const heavyBonus = this.punchIsHeavy ? 1 + this.punchChargeRatio * 0.35 : 1;
    this.punchPower = this.punchIsHeavy
      ? 1.0 * heavyBonus
      : isFinisher
        ? 0.86
        : this.punchVariant === 'uppercut'
          ? 0.62
          : 0.56;
    this.punchStrikeDur = this.punchIsHeavy ? 0.32 : isFinisher ? 0.28 : 0.23;
    this.punchRecoverDur = this.punchIsHeavy ? 0.28 : 0.18;
    this.punchPhase = 'strike';
    this.punchTimer = 0;
    this.punchHitSet.clear();

    const dirX = Math.sin(this.facingYaw);
    const dirZ = Math.cos(this.facingYaw);
    const stepImpulse = this.punchIsHeavy ? 8.2 * heavyBonus : isFinisher ? 6.4 : 3.4;

    // Strictly grounded forward step drive (ZERO upward balloon hop!)
    if (this.grounded) {
      this.pelvis.applyImpulse(
        {
          x: dirX * stepImpulse,
          y: 0,
          z: dirZ * stepImpulse,
        },
        true,
      );
    }

    if (isFinisher) {
      this.armL.applyImpulse({ x: dirX * 4.4, y: 0.5, z: dirZ * 4.4 }, true);
      this.armR.applyImpulse({ x: dirX * 4.4, y: 0.5, z: dirZ * 4.4 }, true);
    } else {
      const twistSign = this.punchHand === 'R' ? -1 : 1;
      const torqueMag = this.punchIsHeavy ? 10.2 : this.punchVariant === 'uppercut' ? 6.6 : 6.0;
      this.torso.applyTorqueImpulse({ x: 0, y: twistSign * torqueMag, z: 0 }, true);

      const activeArm = this.punchHand === 'L' ? this.armL : this.armR;
      const armWhip = this.punchIsHeavy ? 5.6 : 3.6;
      const armUp = this.punchVariant === 'uppercut' ? 1.8 : this.punchIsHeavy ? 0.8 : 0.25;
      activeArm.applyImpulse({ x: dirX * armWhip, y: armUp, z: dirZ * armWhip }, true);
    }

    this.triggerSquash(this.punchIsHeavy ? 0.085 : isFinisher ? 0.075 : 0.045);
    const p = this.pelvis.translation();
    particles.spawnDust(
      p.x - dirX * 0.25,
      this.groundY + 0.03,
      p.z - dirZ * 0.25,
      this.punchIsHeavy || isFinisher ? 4 : 2,
    );
    sound.playPunchSwing(this.punchIsHeavy || isFinisher);

    this.punchComboStep = this.punchIsHeavy || isFinisher ? 0 : (this.punchComboStep + 1) % 3;
    this.punchComboResetTimer = 1.45;
  }

  private fireDash(sound: SoundEngine, particles: Particles): void {
    const power = 0.42 + 0.58 * this.chargeRatio;
    const dirX = Math.sin(this.facingYaw);
    const dirZ = Math.cos(this.facingYaw);

    const impulseMag = 14.2 + this.chargeRatio * 15.8;
    // Heavy grounded Tachiai charge (only lifts if coyote-saving off edge!)
    const extraSaveLift = !this.grounded && this.coyoteTime > 0 ? 5.2 : 0.4;
    this.pelvis.applyImpulse(
      {
        x: dirX * impulseMag,
        y: extraSaveLift,
        z: dirZ * impulseMag,
      },
      true,
    );
    this.torso.applyImpulse(
      { x: dirX * impulseMag * 0.28, y: 0.2, z: dirZ * impulseMag * 0.28 },
      true,
    );
    this.head.applyImpulse(
      { x: dirX * impulseMag * 0.14, y: 0.1, z: dirZ * impulseMag * 0.14 },
      true,
    );

    this.dashActiveTimer = DASH_ACTIVE_DURATION;
    this.dashPower = power;
    this.dashCooldown = this.activeBuff === 'spicy' ? DASH_COOLDOWN * 0.55 : DASH_COOLDOWN;
    this.coyoteTime = 0;
    this.chargeTime = 0;
    this.chargeRatio = 0;
    this.hitSet.clear();
    this.triggerSquash(0.08);

    const p = this.pelvis.translation();
    particles.spawnDust(p.x - dirX * 0.35, this.groundY + 0.03, p.z - dirZ * 0.35, 6);
    sound.playDash();
  }

  public playThrowAnimation(isOverhead: boolean): void {
    this.throwAnimTimer = THROW_ANIM_DURATION;
    this.throwWasOverhead = isOverhead;
    this.punchPhase = 'none';
    this.punchChargeRatio = 0;
    this.punchIsDoublePalm = false;
    this.triggerSquash(0.085);

    const dirX = Math.sin(this.facingYaw);
    const dirZ = Math.cos(this.facingYaw);
    this.torso.applyImpulse({ x: dirX * 4.4, y: 0.4, z: dirZ * 4.4 }, true);
    this.pelvis.applyImpulse({ x: -dirX * 2.4, y: 0, z: -dirZ * 2.4 }, true);
  }

  /**
   * Launches all 7 physical human ragdoll bodies with realistic upper-body tumble & splaying legs!
   */
  public launchFromThrow(
    dirX: number,
    dirZ: number,
    speed: number,
    liftY: number,
    stunDuration: number,
  ): void {
    const bodies = this.getAllBodies();
    for (const b of bodies) {
      b.setLinvel(
        {
          x: dirX * speed + (Math.random() - 0.5) * 0.8,
          y: liftY,
          z: dirZ * speed + (Math.random() - 0.5) * 0.8,
        },
        true,
      );
    }

    // Gentle authentic human arc-tumble (NOT high-speed soccer-ball spin!)
    const pitchAxisX = -dirZ;
    const pitchAxisZ = dirX;
    this.torso.setAngvel(
      { x: pitchAxisX * 3.8, y: (Math.random() - 0.5) * 2.8, z: pitchAxisZ * 3.8 },
      true,
    );
    this.pelvis.setAngvel(
      { x: pitchAxisX * 2.6, y: (Math.random() - 0.5) * 2.2, z: pitchAxisZ * 2.6 },
      true,
    );
    // Splay arms & legs comically outward in mid-air!
    this.armL.applyImpulse({ x: -dirZ * 1.4, y: 1.4, z: dirX * 1.4 }, true);
    this.armR.applyImpulse({ x: dirZ * 1.4, y: 1.4, z: -dirX * 1.4 }, true);
    this.legL.applyImpulse({ x: -dirZ * 1.2, y: -0.6, z: dirX * 1.2 }, true);
    this.legR.applyImpulse({ x: dirZ * 1.2, y: -0.6, z: -dirX * 1.2 }, true);

    this.isBeingGrabbed = false;
    this.isBeingCarried = false;
    this.chargeTime = 0;
    this.chargeRatio = 0;
    this.punchPhase = 'none';
    this.punchChargeRatio = 0;
    this.punchIsDoublePalm = false;
    this.dashActiveTimer = 0;
    this.diveActiveTimer = 0;
    this.thrownTimer = 1.25;
    this.stunTimer = Math.max(this.stunTimer, stunDuration);
    this.staggerTimer = 0;
    this.koMeter = 0;
    this.triggerSquash(0.09);
  }

  private applyLimbSprings(
    floppiness: FloppinessConfig,
    scale: number,
    _input: InputState,
    dt: number,
  ): void {
    const pr = this.pelvis.rotation();
    qPelvis.set(pr.x, pr.y, pr.z, pr.w).normalize();

    const recovProg = this.recoveryTimer / RECOVERY_DURATION;
    let torsoYawOffset = -Math.sin(this.walkPhase) * 0.16 * this.moveBlend;
    let torsoExtraPitch = 0.05 * this.moveBlend;
    let torsoExtraRoll = 0;

    if (this.staggerTimer > 0) {
      const stRatio = this.staggerTimer / this.staggerDuration;
      torsoExtraPitch = -0.34 * stRatio;
      torsoYawOffset = this.staggerSide * 0.44 * stRatio;
      torsoExtraRoll = this.staggerSide * 0.24 * stRatio;
    } else if (recovProg < 0.48) {
      // Stage 1 clumsy get-up: lean forward pushing chest up off concrete!
      torsoExtraPitch = 0.42 * (1 - recovProg / 0.48);
      torsoYawOffset = Math.sin(recovProg * Math.PI * 3) * 0.16;
    } else if (this.shikoAnimTimer > 0) {
      // Dramatic Yokozuna Shiko Stomp: torso leans opposite raised right leg, then slams forward!
      if (this.shikoAnimTimer > 0.34) {
        torsoExtraPitch = -0.18;
        torsoExtraRoll = -0.26;
      } else {
        torsoExtraPitch = 0.24;
        torsoExtraRoll = 0;
      }
      torsoYawOffset = 0;
    } else if (this.isGuarding) {
      torsoExtraPitch = 0.14;
      torsoYawOffset = 0;
    } else if (this.chargeTime > 0) {
      torsoExtraPitch = 0.26 * this.chargeRatio;
      torsoYawOffset = 0;
    } else if (this.throwAnimTimer > 0) {
      const prog = 1 - this.throwAnimTimer / THROW_ANIM_DURATION;
      torsoExtraPitch = THREE.MathUtils.lerp(-0.24, 0.42, Math.min(1, prog * 2.1));
      torsoYawOffset = 0;
    } else if (this.grabMode === 'carry') {
      torsoExtraPitch = -0.17;
      torsoYawOffset *= 0.45;
    } else if (this.grabMode === 'hug' || this.isReachingGrab) {
      torsoExtraPitch = 0.15;
      torsoYawOffset *= 0.4;
    } else if (this.punchPhase === 'windup') {
      if (this.punchVariant === 'tsuppari') {
        torsoYawOffset = 0;
        torsoExtraPitch = -0.18;
      } else if (this.punchVariant === 'uppercut') {
        torsoYawOffset = -0.56;
        torsoExtraPitch = 0.22;
        torsoExtraRoll = -0.18;
      } else if (this.punchVariant === 'haymaker') {
        const side = this.punchHand === 'R' ? 1 : -1;
        torsoYawOffset = side * (0.78 + 0.34 * this.punchChargeRatio);
        torsoExtraPitch = -0.16 - 0.12 * this.punchChargeRatio;
        torsoExtraRoll = side * 0.14;
      } else {
        // Right sweeping Harite slap windup
        torsoYawOffset = 0.64;
        torsoExtraPitch = -0.06;
      }
    } else if (this.punchPhase === 'strike') {
      const snap = easeOutBack(Math.min(1, this.punchTimer / (this.punchStrikeDur * 0.5)));
      if (this.punchVariant === 'tsuppari') {
        torsoYawOffset = 0;
        torsoExtraPitch = 0.28 * snap;
      } else if (this.punchVariant === 'uppercut') {
        torsoYawOffset = 0.62 * snap;
        torsoExtraPitch = THREE.MathUtils.lerp(0.18, -0.14, Math.min(1, snap));
        torsoExtraRoll = 0.16 * snap;
      } else if (this.punchVariant === 'haymaker') {
        const side = this.punchHand === 'R' ? -1 : 1;
        torsoYawOffset = side * 0.92 * snap;
        torsoExtraPitch = 0.22 * snap;
        torsoExtraRoll = side * -0.14 * snap;
      } else {
        // Sweeping right Harite slap follow-through
        torsoYawOffset = -0.74 * snap;
        torsoExtraPitch = 0.14 * snap;
      }
    } else if (this.punchPhase === 'recover') {
      const t = 1 - Math.min(1, this.punchTimer / this.punchRecoverDur);
      if (this.punchVariant === 'tsuppari') {
        torsoYawOffset = 0;
        torsoExtraPitch = 0.12 * t;
      } else {
        const side = this.punchHand === 'R' ? -1 : 1;
        torsoYawOffset = side * 0.42 * t;
        torsoExtraPitch = 0.08 * t;
      }
    } else if (this.moveBlend < 0.12) {
      // Calm alive breathing torso micro-sway
      torsoExtraPitch = Math.sin(this.idleClock * 2.1 + this.config.id) * 0.03;
      torsoYawOffset = Math.sin(this.idleClock * 0.85 + this.config.id * 1.9) * 0.06;
    }

    eulerTmp.set(torsoExtraPitch, this.facingYaw + torsoYawOffset, torsoExtraRoll, 'YXZ');
    qUpRef.setFromEuler(eulerTmp);
    const torsoBlend = this.punchPhase !== 'none' || this.staggerTimer > 0 ? 0.1 : 0.22;
    qTorsoTarget.slerpQuaternions(qUpRef, qPelvis, torsoBlend);
    const torsoBoost =
      this.staggerTimer > 0
        ? 0.58
        : this.punchPhase === 'strike'
          ? 1.55
          : this.punchPhase === 'windup'
            ? 1.25
            : 1.0;

    applyOrientationSpring(
      this.torso,
      qTorsoTarget,
      floppiness.torsoKp * scale * torsoBoost,
      floppiness.torsoKd,
      460,
      dt,
    );

    const tr = this.torso.rotation();
    qTorso.set(tr.x, tr.y, tr.z, tr.w).normalize();
    // Lively opponent head look-at tracking + stagger whiplash + proud victory chin lift!
    const headLookYaw =
      this.isCelebrating
        ? Math.sin(this.idleClock * 5.2) * 0.22
        : this.punchPhase === 'none' && this.grabMode === 'none'
          ? THREE.MathUtils.clamp(
              this.lookYawOffset +
                Math.sin(this.idleClock * 0.92 + this.config.id * 2.4) * 0.08 * (1 - this.moveBlend),
              -0.46,
              0.46,
            )
          : 0;
    const headPitch = this.isCelebrating
      ? -0.14
      : this.staggerTimer > 0
        ? -0.35 * (this.staggerTimer / this.staggerDuration)
        : 0.03 * this.moveBlend + Math.sin(this.idleClock * 1.9 + this.config.id) * 0.022;
    eulerTmp.set(headPitch, this.facingYaw + headLookYaw, 0, 'YXZ');
    qUpRef.setFromEuler(eulerTmp);
    qHeadTarget.slerpQuaternions(qUpRef, qTorso, 0.34);
    applyOrientationSpring(
      this.head,
      qHeadTarget,
      floppiness.headKp * scale,
      floppiness.headKd,
      380,
      dt,
    );

    // Keep physical leg bodies gently tucked/aligned when walking upright; 100% LIMP when ragdolled!
    if (scale > 0.2) {
      const sL = Math.sin(this.walkPhase) * 0.52 * this.moveBlend;
      eulerTmp.set(-0.1 - sL, 0, -0.07, 'YXZ');
      qDelta.setFromEuler(eulerTmp);
      qLegTarget.copy(qPelvis).multiply(qDelta);
      applyOrientationSpring(this.legL, qLegTarget, 16 * scale, 0.82, 260, dt);

      eulerTmp.set(-0.1 + sL, 0, 0.07, 'YXZ');
      qDelta.setFromEuler(eulerTmp);
      qLegTarget.copy(qPelvis).multiply(qDelta);
      applyOrientationSpring(this.legR, qLegTarget, 16 * scale, 0.82, 260, dt);
    }

    // --- EXPRESSIVE NATURAL HUMAN ARM TARGETS (ZERO STIFF HOOK!) ---
    const swing = Math.sin(this.walkPhase) * 0.62 * this.moveBlend;
    const breath = Math.sin(this.idleClock * 2.2 + this.config.id) * 0.038;

    // Relaxed symmetrical Sumo ready guard around chubby belly
    let armPitchL = -0.26 - swing + breath;
    let armPitchR = -0.26 + swing + breath;
    let armRollL = -0.34 - breath * 0.4;
    let armRollR = 0.34 + breath * 0.4;
    let armYawL = 0.08;
    let armYawR = -0.08;
    let armBoostL = 1.0;
    let armBoostR = 1.0;

    if (this.isCelebrating) {
      // Triumphant Sumo Champion double-arm fist-pump victory celebration!
      const pump = Math.sin(this.idleClock * 7.5) * 0.24;
      armPitchL = -2.62 + pump;
      armPitchR = -2.62 - pump;
      armRollL = -0.38;
      armRollR = 0.38;
      armBoostL = 2.0;
      armBoostR = 2.0;
    } else if (this.isBeingCarried) {
      const flail = this.idleClock * 13.0;
      armPitchL = -2.0 + Math.sin(flail) * 0.65;
      armPitchR = -2.0 - Math.sin(flail) * 0.65;
      armRollL = -0.68;
      armRollR = 0.68;
    } else if (this.diveActiveTimer > 0) {
      armPitchL = -2.4;
      armPitchR = -2.4;
      armRollL = -0.32;
      armRollR = 0.32;
      armBoostL = 2.0;
      armBoostR = 2.0;
    } else if (this.staggerTimer > 0) {
      // Hilarious arms-out frantic windmilling trying to keep balance after a slap!
      const wm = Math.sin(this.idleClock * 16.0);
      armPitchL = -0.78 + wm * 0.58;
      armPitchR = -0.78 - wm * 0.58;
      armRollL = -0.96;
      armRollR = 0.96;
      armBoostL = 1.6;
      armBoostR = 1.6;
    } else if (recovProg < 0.48) {
      // Clumsy Stage 1 get-up: hands bracing down-forward pushing off concrete!
      armPitchL = -1.02;
      armPitchR = -1.02;
      armRollL = -0.42;
      armRollR = 0.42;
      armBoostL = 1.6;
      armBoostR = 1.6;
    } else if (recovProg < 0.95) {
      // Clumsy Stage 2 get-up: arms out wide steadying balance!
      const w = 1 - (recovProg - 0.48) / 0.47;
      armPitchL = -0.45;
      armPitchR = -0.45;
      armRollL = -0.34 - 0.55 * w;
      armRollR = 0.34 + 0.55 * w;
      armBoostL = 1.3;
      armBoostR = 1.3;
    } else if (!this.grounded && this.airborneTime > 0.08 && this.grabMode === 'none') {
      armPitchL = -2.05 + Math.sin(this.idleClock * 13) * 0.3;
      armPitchR = -2.05 - Math.sin(this.idleClock * 13) * 0.3;
      armRollL = -0.58;
      armRollR = 0.58;
      armBoostL = 1.5;
      armBoostR = 1.5;
    } else if (this.throwAnimTimer > 0) {
      const prog = Math.min(1, 1 - this.throwAnimTimer / THROW_ANIM_DURATION);
      const startPitch = this.throwWasOverhead ? -2.65 : -1.55;
      const endPitch = -0.78;
      const p = THREE.MathUtils.lerp(startPitch, endPitch, easeOutBack(Math.min(1, prog * 1.75)));
      armPitchL = p;
      armPitchR = p;
      armRollL = -0.32;
      armRollR = 0.32;
      armBoostL = 3.0;
      armBoostR = 3.0;
    } else if (this.grabMode === 'carry') {
      armPitchL = -2.58;
      armPitchR = -2.58;
      armRollL = -0.24;
      armRollR = 0.24;
      armBoostL = 2.6;
      armBoostR = 2.6;
    } else if (this.grabMode === 'hug') {
      armPitchL = -1.14;
      armPitchR = -1.14;
      armRollL = -0.48;
      armRollR = 0.48;
      armYawL = 0.24;
      armYawR = -0.24;
      armBoostL = 2.5;
      armBoostR = 2.5;
    } else if (this.isReachingGrab) {
      armPitchL = -1.2 + swing * 0.2;
      armPitchR = -1.2 - swing * 0.2;
      armRollL = -0.46;
      armRollR = 0.46;
      armBoostL = 1.9;
      armBoostR = 1.9;
    } else if (this.punchPhase === 'windup') {
      if (this.punchVariant === 'tsuppari') {
        // Low coiled Sumo double-palm ready at ribs!
        armPitchL = 0.42;
        armPitchR = 0.42;
        armRollL = -0.58;
        armRollR = 0.58;
        armBoostL = 2.4;
        armBoostR = 2.4;
      } else if (this.punchVariant === 'uppercut') {
        // Left shoulder dips low for rising palm uppercut!
        armPitchL = 0.56;
        armRollL = -0.52;
        armYawL = 0.2;
        armBoostL = 2.6;
        armPitchR = -0.88;
        armRollR = 0.38;
        armBoostR = 1.7;
      } else if (this.punchVariant === 'haymaker') {
        // Giant dramatic overhead-back megaton windup!
        const c = this.punchChargeRatio;
        armPitchR = 0.95 + c * 0.42;
        armRollR = 0.92 + c * 0.22;
        armYawR = -0.34;
        armBoostR = 2.8;
        armPitchL = -1.18;
        armRollL = -0.42;
        armBoostL = 1.8;
      } else {
        // Right sweeping Harite open-palm windup
        armPitchR = 0.64;
        armRollR = 0.88;
        armYawR = -0.24;
        armBoostR = 2.6;
        armPitchL = -0.92;
        armRollL = -0.4;
        armBoostL = 1.6;
      }
    } else if (this.punchPhase === 'strike') {
      const snap = easeOutBack(Math.min(1, this.punchTimer / (this.punchStrikeDur * 0.46)));
      if (this.punchVariant === 'tsuppari') {
        const ext = THREE.MathUtils.lerp(0.32, -1.62, snap);
        armPitchL = ext;
        armPitchR = ext;
        armRollL = -0.24;
        armRollR = 0.24;
        armBoostL = 4.2;
        armBoostR = 4.2;
      } else if (this.punchVariant === 'uppercut') {
        // Rising diagonal left palm uppercut!
        armPitchL = THREE.MathUtils.lerp(0.42, -2.05, snap);
        armRollL = THREE.MathUtils.lerp(-0.56, -0.14, snap);
        armYawL = THREE.MathUtils.lerp(0.24, 0.36, snap);
        armBoostL = 4.2;
        armPitchR = 0.35;
        armRollR = 0.46;
        armBoostR = 1.7;
      } else if (this.punchVariant === 'haymaker') {
        // Huge lunging megaton cross haymaker!
        armPitchR = THREE.MathUtils.lerp(0.75, -1.68, snap);
        armRollR = THREE.MathUtils.lerp(0.95, 0.14, snap);
        armYawR = THREE.MathUtils.lerp(-0.34, -0.42, snap);
        armBoostR = 4.5;
        armPitchL = 0.48;
        armRollL = -0.52;
        armBoostL = 1.8;
      } else {
        // Wide sweeping right Sumo Harite slap!
        armPitchR = THREE.MathUtils.lerp(0.45, -1.52, snap);
        armRollR = THREE.MathUtils.lerp(0.88, 0.16, snap);
        armYawR = THREE.MathUtils.lerp(-0.24, -0.44, snap);
        armBoostR = 4.2;
        armPitchL = 0.36;
        armRollL = -0.48;
        armBoostL = 1.7;
      }
    } else if (this.punchPhase === 'recover') {
      const t = 1 - Math.min(1, this.punchTimer / this.punchRecoverDur);
      if (this.punchVariant === 'tsuppari') {
        armPitchL = THREE.MathUtils.lerp(-0.28, -1.25, t);
        armPitchR = THREE.MathUtils.lerp(-0.28, -1.25, t);
      } else if (this.punchHand === 'R') {
        armPitchR = THREE.MathUtils.lerp(-0.28, -1.2, t);
        armRollR = THREE.MathUtils.lerp(0.34, 0.16, t);
      } else {
        armPitchL = THREE.MathUtils.lerp(-0.28, -1.2, t);
        armRollL = THREE.MathUtils.lerp(-0.34, -0.16, t);
      }
    } else if (this.shikoAnimTimer > 0) {
      // Iconic Yokozuna Shiko Stomp arms flared wide like a champion!
      if (this.shikoAnimTimer > 0.34) {
        armPitchL = -1.65;
        armPitchR = -1.65;
        armRollL = -1.05;
        armRollR = 1.05;
      } else {
        armPitchL = -0.82;
        armPitchR = -0.82;
        armRollL = -0.82;
        armRollR = 0.82;
      }
      armBoostL = 2.6;
      armBoostR = 2.6;
    } else if (this.isGuarding || this.parrySuccessTimer > 0.15) {
      // Braced Sumo cross-arm guard protecting face & chest!
      armPitchL = -1.32;
      armPitchR = -1.32;
      armRollL = -0.26;
      armRollR = 0.26;
      armYawL = 0.42;
      armYawR = -0.42;
      armBoostL = 2.8;
      armBoostR = 2.8;
    } else if (this.chargeTime > 0) {
      armPitchL = 0.58 * this.chargeRatio;
      armPitchR = 0.58 * this.chargeRatio;
      armRollL = -0.62;
      armRollR = 0.62;
      armBoostL = 1.7;
      armBoostR = 1.7;
    } else if (this.dashActiveTimer > 0) {
      armPitchL = -1.35;
      armPitchR = -1.35;
      armRollL = -0.44;
      armRollR = 0.44;
      armBoostL = 2.0;
      armBoostR = 2.0;
    } else if (this.isTeeteringOnEdge) {
      const wm = Math.sin(this.idleClock * 11.5);
      armPitchL = -0.68 + wm * 0.55;
      armPitchR = -0.68 - wm * 0.55;
      armRollL = -1.02;
      armRollR = 1.02;
      armBoostL = 1.6;
      armBoostR = 1.6;
    }

    const targetLerp = Math.min(1, dt * 20);
    this.targetArmPitchL += (armPitchL - this.targetArmPitchL) * targetLerp;
    this.targetArmPitchR += (armPitchR - this.targetArmPitchR) * targetLerp;
    this.targetArmRollL += (armRollL - this.targetArmRollL) * targetLerp;
    this.targetArmRollR += (armRollR - this.targetArmRollR) * targetLerp;
    this.targetArmYawL += (armYawL - this.targetArmYawL) * targetLerp;
    this.targetArmYawR += (armYawR - this.targetArmYawR) * targetLerp;

    // Use gentle frequency scaling (sqrt of boost) for snappy punch swings with ZERO instability!
    eulerTmp.set(armPitchL, armYawL, armRollL, 'YXZ');
    qDelta.setFromEuler(eulerTmp);
    qArmTarget.copy(qTorso).multiply(qDelta);
    applyOrientationSpring(
      this.armL,
      qArmTarget,
      floppiness.armKp * scale * Math.sqrt(armBoostL),
      floppiness.armKd,
      380,
      dt,
    );

    eulerTmp.set(armPitchR, armYawR, armRollR, 'YXZ');
    qDelta.setFromEuler(eulerTmp);
    qArmTarget.copy(qTorso).multiply(qDelta);
    applyOrientationSpring(
      this.armR,
      qArmTarget,
      floppiness.armKp * scale * Math.sqrt(armBoostR),
      floppiness.armKd,
      380,
      dt,
    );
  }

  public addRage(amount: number): void {
    if (!this.alive) return;
    this.rageMeter = Math.min(1, this.rageMeter + amount);
  }

  public getAttackPowerMultiplier(): number {
    if (this.activeBuff === 'giant') return 1.42;
    if (this.activeBuff === 'spicy') return 1.15;
    return 1.0;
  }

  public applyPowerUp(type: PowerUpType): void {
    if (type === 'rage') {
      this.rageMeter = 1.0;
      this.hitFlashDuration = 0.26;
      this.hitFlashTimer = 0.26;
      this.hitFlashIsGold = true;
      this.triggerSquash(0.11);
      return;
    }
    this.activeBuff = type;
    this.buffMaxDuration = type === 'giant' ? 9.0 : type === 'iron' ? 8.5 : 8.0;
    this.buffTimer = this.buffMaxDuration;
    this.hitFlashDuration = 0.24;
    this.hitFlashTimer = 0.24;
    this.hitFlashIsGold = true;
    this.triggerSquash(0.11);
  }

  public consumeShikoImpact(): boolean {
    if (this.shikoImpactReady) {
      this.shikoImpactReady = false;
      return true;
    }
    return false;
  }

  public isHitFlashing(): boolean {
    return this.hitFlashTimer > 0 && !this.hitFlashIsGold;
  }

  /**
   * Stagger recoil applied to an attacker whose strike was PERFECT-PARRIED!
   */
  public receiveParryRecoil(dirX: number, dirZ: number, floppiness: FloppinessConfig): void {
    this.punchPhase = 'none';
    this.punchChargeRatio = 0;
    this.dashActiveTimer = 0;
    this.diveActiveTimer = 0;
    this.chargeTime = 0;
    this.chargeRatio = 0;
    this.pelvis.applyImpulse({ x: dirX * 9.5, y: 0.4, z: dirZ * 9.5 }, true);
    this.torso.applyImpulse({ x: dirX * 7.5, y: 0.6, z: dirZ * 7.5 }, true);
    this.head.applyImpulse({ x: dirX * 4.2, y: 0.8, z: dirZ * 4.2 }, true);
    this.staggerDuration = 0.72;
    this.staggerTimer = 0.72;
    this.staggerDirX = dirX;
    this.staggerDirZ = dirZ;
    this.staggerSide = Math.random() < 0.5 ? -1 : 1;
    this.koMeter = Math.min(0.95, this.koMeter + 0.42);
    this.hitFlashDuration = 0.22;
    this.hitFlashTimer = 0.22;
    this.hitFlashIsGold = false;
    this.hitJiggleTimer = 0.14;
    this.triggerSquash(0.12);
    if (this.koMeter >= 0.92) {
      this.stunTimer = Math.max(this.stunTimer, floppiness.stunDuration * 0.65);
    }
  }

  /**
   * Massive radial blast impulse from Yokozuna Shiko Stomp or Exploding Rooftop Barrel!
   */
  public receiveExplosionOrShiko(
    dirX: number,
    dirZ: number,
    power: number,
    lift: number,
    floppiness: FloppinessConfig,
  ): HitOutcome {
    if (this.parryWindowTimer > 0) {
      this.parryWindowTimer = 0;
      this.parrySuccessTimer = 0.48;
      this.addRage(0.35);
      this.hitFlashDuration = 0.24;
      this.hitFlashTimer = 0.24;
      this.hitFlashIsGold = true;
      this.triggerSquash(0.09);
      return 'parry';
    }
    const resist =
      this.activeBuff === 'iron'
        ? 0.42
        : this.isGuarding
          ? 0.36
          : this.activeBuff === 'giant'
            ? 0.68
            : 1.0;
    const mult = power * floppiness.knockbackMult * resist;

    this.pelvis.applyImpulse({ x: dirX * 14.5 * mult, y: lift * mult, z: dirZ * 14.5 * mult }, true);
    this.torso.applyImpulse(
      { x: dirX * 13.0 * mult, y: lift * 0.85 * mult, z: dirZ * 13.0 * mult },
      true,
    );
    this.head.applyImpulse(
      { x: dirX * 7.2 * mult, y: lift * 0.6 * mult, z: dirZ * 7.2 * mult },
      true,
    );

    this.addRage(0.16);
    this.hitFlashDuration = 0.22;
    this.hitFlashTimer = 0.22;
    this.hitFlashIsGold = false;
    this.hitJiggleTimer = 0.12;
    this.triggerSquash(0.13);

    if (this.isGuarding) {
      return 'guard';
    }
    this.chargeTime = 0;
    this.chargeRatio = 0;
    this.punchPhase = 'none';
    this.dashActiveTimer = 0;
    this.diveActiveTimer = 0;
    if (this.activeBuff !== 'iron' && power >= 0.72) {
      this.stunTimer = Math.max(this.stunTimer, floppiness.stunDuration * 0.72 * power);
      return 'knockdown';
    }
    this.staggerDuration = 0.45;
    this.staggerTimer = 0.45;
    this.staggerDirX = dirX;
    this.staggerDirZ = dirZ;
    this.staggerSide = Math.random() < 0.5 ? -1 : 1;
    return 'hit';
  }

  /**
   * Realistic Heavy-Human Punch Impact (ZERO balloon floating!):
   * - Perfect Parry window: blocks 100%, triggers golden parry counter!
   * - Active Guard: reduces knockback 68%, zero stagger!
   * - Light/Medium hits: Grounded head/chest whiplash + unmistakable red hit flash + stagger!
   * - Heavy Haymaker / KO-threshold hits: Low-arc human trip-topple -> heavy THUD & slide!
   */
  public receivePunchHit(
    dirX: number,
    dirZ: number,
    power: number,
    isHeavy: boolean,
    floppiness: FloppinessConfig,
    variant: PunchVariant = 'hook',
  ): HitOutcome {
    if (this.parryWindowTimer > 0) {
      this.parryWindowTimer = 0;
      this.parrySuccessTimer = 0.48;
      this.addRage(0.35);
      this.hitFlashDuration = 0.24;
      this.hitFlashTimer = 0.24;
      this.hitFlashIsGold = true;
      this.triggerSquash(0.09);
      return 'parry';
    }

    if (this.isGuarding) {
      const chip = (isHeavy ? 5.2 : 3.2) * power;
      this.pelvis.applyImpulse({ x: dirX * chip, y: 0, z: dirZ * chip }, true);
      this.addRage(0.1);
      this.hitFlashDuration = 0.14;
      this.hitFlashTimer = 0.14;
      this.hitFlashIsGold = true;
      this.triggerSquash(0.06);
      return 'guard';
    }

    const buffResist =
      this.activeBuff === 'iron' ? 0.42 : this.activeBuff === 'giant' ? 0.62 : 1.0;
    const mult = power * floppiness.knockbackMult * buffResist;
    const koGain =
      (isHeavy
        ? 1.05
        : variant === 'tsuppari'
          ? 0.58
          : variant === 'uppercut'
            ? 0.4
            : 0.36) * (this.activeBuff === 'iron' ? 0.3 : this.activeBuff === 'giant' ? 0.65 : 1.0);
    this.koMeter += koGain;
    const causesKnockdown =
      this.activeBuff !== 'iron' && (isHeavy || this.koMeter >= 1.0);

    this.addRage(isHeavy ? 0.2 : 0.12);

    this.chargeTime = 0;
    this.chargeRatio = 0;
    this.punchPhase = 'none';
    this.punchChargeRatio = 0;
    this.punchIsDoublePalm = false;
    this.dashActiveTimer = 0;
    this.diveActiveTimer = 0;
    this.shikoAnimTimer = 0;

    const fallAxisX = -dirZ;
    const fallAxisZ = dirX;

    if (!causesKnockdown) {
      const shove = (variant === 'tsuppari' ? 10.2 : 7.2) * mult;
      this.pelvis.applyImpulse({ x: dirX * shove * 0.9, y: 0, z: dirZ * shove * 0.9 }, true);
      this.torso.applyImpulse(
        {
          x: dirX * shove * 0.98,
          y: variant === 'uppercut' ? 0.55 : 0,
          z: dirZ * shove * 0.98,
        },
        true,
      );
      this.head.applyImpulse(
        {
          x: dirX * shove * 0.72,
          y: variant === 'uppercut' ? 0.85 : 0.2,
          z: dirZ * shove * 0.72,
        },
        true,
      );
      this.armL.applyImpulse({ x: -dirZ * 1.1 * mult, y: 0.25, z: dirX * 1.1 * mult }, true);
      this.armR.applyImpulse({ x: dirZ * 1.1 * mult, y: 0.25, z: -dirX * 1.1 * mult }, true);

      const twistY = variant === 'hook' ? -2.8 : variant === 'uppercut' ? 2.2 : 0;
      this.torso.applyTorqueImpulse(
        {
          x: fallAxisX * 2.2 * mult,
          y: twistY * mult,
          z: fallAxisZ * 2.2 * mult,
        },
        true,
      );

      this.staggerDuration =
        this.activeBuff === 'giant' ? 0.14 : variant === 'tsuppari' ? 0.44 : 0.36;
      this.staggerTimer = this.staggerDuration;
      this.staggerDirX = dirX;
      this.staggerDirZ = dirZ;
      this.staggerSide =
        variant === 'hook' ? -1 : variant === 'uppercut' ? 1 : Math.random() < 0.5 ? -1 : 1;
      this.hitFlashDuration = 0.18;
      this.hitFlashTimer = 0.18;
      this.hitFlashIsGold = false;
      this.hitJiggleTimer = 0.1;
      this.triggerSquash(0.11);
      return 'hit';
    }

    const baseHoriz = isHeavy ? 15.2 * mult : 11.4 * mult;
    const baseLift = isHeavy ? 3.5 * mult : 2.6 * mult;

    this.head.applyImpulse(
      { x: dirX * baseHoriz * 0.6, y: baseLift * 0.5, z: dirZ * baseHoriz * 0.6 },
      true,
    );
    this.torso.applyImpulse(
      { x: dirX * baseHoriz * 0.96, y: baseLift * 0.58, z: dirZ * baseHoriz * 0.96 },
      true,
    );
    this.pelvis.applyImpulse(
      { x: dirX * baseHoriz * 0.86, y: baseLift * 0.65, z: dirZ * baseHoriz * 0.86 },
      true,
    );
    this.armL.applyImpulse(
      {
        x: (dirX - dirZ * 0.55) * baseHoriz * 0.22,
        y: baseLift * 0.4,
        z: (dirZ + dirX * 0.55) * baseHoriz * 0.22,
      },
      true,
    );
    this.armR.applyImpulse(
      {
        x: (dirX + dirZ * 0.55) * baseHoriz * 0.22,
        y: baseLift * 0.4,
        z: (dirZ - dirX * 0.55) * baseHoriz * 0.22,
      },
      true,
    );
    this.legL.applyImpulse(
      {
        x: (dirX * 0.32 - dirZ * 0.32) * baseHoriz * 0.25,
        y: 0.2,
        z: (dirZ * 0.32 + dirX * 0.32) * baseHoriz * 0.25,
      },
      true,
    );
    this.legR.applyImpulse(
      {
        x: (dirX * 0.32 + dirZ * 0.32) * baseHoriz * 0.25,
        y: 0.2,
        z: (dirZ * 0.32 - dirX * 0.32) * baseHoriz * 0.25,
      },
      true,
    );

    this.torso.applyTorqueImpulse(
      {
        x: fallAxisX * (isHeavy ? 4.8 : 3.4) * mult,
        y: (Math.random() - 0.5) * 2.2 * mult,
        z: fallAxisZ * (isHeavy ? 4.8 : 3.4) * mult,
      },
      true,
    );

    this.koMeter = 0;
    this.staggerTimer = 0;
    const stunTime = floppiness.stunDuration * (isHeavy ? Math.max(0.95, power) : 0.85);
    this.stunTimer = Math.max(this.stunTimer, stunTime);
    this.hitFlashDuration = 0.24;
    this.hitFlashTimer = 0.24;
    this.hitFlashIsGold = false;
    this.hitJiggleTimer = 0.14;
    this.triggerSquash(0.145);
    return 'knockdown';
  }

  public receiveHit(
    dirX: number,
    dirZ: number,
    power: number,
    floppiness: FloppinessConfig,
  ): HitOutcome {
    if (this.parryWindowTimer > 0) {
      this.parryWindowTimer = 0;
      this.parrySuccessTimer = 0.48;
      this.addRage(0.35);
      this.hitFlashDuration = 0.24;
      this.hitFlashTimer = 0.24;
      this.hitFlashIsGold = true;
      this.triggerSquash(0.09);
      return 'parry';
    }
    if (this.isGuarding) {
      const chip = 4.8 * power;
      this.pelvis.applyImpulse({ x: dirX * chip, y: 0, z: dirZ * chip }, true);
      this.addRage(0.14);
      this.hitFlashDuration = 0.14;
      this.hitFlashTimer = 0.14;
      this.hitFlashIsGold = true;
      this.triggerSquash(0.07);
      return 'guard';
    }

    const buffResist =
      this.activeBuff === 'iron' ? 0.42 : this.activeBuff === 'giant' ? 0.65 : 1.0;
    const mult = power * floppiness.knockbackMult * buffResist;
    const lowLift = 3.2 * mult;
    this.torso.applyImpulse(
      { x: dirX * 11.4 * mult, y: lowLift * 0.65, z: dirZ * 11.4 * mult },
      true,
    );
    this.pelvis.applyImpulse(
      { x: dirX * 12.8 * mult, y: lowLift * 0.82, z: dirZ * 12.8 * mult },
      true,
    );
    this.head.applyImpulse(
      { x: dirX * 6.0 * mult, y: lowLift * 0.45, z: dirZ * 6.0 * mult },
      true,
    );
    this.armL.applyImpulse({ x: -dirZ * 1.8 * mult, y: 1.0 * mult, z: dirX * 1.8 * mult }, true);
    this.armR.applyImpulse({ x: dirZ * 1.8 * mult, y: 1.0 * mult, z: -dirX * 1.8 * mult }, true);

    const fallAxisX = -dirZ;
    const fallAxisZ = dirX;
    this.torso.applyTorqueImpulse(
      {
        x: fallAxisX * 4.4 * mult,
        y: (Math.random() - 0.5) * 2.0 * mult,
        z: fallAxisZ * 4.4 * mult,
      },
      true,
    );

    this.addRage(0.16);
    this.chargeTime = 0;
    this.chargeRatio = 0;
    this.punchPhase = 'none';
    this.punchChargeRatio = 0;
    this.punchIsDoublePalm = false;
    this.dashActiveTimer = 0;
    this.diveActiveTimer = 0;
    this.shikoAnimTimer = 0;
    this.staggerTimer = 0;
    this.hitSet.clear();
    this.hitFlashDuration = 0.22;
    this.hitFlashTimer = 0.22;
    this.hitFlashIsGold = false;
    this.hitJiggleTimer = 0.13;
    this.triggerSquash(0.135);

    if (power >= 0.45 && this.activeBuff !== 'iron') {
      this.koMeter = 0;
      this.stunTimer = Math.max(this.stunTimer, floppiness.stunDuration * power);
      return 'knockdown';
    }
    return 'hit';
  }

  public triggerSquash(strength: number): void {
    this.squashTimer = 0.19;
    this.squashStrength = Math.min(0.15, Math.max(this.squashStrength, strength));
  }

  /**
   * Switches between upright grounded-stance mode and TRUE 7-BODY HUMAN RAGDOLL mode!
   * When ragdolled, physical legs enable ground collision + high concrete sliding friction
   * and low linear air drag so the 160kg Sumo splats & slides heavily with ZERO rubber bouncing!
   */
  private setHumanRagdollMode(ragdoll: boolean): void {
    if (ragdoll) {
      this.pelvisCollider.setFriction(0.86);
      this.torsoCollider.setFriction(0.88);
      this.legLCollider.setCollisionGroups(this.normalGroups);
      this.legRCollider.setCollisionGroups(this.normalGroups);
      this.pelvis.setLinearDamping(0.1);
      this.torso.setLinearDamping(0.1);
      // Strong torso/pelvis angular damping kills soccer-ball rolling while limbs stay hilariously loose!
      this.pelvis.setAngularDamping(1.55);
      this.torso.setAngularDamping(1.35);
      this.head.setAngularDamping(0.48);
      this.armL.setAngularDamping(0.38);
      this.armR.setAngularDamping(0.38);
      this.legL.setAngularDamping(0.45);
      this.legR.setAngularDamping(0.45);
    } else {
      this.pelvisCollider.setFriction(0.06);
      this.torsoCollider.setFriction(0.5);
      this.legLCollider.setCollisionGroups(this.legWalkGroups);
      this.legRCollider.setCollisionGroups(this.legWalkGroups);
      this.pelvis.setLinearDamping(0.08);
      this.torso.setLinearDamping(0.08);
      this.pelvis.setAngularDamping(2.6);
      this.torso.setAngularDamping(1.85);
      this.head.setAngularDamping(1.3);
      this.armL.setAngularDamping(1.15);
      this.armR.setAngularDamping(1.15);
      this.legL.setAngularDamping(1.1);
      this.legR.setAngularDamping(1.1);
    }
  }

  private clampAll(): void {
    for (const b of this.getAllBodies()) {
      clampBodyVelocities(b);
    }
  }

  private applyBoneCharDeltaSmooth(
    name: string,
    parentCharQ: THREE.Quaternion,
    targetDeltaQ: THREE.Quaternion,
    outBoneCharQ: THREE.Quaternion,
    smoothRate: number,
    dt: number,
  ): void {
    const bone = this.bones.get(name);
    const restQ = this.restWorldQuats.get(name);
    const smoothQ = this.smoothBoneDeltas.get(name);
    if (!bone || !restQ || !smoothQ) return;

    if (smoothRate <= 0) {
      smoothQ.copy(targetDeltaQ);
    } else {
      const t = 1 - Math.exp(-smoothRate * Math.min(0.05, dt));
      smoothQ.slerp(targetDeltaQ, t);
    }

    outBoneCharQ.copy(smoothQ).multiply(restQ);
    bone.quaternion.copy(parentCharQ).invert().multiply(outBoneCharQ);
  }

  public syncVisuals(dt: number, alpha = 1.0): void {
    if (!this.alive) {
      this.rootGroup.visible = false;
      this.dizzyGroup.visible = false;
      this.fistGlowL.visible = false;
      this.fistGlowR.visible = false;
      if (this.throwAimArrow) this.throwAimArrow.visible = false;
      if (this.playerMarker) this.playerMarker.visible = false;
      return;
    }

    this.rootGroup.visible = true;

    // 1. Sub-frame interpolation across ALL 7 physical rigid bodies + animation clocks!
    const a = THREE.MathUtils.clamp(alpha, 0, 1);
    vPelvisInterp.lerpVectors(this.prevPelvisPos, this.currPelvisPos, a);
    vHeadInterp.lerpVectors(this.prevHeadPos, this.currHeadPos, a);
    qPelvis.slerpQuaternions(this.prevPelvisQ, this.currPelvisQ, a).normalize();
    qPelvisInv.copy(qPelvis).invert();
    qTorso.slerpQuaternions(this.prevTorsoQ, this.currTorsoQ, a).normalize();
    qHead.slerpQuaternions(this.prevHeadQ, this.currHeadQ, a).normalize();
    qArmL.slerpQuaternions(this.prevArmLQ, this.currArmLQ, a).normalize();
    qArmR.slerpQuaternions(this.prevArmRQ, this.currArmRQ, a).normalize();
    qLegL.slerpQuaternions(this.prevLegLQ, this.currLegLQ, a).normalize();
    qLegR.slerpQuaternions(this.prevLegRQ, this.currLegRQ, a).normalize();

    const walkP = THREE.MathUtils.lerp(this.prevWalkPhase, this.currWalkPhase, a);
    const idleT = THREE.MathUtils.lerp(this.prevIdleClock, this.currIdleClock, a);
    const moveB = THREE.MathUtils.lerp(this.prevMoveBlend, this.currMoveBlend, a);
    const punchT =
      this.currPunchTimer >= this.prevPunchTimer
        ? THREE.MathUtils.lerp(this.prevPunchTimer, this.currPunchTimer, a)
        : this.currPunchTimer;
    const staggerT = THREE.MathUtils.lerp(this.prevStaggerTimer, this.currStaggerTimer, a);
    const recovT = THREE.MathUtils.lerp(this.prevRecoveryTimer, this.currRecoveryTimer, a);
    const elbL = THREE.MathUtils.lerp(this.prevElbowLagL, this.currElbowLagL, a);
    const elbR = THREE.MathUtils.lerp(this.prevElbowLagR, this.currElbowLagR, a);
    const knL = THREE.MathUtils.lerp(this.prevKneeLagL, this.currKneeLagL, a);
    const knR = THREE.MathUtils.lerp(this.prevKneeLagR, this.currKneeLagR, a);

    const isRagdolled =
      this.stunTimer > 0 || this.isBeingCarried || this.thrownTimer > 0 || this.diveActiveTimer > 0;
    const targetRagBlend = isRagdolled ? 1 : 0;
    this.legRagdollBlend += (targetRagBlend - this.legRagdollBlend) * Math.min(1, dt * 12);

    // 2. Subtle weighty human impact compression (ZERO cartoony rubber-balloon wobble!)
    let sx = 1;
    let sy = 1;
    if (this.squashTimer > 0) {
      this.squashTimer = Math.max(0, this.squashTimer - dt);
      const t = this.squashTimer / 0.19;
      const pulse = Math.sin(t * Math.PI) * this.squashStrength;
      sy = 1 - pulse;
      sx = 1 + pulse * 0.45;
      if (this.squashTimer <= 0) this.squashStrength = 0;
    } else if (this.chargeTime > 0) {
      const c = this.chargeRatio * 0.065;
      sy = 1 - c;
      sx = 1 + c * 0.42;
    } else if (this.punchPhase === 'windup' && this.punchIsHeavy) {
      const c = this.punchChargeRatio * 0.055;
      sy = 1 - c;
      sx = 1 + c * 0.38;
    } else if (moveB > 0.05) {
      const stomp = Math.pow(Math.abs(Math.cos(walkP)), 2) * 0.022 * moveB;
      sy = 1 - stomp;
      sx = 1 + stomp * 0.5;
    }

    const targetScaleMult = this.activeBuff === 'giant' ? 1.32 : 1.0;
    this.currentScaleMult += (targetScaleMult - this.currentScaleMult) * Math.min(1, dt * 8.5);
    const effScale = this.visualScale * this.currentScaleMult;

    this.rootGroup.position.copy(vPelvisInterp);
    if (this.currentScaleMult > 1.01) {
      this.rootGroup.position.y += (this.currentScaleMult - 1.0) * HIPS_REST_Y * 0.92;
    }
    if (this.hitJiggleTimer > 0) {
      const j = (this.hitJiggleTimer / 0.14) * 0.085;
      this.rootGroup.position.x += Math.sin(idleT * 85) * j;
      this.rootGroup.position.z += Math.cos(idleT * 92) * j;
    }

    this.rootGroup.quaternion.copy(qPelvis);
    this.rootGroup.scale.set(sx * effScale, sy * effScale, sx * effScale);

    // Unmistakable visceral HIT-FLASH on skin & mawashi + Power-up / Rage aura tint!
    if (this.hitFlashTimer > 0) {
      const f = Math.min(1, this.hitFlashTimer / Math.max(0.01, this.hitFlashDuration));
      if (this.hitFlashIsGold) {
        this.skinMat.emissive.setRGB(0.95 * f + 0.18, 0.78 * f + 0.06, 0.2 * f + 0.04);
        this.skinMat.emissiveIntensity = 0.15 + f * 1.15;
        this.mawashiMat.emissive.setRGB(1.0 * f, 0.85 * f, 0.25 * f);
        this.mawashiMat.emissiveIntensity = f * 0.95;
      } else {
        const hotWhite = f > 0.65 ? (f - 0.65) / 0.35 : 0;
        this.skinMat.emissive.setRGB(
          0.95 + hotWhite * 0.05,
          0.14 + hotWhite * 0.82,
          0.1 + hotWhite * 0.82,
        );
        this.skinMat.emissiveIntensity = 0.25 + f * 1.35;
        this.mawashiMat.emissive.setRGB(1.0, 0.25 + hotWhite * 0.7, 0.2 + hotWhite * 0.7);
        this.mawashiMat.emissiveIntensity = f * 0.95;
      }
      this.skinMat.metalness = 0.02;
    } else if (this.activeBuff === 'iron') {
      this.skinMat.emissive.setRGB(0.28, 0.42, 0.56);
      this.skinMat.emissiveIntensity = 0.42;
      this.skinMat.metalness = 0.68;
      this.mawashiMat.emissive.setRGB(0.22, 0.36, 0.52);
      this.mawashiMat.emissiveIntensity = 0.35;
    } else if (this.activeBuff === 'spicy') {
      const p = 0.5 + 0.5 * Math.sin(idleT * 14);
      this.skinMat.emissive.setRGB(0.85, 0.24, 0.04);
      this.skinMat.emissiveIntensity = 0.28 + p * 0.26;
      this.skinMat.metalness = 0.02;
      this.mawashiMat.emissive.setRGB(0.95, 0.32, 0.06);
      this.mawashiMat.emissiveIntensity = 0.24 + p * 0.2;
    } else if (this.rageMeter >= 1.0) {
      const p = 0.5 + 0.5 * Math.sin(idleT * 10);
      this.skinMat.emissive.setRGB(0.75, 0.48, 0.08);
      this.skinMat.emissiveIntensity = 0.18 + p * 0.22;
      this.skinMat.metalness = 0.04;
      this.mawashiMat.emissive.setRGB(0.85, 0.58, 0.1);
      this.mawashiMat.emissiveIntensity = 0.18 + p * 0.22;
    } else {
      if (this.skinMat.emissiveIntensity > 0.13 || this.skinMat.metalness > 0.05) {
        this.skinMat.emissive.setHex(0x2e100a);
        this.skinMat.emissiveIntensity = 0.12;
        this.skinMat.metalness = 0.02;
      }
      if (this.mawashiMat.emissiveIntensity > 0.01) {
        this.mawashiMat.emissive.setHex(0x000000);
        this.mawashiMat.emissiveIntensity = 0;
      }
    }

    // 3. WIDE ELASTIC SPINE -> CHEST -> NECK -> HEAD ARTICULATION!
    const maxTorsoBend = THREE.MathUtils.lerp(1.2, 1.85, this.legRagdollBlend);
    const maxHeadBend = THREE.MathUtils.lerp(0.95, 1.35, this.legRagdollBlend);

    this.applyBoneCharDeltaSmooth('Hips', Q_IDENTITY, Q_IDENTITY, qHipsChar, 0, dt);

    qRelTorso.copy(qPelvisInv).multiply(qTorso).normalize();
    clampQuatAngleFrom(qRelTorso, Q_IDENTITY, maxTorsoBend, qRelTorso);
    qSpineDelta.slerpQuaternions(Q_IDENTITY, qRelTorso, 0.5);
    this.applyBoneCharDeltaSmooth('Spine', qHipsChar, qSpineDelta, qSpineChar, 22, dt);
    this.applyBoneCharDeltaSmooth('Chest', qSpineChar, qRelTorso, qChestChar, 22, dt);

    qRelHead.copy(qPelvisInv).multiply(qHead).normalize();
    clampQuatAngleFrom(qRelHead, qRelTorso, maxHeadBend, qRelHead);
    qNeckDelta.slerpQuaternions(qRelTorso, qRelHead, 0.45);
    this.applyBoneCharDeltaSmooth('Neck', qChestChar, qNeckDelta, qNeckChar, 22, dt);
    this.applyBoneCharDeltaSmooth('Head', qNeckChar, qRelHead, qHeadChar, 22, dt);

    // 4. Arms & TRUE Physical-Ragdoll Blended Legs (fully sub-frame interpolated!)
    this.syncArmChain('L', qArmL, qArmRestCancelL, elbL, walkP, moveB, punchT, staggerT, recovT, dt);
    this.syncArmChain('R', qArmR, qArmRestCancelR, elbR, walkP, moveB, punchT, staggerT, recovT, dt);
    this.syncLegChains(walkP, idleT, moveB, punchT, staggerT, recovT, knL, knR, dt);

    this.rootGroup.updateMatrixWorld(true);

    // 5. LIVE EXPRESSIVE FACE (Blinking eyes, expressive brows, shocked stagger / gasp mouth!)
    this.syncFaceExpressions(dt);

    // 6. Heavy Slap / Double-Palm / Dash Charge / Guard / Shiko Hand Glow Halo (NO ground circle!)
    const isChargingDash = this.chargeRatio > 0.06 && this.grounded;
    const isGuardAura = this.isGuarding || this.parrySuccessTimer > 0.1;
    const isShikoGlow = this.shikoAnimTimer > 0;
    const showHeavyGlow =
      isChargingDash ||
      isGuardAura ||
      isShikoGlow ||
      (this.punchPhase === 'windup' && this.punchIsHeavy) ||
      (this.punchPhase === 'strike' && (this.punchIsHeavy || this.punchIsDoublePalm));
    const showL =
      showHeavyGlow &&
      (isChargingDash ||
        isGuardAura ||
        isShikoGlow ||
        this.punchIsDoublePalm ||
        this.punchHand === 'L');
    const showR =
      showHeavyGlow &&
      (isChargingDash ||
        isGuardAura ||
        isShikoGlow ||
        this.punchIsDoublePalm ||
        this.punchHand === 'R');
    this.fistGlowL.visible = showL;
    this.fistGlowR.visible = showR;
    if (showL || showR) {
      if (this.parrySuccessTimer > 0.1 || isShikoGlow) {
        this.fistGlowMat.color.setHex(0xfef08a);
        this.fistGlowMat.opacity = 0.78;
      } else if (this.isGuarding) {
        this.fistGlowMat.color.setHex(0x60a5fa);
        this.fistGlowMat.opacity = 0.52;
      } else if (isChargingDash) {
        this.fistGlowMat.color.setHex(this.config.color);
        this.fistGlowMat.opacity = 0.45 + this.chargeRatio * 0.45;
      } else {
        this.fistGlowMat.color.setHex(0xfde047);
        this.fistGlowMat.opacity = 0.62;
      }
      const pulse = 0.92 + Math.sin(idleT * 24) * 0.2;
      const sc =
        pulse *
        (0.82 + Math.max(this.punchChargeRatio, this.chargeRatio) * 0.55) *
        this.currentScaleMult;
      if (showL) {
        const bL = this.bones.get('Hand_L');
        if (bL) {
          bL.getWorldPosition(vTmp);
          this.fistGlowL.position.copy(vTmp);
        }
        this.fistGlowL.scale.setScalar(sc);
      }
      if (showR) {
        const bR = this.bones.get('Hand_R');
        if (bR) {
          bR.getWorldPosition(vTmp);
          this.fistGlowR.position.copy(vTmp);
        }
        this.fistGlowR.scale.setScalar(sc);
      }
    }

    // 7. Orbiting Dizzy Stars
    if (this.stunTimer > 0) {
      this.dizzyGroup.visible = true;
      this.dizzyGroup.position.set(vHeadInterp.x, vHeadInterp.y + 0.42 * this.currentScaleMult, vHeadInterp.z);
      this.dizzySpin += dt * 7.2;
      this.dizzyGroup.rotation.y = this.dizzySpin;
    } else {
      this.dizzyGroup.visible = false;
    }

    // 8. Throw Aim Arrow (only directional pointer when carrying someone, zero ground circle!)
    if (this.throwAimArrow) {
      const showAim = this.isGrabbing && this.grounded;
      this.throwAimArrow.visible = showAim;
      if (showAim) {
        const fwdX = Math.sin(this.facingYaw);
        const fwdZ = Math.cos(this.facingYaw);
        const pulse = 1.0 + Math.sin(idleT * 10) * 0.1;
        this.throwAimArrow.position.set(
          vPelvisInterp.x + fwdX * 1.35,
          this.groundY + 0.03,
          vPelvisInterp.z + fwdZ * 1.35,
        );
        this.throwAimArrow.rotation.y = this.facingYaw;
        this.throwAimArrow.scale.setScalar(pulse);
      }
    }

    // 9. Player Gold Chevron Indicator above head
    if (this.playerMarker) {
      this.playerMarker.visible = true;
      this.playerMarker.position.set(
        vHeadInterp.x,
        vHeadInterp.y + 0.68 * this.currentScaleMult + Math.sin(idleT * 5.2) * 0.06,
        vHeadInterp.z,
      );
      this.playerMarker.rotation.y += dt * 2.4;
    }
  }

  private syncFaceExpressions(dt: number): void {
    const isHitPain = this.hitFlashTimer > 0 && !this.hitFlashIsGold;
    const isPanicking =
      this.stunTimer > 0 ||
      this.staggerTimer > 0 ||
      this.isBeingCarried ||
      this.isTeeteringOnEdge ||
      this.diveActiveTimer > 0 ||
      vPelvisInterp.y < 0.25;
    const isFierce =
      this.chargeTime > 0 ||
      this.dashActiveTimer > 0 ||
      this.shikoAnimTimer > 0 ||
      this.isGuarding ||
      this.punchPhase === 'windup' ||
      this.punchPhase === 'strike' ||
      this.throwAnimTimer > 0;

    // Natural lively blinking
    this.blinkTimer -= dt;
    if (this.blinkTimer <= 0) {
      this.blinkDur = 0.12;
      this.blinkTimer = 2.6 + Math.random() * 2.8;
    }
    if (this.blinkDur > 0) this.blinkDur = Math.max(0, this.blinkDur - dt);

    const bLerp = Math.min(1, dt * 14);
    const targetLift = isHitPain ? 0.032 : isPanicking ? 0.026 : isFierce ? -0.016 : 0;
    if (this.browsMesh) {
      this.browsMesh.position.y +=
        (this.browsBasePos.y + targetLift - this.browsMesh.position.y) * bLerp;
    } else if (this.browLMesh && this.browRMesh) {
      this.browLMesh.position.y +=
        (this.browLBasePos.y + targetLift - this.browLMesh.position.y) * bLerp;
      this.browRMesh.position.y +=
        (this.browRBasePos.y + targetLift - this.browRMesh.position.y) * bLerp;
    }

    // Painful >_< eye squint right when punched!
    const eyeScaleY = isHitPain
      ? 0.16
      : this.blinkDur > 0 && !isPanicking
        ? 0.14
        : isPanicking
          ? 1.18
          : 1.0;
    const eyeScaleXZ = isHitPain ? 1.16 : isPanicking ? 1.12 : 1.0;
    if (this.eyeLMesh && this.eyeRMesh) {
      this.eyeLMesh.scale.set(eyeScaleXZ, eyeScaleY, eyeScaleXZ);
      this.eyeRMesh.scale.set(eyeScaleXZ, eyeScaleY, eyeScaleXZ);
    }
    if (this.pupilLMesh && this.pupilRMesh) {
      const ps = isPanicking ? 0.85 : 1.0;
      this.pupilLMesh.scale.set(ps, eyeScaleY, ps);
      this.pupilRMesh.scale.set(ps, eyeScaleY, ps);
    }

    if (this.mouthMesh) {
      const targetMouthY = isHitPain ? 1.95 : isPanicking ? 1.65 : isFierce ? 1.25 : 1.0;
      this.mouthMesh.scale.y +=
        (this.mouthBaseScale.y * targetMouthY - this.mouthMesh.scale.y) * bLerp;
    }
  }

  private syncArmChain(
    side: 'L' | 'R',
    qArmWorld: THREE.Quaternion,
    qRestCancel: THREE.Quaternion,
    elbowLag: number,
    walkP: number,
    moveB: number,
    punchT: number,
    staggerT: number,
    recovT: number,
    dt: number,
  ): void {
    const sign = side === 'L' ? -1 : 1;
    const isLimp = this.stunTimer > 0 || this.isBeingCarried || this.thrownTimer > 0;
    const isActivePunchArm =
      this.punchPhase !== 'none' && (this.punchIsDoublePalm || this.punchHand === side);
    const recovProg = recovT / RECOVERY_DURATION;

    qArmRel.copy(qPelvisInv).multiply(qArmWorld).multiply(qRestCancel).normalize();

    if (!isLimp) {
      const pitch = side === 'L' ? this.targetArmPitchL : this.targetArmPitchR;
      const roll = side === 'L' ? this.targetArmRollL : this.targetArmRollR;
      const yaw = side === 'L' ? this.targetArmYawL : this.targetArmYawR;
      eulerTmp.set(pitch, yaw, roll, 'YXZ');
      qDelta.setFromEuler(eulerTmp);
      qAnimTarget.copy(qRelTorso).multiply(qDelta).multiply(qRestCancel).normalize();

      // Balanced active-ragdoll blend: naturally poised & symmetrical when idle/walking,
      // yet still super lively & elastic under Karet Gila! physics!
      let blend = 0.38;
      if (this.punchPhase === 'strike' && isActivePunchArm) blend = 0.72;
      else if (this.punchPhase === 'windup' && isActivePunchArm) blend = 0.62;
      else if (this.grabMode === 'hug' || this.grabMode === 'carry' || this.throwAnimTimer > 0) {
        blend = 0.66;
      } else if (staggerT > 0 || recovProg < 0.55) {
        blend = 0.45;
      }
      qArmRel.slerp(qAnimTarget, blend);
    }

    const armRate = this.punchPhase === 'strike' && isActivePunchArm ? 26 : 16;
    qShoulderDelta.slerpQuaternions(qRelTorso, qArmRel, 0.28);
    this.applyBoneCharDeltaSmooth(
      `Shoulder_${side}`,
      qChestChar,
      qShoulderDelta,
      qShoulderChar,
      armRate,
      dt,
    );
    this.applyBoneCharDeltaSmooth(
      `UpperArm_${side}`,
      qShoulderChar,
      qArmRel,
      qUpperChar,
      armRate,
      dt,
    );

    // Clean anatomical elbow flexion (never twists backward or hooks asymmetrically in idle!)
    let elbowPitch = -0.34 + elbowLag * 0.42;
    let elbowRoll = -sign * 0.14;

    if (isLimp) {
      // 100% physics-driven loose ragdoll forearm bend
      elbowPitch = THREE.MathUtils.clamp(-0.48 + elbowLag * 1.1, -1.48, 0.02);
      elbowRoll = -sign * THREE.MathUtils.clamp(elbowLag * 0.45, -0.45, 0.45);
    } else if (this.isGuarding || this.parrySuccessTimer > 0.15) {
      elbowPitch = -1.18;
      elbowRoll = -sign * 0.52;
    } else if (this.grabMode === 'hug') {
      elbowPitch = -0.1;
      elbowRoll = -sign * 0.88;
    } else if (this.grabMode === 'carry') {
      elbowPitch = -0.16;
      elbowRoll = -sign * 0.42;
    } else if (this.isReachingGrab) {
      elbowPitch = -0.18 + elbowLag * 0.28;
      elbowRoll = -sign * 0.22;
    } else if (staggerT > 0) {
      elbowPitch = -0.26 + elbowLag * 0.5;
      elbowRoll = -sign * 0.1;
    } else if (recovProg < 0.48) {
      elbowPitch = -0.34;
      elbowRoll = -sign * 0.12;
    } else if (this.punchPhase === 'strike' && isActivePunchArm) {
      const snap = Math.min(1, punchT / (this.punchStrikeDur * 0.42));
      if (this.punchVariant === 'uppercut') {
        elbowPitch = THREE.MathUtils.lerp(-1.15, -0.42, snap);
        elbowRoll = -sign * 0.18;
      } else {
        elbowPitch = THREE.MathUtils.lerp(-0.95, -0.06, snap);
        elbowRoll = -sign * THREE.MathUtils.lerp(0.16, this.punchIsDoublePalm ? 0.08 : 0.28, snap);
      }
    } else if (this.punchPhase === 'windup' && isActivePunchArm) {
      elbowPitch = this.punchVariant === 'uppercut' ? -1.18 : -0.96;
      elbowRoll = -sign * 0.18;
    } else if (this.throwAnimTimer > 0) {
      elbowPitch = -0.08;
      elbowRoll = 0;
    } else if (this.isTeeteringOnEdge || this.diveActiveTimer > 0) {
      elbowPitch = -0.22 + elbowLag * 0.45;
      elbowRoll = 0;
    } else if (moveB > 0.06) {
      const swing = Math.sin(walkP) * sign;
      elbowPitch = -0.34 - Math.max(0, swing) * 0.36 * moveB + elbowLag * 0.35;
      elbowRoll = -sign * 0.14;
    }

    if (!isLimp) {
      elbowPitch = THREE.MathUtils.clamp(elbowPitch, -1.32, -0.04);
    }

    // Apply elbow hinge in the anatomical un-tilted upper-arm plane (zero +/-30deg rest-cancel contamination!)
    const qRestInv = side === 'L' ? qArmRestCancelLInv : qArmRestCancelRInv;
    eulerTmp.set(elbowPitch, 0, elbowRoll, 'YXZ');
    qDelta.setFromEuler(eulerTmp);
    qDelta2.copy(qArmRel).multiply(qRestInv).multiply(qDelta).multiply(qRestCancel);
    this.applyBoneCharDeltaSmooth(`LowerArm_${side}`, qUpperChar, qDelta2, qLowerChar, armRate, dt);
    // Subtle natural wrist follow-through on Hand bone
    eulerTmp.set(elbowPitch + elbowLag * 0.32, 0, elbowRoll, 'YXZ');
    qDelta.setFromEuler(eulerTmp);
    qDelta2.copy(qArmRel).multiply(qRestInv).multiply(qDelta).multiply(qRestCancel);
    this.applyBoneCharDeltaSmooth(`Hand_${side}`, qLowerChar, qDelta2, qHandChar, armRate, dt);
  }

  /**
   * Seamlessly blends:
   * - Grounded 2-phase human walk stride, clumsy hit-stagger scramble, 2-stage get-up tuck & combat lunges
   * - TRUE LIVE PHYSICAL `legL`/`legR` RIGID BODIES + knee folding when knocked down, thrown, or carried!
   */
  private syncLegChains(
    walkP: number,
    idleT: number,
    moveB: number,
    punchT: number,
    staggerT: number,
    recovT: number,
    knL: number,
    knR: number,
    dt: number,
  ): void {
    const isAirJump =
      !this.grounded && this.airborneTime > 0.12 && this.legRagdollBlend < 0.5;
    const recovProg = recovT / RECOVERY_DURATION;

    if (this.legRagdollBlend < 0.5) {
      eulerTmp.set(0, this.facingYaw, 0, 'YXZ');
      qUpRef.setFromEuler(eulerTmp);
      qUprightFix.copy(qPelvisInv).multiply(qUpRef).normalize();
      clampQuatAngleFrom(qUprightFix, Q_IDENTITY, 0.45, qUprightFix);
    } else {
      qUprightFix.identity();
    }

    // Relaxed planted Sumo wide stance (knees softly unlocked so bare soles rest flat at y = 0!)
    let thighPitchL = -0.12;
    let thighPitchR = -0.12;
    let thighRollL = -0.08;
    let thighRollR = 0.08;
    let shinBendL = 0.16;
    let shinBendR = 0.16;

    if (isAirJump) {
      thighPitchL = -0.58 + Math.sin(idleT * 12) * 0.16;
      thighPitchR = -0.48 - Math.sin(idleT * 12) * 0.16;
      thighRollL = -0.16;
      thighRollR = 0.16;
      shinBendL = 0.92;
      shinBendR = 0.84;
    } else if (staggerT > 0) {
      // Frantic clumsy backward stumbling scramble trying desperately not to fall!
      const stRatio = staggerT / this.staggerDuration;
      const scram = Math.sin(idleT * 21.0) * stRatio;
      thighPitchL = -0.22 + scram * 0.44;
      thighPitchR = -0.22 - scram * 0.44;
      shinBendL = 0.34 + Math.max(0, -scram) * 0.55;
      shinBendR = 0.34 + Math.max(0, scram) * 0.55;
      thighRollL = -0.14;
      thighRollR = 0.14;
    } else if (recovProg < 0.52) {
      // Clumsy Stage 1 get-up: knees tucked deep pushing up off concrete!
      const tuck = 1 - recovProg / 0.52;
      thighPitchL = THREE.MathUtils.lerp(-0.14, -0.74, tuck);
      thighPitchR = THREE.MathUtils.lerp(-0.14, -0.58, tuck);
      shinBendL = THREE.MathUtils.lerp(0.18, 1.12, tuck);
      shinBendR = THREE.MathUtils.lerp(0.18, 0.96, tuck);
      thighRollL = -0.14;
      thighRollR = 0.14;
    } else if (this.shikoAnimTimer > 0) {
      if (this.shikoAnimTimer > 0.34) {
        thighPitchL = -0.22;
        shinBendL = 0.32;
        thighRollL = -0.14;
        thighPitchR = -0.92;
        shinBendR = 0.42;
        thighRollR = 0.88;
      } else {
        thighPitchL = -0.52;
        thighPitchR = -0.52;
        thighRollL = -0.28;
        thighRollR = 0.28;
        shinBendL = 0.76;
        shinBendR = 0.76;
      }
    } else if (this.isGuarding) {
      thighPitchL = -0.34;
      thighPitchR = -0.34;
      thighRollL = -0.22;
      thighRollR = 0.22;
      shinBendL = 0.56;
      shinBendR = 0.56;
    } else if (this.dashActiveTimer > 0) {
      thighPitchL = -0.44;
      thighPitchR = 0.38;
      shinBendL = 0.52;
      shinBendR = 0.34;
    } else if (this.chargeTime > 0) {
      const c = this.chargeRatio;
      thighPitchL = -0.16 - c * 0.4;
      thighPitchR = -0.16 - c * 0.4;
      thighRollL = -0.1 - c * 0.16;
      thighRollR = 0.1 + c * 0.16;
      shinBendL = 0.22 + c * 0.58;
      shinBendR = 0.22 + c * 0.58;
    } else if (this.punchPhase === 'windup' && this.punchVariant === 'tsuppari') {
      // Low Sumo shiko squat coil before double-palm Tsuppari shove!
      thighPitchL = -0.44;
      thighPitchR = -0.44;
      thighRollL = -0.22;
      thighRollR = 0.22;
      shinBendL = 0.68;
      shinBendR = 0.68;
    } else if (this.punchPhase === 'windup' && this.punchIsHeavy) {
      // Dramatic heavy windup: front foot lifts slightly off concrete before lunging!
      const c = this.punchChargeRatio;
      thighPitchL = -0.35 - c * 0.25;
      shinBendL = 0.55 + c * 0.3;
      thighPitchR = 0.08;
      shinBendR = 0.26;
    } else if (this.punchPhase === 'strike' && (this.punchIsHeavy || this.punchVariant === 'tsuppari')) {
      const snap = Math.min(1, punchT / (this.punchStrikeDur * 0.45));
      thighPitchL = THREE.MathUtils.lerp(-0.18, -0.46, snap);
      shinBendL = THREE.MathUtils.lerp(0.24, 0.54, snap);
      thighPitchR = THREE.MathUtils.lerp(-0.1, 0.32, snap);
      shinBendR = 0.28;
    } else if (moveB > 0.03) {
      // Smooth grounded heel-to-toe heavy human walk!
      const amp = moveB;
      const sL = Math.sin(walkP);
      const cL = Math.cos(walkP);
      const liftL = Math.max(0, cL);

      const sR = -sL;
      const cR = -cL;
      const liftR = Math.max(0, cR);

      thighPitchL = -0.12 - sL * 0.56 * amp - liftL * 0.22 * amp;
      shinBendL = 0.16 + liftL * 0.84 * amp + Math.max(0, sL) * 0.14 * amp;

      thighPitchR = -0.12 - sR * 0.56 * amp - liftR * 0.22 * amp;
      shinBendR = 0.16 + liftR * 0.84 * amp + Math.max(0, sR) * 0.14 * amp;

      thighRollL = -0.09;
      thighRollR = 0.09;
    } else if (this.grabMode === 'hug' || this.grabMode === 'carry') {
      // Wide braced grappling squat!
      thighPitchL = -0.26;
      thighPitchR = -0.26;
      thighRollL = -0.16;
      thighRollR = 0.16;
      shinBendL = 0.42;
      shinBendR = 0.42;
    }

    const legRate = 18;
    const rb = this.legRagdollBlend;

    // --- LEFT LEG (blends upright stride -> LIVE physical legL + knee inertia!) ---
    eulerTmp.set(thighPitchL, 0, thighRollL, 'YXZ');
    qDelta.setFromEuler(eulerTmp).premultiply(qUprightFix);
    if (rb > 0.01) {
      qLegRel.copy(qPelvisInv).multiply(qLegL).normalize();
      clampQuatAngleFrom(qLegRel, Q_IDENTITY, 1.55, qLegRel);
      qDelta.slerp(qLegRel, rb);
    }
    this.applyBoneCharDeltaSmooth('Thigh_L', qHipsChar, qDelta, qThighChar, legRate, dt);

    const effShinL = THREE.MathUtils.lerp(shinBendL, knL, rb);
    eulerTmp.set(effShinL, 0, 0, 'YXZ');
    qTmp.setFromEuler(eulerTmp);
    qDelta2.copy(qDelta).multiply(qTmp);
    this.applyBoneCharDeltaSmooth('Shin_L', qThighChar, qDelta2, qShinChar, legRate, dt);

    // Keep bare sole parallel to concrete slab + realistic heel-to-toe ankle roll when walking!
    const heelRollL = moveB > 0.06 && rb < 0.3 ? Math.sin(walkP) * 0.18 * moveB : 0;
    const footLevelL = rb > 0.3 ? 0.35 : -(thighPitchL + shinBendL) * 0.65 + heelRollL;
    eulerTmp.set(footLevelL, 0, 0, 'YXZ');
    qTmp.setFromEuler(eulerTmp);
    qDelta.copy(qDelta2).multiply(qTmp);
    this.applyBoneCharDeltaSmooth('Foot_L', qShinChar, qDelta, qFootChar, legRate, dt);

    // --- RIGHT LEG (blends upright stride -> LIVE physical legR + knee inertia!) ---
    eulerTmp.set(thighPitchR, 0, thighRollR, 'YXZ');
    qDelta.setFromEuler(eulerTmp).premultiply(qUprightFix);
    if (rb > 0.01) {
      qLegRel.copy(qPelvisInv).multiply(qLegR).normalize();
      clampQuatAngleFrom(qLegRel, Q_IDENTITY, 1.55, qLegRel);
      qDelta.slerp(qLegRel, rb);
    }
    this.applyBoneCharDeltaSmooth('Thigh_R', qHipsChar, qDelta, qThighChar, legRate, dt);

    const effShinR = THREE.MathUtils.lerp(shinBendR, knR, rb);
    eulerTmp.set(effShinR, 0, 0, 'YXZ');
    qTmp.setFromEuler(eulerTmp);
    qDelta2.copy(qDelta).multiply(qTmp);
    this.applyBoneCharDeltaSmooth('Shin_R', qThighChar, qDelta2, qShinChar, legRate, dt);

    const heelRollR = moveB > 0.06 && rb < 0.3 ? -Math.sin(walkP) * 0.18 * moveB : 0;
    const footLevelR = rb > 0.3 ? 0.35 : -(thighPitchR + shinBendR) * 0.65 + heelRollR;
    eulerTmp.set(footLevelR, 0, 0, 'YXZ');
    qTmp.setFromEuler(eulerTmp);
    qDelta.copy(qDelta2).multiply(qTmp);
    this.applyBoneCharDeltaSmooth('Foot_R', qShinChar, qDelta, qFootChar, legRate, dt);
  }

  public recordAttacker(attackerId: number): void {
    this.lastAttackerId = attackerId;
    this.lastAttackerTimer = 6.0;
  }

  public getPosition(out = vTmp): THREE.Vector3 {
    const p = this.pelvis.translation();
    return out.set(p.x, p.y, p.z);
  }

  public getVisualPosition(out = vTmp): THREE.Vector3 {
    return out.copy(this.rootGroup.position);
  }

  public getStatusText(): FighterStatusText {
    if (!this.alive) return 'KO';
    if (this.stunTimer > 0) return 'PUSING!';
    if (this.isBeingCarried || this.isBeingGrabbed) return 'TERTANGKAP';
    if (this.shikoAnimTimer > 0) return 'GEMPA!';
    if (this.parrySuccessTimer > 0) return 'PARRY!';
    if (this.isGuarding) return 'TANGKIS';
    if (this.staggerTimer > 0) return 'OLENG!';
    if (this.diveActiveTimer > 0) return 'TERJANG!';
    if (this.throwAnimTimer > 0) return 'LEMPAR!';
    if (this.grabMode === 'carry') return 'ANGKAT!';
    if (this.grabMode === 'hug') return 'PELUK';
    if (this.punchPhase === 'strike') return 'MUKUL!';
    if (this.punchPhase === 'windup' && this.punchIsHeavy) return 'CHARGE';
    if (this.dashActiveTimer > 0) return 'DASH!';
    if (!this.grounded && this.airborneTime > 0.1) return 'LOMPAT!';
    if (this.chargeTime > 0) return 'CHARGE';
    return 'SIAP';
  }

  private trackMat<T extends THREE.Material>(m: T): T {
    this.ownedMaterials.push(m);
    return m;
  }

  private trackGeo<T extends THREE.BufferGeometry>(g: T): T {
    this.ownedGeometries.push(g);
    return g;
  }

  public dispose(): void {
    this.scene.remove(this.rootGroup, this.dizzyGroup, this.fistGlowL, this.fistGlowR);
    if (this.throwAimArrow) {
      this.scene.remove(this.throwAimArrow);
    }
    if (this.playerMarker) {
      this.scene.remove(this.playerMarker);
    }
    for (const g of this.ownedGeometries) g.dispose();
    for (const m of this.ownedMaterials) m.dispose();
  }
}
