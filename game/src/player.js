// The swimmer: a soft capsule of water-borne weight, moved by held keys and pointed by the mouse.
// There is no gravity under the sea, only drag, so every acceleration decays and the swimmer keeps
// a little glide. Collision is axis by axis against the same voxel grid the renderer draws, and the
// probes (submerged, at a vent, over the surface) are what the run's oxygen rule reads.
import { PLAYER, WORLD } from './config.js';

const SEA = WORLD.water;
const EPS = 1e-4;

export function createPlayer(spawn) {
  const body = {
    x: spawn.x,
    y: spawn.y,
    z: spawn.z,
    vx: 0,
    vy: 0,
    vz: 0,
    yaw: Math.PI,
    pitch: -0.08,
    radius: PLAYER.radius,
    height: PLAYER.height,
    eye: PLAYER.eye,
    bob: 0,
    speed: 0,
    submerged: true,
    atSurface: false,
    nearVent: false,
    depth: 0,
  };

  /** The eye's height above the seabed's datum: what the camera sits at. */
  const eyeY = () => body.y + body.eye + body.bob;

  /** The solid cell range an AABB would overlap, tested without allocating per cell. */
  function blocked(world, x, y, z) {
    const r = body.radius;
    const x0 = Math.floor(x - r);
    const x1 = Math.floor(x + r);
    const z0 = Math.floor(z - r);
    const z1 = Math.floor(z + r);
    const y0 = Math.floor(y + EPS);
    const y1 = Math.floor(y + body.height - EPS);
    for (let by = y0; by <= y1; by += 1) {
      for (let bz = z0; bz <= z1; bz += 1) {
        for (let bx = x0; bx <= x1; bx += 1) {
          if (world.solid(bx, by, bz)) return true;
        }
      }
    }
    return false;
  }

  /** Slide along one axis, stopping on the cell face the body would cross. */
  function moveAxis(world, axis, amount) {
    if (amount === 0) return false;
    const steps = Math.max(1, Math.ceil(Math.abs(amount) / 0.18));
    const step = amount / steps;
    const px = body.x;
    const py = body.y;
    const pz = body.z;
    for (let s = 0; s < steps; s += 1) {
      if (axis === 'x') body.x += step;
      else if (axis === 'y') body.y += step;
      else body.z += step;
      if (!blocked(world, body.x, body.y, body.z)) continue;
      // Snap back to the boundary of the cell that blocked the move.
      if (axis === 'x') {
        body.x = step > 0 ? Math.floor(body.x + body.radius) - body.radius - EPS : Math.floor(body.x - body.radius) + 1 + body.radius + EPS;
        body.vx = 0;
      } else if (axis === 'y') {
        body.y = step > 0 ? Math.floor(body.y + body.height) - body.height - EPS : Math.floor(body.y) + 1 + EPS;
        body.vy = 0;
      } else {
        body.z = step > 0 ? Math.floor(body.z + body.radius) - body.radius - EPS : Math.floor(body.z - body.radius) + 1 + body.radius + EPS;
        body.vz = 0;
      }
      // A snapped position may still overlap a diagonal corner: undo the whole axis move then.
      if (blocked(world, body.x, body.y, body.z)) {
        body.x = px;
        body.y = py;
        body.z = pz;
        if (axis === 'x') body.vx = 0;
        else if (axis === 'y') body.vy = 0;
        else body.vz = 0;
      }
      return true;
    }
    return false;
  }

  /**
   * Advance one fixed step. `wish` is { forward, strafe, up } in -1..1, already in the world's frame
   * of the swimmer's yaw; `dt` is the fixed step; `speedScale` is the v4 frenzy's swim multiplier.
   * Returns the move that happened, for sounds.
   */
  function update(dt, world, wish, speedScale = 1) {
    const cos = Math.cos(body.yaw);
    const sin = Math.sin(body.yaw);
    // Forward is -z at yaw 0, matching the renderer's camera basis.
    let wx = -sin * wish.forward + cos * wish.strafe;
    let wz = -cos * wish.forward - sin * wish.strafe;
    const wl = Math.hypot(wx, wz);
    if (wl > 1) {
      wx /= wl;
      wz /= wl;
    }
    const boost = wish.forward > 0 ? 1 : 0.82;
    body.vx += wx * PLAYER.accel * boost * dt;
    body.vz += wz * PLAYER.accel * boost * dt;
    body.vy += wish.up * PLAYER.accel * 0.62 * dt;
    // The water pushes back on everything.
    const drag = Math.exp(-PLAYER.drag * dt);
    body.vx *= drag;
    body.vz *= drag;
    body.vy *= drag;
    body.vy += 0.55 * dt; // a gentle lift, so standing still still floats you up a little
    const maxSpeed = PLAYER.maxSpeed * speedScale;
    const speed = Math.hypot(body.vx, body.vy, body.vz);
    if (speed > maxSpeed) {
      const k = maxSpeed / speed;
      body.vx *= k;
      body.vy *= k;
      body.vz *= k;
    }
    moveAxis(world, 'x', body.vx * dt);
    moveAxis(world, 'z', body.vz * dt);
    moveAxis(world, 'y', body.vy * dt);

    // Swim up to the surface but never fly out of it.
    const cap = SEA - 1.15;
    if (body.y > cap) {
      body.y = cap;
      if (body.vy > 0) body.vy = 0;
    }
    if (body.y < 0.2) {
      body.y = 0.2;
      if (body.vy < 0) body.vy = 0;
    }

    body.speed = Math.hypot(body.vx, body.vy, body.vz);
    body.bob = Math.sin(performance.now() * 0.0021) * Math.min(0.045, body.speed * 0.012);
    body.submerged = eyeY() <= SEA;
    body.atSurface = eyeY() > SEA - 0.55;
    const ey = eyeY();
    body.nearVent = false;
    for (const vent of world.vents) {
      if (Math.abs(vent.x - body.x) < 3.4 && Math.abs(vent.z - body.z) < 3.4 && Math.abs(vent.y - ey) < 6.5) {
        body.nearVent = true;
        break;
      }
    }
    body.depth = Math.max(0, SEA - body.y);
    return { submerged: body.submerged, atSurface: body.atSurface, nearVent: body.nearVent };
  }

  /** Point the swimmer: clamped pitch, wrapped yaw. */
  function look(dx, dy, sensitivity = PLAYER.lookSpeed) {
    body.yaw -= dx * sensitivity;
    body.pitch -= dy * sensitivity;
    const limit = Math.PI / 2 - 0.02;
    body.pitch = Math.max(-limit, Math.min(limit, body.pitch));
    if (body.yaw > Math.PI * 2) body.yaw -= Math.PI * 2;
    if (body.yaw < 0) body.yaw += Math.PI * 2;
  }

  /** Where the eye is, and the direction it looks. */
  function camera() {
    return { x: body.x, y: eyeY(), z: body.z, yaw: body.yaw, pitch: body.pitch };
  }

  /** The camera's forward vector, the same one the renderer uses. */
  function forward() {
    const cp = Math.cos(body.pitch);
    return [-Math.sin(body.yaw) * cp, Math.sin(body.pitch), -Math.cos(body.yaw) * cp];
  }

  /**
   * An updraft current's push, added before the step so the water's drag shapes it. `strength` is
   * already eased by the run, so the column fades in and out instead of snapping on.
   */
  function applyCurrent(dt, strength, accel = 36) {
    if (strength <= 0) return;
    body.vy += strength * accel * dt;
    const cap = PLAYER.maxSpeed * 0.94;
    if (body.vy > cap) body.vy = cap;
  }

  /** Move straight up (through the same collision the swimmer uses) and say whether the way was clear. */
  function lift(world, dy) {
    if (dy <= 0) return true;
    return !moveAxis(world, 'y', dy);
  }

  /**
   * Safety net: if a rising build ever ends up inside the swimmer, step sideways or up to the
   * nearest free cell. Buoyancy can move blocks without asking the player, so the dive must never
   * be able to trap them.
   */
  function unstick(world) {
    if (!blocked(world, body.x, body.y, body.z)) return false;
    const tries = [
      [0, 1, 0], [0, 2, 0], [0, -1, 0], [0, -2, 0],
      [1, 0, 0], [-1, 0, 0], [0, 0, 1], [0, 0, -1],
      [1, 1, 0], [-1, 1, 0], [0, 1, 1], [0, 1, -1],
    ];
    for (const [dx, dy, dz] of tries) {
      const y = Math.max(0.2, Math.min(SEA - 1.15, body.y + dy));
      if (!blocked(world, body.x + dx, y, body.z + dz)) {
        body.x += dx;
        body.y = y;
        body.z += dz;
        body.vx = 0;
        body.vy = 0;
        body.vz = 0;
        return true;
      }
    }
    return false;
  }

  /** Teleport (the staged screenshots use this), without leaving the water. */
  function moveTo(x, y, z, yaw = body.yaw, pitch = body.pitch) {
    body.x = x;
    body.y = Math.min(y, SEA - 1.15);
    body.z = z;
    body.vx = 0;
    body.vy = 0;
    body.vz = 0;
    body.yaw = yaw;
    body.pitch = pitch;
  }

  return { body, update, look, camera, forward, moveTo, eyeY, lift, unstick, applyCurrent };
}
