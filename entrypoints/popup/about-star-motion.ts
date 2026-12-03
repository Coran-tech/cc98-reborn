const GRAVITY = 1050; // CSS pixels per second squared.
const BOUNCE_RESTITUTION = 0.57;
const HORIZONTAL_DAMPING = 0.62;
const BOUNCE_COUNT = 3;

export function aboutStarKeyframes(x: number, y: number, durationMs: number): Keyframe[] {
  const drop = Math.max(1, -y);
  const fallTime = Math.sqrt((2 * drop) / GRAVITY);
  const launchSpeeds = [
    0,
    ...Array.from(
      { length: BOUNCE_COUNT },
      (_, i) => fallTime * GRAVITY * BOUNCE_RESTITUTION ** (i + 1)
    )
  ];
  const legs = launchSpeeds.map((speed, index) => ({
    speed,
    time: index === 0 ? fallTime : (2 * speed) / GRAVITY,
    grip: HORIZONTAL_DAMPING ** index
  }));
  // Solve for the initial rightward speed so the last bounce ends at the target.
  const distanceAtUnitSpeed = legs.reduce((sum, leg) => sum + leg.time * leg.grip, 0);
  const frames: Keyframe[] = [];
  let elapsed = 0;
  let travelledAtUnitSpeed = 0;

  for (const [index, leg] of legs.entries()) {
    // Even sampling keeps the apex and both ends of every rebound exact.
    const steps = Math.max(2, 2 * Math.ceil((leg.time * 60) / 2));
    for (let n = index === 0 ? 0 : 1; n <= steps; n++) {
      const t = (n / steps) * leg.time;
      const progress = (travelledAtUnitSpeed + t * leg.grip) / distanceAtUnitSpeed;
      const px = x * (1 - progress);
      const py =
        n === steps ? 0 : (index === 0 ? -drop : 0) - leg.speed * t + (GRAVITY / 2) * t * t;
      const growth = Math.min(1, (elapsed + t) / fallTime);
      const scale = 1 - 0.54 * (1 - growth) ** 2;
      frames.push({
        offset: ((elapsed + t) * 1000) / durationMs,
        transform: `translate(${px}px, ${py}px) rotate(${progress * 90}deg) scale(${scale})`,
        opacity: 1
      });
    }
    elapsed += leg.time;
    travelledAtUnitSpeed += leg.time * leg.grip;
  }
  frames.push(
    { offset: 0.9, transform: "none", opacity: 1 },
    { offset: 1, transform: "none", opacity: 0 }
  );
  return frames;
}
