type Workout = { date: string; source: string; [k: string]: any };
type Entry = {
  workout: Workout;
  revision: number;
  dirty: boolean;
  remote?: { workout: Workout; revision: number };
};
type Api = (path: string, options?: RequestInit) => Promise<Response>;
function comparable(value: any): string {
  return JSON.stringify(value, (_, v) =>
    v && typeof v === "object" && !Array.isArray(v)
      ? Object.fromEntries(
          Object.keys(v)
            .sort()
            .map((k) => [k, v[k]]),
        )
      : v,
  );
}
const keyOf = (w: Workout) => w.date + "\n" + w.source.trim();
async function idOf(key: string) {
  const hash = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(key),
  );
  return Array.from(new Uint8Array(hash), (b) =>
    b.toString(16).padStart(2, "0"),
  ).join("");
}
export class WorkoutStore {
  private entries: Map<string, Entry>;
  private running = false;
  private requested = false;
  onUpdate = () => {};
  constructor(
    private key: string,
    private api: Api,
    private status: (message: string) => void,
  ) {
    this.entries = new Map(JSON.parse(localStorage.getItem(key) || "[]"));
  }
  get workouts() {
    return Array.from(this.entries.values(), (e) => structuredClone(e.workout));
  }
  get pending() {
    return [...this.entries.values()].some((e) => e.dirty);
  }
  get conflicts() {
    return [...this.entries.values()].filter((e) => e.remote);
  }
  private persist() {
    localStorage.setItem(this.key, JSON.stringify([...this.entries]));
  }
  save(workouts: Workout[]) {
    for (const w of workouts) {
      const k = keyOf(w),
        old = this.entries.get(k);
      if (!old || JSON.stringify(old.workout) !== JSON.stringify(w))
        this.entries.set(k, {
          ...old,
          workout: structuredClone(w),
          revision: old?.revision || 0,
          dirty: true,
        });
    }
    this.persist();
    void this.sync();
  }
  resolve(entry: Entry, keepDevice: boolean) {
    const e = this.entries.get(keyOf(entry.workout));
    if (!e?.remote || (keepDevice && e.remote.workout.closedDate)) return;
    e.revision = e.remote.revision;
    if (!keepDevice) e.workout = e.remote.workout;
    e.dirty = keepDevice;
    delete e.remote;
    this.persist();
    this.onUpdate();
    void this.sync();
  }
  async sync() {
    if (this.running) {
      this.requested = true;
      return;
    }
    this.running = true;
    this.status("Syncing…");
    try {
      do {
        this.requested = false;
        let after = "";
        const versions = new Map<string, number>();
        do {
          const response = await this.api("/workouts?after=" + after);
          if (!response.ok) throw Error();
          const rows = await response.json();
          for (const row of rows) versions.set(row.id, row.revision);
          after = rows.length === 200 ? rows.at(-1).id : "";
        } while (after);
        const known = new Set<string>();
        let changed = false;
        for (const [key, entry] of this.entries) {
          const id = await idOf(key);
          known.add(id);
          const remoteRevision = versions.get(id) || 0;
          if (remoteRevision !== entry.revision) {
            const response = await this.api("/workouts/" + id);
            if (!response.ok) throw Error();
            const remote = await response.json(),
              current = this.entries.get(key)!;
            if (
              current.dirty &&
              comparable(current.workout) !== comparable(remote.workout)
            ) {
              current.remote = remote;
              changed = true;
              continue;
            }
            this.entries.set(key, { ...remote, dirty: false });
            changed = true;
            continue;
          }
          if (!entry.dirty || entry.remote) continue;
          const sent = JSON.stringify(entry.workout);
          const response = await this.api("/workouts/" + id, {
            method: "PUT",
            body: JSON.stringify({
              revision: entry.revision,
              workout: entry.workout,
            }),
          });
          if (response.status === 409 || response.status === 423) {
            this.requested = true;
            continue;
          }
          if (!response.ok) throw Error();
          const current = this.entries.get(key)!;
          current.revision = (await response.json()).revision;
          current.dirty = JSON.stringify(current.workout) !== sent;
        }
        for (const id of versions.keys())
          if (!known.has(id)) {
            const response = await this.api("/workouts/" + id);
            if (!response.ok) throw Error();
            const remote = await response.json(),
              k = keyOf(remote.workout);
            if (!this.entries.has(k)) {
              this.entries.set(k, { ...remote, dirty: false });
              changed = true;
            }
          }
        this.persist();
        if (changed) this.onUpdate();
      } while (this.requested);
      this.status(
        this.conflicts.length
          ? "Review conflicting edits"
          : this.pending
            ? "Saved on this device"
            : "Synced",
      );
    } catch {
      this.status(
        this.pending
          ? "Saved on this device · sync pending"
          : "Offline or sign-in expired · retry sync",
      );
    } finally {
      this.running = false;
    }
  }
}
