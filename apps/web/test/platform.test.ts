import { describe, expect, it } from 'vitest';
import { detectPlatformKind, type TelegramWindow } from '../src/platform/detect.js';

describe('detectPlatformKind', () => {
  it('returns web when Telegram global is missing', () => {
    const win = {} as TelegramWindow;
    expect(detectPlatformKind(win)).toBe('web');
  });

  it('returns web when Telegram.WebApp exists with empty initData', () => {
    const win = {
      Telegram: {
        WebApp: {
          initData: '   '
        }
      }
    } as TelegramWindow;
    expect(detectPlatformKind(win)).toBe('web');
  });

  it('returns telegram only when non-empty initData is present', () => {
    const win = {
      Telegram: {
        WebApp: {
          initData: 'query_id=AA&user=%7B%22id%22%3A1%7D&auth_date=1760000000&hash=abc'
        }
      }
    } as TelegramWindow;
    expect(detectPlatformKind(win)).toBe('telegram');
  });
});
