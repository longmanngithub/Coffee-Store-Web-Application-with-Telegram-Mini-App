import { and, asc, eq } from 'drizzle-orm';
import { formatUsdCents, type OrderDto, type OrderStatus } from '@coffee/shared';
import type { AppDb } from '../../db/client.js';
import { authIdentities, authUsers, categories, customers } from '../../db/schema.js';
import { AppError } from '../../lib/errors.js';
import {
  approveTelegramWebLoginToken,
  redeemLinkCodeFromTelegramBot,
  saveTelegramVerifiedPhone
} from '../auth/linking.js';
import { fetchTelegramBotProfilePhotoDataUrl } from '../auth/profilePicture.js';
import {
  loadPickupLocations,
  loadProductSummaries,
  loadStoreSettings
} from '../catalog/queries.js';
import { loadOrdersDtos } from '../orders/queries.js';
import {
  formatProgressTracker,
  type LoggerLike,
  type NotifiableOrderStatus
} from './notifier.js';

export interface TelegramBotCommand {
  command: string;
  description: string;
}

export const TELEGRAM_BOT_COMMANDS: readonly TelegramBotCommand[] = [
  { command: 'start', description: 'Welcome to Kampot Coffee & open the Mini App' },
  { command: 'menu', description: 'Browse live drinks and USD prices' },
  { command: 'orders', description: 'View your recent pickup orders' },
  { command: 'status', description: 'Check live order progress (e.g. /status KC-1001)' },
  { command: 'phone', description: 'Share your phone number for barista order alerts' },
  { command: 'locations', description: 'See Kampot Coffee pickup spots in Phnom Penh' },
  { command: 'hours', description: 'Check opening hours & store status' },
  { command: 'help', description: 'List all available bot commands' }
] as const;

export interface TelegramInlineKeyboardButton {
  text: string;
  web_app?: { url: string };
  callback_data?: string;
}

export interface TelegramInlineKeyboardMarkup {
  inline_keyboard: TelegramInlineKeyboardButton[][];
}

export interface TelegramReplyKeyboardButton {
  text: string;
  request_contact?: boolean;
  web_app?: { url: string };
}

export interface TelegramReplyKeyboardMarkup {
  keyboard: TelegramReplyKeyboardButton[][];
  resize_keyboard?: boolean;
  one_time_keyboard?: boolean;
  is_persistent?: boolean;
  input_field_placeholder?: string;
}

export interface TelegramReplyKeyboardRemove {
  remove_keyboard: true;
}

export type TelegramReplyMarkup =
  | TelegramInlineKeyboardMarkup
  | TelegramReplyKeyboardMarkup
  | TelegramReplyKeyboardRemove;

export interface TelegramUpdateUser {
  id: number;
  first_name?: string;
  last_name?: string;
  username?: string;
}

export interface TelegramUpdateContact {
  phone_number: string;
  first_name?: string;
  last_name?: string;
  user_id?: number;
}

export interface TelegramUpdateMessage {
  message_id: number;
  chat: { id: number; type?: string };
  from?: TelegramUpdateUser;
  text?: string;
  contact?: TelegramUpdateContact;
}

export interface TelegramUpdateCallbackQuery {
  id: string;
  from: TelegramUpdateUser;
  message?: TelegramUpdateMessage;
  data?: string;
}

export interface TelegramWebhookUpdate {
  update_id?: number;
  message?: TelegramUpdateMessage;
  callback_query?: TelegramUpdateCallbackQuery;
}

export interface TelegramBotClient {
  sendMessage(params: {
    chatId: string | number;
    text: string;
    parseMode?: 'HTML';
    disableWebPagePreview?: boolean;
    replyMarkup?: TelegramReplyMarkup;
  }): Promise<void>;
  answerCallbackQuery(callbackQueryId: string, text?: string): Promise<void>;
  setMyCommands(commands: readonly TelegramBotCommand[]): Promise<void>;
  setWebhook(url: string, secretToken?: string): Promise<void>;
  setChatMenuButton(params: { text: string; url: string }): Promise<void>;
  getUserProfilePhotoDataUrl?(telegramUserId: string): Promise<string | null>;
}

export class DefaultTelegramBotClient implements TelegramBotClient {
  private readonly botToken: string;
  private readonly logger: LoggerLike;

  constructor(botToken: string, logger: LoggerLike) {
    this.botToken = botToken;
    this.logger = logger;
  }

  private async callApi(method: string, body: Record<string, unknown>): Promise<boolean> {
    try {
      const res = await fetch(`https://api.telegram.org/bot${this.botToken}/${method}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(5000)
      });

      if (!res.ok) {
        const text = await res.text().catch(() => '');
        this.logger.warn({ method, status: res.status, text }, 'Telegram Bot API returned non-OK');
        return false;
      }
      return true;
    } catch (err) {
      this.logger.warn({ method, err }, 'Telegram Bot API request failed');
      return false;
    }
  }

  async sendMessage(params: {
    chatId: string | number;
    text: string;
    parseMode?: 'HTML';
    disableWebPagePreview?: boolean;
    replyMarkup?: TelegramReplyMarkup;
  }): Promise<void> {
    await this.callApi('sendMessage', {
      chat_id: params.chatId,
      text: params.text,
      ...(params.parseMode ? { parse_mode: params.parseMode } : {}),
      disable_web_page_preview: params.disableWebPagePreview ?? true,
      ...(params.replyMarkup ? { reply_markup: params.replyMarkup } : {})
    });
  }

  async answerCallbackQuery(callbackQueryId: string, text?: string): Promise<void> {
    await this.callApi('answerCallbackQuery', {
      callback_query_id: callbackQueryId,
      ...(text ? { text } : {})
    });
  }

  async setMyCommands(commands: readonly TelegramBotCommand[]): Promise<void> {
    const ok = await this.callApi('setMyCommands', { commands });
    if (!ok) {
      throw new Error('Telegram setMyCommands failed.');
    }
  }

  async setWebhook(url: string, secretToken?: string): Promise<void> {
    const ok = await this.callApi('setWebhook', {
      url,
      ...(secretToken ? { secret_token: secretToken } : {})
    });
    if (!ok) {
      throw new Error('Telegram setWebhook failed.');
    }
  }

  async setChatMenuButton(params: { text: string; url: string }): Promise<void> {
    const ok = await this.callApi('setChatMenuButton', {
      menu_button: {
        type: 'web_app',
        text: params.text,
        web_app: { url: params.url }
      }
    });
    if (!ok) {
      throw new Error('Telegram setChatMenuButton failed.');
    }
  }

  async getUserProfilePhotoDataUrl(telegramUserId: string): Promise<string | null> {
    return fetchTelegramBotProfilePhotoDataUrl({
      telegramUserId,
      botToken: this.botToken
    });
  }
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

export function buildSharePhoneReplyKeyboard(): TelegramReplyKeyboardMarkup {
  return {
    keyboard: [[{ text: '📱 Share My Phone Number', request_contact: true }]],
    resize_keyboard: true,
    one_time_keyboard: true
  };
}

export const REPLY_KEYBOARD_SHORTCUTS: Readonly<Record<string, string>> = {
  '🧾 Menu': 'menu',
  '📋 My Orders': 'orders',
  '🔍 Track Order': 'status',
  '📍 Locations': 'locations',
  '🕒 Hours': 'hours',
  '📱 Share Phone': 'phone',
  '❓ Help': 'help'
};

export function buildMainReplyKeyboard(): TelegramReplyKeyboardMarkup {
  return {
    keyboard: [
      [{ text: '🧾 Menu' }, { text: '📋 My Orders' }],
      [{ text: '🔍 Track Order' }, { text: '📍 Locations' }],
      [{ text: '🕒 Hours' }, { text: '📱 Share Phone', request_contact: true }],
      [{ text: '❓ Help' }]
    ],
    resize_keyboard: true,
    is_persistent: true,
    input_field_placeholder: 'Choose a shortcut or type a command…'
  };
}

function getHttpsBaseUrl(appBaseUrl?: string): string | null {
  const cleanBase = (appBaseUrl ?? '').trim().replace(/\/+$/, '');
  return cleanBase.startsWith('https://') ? cleanBase : null;
}

function shortBranchName(name: string): string {
  return name.replace(/^Kampot Coffee\s*[—–-]\s*/i, '').trim() || name;
}

function buildFocusedAppKeyboard(
  appBaseUrl: string | undefined,
  buttons: Array<{ text: string; path: string }>
): TelegramInlineKeyboardMarkup {
  const httpsBase = getHttpsBaseUrl(appBaseUrl);
  if (!httpsBase) {
    return buildAppLaunchKeyboard(appBaseUrl);
  }
  return {
    inline_keyboard: [
      buttons.map((btn) => ({
        text: btn.text,
        web_app: { url: `${httpsBase}${btn.path}` }
      }))
    ]
  };
}

function buildAppLaunchKeyboard(appBaseUrl?: string): TelegramInlineKeyboardMarkup {
  const cleanBase = (appBaseUrl ?? '').trim().replace(/\/+$/, '');
  const hasHttps = cleanBase.startsWith('https://');

  if (hasHttps) {
    return {
      inline_keyboard: [
        [
          { text: '☕ Order Kampot Coffee', web_app: { url: `${cleanBase}/` } },
          { text: '📋 My Orders', web_app: { url: `${cleanBase}/orders` } }
        ],
        [
          { text: '📍 Phnom Penh Map', web_app: { url: `${cleanBase}/map` } },
          { text: '🧾 Menu List', callback_data: 'cmd:menu' }
        ]
      ]
    };
  }

  return {
    inline_keyboard: [
      [
        { text: '☕ Browse Menu', callback_data: 'cmd:menu' },
        { text: '📍 Phnom Penh Locations', callback_data: 'cmd:locations' }
      ],
      [
        { text: '📋 My Orders', callback_data: 'cmd:orders' },
        { text: '🕒 Store Hours', callback_data: 'cmd:hours' }
      ]
    ]
  };
}

function formatOrderStatusShort(status: OrderStatus): string {
  switch (status) {
    case 'pending_payment':
      return '⏳ Awaiting Payment';
    case 'paid':
      return '☕ Confirmed (Paid)';
    case 'preparing':
      return '🔥 Preparing';
    case 'ready_for_pickup':
      return '✅ Ready for Pickup';
    case 'completed':
      return '🎉 Completed';
    case 'canceled':
      return '❌ Canceled';
  }
}

function isTrackableStatus(status: OrderStatus): status is NotifiableOrderStatus {
  return (
    status === 'paid' ||
    status === 'preparing' ||
    status === 'ready_for_pickup' ||
    status === 'completed' ||
    status === 'canceled'
  );
}

async function findCustomerIdForTelegramUser(
  db: AppDb,
  telegramUserId: string
): Promise<string | null> {
  const [row] = await db
    .select({ customerId: authIdentities.customerId })
    .from(authIdentities)
    .where(
      and(
        eq(authIdentities.provider, 'telegram'),
        eq(authIdentities.providerUserId, telegramUserId)
      )
    )
    .limit(1);
  return row?.customerId ?? null;
}

function parseBotCommand(text: string): { command: string; arg: string } | null {
  const trimmed = text.trim();
  if (Object.hasOwn(REPLY_KEYBOARD_SHORTCUTS, trimmed)) {
    return { command: REPLY_KEYBOARD_SHORTCUTS[trimmed]!, arg: '' };
  }
  if (!trimmed.startsWith('/')) return null;
  const [head, ...rest] = trimmed.split(/\s+/);
  if (!head) return null;
  const cmdName = head.slice(1).split('@')[0]?.toLowerCase() ?? '';
  if (!cmdName) return null;
  return { command: cmdName, arg: rest.join(' ').trim() };
}

async function renderStartResponse(
  db: AppDb,
  from: TelegramUpdateUser | undefined,
  appBaseUrl?: string,
  startArg?: string
): Promise<{ text: string; replyMarkup: TelegramReplyMarkup }> {
  if (from?.id) {
    await db
      .update(authIdentities)
      .set({ allowsWriteToPm: true, updatedAt: new Date() })
      .where(
        and(
          eq(authIdentities.provider, 'telegram'),
          eq(authIdentities.providerUserId, String(from.id))
        )
      );
  }

  if (startArg && startArg.startsWith('login_') && from?.id) {
    const rawToken = startArg.slice(6).trim();
    if (!rawToken || rawToken.length > 46) {
      return {
        text: '⚠️ <b>Invalid Sign-In Link</b>\nPlease return to the website and click Continue with Telegram again.',
        replyMarkup: buildAppLaunchKeyboard(appBaseUrl)
      };
    }

    return {
      text: [
        '🔐 <b>Confirm Website Sign-In</b>',
        '',
        'A browser requested to sign in to <b>Kampot Coffee</b> using your Telegram account.',
        '',
        'Only tap <b>Approve Sign-In</b> if <b>you</b> initiated this login in your browser.'
      ].join('\n'),
      replyMarkup: {
        inline_keyboard: [
          [
            { text: '✅ Approve Sign-In', callback_data: `tg_login_approve:${rawToken}` },
            { text: '❌ Cancel', callback_data: 'tg_login_cancel' }
          ]
        ]
      }
    };
  }

  if (startArg && startArg.startsWith('link_') && from?.id) {
    const rawCode = startArg.slice(5);
    try {
      const linked = await redeemLinkCodeFromTelegramBot(db, {
        rawCode,
        telegramUser: {
          id: from.id,
          firstName: from.first_name,
          lastName: from.last_name,
          username: from.username
        }
      });

      const [linkedCustomer] = await db
        .select({
          customerPhone: customers.phone,
          userPhone: authUsers.phone
        })
        .from(customers)
        .leftJoin(authUsers, eq(customers.betterAuthUserId, authUsers.id))
        .where(eq(customers.id, linked.targetCustomerId))
        .limit(1);

      const existingPhone = linkedCustomer?.customerPhone ?? linkedCustomer?.userPhone ?? null;
      if (!existingPhone) {
        return {
          text: [
            '✅ <b>Web & Telegram Accounts Linked!</b>',
            '',
            'Your Telegram account is now connected to your Kampot Coffee Web account. Your cart and order history are synced across both platforms.',
            '',
            '📱 Tap <b>Share My Phone Number</b> below so baristas can call you if there is ever an issue with your order.'
          ].join('\n'),
          replyMarkup: buildSharePhoneReplyKeyboard()
        };
      }

      return {
        text: [
          '✅ <b>Web & Telegram Accounts Linked!</b>',
          '',
          'Your Telegram account is now connected to your Kampot Coffee Web account. Your cart and order history are synced across both platforms.'
        ].join('\n'),
        replyMarkup: buildAppLaunchKeyboard(appBaseUrl)
      };
    } catch (err) {
      const reason =
        err instanceof AppError
          ? err.message
          : 'Unable to link accounts right now. Please generate a new code on the website.';
      return {
        text: `⚠️ <b>Could Not Link Accounts</b>\n${escapeHtml(reason)}`,
        replyMarkup: buildAppLaunchKeyboard(appBaseUrl)
      };
    }
  }

  const [store, locations] = await Promise.all([
    loadStoreSettings(db),
    loadPickupLocations(db)
  ]);

  const greetingName = from?.first_name?.trim() || 'there';
  const branchCount = locations.length || 5;
  const lines = [
    `☕ <b>Welcome to ${escapeHtml(store.storeName)}, ${escapeHtml(greetingName)}!</b>`,
    escapeHtml(store.tagline),
    '',
    `📍 <b>${branchCount} Phnom Penh pickup locations</b> ready for skip-the-line counter pickup.`,
    `🕒 <b>Hours:</b> ${escapeHtml(store.operatingHoursText)}`,
    `⚡ <b>Status:</b> ${store.isOpen ? '🟢 Open for Pickup' : '🔴 Temporarily Closed'}`,
    '',
    '<b>Quick Commands:</b>',
    '• /menu — Browse drinks & USD prices',
    '• /locations — View all Phnom Penh branches',
    '• /orders — See your recent orders',
    '• /status — Track your active cup live',
    '• /hours — Store & branch hours',
    '• /help — All commands'
  ];

  return {
    text: lines.join('\n'),
    replyMarkup: buildMainReplyKeyboard()
  };
}

async function renderMenuResponse(
  db: AppDb,
  appBaseUrl?: string
): Promise<{ text: string; replyMarkup: TelegramInlineKeyboardMarkup }> {
  const [store, categoryRows, products] = await Promise.all([
    loadStoreSettings(db),
    db
      .select()
      .from(categories)
      .where(eq(categories.isActive, true))
      .orderBy(asc(categories.sortOrder), asc(categories.name)),
    loadProductSummaries(db, { includeArchived: false })
  ]);

  const availableProducts = products.filter((p) => p.isAvailable);
  const categorySummaries: string[] = [];
  for (const cat of categoryRows) {
    const catProducts = availableProducts.filter((p) => p.categoryId === cat.id);
    if (catProducts.length === 0) continue;
    const minPrice = Math.min(...catProducts.map((p) => p.basePriceCents));
    categorySummaries.push(
      `• <b>${escapeHtml(cat.name)}</b> (${catProducts.length}) — from ${escapeHtml(formatUsdCents(minPrice))}`
    );
  }

  const MAX_CATEGORIES = 6;
  const shownCategories = categorySummaries.slice(0, MAX_CATEGORIES);
  if (categorySummaries.length > MAX_CATEGORIES) {
    shownCategories.push(`<i>…and ${categorySummaries.length - MAX_CATEGORIES} more categories in the app</i>`);
  }

  const lines: string[] = [
    `☕ <b>${escapeHtml(store.storeName)} Menu</b>`,
    `${store.isOpen ? '🟢 Open for pickup' : '🔴 Currently closed'} · ${availableProducts.length} items available`,
    '',
    ...shownCategories,
    '',
    'Tap below to browse photos, customize size, milk & sweetness, and order.'
  ];

  return {
    text: lines.join('\n'),
    replyMarkup: buildFocusedAppKeyboard(appBaseUrl, [
      { text: '☕ Open Full Menu', path: '/' },
      { text: '📋 My Orders', path: '/orders' }
    ])
  };
}

async function renderLocationsResponse(
  db: AppDb,
  appBaseUrl?: string
): Promise<{ text: string; replyMarkup: TelegramInlineKeyboardMarkup }> {
  const locations = await loadPickupLocations(db);
  const lines: string[] = [];

  if (locations.length === 0) {
    const store = await loadStoreSettings(db);
    lines.push(`📍 <b>${escapeHtml(store.storeName)}</b>`);
    lines.push(escapeHtml(store.pickupAddress));
    lines.push(`🕒 ${escapeHtml(store.operatingHoursText)}`);
  } else {
    const openCount = locations.filter((l) => l.isOpen).length;
    lines.push(`📍 <b>Phnom Penh Pickup Spots</b> (${openCount}/${locations.length} open)`);
    lines.push('');
    const MAX_LOCATIONS = 6;
    for (const loc of locations.slice(0, MAX_LOCATIONS)) {
      const dot = loc.isOpen ? '🟢' : '🔴';
      lines.push(
        `${dot} <b>${escapeHtml(shortBranchName(loc.name))}</b> · ${escapeHtml(loc.district)}`
      );
    }
    if (locations.length > MAX_LOCATIONS) {
      lines.push(`<i>…and ${locations.length - MAX_LOCATIONS} more on the map</i>`);
    }
    lines.push('');
    lines.push('Tap below for addresses, directions & pickup notes.');
  }

  return {
    text: lines.join('\n'),
    replyMarkup: buildFocusedAppKeyboard(appBaseUrl, [
      { text: '📍 Open Map & Branches', path: '/map' },
      { text: '☕ Order Now', path: '/' }
    ])
  };
}

async function renderOrdersResponse(
  db: AppDb,
  telegramUserId?: string,
  appBaseUrl?: string
): Promise<{ text: string; replyMarkup: TelegramInlineKeyboardMarkup }> {
  if (!telegramUserId) {
    return {
      text: 'Please open the Kampot Coffee Mini App to sign in and view your orders.',
      replyMarkup: buildFocusedAppKeyboard(appBaseUrl, [{ text: '📋 Open My Orders', path: '/orders' }])
    };
  }

  const customerId = await findCustomerIdForTelegramUser(db, telegramUserId);
  if (!customerId) {
    return {
      text: '☕ You have not placed a Kampot Coffee order yet.\n\nTap below to browse the menu and order ahead for pickup!',
      replyMarkup: buildFocusedAppKeyboard(appBaseUrl, [{ text: '☕ Open Menu', path: '/' }])
    };
  }

  const recentOrders = await loadOrdersDtos(db, {
    customerId,
    includeEvents: false,
    limit: 3
  });

  if (recentOrders.length === 0) {
    return {
      text: '☕ You have no orders yet. Tap below to brew your first pickup order!',
      replyMarkup: buildFocusedAppKeyboard(appBaseUrl, [{ text: '☕ Open Menu', path: '/' }])
    };
  }

  const lines: string[] = ['📋 <b>Recent Orders</b>', ''];
  for (const order of recentOrders) {
    const itemCount = order.items.reduce((sum, item) => sum + item.quantity, 0);
    const countLabel = itemCount > 0 ? ` · ${itemCount} ${itemCount === 1 ? 'item' : 'items'}` : '';
    lines.push(
      `• <code>${escapeHtml(order.orderNumber)}</code> · ${formatOrderStatusShort(order.status)} · <b>${escapeHtml(
        formatUsdCents(order.totalCents)
      )}</b>${countLabel}`
    );
  }
  lines.push('');
  lines.push('Tap an order below to open its live receipt.');

  const httpsBase = getHttpsBaseUrl(appBaseUrl);
  const replyMarkup: TelegramInlineKeyboardMarkup = httpsBase
    ? {
        inline_keyboard: [
          recentOrders.map((order) => ({
            text: `🧾 ${order.orderNumber}`,
            web_app: { url: `${httpsBase}/orders/${encodeURIComponent(order.id)}` }
          })),
          [
            { text: '📋 All Orders', web_app: { url: `${httpsBase}/orders` } },
            { text: '☕ Order Again', web_app: { url: `${httpsBase}/` } }
          ]
        ]
      }
    : buildAppLaunchKeyboard(appBaseUrl);

  return {
    text: lines.join('\n'),
    replyMarkup
  };
}

async function renderStatusResponse(
  db: AppDb,
  telegramUserId: string | undefined,
  orderArg: string,
  appBaseUrl?: string
): Promise<{ text: string; replyMarkup: TelegramInlineKeyboardMarkup }> {
  if (!telegramUserId) {
    return {
      text: 'Open the Kampot Coffee Mini App to check your live order status.',
      replyMarkup: buildAppLaunchKeyboard(appBaseUrl)
    };
  }

  const customerId = await findCustomerIdForTelegramUser(db, telegramUserId);
  if (!customerId) {
    return {
      text: '☕ No linked Kampot Coffee orders found for your Telegram account yet.',
      replyMarkup: buildAppLaunchKeyboard(appBaseUrl)
    };
  }

  const customerOrders = await loadOrdersDtos(db, {
    customerId,
    includeEvents: false,
    limit: 20
  });

  if (customerOrders.length === 0) {
    return {
      text: '☕ You have not placed an order yet. Use /menu to browse drinks!',
      replyMarkup: buildAppLaunchKeyboard(appBaseUrl)
    };
  }

  let target: OrderDto | undefined;
  const cleanArg = orderArg.trim().toUpperCase();
  if (cleanArg) {
    target = customerOrders.find((o) => o.orderNumber.toUpperCase() === cleanArg);
    if (!target) {
      return {
        text: `🔍 Order <code>${escapeHtml(cleanArg)}</code> was not found on your account.\nUse /orders to view your recent order numbers.`,
        replyMarkup: buildAppLaunchKeyboard(appBaseUrl)
      };
    }
  } else {
    const activeStatuses = new Set<OrderStatus>([
      'paid',
      'preparing',
      'ready_for_pickup',
      'pending_payment'
    ]);
    target = customerOrders.find((o) => activeStatuses.has(o.status)) ?? customerOrders[0];
  }

  if (!target) {
    return {
      text: 'No orders found.',
      replyMarkup: buildAppLaunchKeyboard(appBaseUrl)
    };
  }

  const lines: string[] = [
    `🧾 <b>Order <code>${escapeHtml(target.orderNumber)}</code></b>`,
    `<b>Status:</b> ${formatOrderStatusShort(target.status)}`,
    `<b>Pickup Name:</b> ${escapeHtml(target.pickupName)}`
  ];

  if (target.pickupLocationName) {
    lines.push(`<b>Branch:</b> ${escapeHtml(target.pickupLocationName)}`);
  }
  if (target.pickupLocationAddress) {
    lines.push(`<b>Address:</b> ${escapeHtml(target.pickupLocationAddress)}`);
  }

  if (isTrackableStatus(target.status)) {
    const tracker = formatProgressTracker(target.status);
    if (tracker) {
      lines.push('');
      lines.push(`<b>Live Progress:</b>\n${tracker}`);
    }
  }

  if (target.status === 'canceled' && target.cancelReason) {
    lines.push('');
    lines.push(`⚠️ <b>Reason:</b> ${escapeHtml(target.cancelReason)}`);
  }

  if (target.items.length > 0) {
    lines.push('');
    lines.push('<b>Items:</b>');
    const MAX_STATUS_ITEMS = 3;
    for (const item of target.items.slice(0, MAX_STATUS_ITEMS)) {
      lines.push(
        `• ${item.quantity}× ${escapeHtml(item.productName)} — ${escapeHtml(
          formatUsdCents(item.lineTotalCents)
        )}`
      );
    }
    if (target.items.length > MAX_STATUS_ITEMS) {
      lines.push(`<i>…and ${target.items.length - MAX_STATUS_ITEMS} more items in the receipt</i>`);
    }
  }

  lines.push('');
  lines.push(`💳 <b>Total:</b> ${escapeHtml(formatUsdCents(target.totalCents))} ${escapeHtml(target.currency)}`);

  const cleanBase = (appBaseUrl ?? '').trim().replace(/\/+$/, '');
  const replyMarkup: TelegramInlineKeyboardMarkup = cleanBase.startsWith('https://')
    ? {
        inline_keyboard: [
          [
            {
              text: '🧾 Open Live Receipt',
              web_app: { url: `${cleanBase}/orders/${encodeURIComponent(target.id)}` }
            },
            { text: '📋 All Orders', web_app: { url: `${cleanBase}/orders` } }
          ]
        ]
      }
    : buildAppLaunchKeyboard(appBaseUrl);

  return {
    text: lines.join('\n'),
    replyMarkup
  };
}

async function renderHoursResponse(
  db: AppDb,
  appBaseUrl?: string
): Promise<{ text: string; replyMarkup: TelegramInlineKeyboardMarkup }> {
  const [store, locations] = await Promise.all([
    loadStoreSettings(db),
    loadPickupLocations(db)
  ]);

  const lines: string[] = [
    `🕒 <b>${escapeHtml(store.storeName)} — Hours</b>`,
    `${store.isOpen ? '🟢 Open for Pickup' : '🔴 Temporarily Closed'} · ${escapeHtml(store.operatingHoursText)}`
  ];

  if (locations.length > 0) {
    lines.push('');
    const MAX_BRANCHES = 6;
    for (const loc of locations.slice(0, MAX_BRANCHES)) {
      const dot = loc.isOpen ? '🟢' : '🔴';
      lines.push(
        `${dot} <b>${escapeHtml(shortBranchName(loc.name))}</b>: ${escapeHtml(loc.operatingHoursText)}`
      );
    }
    if (locations.length > MAX_BRANCHES) {
      lines.push(`<i>…and ${locations.length - MAX_BRANCHES} more branches in the app</i>`);
    }
  }

  return {
    text: lines.join('\n'),
    replyMarkup: buildFocusedAppKeyboard(appBaseUrl, [
      { text: '📍 Branches & Hours', path: '/map' },
      { text: '☕ Order Now', path: '/' }
    ])
  };
}

function renderPhoneCommandResponse(): {
  text: string;
  replyMarkup: TelegramReplyMarkup;
} {
  return {
    text: [
      '📱 <b>Share Your Contact Phone Number</b>',
      '',
      'Tap the button below to share your Telegram-verified phone number with Kampot Coffee.',
      'Our baristas only use it if they need to call you about an order issue or ingredient substitution.'
    ].join('\n'),
    replyMarkup: buildSharePhoneReplyKeyboard()
  };
}

function renderHelpResponse(appBaseUrl?: string): {
  text: string;
  replyMarkup: TelegramInlineKeyboardMarkup;
} {
  const lines = [
    '☕ <b>Kampot Coffee Bot Commands</b>',
    '',
    '/start — Welcome greeting & launch Mini App',
    '/menu — Browse live drinks and USD pricing',
    '/locations — View our 5 Phnom Penh pickup counters',
    '/orders — View your 5 most recent orders',
    '/status [order#] — Track your active order (e.g. <code>/status KC-1001</code>)',
    '/phone — Share your phone number for barista order alerts',
    '/hours — Check opening hours & open branches',
    '/help — Show this command guide',
    '',
    'Your order receipt message automatically updates in place as baristas prepare your drinks!'
  ];

  return {
    text: lines.join('\n'),
    replyMarkup: buildAppLaunchKeyboard(appBaseUrl)
  };
}

export async function handleTelegramUpdate(
  update: TelegramWebhookUpdate,
  deps: {
    db: AppDb;
    botClient: TelegramBotClient;
    appBaseUrl?: string;
    logger: LoggerLike;
  }
): Promise<void> {
  const { db, botClient, appBaseUrl } = deps;

  if (update.callback_query) {
    const cq = update.callback_query;
    const chatId = cq.message?.chat.id ?? cq.from.id;
    const telegramUserId = String(cq.from.id);
    const data = cq.data ?? '';

    if (data === 'tg_login_cancel') {
      await botClient.answerCallbackQuery(cq.id, 'Sign-in canceled');
      await botClient.sendMessage({
        chatId,
        text: '❌ Website sign-in canceled. If you did not request this login, you can safely ignore it.',
        parseMode: 'HTML',
        disableWebPagePreview: true,
        replyMarkup: buildAppLaunchKeyboard(appBaseUrl)
      });
      return;
    }

    if (data.startsWith('tg_login_approve:')) {
      const rawToken = data.slice('tg_login_approve:'.length).trim();
      await botClient.answerCallbackQuery(cq.id, 'Verifying sign-in…');
      try {
        const photoUrl = botClient.getUserProfilePhotoDataUrl
          ? await botClient.getUserProfilePhotoDataUrl(telegramUserId).catch(() => null)
          : null;
        const result = await approveTelegramWebLoginToken(db, {
          rawToken,
          telegramUser: {
            id: cq.from.id,
            firstName: cq.from.first_name,
            lastName: cq.from.last_name,
            username: cq.from.username,
            photoUrl
          }
        });

        const text = !result.phone
          ? [
              '✅ <b>Signed In to Kampot Coffee Website!</b>',
              '',
              'Return to your browser tab — you are now signed in and live order alerts are enabled here.',
              '',
              '📱 Tap <b>Share My Phone Number</b> below so our baristas can call you if there is ever an issue with your order.'
            ].join('\n')
          : [
              '✅ <b>Signed In to Kampot Coffee Website!</b>',
              '',
              `Return to your browser tab — you are signed in and order alerts will be sent here (phone on file: <code>${escapeHtml(result.phone)}</code>).`
            ].join('\n');

        await botClient.sendMessage({
          chatId,
          text,
          parseMode: 'HTML',
          disableWebPagePreview: true,
          replyMarkup: !result.phone ? buildSharePhoneReplyKeyboard() : buildAppLaunchKeyboard(appBaseUrl)
        });
      } catch (err) {
        const reason =
          err instanceof AppError
            ? err.message
            : 'This sign-in link has expired. Return to the website and click Continue with Telegram again.';
        await botClient.sendMessage({
          chatId,
          text: `⚠️ <b>Could Not Complete Sign-In</b>\n${escapeHtml(reason)}`,
          parseMode: 'HTML',
          disableWebPagePreview: true,
          replyMarkup: buildAppLaunchKeyboard(appBaseUrl)
        });
      }
      return;
    }

    await botClient.answerCallbackQuery(cq.id);

    let reply: { text: string; replyMarkup: TelegramReplyMarkup };
    switch (data) {
      case 'cmd:menu':
        reply = await renderMenuResponse(db, appBaseUrl);
        break;
      case 'cmd:locations':
        reply = await renderLocationsResponse(db, appBaseUrl);
        break;
      case 'cmd:orders':
        reply = await renderOrdersResponse(db, telegramUserId, appBaseUrl);
        break;
      case 'cmd:hours':
        reply = await renderHoursResponse(db, appBaseUrl);
        break;
      default:
        reply = renderHelpResponse(appBaseUrl);
        break;
    }

    await botClient.sendMessage({
      chatId,
      text: reply.text,
      parseMode: 'HTML',
      disableWebPagePreview: true,
      replyMarkup: reply.replyMarkup
    });
    return;
  }

  const msg = update.message;
  if (!msg) {
    return;
  }

  if (msg.chat.type && msg.chat.type !== 'private') {
    return;
  }

  if (msg.contact) {
    if (!msg.from?.id) {
      return;
    }
    if (msg.contact.user_id !== msg.from.id) {
      await botClient.sendMessage({
        chatId: msg.chat.id,
        text: '⚠️ Please tap <b>Share My Phone Number</b> to share your own Telegram contact number.',
        parseMode: 'HTML',
        disableWebPagePreview: true,
        replyMarkup: buildSharePhoneReplyKeyboard()
      });
      return;
    }

    try {
      const saved = await saveTelegramVerifiedPhone(db, {
        telegramUserId: String(msg.from.id),
        phoneNumber: msg.contact.phone_number,
        firstName: msg.from.first_name,
        lastName: msg.from.last_name,
        username: msg.from.username
      });

      await botClient.sendMessage({
        chatId: msg.chat.id,
        text: [
          '✅ <b>Phone Number Saved!</b>',
          '',
          `We saved <code>${escapeHtml(saved.phone)}</code> to your Kampot Coffee profile so our baristas can call you if there is ever an issue with your order.`
        ].join('\n'),
        parseMode: 'HTML',
        disableWebPagePreview: true,
        replyMarkup: buildMainReplyKeyboard()
      });
    } catch (err) {
      const reason =
        err instanceof AppError
          ? err.message
          : 'Please tap Share My Phone Number to save a valid phone number.';
      await botClient.sendMessage({
        chatId: msg.chat.id,
        text: `⚠️ ${escapeHtml(reason)}`,
        parseMode: 'HTML',
        disableWebPagePreview: true,
        replyMarkup: buildSharePhoneReplyKeyboard()
      });
    }
    return;
  }

  if (typeof msg.text !== 'string') {
    return;
  }

  const parsed = parseBotCommand(msg.text);
  const telegramUserId = msg.from?.id ? String(msg.from.id) : undefined;
  let response: { text: string; replyMarkup: TelegramReplyMarkup };

  if (!parsed) {
    response = {
      text: '☕ Welcome to <b>Kampot Coffee</b>! Tap a shortcut below, or use /menu to browse drinks, /locations for Phnom Penh pickup spots, or /help for all commands.',
      replyMarkup: buildMainReplyKeyboard()
    };
  } else {
    switch (parsed.command) {
      case 'start':
        response = await renderStartResponse(db, msg.from, appBaseUrl, parsed.arg);
        break;
      case 'menu':
        response = await renderMenuResponse(db, appBaseUrl);
        break;
      case 'locations':
      case 'stores':
        response = await renderLocationsResponse(db, appBaseUrl);
        break;
      case 'orders':
        response = await renderOrdersResponse(db, telegramUserId, appBaseUrl);
        break;
      case 'status':
      case 'track':
        response = await renderStatusResponse(db, telegramUserId, parsed.arg, appBaseUrl);
        break;
      case 'phone':
        response = renderPhoneCommandResponse();
        break;
      case 'hours':
        response = await renderHoursResponse(db, appBaseUrl);
        break;
      case 'help':
        response = renderHelpResponse(appBaseUrl);
        break;
      default:
        response = {
          text: `❓ Unknown command <code>/${escapeHtml(parsed.command)}</code>.\n\nUse /help to see all available Kampot Coffee commands.`,
          replyMarkup: buildAppLaunchKeyboard(appBaseUrl)
        };
        break;
    }
  }

  await botClient.sendMessage({
    chatId: msg.chat.id,
    text: response.text,
    parseMode: 'HTML',
    disableWebPagePreview: true,
    replyMarkup: response.replyMarkup
  });
}
