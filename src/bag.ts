/**
 * The sequence of pieces: bags shuffled with a seeded generator, so the same seed gives the same
 * game (daily game) and the state can be saved.
 */
import { BASE_KINDS, PENTA_KINDS, pentominoesAt } from "./pieces";
import { Rng } from "./rng";

export interface BagState {
  state: number;
  queue: number[];
}

export class Bag {
  private readonly rng: Rng;
  readonly queue: number[];

  constructor(seed: number, queue: number[] = []) {
    this.rng = new Rng(seed);
    this.queue = [...queue];
  }

  static restore(data: BagState): Bag {
    return new Bag(data.state, data.queue);
  }

  save(): BagState {
    return { state: this.rng.state, queue: [...this.queue] };
  }

  /**
   * A new bag: every tromino and tetromino once, plus some pentominoes from level 5. The average
   * can be fractional (pentominoesAt): the fraction is the chance of one more.
   */
  private refill(level: number): void {
    const kinds = [...BASE_KINDS];
    const penta = this.rng.shuffle([...PENTA_KINDS]);
    const average = pentominoesAt(level);
    const count = Math.floor(average) + (this.rng.next() < average % 1 ? 1 : 0);
    kinds.push(...penta.slice(0, count));
    this.queue.push(...this.rng.shuffle(kinds));
  }

  /** The next n pieces, without taking them. */
  peek(n: number, level: number): number[] {
    while (this.queue.length < n) this.refill(level);
    return this.queue.slice(0, n);
  }

  next(level: number): number {
    this.peek(1, level);
    return this.queue.shift()!;
  }
}
