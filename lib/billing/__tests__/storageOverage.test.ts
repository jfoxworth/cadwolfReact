import { describe, it, expect } from "vitest";
import { INCLUDED_STORAGE_BYTES, overageCents, splitOverage } from "../storageOverage";

const GB = BigInt(1_073_741_824);

describe("splitOverage", () => {
  it("has no overage at or under the included amount", () => {
    expect(splitOverage(GB / BigInt(2), GB / BigInt(2), GB)).toEqual({ imageBytes: BigInt(0), contentBytes: BigInt(0) });
    expect(splitOverage(BigInt(0), BigInt(0), GB)).toEqual({ imageBytes: BigInt(0), contentBytes: BigInt(0) });
  });

  it("charges the excess to pictures when only pictures are stored", () => {
    expect(splitOverage(GB * BigInt(3), BigInt(0), GB)).toEqual({ imageBytes: GB * BigInt(2), contentBytes: BigInt(0) });
  });

  it("splits the excess in proportion to what is stored, and the parts add up to the excess", () => {
    const o = splitOverage(GB * BigInt(3), GB, GB); // 4 GB stored, 3 GB over; pictures are 3/4 of it
    expect(o.imageBytes + o.contentBytes).toBe(GB * BigInt(3));
    expect(o.imageBytes).toBe((GB * BigInt(9)) / BigInt(4));
  });

  it("includes 2 GB with Pro and 20 GB with Business", () => {
    expect(INCLUDED_STORAGE_BYTES.pro).toBe(GB * BigInt(2));
    expect(INCLUDED_STORAGE_BYTES.business).toBe(GB * BigInt(20));
  });
});

describe("overageCents", () => {
  it("prices bytes at dollars per GB", () => {
    expect(overageCents(GB * BigInt(2), 0.25)).toBe(50);
    expect(overageCents(GB, 1)).toBe(100);
    expect(overageCents(BigInt(0), 1)).toBe(0);
  });
});
