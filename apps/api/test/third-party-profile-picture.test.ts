import crypto from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import {
  extractPictureFromJwtIdToken,
  fetchFacebookProfilePictureUrl,
  fetchGoogleProfilePictureUrl,
  fetchTelegramBotProfilePhotoDataUrl
} from '../src/modules/auth/profilePicture.js';
import {
  verifyTelegramInitData,
  verifyTelegramWidgetAuth
} from '../src/modules/telegram/verifyInitData.js';

function signInitData(fields: Record<string, string>, botToken: string): string {
  const entries = Object.entries(fields).sort(([a], [b]) => a.localeCompare(b));
  const dataCheckString = entries.map(([k, v]) => `${k}=${v}`).join('\n');
  const secretKey = crypto.createHmac('sha256', 'WebAppData').update(botToken).digest();
  const hash = crypto.createHmac('sha256', secretKey).update(dataCheckString).digest('hex');
  const params = new URLSearchParams();
  for (const [k, v] of entries) params.set(k, v);
  params.set('hash', hash);
  return params.toString();
}

function signWidget(fields: Record<string, string | number>, botToken: string): string {
  const entries = Object.entries(fields).sort(([a], [b]) => a.localeCompare(b));
  const dataCheckString = entries.map(([k, v]) => `${k}=${v}`).join('\n');
  const secretKey = crypto.createHash('sha256').update(botToken).digest();
  return crypto.createHmac('sha256', secretKey).update(dataCheckString).digest('hex');
}

describe('Third-party profile picture querying & verification', () => {
  const botToken = '123456:TEST_BOT_TOKEN';

  it('extracts and validates HTTPS photo_url from Telegram Mini App initData and Widget payload', () => {
    const now = Math.floor(Date.now() / 1000);
    const initData = signInitData(
      {
        auth_date: String(now),
        user: JSON.stringify({
          id: 998877,
          first_name: 'Sophea',
          username: 'sophea_kh',
          photo_url: 'https://t.me/i/userpic/320/sophea.jpg',
          allows_write_to_pm: true
        })
      },
      botToken
    );

    const verifiedMiniApp = verifyTelegramInitData(initData, botToken, 300, now);
    expect(verifiedMiniApp.photoUrl).toBe('https://t.me/i/userpic/320/sophea.jpg');

    const widgetFields = {
      auth_date: now,
      first_name: 'Sophea',
      id: 998877,
      photo_url: 'https://t.me/i/userpic/320/widget.jpg',
      username: 'sophea_kh'
    };
    const verifiedWidget = verifyTelegramWidgetAuth(
      {
        ...widgetFields,
        hash: signWidget(widgetFields, botToken)
      },
      botToken,
      300,
      now
    );
    expect(verifiedWidget.photoUrl).toBe('https://t.me/i/userpic/320/widget.jpg');
  });

  it('queries Google userinfo picture or falls back to JWT idToken claim', async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce(
      new Response(JSON.stringify({ picture: 'https://lh3.googleusercontent.com/a/test-photo' }), {
        status: 200
      })
    );
    const url = await fetchGoogleProfilePictureUrl(
      { accessToken: 'goog-access-tok' },
      fetchMock as unknown as typeof fetch
    );
    expect(url).toBe('https://lh3.googleusercontent.com/a/test-photo');

    const payload = Buffer.from(
      JSON.stringify({ sub: '123', picture: 'https://lh3.googleusercontent.com/a/jwt-pic' })
    ).toString('base64url');
    expect(extractPictureFromJwtIdToken(`hdr.${payload}.sig`)).toBe(
      'https://lh3.googleusercontent.com/a/jwt-pic'
    );
  });

  it('queries Facebook Graph API picture and skips silhouettes', async () => {
    const silhouetteFetch = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            picture: { data: { url: 'https://graph.facebook.com/default.jpg', is_silhouette: true } }
          }),
          { status: 200 }
        )
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            data: { url: 'https://platform-lookaside.fbsbx.com/real-avatar.jpg', is_silhouette: false }
          }),
          { status: 200 }
        )
      );

    const fbUrl = await fetchFacebookProfilePictureUrl(
      { accessToken: 'fb-access', accountId: '1000123' },
      silhouetteFetch as unknown as typeof fetch
    );
    expect(fbUrl).toBe('https://platform-lookaside.fbsbx.com/real-avatar.jpg');
  });

  it('downloads Telegram bot user profile photo to a base64 data URL without exposing botToken', async () => {
    const tinyJpegBytes = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]);
    const tgFetch = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            ok: true,
            result: {
              total_count: 1,
              photos: [[{ file_id: 'small_1', width: 160 }, { file_id: 'large_1', width: 640 }]]
            }
          }),
          { status: 200 }
        )
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            ok: true,
            result: { file_id: 'large_1', file_path: 'photos/file_42.jpg', file_size: 6 }
          }),
          { status: 200 }
        )
      )
      .mockResolvedValueOnce(
        new Response(tinyJpegBytes, {
          status: 200,
          headers: { 'content-type': 'image/jpeg' }
        })
      );

    const dataUrl = await fetchTelegramBotProfilePhotoDataUrl(
      { telegramUserId: '777888', botToken },
      tgFetch as unknown as typeof fetch
    );
    expect(dataUrl).toBe(`data:image/jpeg;base64,${tinyJpegBytes.toString('base64')}`);
    expect(dataUrl).not.toContain(botToken);
  });
});
