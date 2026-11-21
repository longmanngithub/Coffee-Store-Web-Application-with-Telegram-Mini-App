import { afterEach, describe, expect, it, vi } from 'vitest';
import { detectPlatformKind, type TelegramWindow } from '../src/platform/detect.js';
import { createTelegramAdapter } from '../src/platform/telegram.js';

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

describe('createTelegramAdapter fullscreen & safe-area handling', () => {
  const originalTelegram = (window as TelegramWindow).Telegram;

  afterEach(() => {
    (window as TelegramWindow).Telegram = originalTelegram;
  });

  it('calls ready, expand, disableVerticalSwipes, syncs bottomBarColor, sums safe areas, and subscribes to fullscreenChanged', () => {
    const ready = vi.fn();
    const expand = vi.fn();
    const disableVerticalSwipes = vi.fn();
    const setHeaderColor = vi.fn();
    const setBackgroundColor = vi.fn();
    const setBottomBarColor = vi.fn();
    const onEvent = vi.fn();
    const offEvent = vi.fn();

    (window as TelegramWindow).Telegram = {
      WebApp: {
        initData: 'query_id=AA&user=%7B%22id%22%3A1%7D&auth_date=1760000000&hash=abc',
        colorScheme: 'dark',
        safeAreaInset: { top: 59, bottom: 34, left: 0, right: 0 },
        contentSafeAreaInset: { top: 39, bottom: 0, left: 4, right: 4 },
        ready,
        expand,
        disableVerticalSwipes,
        setHeaderColor,
        setBackgroundColor,
        setBottomBarColor,
        onEvent,
        offEvent
      }
    };

    const adapter = createTelegramAdapter();
    adapter.ready();
    expect(ready).toHaveBeenCalledTimes(1);
    expect(expand).toHaveBeenCalledTimes(1);
    expect(disableVerticalSwipes).toHaveBeenCalledTimes(1);

    adapter.syncChromeColors('#151C18');
    expect(setHeaderColor).toHaveBeenCalledWith('#151C18');
    expect(setBackgroundColor).toHaveBeenCalledWith('#151C18');
    expect(setBottomBarColor).toHaveBeenCalledWith('#151C18');

    expect(adapter.getSafeAreaInsets()).toEqual({
      top: 98,
      bottom: 34,
      left: 4,
      right: 4,
      sysTop: 59,
      sysBottom: 34,
      contentTop: 39,
      contentBottom: 0
    });

    const cb = vi.fn();
    const unsub = adapter.subscribeSafeArea(cb);
    expect(onEvent).toHaveBeenCalledWith('safeAreaChanged', expect.any(Function));
    expect(onEvent).toHaveBeenCalledWith('contentSafeAreaChanged', expect.any(Function));
    expect(onEvent).toHaveBeenCalledWith('viewportChanged', expect.any(Function));
    expect(onEvent).toHaveBeenCalledWith('fullscreenChanged', expect.any(Function));

    unsub();
    expect(offEvent).toHaveBeenCalledWith('fullscreenChanged', expect.any(Function));
  });
});
