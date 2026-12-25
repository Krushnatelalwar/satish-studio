import { describe, expect, it } from 'vitest';
import {
  calculateScaledDimensions,
  GALLERY_DISPLAY_MAX_EDGE,
  runWithConcurrency,
  shouldUseOptimizedImage,
} from './image-optimizer';

describe('image optimizer', () => {
  it('scales landscape and portrait images proportionally down to the max edge', () => {
    expect(calculateScaledDimensions(4000, 3000, 1600)).toEqual({
      width: 1600,
      height: 1200,
      resized: true,
    });
    expect(calculateScaledDimensions(2400, 3600, 1600)).toEqual({
      width: 1067,
      height: 1600,
      resized: true,
    });
  });

  it('never upscales images already within the max edge', () => {
    expect(calculateScaledDimensions(1200, 800, GALLERY_DISPLAY_MAX_EDGE)).toEqual({
      width: 1200,
      height: 800,
      resized: false,
    });
    expect(calculateScaledDimensions(1600, 1600, 1600)).toEqual({
      width: 1600,
      height: 1600,
      resized: false,
    });
  });

  it('prefers the smaller optimized image and guards against empty output', () => {
    expect(shouldUseOptimizedImage(5_000_000, 320_000, true)).toBe(true);
    expect(shouldUseOptimizedImage(200_000, 260_000, false)).toBe(false);
    expect(shouldUseOptimizedImage(200_000, 0, true)).toBe(false);
  });

  it('processes batches with bounded concurrency', async () => {
    let active = 0;
    let maxActive = 0;
    const processed: number[] = [];

    await runWithConcurrency([1, 2, 3, 4, 5, 6], 2, async (item) => {
      active += 1;
      maxActive = Math.max(maxActive, active);
      await new Promise((resolve) => setTimeout(resolve, 10));
      processed.push(item);
      active -= 1;
    });

    expect(maxActive).toBeLessThanOrEqual(2);
    expect(processed.sort((a, b) => a - b)).toEqual([1, 2, 3, 4, 5, 6]);
  });
});
