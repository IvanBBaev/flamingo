/**
 * TypeScript source of the prompt corpus: text that is sent, never run. Written for memfit
 * for invented programs; nothing here is copied or adapted from another project (ADR 0007).
 * Editing a passage changes the corpus digest and every prompt.
 */
export const CODE: readonly string[] = [
  String.raw`// Plans the milling intervals of one day from predicted basin heights.
export interface HeightSample {
  readonly minute: number;
  readonly upperCm: number;
  readonly lowerCm: number;
}

export interface MillRun {
  readonly startMinute: number;
  readonly endMinute: number;
  readonly lowestHeadCm: number;
}

const SETTLE_MINUTES = 40;
const SHORTEST_RUN_MINUTES = 25;

export function planRuns(samples: readonly HeightSample[], minHeadCm: number): MillRun[] {
  const runs: MillRun[] = [];
  let open: { start: number; lowest: number } | null = null;
  let turnedAt = 0;
  let wasRising = false;
  for (const [index, sample] of samples.entries()) {
    const before = samples[index - 1] ?? sample;
    const rising = sample.upperCm > before.upperCm;
    if (rising !== wasRising) turnedAt = sample.minute;
    wasRising = rising;
    const head = sample.upperCm - sample.lowerCm;
    const settled = sample.minute - turnedAt >= SETTLE_MINUTES;
    if (settled && head >= minHeadCm) {
      open ??= { start: sample.minute, lowest: head };
      open.lowest = Math.min(open.lowest, head);
      continue;
    }
    if (open !== null && sample.minute - open.start >= SHORTEST_RUN_MINUTES) {
      runs.push({ startMinute: open.start, endMinute: sample.minute, lowestHeadCm: open.lowest });
    }
    open = null;
  }
  return runs;
}`,

  String.raw`// Drawer addresses of the seed archive and their printed labels, for example "V2/R07/C11/D3".
export type DrawerAddress = {
  vault: number;
  row: number;
  column: number;
  drawer: number;
};

type Part = { key: keyof DrawerAddress; mark: string; digits: number; max: number };

const PARTS: readonly Part[] = [
  { key: 'vault', mark: 'V', digits: 1, max: 6 },
  { key: 'row', mark: 'R', digits: 2, max: 48 },
  { key: 'column', mark: 'C', digits: 2, max: 30 },
  { key: 'drawer', mark: 'D', digits: 1, max: 9 },
];

export function printLabel(address: DrawerAddress): string {
  return PARTS.map((part) => {
    const value = address[part.key];
    if (value < 1 || value > part.max) {
      throw new RangeError(part.key + ' must be between 1 and ' + part.max + ', got ' + value);
    }
    return part.mark + String(value).padStart(part.digits, '0');
  }).join('/');
}

export function readLabel(label: string): DrawerAddress {
  const pieces = label.trim().toUpperCase().split('/');
  if (pieces.length !== PARTS.length) throw new Error('label needs four parts: ' + label);
  const address: DrawerAddress = { vault: 0, row: 0, column: 0, drawer: 0 };
  for (const [index, part] of PARTS.entries()) {
    const piece = pieces[index] ?? '';
    const digits = piece.slice(part.mark.length);
    if (!piece.startsWith(part.mark) || !/^[0-9]+$/.test(digits)) {
      throw new Error('cannot read the ' + part.key + ' in ' + label);
    }
    address[part.key] = Number(digits);
  }
  return address;
}`,

  String.raw`// Groups lantern buoys into lit, quiet and lost from the age of their last report.
import type { BuoyReport, SeaState } from './radio';

export type BuoyGroup = 'lit' | 'quiet' | 'lost';

export interface LossModel {
  /** Share of reports that never arrive in this sea state, between 0 and 1. */
  expectedLoss(buoyId: string, sea: SeaState): number;
}

const REPORT_EVERY_MS = 6 * 60_000;
const LOW_BATTERY_MILLIVOLTS = 3300;
const RARE = 0.001;

export function groupBuoy(
  last: BuoyReport | undefined,
  sea: SeaState,
  model: LossModel,
  nowMs: number,
): BuoyGroup {
  if (last === undefined) return 'quiet';
  const missed = Math.floor((nowMs - last.receivedAtMs) / REPORT_EVERY_MS);
  if (missed <= 0) return 'lit';
  if (last.batteryMillivolts < LOW_BATTERY_MILLIVOLTS) return 'lost';
  const loss = Math.min(0.95, model.expectedLoss(last.buoyId, sea));
  const chanceOfSilence = loss ** missed;
  return chanceOfSilence < RARE ? 'lost' : 'quiet';
}

export function summarisePanel(groups: ReadonlyMap<string, BuoyGroup>): string {
  const totals = { lit: 0, quiet: 0, lost: 0 };
  const lost: string[] = [];
  for (const [id, group] of groups) {
    totals[group] += 1;
    if (group === 'lost') lost.push(id);
  }
  const counts = totals.lit + ' lit, ' + totals.quiet + ' quiet, ' + totals.lost + ' lost';
  return lost.length === 0 ? counts : counts + ' (' + lost.sort().join(', ') + ')';
}`,

  String.raw`// Thins the readings of one kiln probe while the drawn curve stays within a tolerance.
export type Reading = { second: number; degrees: number; doorOpen: boolean };

function drawnValue(from: Reading, to: Reading, second: number): number {
  const share = (second - from.second) / (to.second - from.second);
  return from.degrees + share * (to.degrees - from.degrees);
}

function hourlyPeaks(readings: readonly Reading[]): Set<Reading> {
  const peaks = new Map<number, Reading>();
  for (const reading of readings) {
    const hour = Math.floor(reading.second / 3600);
    const best = peaks.get(hour);
    if (best === undefined || reading.degrees > best.degrees) peaks.set(hour, reading);
  }
  return new Set(peaks.values());
}

export function thinReadings(readings: readonly Reading[], toleranceDegrees = 1): Reading[] {
  const first = readings[0];
  if (first === undefined) return [];
  const peaks = hourlyPeaks(readings);
  const kept: Reading[] = [first];
  let anchor = first;
  let skipped: Reading[] = [];
  for (const reading of readings.slice(1)) {
    const bends = skipped.some(
      (s) => Math.abs(drawnValue(anchor, reading, s.second) - s.degrees) > toleranceDegrees,
    );
    const previous = skipped.at(-1);
    if (bends && previous !== undefined) {
      kept.push(previous);
      anchor = previous;
      skipped = [];
    }
    if (reading.doorOpen || peaks.has(reading)) {
      kept.push(reading);
      anchor = reading;
      skipped = [];
    } else {
      skipped.push(reading);
    }
  }
  const end = skipped.at(-1);
  return end === undefined ? kept : [...kept, end];
}`,

  String.raw`// Decides which terrace receives water next, or says that a person has to choose.
export interface Terrace {
  name: string;
  minutesOwned: number;
  minutesLent: number;
  minutesUsed: number;
  lastWateredDay: number;
}

export type Decision =
  | { kind: 'water'; terrace: string; minutes: number }
  | { kind: 'ask'; terraces: string[]; question: string }
  | { kind: 'rest' };

const LONGEST_WAIT_DAYS = 5;

const balance = (t: Terrace): number => t.minutesOwned - t.minutesLent - t.minutesUsed;

export function nextTurn(terraces: readonly Terrace[], today: number, hot: boolean): Decision {
  const waiting = hot
    ? terraces.filter((t) => today - t.lastWateredDay >= LONGEST_WAIT_DAYS)
    : [];
  if (waiting.length > 1) {
    return {
      kind: 'ask',
      terraces: waiting.map((t) => t.name),
      question: 'These terraces reached the longest wait together. Which one goes first?',
    };
  }
  const urgent = waiting[0];
  if (urgent !== undefined) {
    return { kind: 'water', terrace: urgent.name, minutes: Math.max(15, balance(urgent)) };
  }
  const entitled = terraces.filter((t) => balance(t) > 0);
  if (entitled.length === 0) return { kind: 'rest' };
  const driest = entitled.reduce((a, b) => (b.lastWateredDay < a.lastWateredDay ? b : a));
  const rivals = entitled.filter((t) => t.lastWateredDay === driest.lastWateredDay);
  const chosen = rivals.reduce((a, b) => (balance(b) > balance(a) ? b : a));
  return { kind: 'water', terrace: chosen.name, minutes: Math.min(90, balance(chosen)) };
}`,

  String.raw`// Holds the active lock configuration and swaps it only while every chamber is idle.
type ChamberState = 'idle' | 'filling' | 'draining' | 'occupied';

interface LockConfig {
  version: string;
  sluiceSeconds: number;
  gateSeconds: number;
  maxDraughtCm: number;
}

type Checked = { ok: true; config: LockConfig } | { ok: false; reason: string };

export class ConfigSlot {
  #active: LockConfig;
  #pending: LockConfig | undefined;
  readonly #log: (line: string) => void;

  constructor(initial: LockConfig, log: (line: string) => void) {
    this.#active = initial;
    this.#log = log;
  }

  get active(): LockConfig {
    return this.#active;
  }

  offer(candidate: Checked): boolean {
    if (!candidate.ok) {
      this.#log('kept ' + this.#active.version + ': ' + candidate.reason);
      return false;
    }
    if (candidate.config.version === this.#active.version) return false;
    this.#pending = candidate.config;
    return true;
  }

  /** Called after each change of a chamber; returns true when a new version took over. */
  settle(chambers: ReadonlyMap<string, ChamberState>): boolean {
    const next = this.#pending;
    if (next === undefined) return false;
    for (const state of chambers.values()) if (state !== 'idle') return false;
    this.#log('configuration ' + this.#active.version + ' replaced by ' + next.version);
    this.#active = next;
    this.#pending = undefined;
    return true;
  }
}`,

  String.raw`// Follows moths on a lit sheet from the last picture of the night to the first.
export type Blob = { x: number; y: number; area: number };
export type Track = { blobs: Blob[]; openSince: number; doubtful: boolean };

const REACH = 18;
const AREA_RATIO = 1.6;

function similar(a: Blob, b: Blob): boolean {
  const larger = Math.max(a.area, b.area);
  const smaller = Math.max(1, Math.min(a.area, b.area));
  return Math.hypot(a.x - b.x, a.y - b.y) <= REACH && larger / smaller <= AREA_RATIO;
}

export function followBackwards(pictures: readonly (readonly Blob[])[], patience = 10): Track[] {
  const closed: Track[] = [];
  let open: Track[] = [];
  for (let index = pictures.length - 1; index >= 0; index -= 1) {
    const unclaimed = new Set(pictures[index]);
    for (const track of open) {
      const tail = track.blobs.at(-1);
      const matches = [...unclaimed].filter((blob) => tail !== undefined && similar(tail, blob));
      const [match] = matches;
      if (match === undefined) continue;
      if (matches.length > 1) track.doubtful = true;
      track.blobs.push(match);
      track.openSince = index;
      unclaimed.delete(match);
    }
    for (const blob of unclaimed) open.push({ blobs: [blob], openSince: index, doubtful: false });
    closed.push(...open.filter((track) => track.openSince - index >= patience));
    open = open.filter((track) => track.openSince - index < patience);
  }
  return [...closed, ...open];
}

export function visitorRange(tracks: readonly Track[]): { low: number; high: number } {
  const doubtful = tracks.filter((track) => track.doubtful).length;
  return { low: tracks.length, high: tracks.length + doubtful };
}`,

  String.raw`// Keeps the pace correction of a mail sledge between two cairns.
export interface Cairn {
  readonly number: number;
  readonly bearingDegrees: number;
  readonly minutesToNext: number;
}

export type Advice =
  | { action: 'continue'; bearingDegrees: number; expectMinutes: number }
  | { action: 'stop-and-search'; missedNumber: number }
  | { action: 'arrived' };

export class PaceKeeper {
  private factor = 1;
  private position = 0;

  constructor(private readonly route: readonly Cairn[]) {
    if (route.length < 2) throw new Error('a route needs at least two cairns');
  }

  /** Records the minutes since the previous cairn and says what the driver does next. */
  reachedCairn(elapsedMinutes: number): Advice {
    const behind = this.route[this.position];
    const here = this.route[this.position + 1];
    if (behind === undefined || here === undefined) return { action: 'arrived' };
    const observed = elapsedMinutes / behind.minutesToNext;
    const change = Math.abs(observed - this.factor) / this.factor;
    if (this.position > 0 && change > 1 / 3) {
      return { action: 'stop-and-search', missedNumber: here.number };
    }
    this.factor = this.position === 0 ? observed : 0.6 * this.factor + 0.4 * observed;
    this.position += 1;
    if (this.position === this.route.length - 1) return { action: 'arrived' };
    return {
      action: 'continue',
      bearingDegrees: here.bearingDegrees,
      expectMinutes: Math.round(here.minutesToNext * this.factor),
    };
  }
}`,

  String.raw`// Byte accounting of the weather loom: every part of the memory reports its own peak.
type PartName = 'openThreads' | 'cachedThreads' | 'outputBuffers';

export class LoomLedger {
  readonly #now = new Map<PartName, number>();
  readonly #peak = new Map<PartName, number>();
  #highestTotal = 0;

  add(part: PartName, bytes: number): void {
    const next = (this.#now.get(part) ?? 0) + bytes;
    if (next < 0) throw new Error(part + ' released more bytes than it held');
    this.#now.set(part, next);
    this.#peak.set(part, Math.max(next, this.#peak.get(part) ?? 0));
    let total = 0;
    for (const held of this.#now.values()) total += held;
    this.#highestTotal = Math.max(this.#highestTotal, total);
  }

  describe(): string[] {
    const lines = [...this.#peak].map(([part, bytes]) => part + ': ' + inMebibytes(bytes));
    return [...lines, 'all parts together: ' + inMebibytes(this.#highestTotal)];
  }
}

export class ThreadCache<T> {
  readonly #entries = new Map<string, { value: T; bytes: number }>();
  #used = 0;

  constructor(
    private readonly budgetBytes: number,
    private readonly ledger: LoomLedger,
  ) {}

  keep(id: string, value: T, bytes: number): void {
    if (bytes > this.budgetBytes || this.#entries.has(id)) return;
    for (const [oldest, entry] of this.#entries) {
      if (this.#used + bytes <= this.budgetBytes) break;
      this.#entries.delete(oldest);
      this.#used -= entry.bytes;
      this.ledger.add('cachedThreads', -entry.bytes);
    }
    this.#entries.set(id, { value, bytes });
    this.#used += bytes;
    this.ledger.add('cachedThreads', bytes);
  }
}

const inMebibytes = (bytes: number): string => (bytes / 1024 ** 2).toFixed(1) + ' MiB';`,

  String.raw`// Turns a strike table into hammer commands that are heard together in the square.
export type Row = { atMs: number; marks: string };
export type Command = { sendAtMs: number; bell: number; row: number };

export interface LeadTable {
  measuredOn: Date;
  /** Milliseconds between the command and the sound, one entry per bell. */
  leadMs: readonly number[];
}

const FRESH_DAYS = 200;
const LONG_PIECE_ROWS = 400;
const DAY_MS = 24 * 60 * 60 * 1000;

export function commandsFor(rows: readonly Row[], table: LeadTable): Command[] {
  const commands: Command[] = [];
  for (const [rowIndex, row] of rows.entries()) {
    if (row.marks.length !== table.leadMs.length) {
      throw new Error('row ' + (rowIndex + 1) + ' does not have one mark for each bell');
    }
    for (const [bell, mark] of [...row.marks].entries()) {
      if (mark === '.') continue;
      if (mark !== 'x') throw new Error('unknown mark ' + mark + ' in row ' + (rowIndex + 1));
      const lead = table.leadMs[bell] ?? 0;
      commands.push({ sendAtMs: row.atMs - lead, bell: bell + 1, row: rowIndex + 1 });
    }
  }
  commands.sort((a, b) => a.sendAtMs - b.sendAtMs || a.bell - b.bell);
  const earliest = commands[0]?.sendAtMs ?? 0;
  const shift = earliest < 0 ? -earliest : 0;
  return commands.map((command) => ({ ...command, sendAtMs: command.sendAtMs + shift }));
}

export function needsConfirmation(rows: readonly Row[], table: LeadTable, today: Date): boolean {
  const ageDays = (today.getTime() - table.measuredOn.getTime()) / DAY_MS;
  return ageDays > FRESH_DAYS && rows.length >= LONG_PIECE_ROWS;
}`,

  String.raw`// Joins equal tile requests of the map kitchen and limits how many are drawn at once.
type Draw<T> = (tile: string, signal: AbortSignal) => Promise<T>;
type Shared<T> = { result: Promise<T>; waiting: number; stop: AbortController };

export class TileKitchen<T> {
  readonly #shared = new Map<string, Shared<T>>();
  readonly #queue: (() => void)[] = [];
  #drawing = 0;

  constructor(
    private readonly draw: Draw<T>,
    private readonly stoves: number,
  ) {}

  get ahead(): number {
    return this.#queue.length;
  }

  async request(tile: string, visitor: AbortSignal): Promise<T> {
    const order = this.#shared.get(tile) ?? this.#start(tile);
    order.waiting += 1;
    const leave = () => {
      order.waiting -= 1;
      if (order.waiting === 0) order.stop.abort(new Error('nobody waits for ' + tile));
    };
    visitor.addEventListener('abort', leave, { once: true });
    try {
      return await order.result;
    } finally {
      visitor.removeEventListener('abort', leave);
    }
  }

  #start(tile: string): Shared<T> {
    const stop = new AbortController();
    const result = this.#stove()
      .then(() => this.draw(tile, stop.signal))
      .finally(() => {
        this.#shared.delete(tile);
        this.#drawing -= 1;
        this.#queue.shift()?.();
      });
    const order = { result, waiting: 0, stop };
    this.#shared.set(tile, order);
    return order;
  }

  async #stove(): Promise<void> {
    if (this.#drawing >= this.stoves) {
      await new Promise<void>((ready) => this.#queue.push(ready));
    }
    this.#drawing += 1;
  }
}`,

  String.raw`// Reads the notched collars of the pneumatic post and tells a bad collar from a bad junction.
export type Collar = { route: ('left' | 'right')[]; check: number };
export type Misread = { junction: string; collar: string; position: number };

const ROUTE_POSITIONS = 10;

export function readCollar(notches: readonly boolean[]): Collar | { unreadable: string } {
  if (notches.length !== ROUTE_POSITIONS + 2) {
    return { unreadable: 'expected 12 positions, felt ' + notches.length };
  }
  const route = notches.slice(0, ROUTE_POSITIONS);
  const check = (notches[10] ? 2 : 0) + (notches[11] ? 1 : 0);
  const weight = route.reduce((sum, cut, index) => (cut ? sum + index + 1 : sum), 0);
  if (weight % 4 !== check) {
    return { unreadable: 'check is ' + check + ' but the route gives ' + (weight % 4) };
  }
  return { route: route.map((cut) => (cut ? 'right' : 'left')), check };
}

function spread(misreads: readonly Misread[], by: 'junction' | 'collar', name: string) {
  const own = misreads.filter((misread) => misread[by] === name);
  return {
    total: own.length,
    positions: new Set(own.map((misread) => misread.position)).size,
    junctions: new Set(own.map((misread) => misread.junction)).size,
  };
}

export function likelyCause(misreads: readonly Misread[], latest: Misread): string {
  const collar = spread(misreads, 'collar', latest.collar);
  if (collar.junctions >= 3 && collar.positions === 1) {
    return 'collar ' + latest.collar + ' is cut wrongly at position ' + latest.position;
  }
  const junction = spread(misreads, 'junction', latest.junction);
  if (junction.total >= 5 && junction.positions >= 3) {
    return 'the feelers of junction ' + latest.junction + ' need service';
  }
  return 'not enough misreads to name a cause';
}`,

  String.raw`// Parser for knot files, a line format that lists ropes and the knots tied in them.
//
//   rope mainstay 1200cm
//     knot 40cm bowline "to the ring"
//     knot 1150cm stopper
export type Knot = { atCm: number; kind: string; note: string | null };
export type Rope = { name: string; lengthCm: number; knots: Knot[] };

export class KnotFileError extends Error {
  constructor(
    readonly line: number,
    problem: string,
  ) {
    super('line ' + line + ': ' + problem);
    this.name = 'KnotFileError';
  }
}

function centimetres(text: string | undefined, line: number): number {
  const digits = text?.endsWith('cm') ? text.slice(0, -2) : '';
  const value = Number(digits);
  if (digits === '' || !Number.isInteger(value) || value < 0) {
    throw new KnotFileError(line, 'expected a length such as 40cm');
  }
  return value;
}

export function parseKnotFile(source: string): Rope[] {
  const ropes: Rope[] = [];
  for (const [index, raw] of source.split(/\r?\n/).entries()) {
    const line = index + 1;
    const text = raw.replace(/#.*$/, '').trim();
    if (text === '') continue;
    const quoted = /"([^"]*)"$/.exec(text);
    const [keyword, second, third] = text.split(/\s+/);
    if (keyword === 'rope' && second !== undefined) {
      ropes.push({ name: second, lengthCm: centimetres(third, line), knots: [] });
    } else if (keyword === 'knot' && third !== undefined) {
      const rope = ropes.at(-1);
      if (rope === undefined) throw new KnotFileError(line, 'a knot needs a rope above it');
      const atCm = centimetres(second, line);
      if (atCm > rope.lengthCm) throw new KnotFileError(line, 'the knot lies beyond the rope');
      rope.knots.push({ atCm, kind: third, note: quoted?.[1] ?? null });
    } else {
      throw new KnotFileError(line, 'expected "rope" or "knot"');
    }
  }
  return ropes;
}`,

  String.raw`// Reads one thirtieth of the glass library each night and reports silent damage.
import { digestOf, listFiles } from './library';
import type { Shelf } from './shelf';

export interface KnownFile {
  modifiedAt: number;
  digest: string;
  seenOnNight: number;
}

export interface NightReport {
  night: number;
  read: number;
  changed: string[];
  damaged: string[];
}

const NIGHTS_PER_ROUND = 30;

function nightOf(path: string): number {
  let sum = 7;
  for (const letter of path) sum = (sum * 131 + (letter.codePointAt(0) ?? 0)) % 1_000_003;
  return sum % NIGHTS_PER_ROUND;
}

export async function patrol(
  shelf: Shelf,
  known: Map<string, KnownFile>,
  night: number,
): Promise<NightReport> {
  const report: NightReport = { night, read: 0, changed: [], damaged: [] };
  for await (const file of listFiles(shelf)) {
    if (nightOf(file.path) !== night % NIGHTS_PER_ROUND) continue;
    const digest = await digestOf(file.path);
    report.read += 1;
    const before = known.get(file.path);
    if (before !== undefined && before.digest !== digest) {
      if (before.modifiedAt === file.modifiedAt) {
        report.damaged.push(file.path);
        await shelf.protectCopy(file.path, before.digest);
        continue;
      }
      report.changed.push(file.path);
    }
    known.set(file.path, { modifiedAt: file.modifiedAt, digest, seenOnNight: night });
  }
  return report;
}`,

  String.raw`// Watches the water in the lower gallery and rings only when both pumps have failed.
export type GalleryEvent =
  | { type: 'level'; millimetres: number; atSecond: number }
  | { type: 'pump-stopped'; pump: 'first' | 'second'; atSecond: number }
  | { type: 'reset' };

export type GalleryState =
  | { phase: 'dry' }
  | { phase: 'second-pump'; sinceSecond: number; levelAtStart: number }
  | { phase: 'ringing'; reason: string };

export type Effect = 'start-second-pump' | 'ring-guard' | 'note-for-monday';

const GRACE_SECONDS = 90;

export function step(
  state: GalleryState,
  event: GalleryEvent,
  level: number,
): { state: GalleryState; effects: Effect[] } {
  if (event.type === 'reset') return { state: { phase: 'dry' }, effects: [] };
  switch (state.phase) {
    case 'dry':
      if (event.type !== 'pump-stopped' || event.pump === 'second') return { state, effects: [] };
      return {
        state: { phase: 'second-pump', sinceSecond: event.atSecond, levelAtStart: level },
        effects: ['start-second-pump', 'note-for-monday'],
      };
    case 'second-pump': {
      if (event.type === 'pump-stopped' && event.pump === 'second') {
        return { state: { phase: 'ringing', reason: 'both pumps stopped' }, effects: ['ring-guard'] };
      }
      if (event.type !== 'level') return { state, effects: [] };
      if (event.atSecond - state.sinceSecond < GRACE_SECONDS) return { state, effects: [] };
      if (event.millimetres <= state.levelAtStart) return { state: { phase: 'dry' }, effects: [] };
      return { state: { phase: 'ringing', reason: 'water still rises' }, effects: ['ring-guard'] };
    }
    case 'ringing':
      return { state, effects: [] };
  }
}`,

  String.raw`// Checks that every translated railway sign has the same named gaps as the original.
export type Catalogue = Readonly<Record<string, string>>;
export type SignProblem = { key: string; language: string; problem: string };

const GAP = /\{([a-z]+)\}/g;

function gapsOf(sentence: string): string[] {
  return [...sentence.matchAll(GAP)].map((match) => match[1] ?? '').sort();
}

export function checkSigns(
  original: Catalogue,
  translations: ReadonlyMap<string, Catalogue>,
): SignProblem[] {
  const problems: SignProblem[] = [];
  for (const [language, catalogue] of translations) {
    for (const [key, sentence] of Object.entries(original)) {
      const translated = catalogue[key];
      if (translated === undefined) {
        problems.push({ key, language, problem: 'missing' });
        continue;
      }
      const expected = gapsOf(sentence);
      const found = gapsOf(translated);
      const unknown = found.filter((gap) => !expected.includes(gap));
      const lost = expected.filter((gap) => !found.includes(gap));
      if (unknown.length > 0) {
        problems.push({ key, language, problem: 'unknown gap ' + unknown.join(', ') });
      }
      if (lost.length > 0) problems.push({ key, language, problem: 'lost gap ' + lost.join(', ') });
    }
    for (const key of Object.keys(catalogue)) {
      if (!(key in original)) problems.push({ key, language, problem: 'not in the original' });
    }
  }
  return problems.sort((a, b) => a.language.localeCompare(b.language) || a.key.localeCompare(b.key));
}

export function fillSign(sentence: string, values: Readonly<Record<string, string>>): string {
  return sentence.replace(GAP, (whole, gap: string) => values[gap] ?? whole);
}`,

  String.raw`// Two kinds of time in the greenhouse that the compiler keeps apart.
declare const wall: unique symbol;
declare const steady: unique symbol;

/** A moment in the life of people; it can jump when the clocks change. */
export type WallTime = number & { readonly [wall]: true };
/** Seconds since the controller started; it only grows. */
export type SteadyTime = number & { readonly [steady]: true };

export interface Clocks {
  wallNow(): WallTime;
  steadyNow(): SteadyTime;
}

export interface Vent {
  open(): Promise<void>;
  close(): Promise<void>;
}

export const after = (start: SteadyTime, seconds: number): SteadyTime =>
  (start + seconds) as SteadyTime;

/** The only conversion: how long from now until a moment that people agreed on. */
export function secondsUntil(moment: WallTime, clocks: Clocks): number {
  return Math.max(0, moment - clocks.wallNow());
}

export class VentTimer {
  #closeAt: SteadyTime | null = null;

  constructor(
    private readonly vent: Vent,
    private readonly clocks: Clocks,
  ) {}

  async airFor(minutes: number): Promise<void> {
    if (minutes <= 0 || minutes > 120) throw new RangeError('air for 1 to 120 minutes');
    const closeAt = after(this.clocks.steadyNow(), minutes * 60);
    const later = this.#closeAt === null || closeAt > this.#closeAt;
    if (later) this.#closeAt = closeAt;
    await this.vent.open();
  }

  /** Called every few seconds by the main loop of the controller. */
  async tick(outsideDegrees: number): Promise<'open' | 'closed'> {
    if (this.#closeAt === null) return 'closed';
    const due = this.clocks.steadyNow() >= this.#closeAt;
    if (!due && outsideDegrees > 2) return 'open';
    await this.vent.close();
    this.#closeAt = null;
    return 'closed';
  }
}`,

  String.raw`// Replays the journal of the harbour crane and lists the moves that never finished.
export type JournalLine =
  | { kind: 'begin'; move: number; container: string; from: string; to: string }
  | { kind: 'done'; move: number };

export interface Recovery {
  /** Where each container stands according to the finished moves. */
  readonly places: ReadonlyMap<string, string>;
  /** Containers whose position a camera has to confirm. */
  readonly uncertain: readonly { container: string; lookAt: readonly [string, string] }[];
}

export function recover(
  before: ReadonlyMap<string, string>,
  journal: readonly JournalLine[],
): Recovery {
  const places = new Map(before);
  const begun = new Map<number, Extract<JournalLine, { kind: 'begin' }>>();
  for (const line of journal) {
    if (line.kind === 'begin') {
      const known = places.get(line.container);
      if (known !== undefined && known !== line.from) {
        throw new Error(line.container + ' should leave ' + known + ', not ' + line.from);
      }
      begun.set(line.move, line);
      continue;
    }
    const move = begun.get(line.move);
    if (move === undefined) throw new Error('move ' + line.move + ' ended but never began');
    places.set(move.container, move.to);
    begun.delete(line.move);
  }
  const uncertain = [...begun.values()].map(({ container, from, to }) => {
    places.delete(container);
    return { container, lookAt: [from, to] as const };
  });
  return { places, uncertain };
}

export function describeRecovery({ places, uncertain }: Recovery): string {
  const settled = places.size + ' containers are where the plan says';
  if (uncertain.length === 0) return settled;
  const checks = uncertain.map((u) => u.container + ' (' + u.lookAt.join(' or ') + ')');
  return settled + '; look for ' + checks.join(', ');
}`,
];
