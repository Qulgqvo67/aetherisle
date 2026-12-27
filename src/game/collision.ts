// Collision world: circles for trunks, boulders, posts and wells; oriented boxes for
// walls, closed doors, fences, railings, counters and benches. Shapes are stored in
// spatial grids so only nearby shapes are tested.

export type ColliderKind = 'tree' | 'rock' | 'prop' | 'house' | 'wall' | 'fence' | 'bridge';

export interface CircleCollider {
  x: number;
  z: number;
  r: number;
  kind: ColliderKind;
  tag?: string;
  houseId?: number;
}

export interface BoxCollider {
  x: number;
  z: number;
  hx: number;
  hz: number;
  rot: number;
  kind: ColliderKind;
  tag?: string;
  houseId?: number;
}

export interface ResolveResult {
  collided: boolean;
  kind: ColliderKind | null;
}

const clamp = (v: number, lo: number, hi: number): number => (v < lo ? lo : v > hi ? hi : v);

export class CollisionWorld {
  readonly cellSize = 24;
  readonly colliders: CircleCollider[] = [];
  readonly boxes: BoxCollider[] = [];
  private readonly grid = new Map<number, CircleCollider[]>();
  private readonly boxGrid = new Map<number, BoxCollider[]>();

  private key(cx: number, cz: number): number {
    // Offsets keep cell coordinates positive for bit packing.
    return ((cx + 64) << 12) | (cz + 64);
  }

  addCircle(x: number, z: number, r: number, kind: ColliderKind, extra?: { tag?: string; houseId?: number }): CircleCollider {
    const c: CircleCollider = { x, z, r, kind, ...extra };
    this.colliders.push(c);
    const cs = this.cellSize;
    const minX = Math.floor((x - r) / cs);
    const maxX = Math.floor((x + r) / cs);
    const minZ = Math.floor((z - r) / cs);
    const maxZ = Math.floor((z + r) / cs);
    for (let cz = minZ; cz <= maxZ; cz++) {
      for (let cx = minX; cx <= maxX; cx++) {
        const k = this.key(cx, cz);
        let bucket = this.grid.get(k);
        if (!bucket) {
          bucket = [];
          this.grid.set(k, bucket);
        }
        bucket.push(c);
      }
    }
    return c;
  }

  /** Add an oriented box. rot follows Three.js yaw: local +X maps to world (cos, -sin). */
  addBox(x: number, z: number, hx: number, hz: number, rot: number, kind: ColliderKind, extra?: { tag?: string; houseId?: number }): BoxCollider {
    const b: BoxCollider = { x, z, hx, hz, rot, kind, ...extra };
    this.boxes.push(b);
    const cs = this.cellSize;
    const c = Math.cos(rot);
    const s = Math.sin(rot);
    const ex = Math.abs(c) * hx + Math.abs(s) * hz;
    const ez = Math.abs(s) * hx + Math.abs(c) * hz;
    const minX = Math.floor((x - ex) / cs);
    const maxX = Math.floor((x + ex) / cs);
    const minZ = Math.floor((z - ez) / cs);
    const maxZ = Math.floor((z + ez) / cs);
    for (let cz = minZ; cz <= maxZ; cz++) {
      for (let cx = minX; cx <= maxX; cx++) {
        const k = this.key(cx, cz);
        let bucket = this.boxGrid.get(k);
        if (!bucket) {
          bucket = [];
          this.boxGrid.set(k, bucket);
        }
        bucket.push(b);
      }
    }
    return b;
  }

  private gather(x: number, z: number, radius: number): CircleCollider[] {
    const out: CircleCollider[] = [];
    const cs = this.cellSize;
    const minX = Math.floor((x - radius) / cs);
    const maxX = Math.floor((x + radius) / cs);
    const minZ = Math.floor((z - radius) / cs);
    const maxZ = Math.floor((z + radius) / cs);
    for (let cz = minZ; cz <= maxZ; cz++) {
      for (let cx = minX; cx <= maxX; cx++) {
        const bucket = this.grid.get(this.key(cx, cz));
        if (!bucket) continue;
        for (let i = 0; i < bucket.length; i++) {
          const c = bucket[i];
          if (out.indexOf(c) === -1) out.push(c);
        }
      }
    }
    return out;
  }

  private gatherBoxes(x: number, z: number, radius: number): BoxCollider[] {
    const out: BoxCollider[] = [];
    const cs = this.cellSize;
    const minX = Math.floor((x - radius) / cs);
    const maxX = Math.floor((x + radius) / cs);
    const minZ = Math.floor((z - radius) / cs);
    const maxZ = Math.floor((z + radius) / cs);
    for (let cz = minZ; cz <= maxZ; cz++) {
      for (let cx = minX; cx <= maxX; cx++) {
        const bucket = this.boxGrid.get(this.key(cx, cz));
        if (!bucket) continue;
        for (let i = 0; i < bucket.length; i++) {
          const b = bucket[i];
          if (out.indexOf(b) === -1) out.push(b);
        }
      }
    }
    return out;
  }

  /** Push a round walker out of any solid shape it overlaps. Mutates p.x / p.z. */
  resolve(p: { x: number; z: number }, bodyRadius: number, skip?: CircleCollider | null): ResolveResult {
    let collided = false;
    let kind: ColliderKind | null = null;
    const local = this.gather(p.x, p.z, bodyRadius + 3.2);
    // A long wall can overlap the query cell without its centre being nearby, so pad the box query.
    const localBoxes = this.gatherBoxes(p.x, p.z, bodyRadius + this.cellSize);
    const br = bodyRadius;

    for (let pass = 0; pass < 4; pass++) {
      let moved = false;

      for (let i = 0; i < local.length; i++) {
        const c = local[i];
        if (c === skip) continue;
        const dx = p.x - c.x;
        const dz = p.z - c.z;
        const minDist = c.r + br;
        const d2 = dx * dx + dz * dz;
        if (d2 >= minDist * minDist) continue;
        let d = Math.sqrt(d2);
        let nx: number;
        let nz: number;
        if (d < 1e-5) {
          nx = 1;
          nz = 0;
          d = 0;
        } else {
          nx = dx / d;
          nz = dz / d;
        }
        p.x = c.x + nx * minDist;
        p.z = c.z + nz * minDist;
        collided = true;
        moved = true;
        kind = c.kind;
      }

      for (let i = 0; i < localBoxes.length; i++) {
        const b = localBoxes[i];
        // Broad phase per box (important for long walls whose centre is far from the walker).
        const bx = p.x - b.x;
        const bz = p.z - b.z;
        const reach = Math.hypot(b.hx, b.hz) + br;
        if (bx * bx + bz * bz > reach * reach) continue;

        const c = Math.cos(b.rot);
        const s = Math.sin(b.rot);
        let lx = c * bx - s * bz;
        let lz = s * bx + c * bz;

        const px = clamp(lx, -b.hx, b.hx);
        const pz = clamp(lz, -b.hz, b.hz);
        const qx = lx - px;
        const qz = lz - pz;
        const d2 = qx * qx + qz * qz;

        if (d2 > 1e-12) {
          // Centre is outside the box: push away from the nearest point on its edge or corner.
          if (d2 >= br * br) continue;
          const d = Math.sqrt(d2);
          // Place the walker exactly br beyond the nearest point (not br beyond its current depth).
          const scale = br / d;
          lx = px + qx * scale;
          lz = pz + qz * scale;
        } else {
          // Centre is inside the box: leave through the nearest face.
          const penX = b.hx - Math.abs(lx);
          const penZ = b.hz - Math.abs(lz);
          if (penX <= penZ) lx = (lx >= 0 ? 1 : -1) * (b.hx + br);
          else lz = (lz >= 0 ? 1 : -1) * (b.hz + br);
        }

        p.x = b.x + c * lx + s * lz;
        p.z = b.z - s * lx + c * lz;
        collided = true;
        moved = true;
        kind = b.kind;
      }

      if (!moved) break;
    }
    return { collided, kind };
  }

  /** True when a round walker at x/z would overlap a solid shape. */
  overlaps(x: number, z: number, bodyRadius: number): boolean {
    const near = this.gather(x, z, bodyRadius);
    for (let i = 0; i < near.length; i++) {
      const c = near[i];
      const dx = x - c.x;
      const dz = z - c.z;
      const minDist = c.r + bodyRadius;
      if (dx * dx + dz * dz < minDist * minDist) return true;
    }
    const nearB = this.gatherBoxes(x, z, bodyRadius + this.cellSize);
    for (let i = 0; i < nearB.length; i++) {
      const b = nearB[i];
      const dx = x - b.x;
      const dz = z - b.z;
      const reach = Math.hypot(b.hx, b.hz) + bodyRadius;
      if (dx * dx + dz * dz > reach * reach) continue;
      const c = Math.cos(b.rot);
      const s = Math.sin(b.rot);
      const lx = c * dx - s * dz;
      const lz = s * dx + c * dz;
      const qx = Math.max(Math.abs(lx) - b.hx, 0);
      const qz = Math.max(Math.abs(lz) - b.hz, 0);
      if (qx * qx + qz * qz < bodyRadius * bodyRadius) return true;
    }
    return false;
  }

  nearest(x: number, z: number, maxDist = 80): CircleCollider | null {
    let best: CircleCollider | null = null;
    let bestD = maxDist * maxDist;
    for (let i = 0; i < this.colliders.length; i++) {
      const c = this.colliders[i];
      const dx = c.x - x;
      const dz = c.z - z;
      const d2 = dx * dx + dz * dz;
      if (d2 < bestD) {
        bestD = d2;
        best = c;
      }
    }
    return best;
  }
}
