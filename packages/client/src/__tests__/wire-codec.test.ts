import { describe, expect, it } from "vitest";
import { decodeWire, encodeWire } from "../transport/wire-codec.js";

const roundTrip = (value: unknown): unknown => decodeWire(encodeWire(value));

describe("wire codec", () => {
  it("preserves the values structured clone preserves", () => {
    const value = {
      when: new Date("2026-01-02T03:04:05Z"),
      map: new Map<unknown, unknown>([["a", new Date(0)]]),
      set: new Set([1, 2]),
      bytes: new Uint8Array([0, 127, 255]),
      nested: [{ n: null, inf: Number.POSITIVE_INFINITY, big: 9n }],
    };
    expect(roundTrip(value)).toEqual(value);
  });

  it("preserves a bare undefined result and undefined arguments", () => {
    expect(roundTrip(undefined)).toBeUndefined();
    expect(roundTrip([1, undefined, 3])).toEqual([1, undefined, 3]);
  });

  it("does not confuse data that looks like a tag with a tag", () => {
    const value = { $t: "date", v: 0 };
    expect(roundTrip(value)).toEqual(value);
  });
});
