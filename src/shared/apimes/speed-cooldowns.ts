const COOLDOWN_MS = 30_000

export class SpeedCooldowns {
  constructor(
    private readonly deadlines = new Map<string, number>(),
    private readonly now = 0
  ) {}

  remaining(id: string, route: string): number {
    return Math.max(0, Math.ceil(((this.deadlines.get(`${route}:${id}`) ?? 0) - this.now) / 1000))
  }

  start(id: string, route: string, now: number) {
    return new SpeedCooldowns(new Map(this.deadlines).set(`${route}:${id}`, now + COOLDOWN_MS), now)
  }

  tick(now: number) {
    return new SpeedCooldowns(new Map([...this.deadlines].filter(([, end]) => end > now)), now)
  }

  get waiting() {
    return this.deadlines.size > 0
  }
}
