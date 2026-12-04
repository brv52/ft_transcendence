import { afterEach, describe, expect, it, vi } from 'vitest';
import { confetti } from './confetti';

describe('confetti', () => {
  afterEach(() => vi.restoreAllMocks());

  it('respects prefers-reduced-motion', () => {
    vi.spyOn(window, 'matchMedia').mockReturnValue({ matches: true } as MediaQueryList);
    confetti();
    expect(document.querySelector('canvas')).toBeNull();
  });

  it('draws on a temporary canvas and removes it when done', () => {
    vi.spyOn(window, 'matchMedia').mockReturnValue({ matches: false } as MediaQueryList);
    const ctx = { clearRect: vi.fn(), fillRect: vi.fn(), globalAlpha: 1, fillStyle: '' };
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(ctx as never);
    const frames: FrameRequestCallback[] = [];
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation(
      (cb) => (frames.push(cb), frames.length),
    );
    vi.spyOn(performance, 'now').mockReturnValue(0);
    confetti(100);
    const canvas = document.querySelector('canvas')!;
    expect(canvas).toHaveAttribute('aria-hidden', 'true');
    frames.shift()!(50);
    expect(ctx.fillRect).toHaveBeenCalled();
    frames.shift()!(200);
    expect(document.querySelector('canvas')).toBeNull();
  });

  it('does nothing without a 2D context', () => {
    vi.spyOn(window, 'matchMedia').mockReturnValue({ matches: false } as MediaQueryList);
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
    confetti();
    expect(document.querySelector('canvas')).toBeNull();
  });
});
