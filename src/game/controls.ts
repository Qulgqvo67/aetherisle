import * as THREE from 'three';
import { clamp } from './noise';
import { CollisionWorld } from './collision';
import { onBridge, onRiverBridge } from './layout';
import { SPAWN, gradientAt, heightAt, isStreamBlocked, isRiverBlocked, walkHeightAt } from './terrain';

export const EYE_HEIGHT = 1.68;
export const PLAYER_RADIUS = 0.36;
const WALK_SPEED = 4.45;
const HURRY_SPEED = 6.6;
const JOY_RADIUS = 42;
const WATER_MIN = -0.55; // how deep the walker may wade
const CLIMB_LIMIT = 0.76; // rise/run limit for a single step

const MOVE_KEYS = new Set([
  'KeyW',
  'KeyA',
  'KeyS',
  'KeyD',
  'ArrowUp',
  'ArrowDown',
  'ArrowLeft',
  'ArrowRight',
  'ShiftLeft',
  'ShiftRight',
]);

export class FirstPersonControls {
  readonly isTouch: boolean;
  started = false;
  x = SPAWN.x;
  z = SPAWN.z;
  yaw = 0.04;
  pitch = -0.045;
  eyeY = 0;
  groundY = 0;

  onFirstInput: (() => void) | null = null;

  private vx = 0;
  private vz = 0;
  private readonly keys = new Set<string>();
  private inputX = 0;
  private inputY = 0;
  private movePointer: number | null = null;
  private lookPointer: number | null = null;
  private joyStartX = 0;
  private joyStartY = 0;
  private lastLookX = 0;
  private lastLookY = 0;
  private lookPointerType = 'mouse';
  private firstInputSent = false;

  private readonly onPointerDownBound: (e: PointerEvent) => void;
  private readonly onPointerMoveBound: (e: PointerEvent) => void;
  private readonly onPointerUpBound: (e: PointerEvent) => void;
  private readonly onKeyDownBound: (e: KeyboardEvent) => void;
  private readonly onKeyUpBound: (e: KeyboardEvent) => void;
  private readonly onBlurBound: () => void;
  private readonly onContextBound: (e: Event) => void;

  constructor(
    private readonly camera: THREE.PerspectiveCamera,
    private readonly collision: CollisionWorld,
    private readonly inputLayer: HTMLElement,
    private readonly joyBase: HTMLElement,
    private readonly joyKnob: HTMLElement,
  ) {
    this.isTouch = matchMedia('(pointer: coarse)').matches || navigator.maxTouchPoints > 0;
    this.camera.rotation.order = 'YXZ';

    this.onPointerDownBound = (e) => this.onPointerDown(e);
    this.onPointerMoveBound = (e) => this.onPointerMove(e);
    this.onPointerUpBound = (e) => this.onPointerUp(e);
    this.onKeyDownBound = (e) => this.onKeyDown(e);
    this.onKeyUpBound = (e) => this.onKeyUp(e);
    this.onBlurBound = () => this.clearInputs();
    this.onContextBound = (e) => e.preventDefault();

    this.inputLayer.addEventListener('pointerdown', this.onPointerDownBound);
    this.inputLayer.addEventListener('pointermove', this.onPointerMoveBound);
    this.inputLayer.addEventListener('pointerup', this.onPointerUpBound);
    this.inputLayer.addEventListener('pointercancel', this.onPointerUpBound);
    this.inputLayer.addEventListener('lostpointercapture', this.onPointerUpBound);
    this.inputLayer.addEventListener('contextmenu', this.onContextBound);
    window.addEventListener('keydown', this.onKeyDownBound);
    window.addEventListener('keyup', this.onKeyUpBound);
    window.addEventListener('blur', this.onBlurBound);

    this.placeAt(SPAWN.x, SPAWN.z, 0.04, -0.045, true);
  }

  setStarted(value: boolean): void {
    this.started = value;
    this.inputLayer.classList.toggle('is-active', value);
    if (!value) this.clearInputs();
  }

  private firstInput(): void {
    if (this.firstInputSent) return;
    this.firstInputSent = true;
    this.onFirstInput?.();
  }

  private clearInputs(): void {
    this.keys.clear();
    this.inputX = 0;
    this.inputY = 0;
    this.movePointer = null;
    this.lookPointer = null;
    this.vx = 0;
    this.vz = 0;
    this.joyBase.classList.remove('is-on');
    this.joyKnob.style.transform = 'translate(0px, 0px)';
    this.inputLayer.classList.remove('is-dragging');
  }

  private onPointerDown(e: PointerEvent): void {
    if (!this.started) return;
    e.preventDefault();
    const isTouch = e.pointerType === 'touch' || e.pointerType === 'pen';
    try {
      this.inputLayer.setPointerCapture(e.pointerId);
    } catch {
      // Pointer capture can fail if the pointer already ended; dragging still works.
    }

    if (isTouch && e.clientX < window.innerWidth * 0.5 && this.movePointer === null) {
      this.movePointer = e.pointerId;
      this.joyStartX = e.clientX;
      this.joyStartY = e.clientY;
      this.joyBase.style.left = `${e.clientX}px`;
      this.joyBase.style.top = `${e.clientY}px`;
      this.joyBase.classList.add('is-on');
      this.joyKnob.style.transform = 'translate(0px, 0px)';
      this.firstInput();
      return;
    }

    if (this.lookPointer === null) {
      this.lookPointer = e.pointerId;
      this.lookPointerType = e.pointerType;
      this.lastLookX = e.clientX;
      this.lastLookY = e.clientY;
      this.inputLayer.classList.add('is-dragging');
      this.firstInput();
    }
  }

  private onPointerMove(e: PointerEvent): void {
    if (!this.started) return;
    if (e.pointerId === this.movePointer) {
      let dx = e.clientX - this.joyStartX;
      let dy = e.clientY - this.joyStartY;
      const len = Math.hypot(dx, dy);
      if (len > JOY_RADIUS) {
        dx = (dx / len) * JOY_RADIUS;
        dy = (dy / len) * JOY_RADIUS;
      }
      this.joyKnob.style.transform = `translate(${dx}px, ${dy}px)`;
      let nx = dx / JOY_RADIUS;
      let ny = -dy / JOY_RADIUS;
      const mag = Math.hypot(nx, ny);
      const dead = 0.1;
      if (mag < dead) {
        nx = 0;
        ny = 0;
      } else {
        const scaled = clamp((mag - dead) / (1 - dead), 0, 1) / mag;
        nx *= scaled;
        ny *= scaled;
      }
      this.inputX = nx;
      this.inputY = ny;
      return;
    }
    if (e.pointerId === this.lookPointer) {
      const dx = e.clientX - this.lastLookX;
      const dy = e.clientY - this.lastLookY;
      this.lastLookX = e.clientX;
      this.lastLookY = e.clientY;
      const touch = this.lookPointerType === 'touch' || this.lookPointerType === 'pen';
      const yawSens = touch ? 0.0047 : 0.0026;
      const pitchSens = touch ? 0.0043 : 0.0024;
      this.yaw -= dx * yawSens;
      this.pitch = clamp(this.pitch - dy * pitchSens, -1.12, 1.515);
    }
  }

  private onPointerUp(e: PointerEvent): void {
    if (e.pointerId === this.movePointer) {
      this.movePointer = null;
      this.inputX = 0;
      this.inputY = 0;
      this.joyBase.classList.remove('is-on');
      this.joyKnob.style.transform = 'translate(0px, 0px)';
    }
    if (e.pointerId === this.lookPointer) {
      this.lookPointer = null;
      this.inputLayer.classList.remove('is-dragging');
    }
    if (this.inputLayer.hasPointerCapture(e.pointerId)) {
      try {
        this.inputLayer.releasePointerCapture(e.pointerId);
      } catch {
        // Already released.
      }
    }
  }

  private onKeyDown(e: KeyboardEvent): void {
    if (!this.started || !MOVE_KEYS.has(e.code)) return;
    if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
    e.preventDefault();
    this.keys.add(e.code);
    this.firstInput();
  }

  private onKeyUp(e: KeyboardEvent): void {
    this.keys.delete(e.code);
  }

  /** Direct pose set, used by the start state and by test hooks. */
  placeAt(x: number, z: number, yaw: number, pitch: number, snap = true): void {
    this.x = x;
    this.z = z;
    this.yaw = yaw;
    this.pitch = clamp(pitch, -1.12, 1.515);
    this.vx = 0;
    this.vz = 0;
    this.groundY = walkHeightAt(x, z);
    const targetY = this.groundY + EYE_HEIGHT;
    this.eyeY = snap ? targetY : this.eyeY;
    this.syncCamera();
  }

  private terrainAllows(fx: number, fz: number, tx: number, tz: number, len: number): boolean {
    // The stream and river are off-limits on foot; bridge decks are the only crossings.
    if (isStreamBlocked(tx, tz)) return false;
    if (isRiverBlocked(tx, tz)) return false;
    // The deck surface covers half + 0.2; use the same span (plus a hair) so the deck ends are not treated as carved bank.
    const onDeck = onBridge(tx, tz, -0.25) || onRiverBridge(tx, tz, -0.25);
    const h1 = walkHeightAt(tx, tz);
    if (!onDeck && h1 < WATER_MIN) return false;
    const h0 = walkHeightAt(fx, fz);
    const climb = h1 - h0;
    // A short step up onto or off the deck is allowed; elsewhere the slope limit applies.
    const climbLimit = onDeck || onBridge(fx, fz, -0.25) || onRiverBridge(fx, fz, -0.25) ? 0.3 : CLIMB_LIMIT * len + 0.0035;
    if (climb > climbLimit) return false;
    if (onDeck) return true;
    // Stepping off the deck onto the bank: the carved bed lies under the deck nearby, so skip the bank slope checks here.
    if (onBridge(fx, fz, -0.25) || onRiverBridge(fx, fz, -0.25)) return true;
    const g = gradientAt(fx, fz, 0.85);
    const slope = Math.hypot(g.x, g.z);
    if (slope > 1.3) return false;
    if (slope > 0.95 && climb > -0.015) return false;
    const gt = gradientAt(tx, tz, 1.0);
    if (Math.hypot(gt.x, gt.z) > 1.12) return false;
    return true;
  }

  private attemptStep(fx: number, fz: number, tx: number, tz: number): boolean {
    const cand = { x: tx, z: tz };
    this.collision.resolve(cand, PLAYER_RADIUS);
    const mx = cand.x - fx;
    const mz = cand.z - fz;
    const len = Math.hypot(mx, mz);
    // Pushed straight back to where we stood: blocked cleanly, so skip the slide fallbacks.
    if (len < 1e-5) return true;
    if (!this.terrainAllows(fx, fz, cand.x, cand.z, len)) return false;
    this.x = cand.x;
    this.z = cand.z;
    return true;
  }

  private applyStep(dx: number, dz: number): void {
    const fx = this.x;
    const fz = this.z;
    const stepLen = Math.hypot(dx, dz);
    if (stepLen < 1e-6) return;
    if (this.attemptStep(fx, fz, fx + dx, fz + dz)) return;

    // If a steep rise blocks the diagonal, glide along the contour.
    const g = gradientAt(fx, fz, 0.85);
    const s2 = g.x * g.x + g.z * g.z;
    if (s2 > 0.08) {
      const dot = (g.x * dx + g.z * dz) / s2;
      if (dot > 0) {
        const tx = dx - g.x * dot;
        const tz = dz - g.z * dot;
        if (Math.hypot(tx, tz) > stepLen * 0.3 && this.attemptStep(fx, fz, fx + tx, fz + tz)) return;
      }
    }
    // Axis fallbacks slide along shorelines and the rims of objects.
    if (Math.abs(dx) > 0.003 && this.attemptStep(fx, fz, fx + dx, fz)) return;
    if (Math.abs(dz) > 0.003 && this.attemptStep(fx, fz, fx, fz + dz)) return;
  }

  private syncCamera(): void {
    this.camera.position.set(this.x, this.eyeY, this.z);
    this.camera.rotation.set(this.pitch, this.yaw, 0, 'YXZ');
    this.camera.updateMatrixWorld();
  }

  update(dt: number): void {
    let ix = 0;
    let iy = 0;
    if (this.started) {
      ix = this.inputX;
      iy = this.inputY;
      let kx = 0;
      let ky = 0;
      if (this.keys.has('KeyW') || this.keys.has('ArrowUp')) ky += 1;
      if (this.keys.has('KeyS') || this.keys.has('ArrowDown')) ky -= 1;
      if (this.keys.has('KeyD') || this.keys.has('ArrowRight')) kx += 1;
      if (this.keys.has('KeyA') || this.keys.has('ArrowLeft')) kx -= 1;
      if (kx !== 0 || ky !== 0) {
        const kl = Math.hypot(kx, ky);
        ix += kx / kl;
        iy += ky / kl;
      }
      const l = Math.hypot(ix, iy);
      if (l > 1) {
        ix /= l;
        iy /= l;
      }
    }

    const hurry = this.keys.has('ShiftLeft') || this.keys.has('ShiftRight');
    const speed = (hurry ? HURRY_SPEED : WALK_SPEED) * (this.isTouch ? 1.03 : 1);
    const fwdX = -Math.sin(this.yaw);
    const fwdZ = -Math.cos(this.yaw);
    const rgtX = Math.cos(this.yaw);
    const rgtZ = -Math.sin(this.yaw);
    const targetVx = (rgtX * ix + fwdX * iy) * speed;
    const targetVz = (rgtZ * ix + fwdZ * iy) * speed;
    const accel = ix !== 0 || iy !== 0 ? 9 : 11;
    const k = 1 - Math.exp(-dt * accel);
    this.vx += (targetVx - this.vx) * k;
    this.vz += (targetVz - this.vz) * k;
    if (Math.abs(this.vx) < 0.002) this.vx = 0;
    if (Math.abs(this.vz) < 0.002) this.vz = 0;

    const dx = this.vx * dt;
    const dz = this.vz * dt;
    const dist = Math.hypot(dx, dz);
    if (dist > 1e-6) {
      const steps = Math.max(1, Math.ceil(dist / 0.085));
      for (let s = 0; s < steps; s++) this.applyStep(dx / steps, dz / steps);
    }

    this.groundY = walkHeightAt(this.x, this.z);
    const targetY = this.groundY + EYE_HEIGHT;
    const yk = 1 - Math.exp(-dt * 14);
    this.eyeY += (targetY - this.eyeY) * yk;
    // Smoothing must never let the lens sink into a rise.
    this.eyeY = Math.max(this.eyeY, this.groundY + 1.22);
    this.syncCamera();
  }
}
