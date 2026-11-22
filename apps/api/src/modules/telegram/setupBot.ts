import { DefaultTelegramBotClient, TELEGRAM_BOT_COMMANDS } from './bot.js';

function resolveHttpsOrigin(source: Record<string, string | undefined>): string | undefined {
  const candidates = (source.FRONTEND_ORIGIN ?? '')
    .split(',')
    .map((s) => s.trim().replace(/\/+$/, ''))
    .filter(Boolean);

  const fromFrontend = candidates.find((origin) => origin.startsWith('https://'));
  if (fromFrontend) return fromFrontend;

  const webhookUrl = source.TELEGRAM_WEBHOOK_URL?.trim();
  if (webhookUrl?.startsWith('https://')) {
    try {
      return new URL(webhookUrl).origin;
    } catch {
      return undefined;
    }
  }
  return undefined;
}

async function main() {
  const botToken = process.env.TELEGRAM_BOT_TOKEN?.trim();
  if (!botToken) {
    throw new Error('TELEGRAM_BOT_TOKEN is required to run telegram:setup.');
  }

  const logger = {
    warn: (obj: unknown, msg?: string) => console.warn(msg ?? 'Warning', obj)
  };
  const client = new DefaultTelegramBotClient(botToken, logger);

  await client.setMyCommands(TELEGRAM_BOT_COMMANDS);
  console.log(
    `Registered ${TELEGRAM_BOT_COMMANDS.length} Kampot Coffee Telegram bot commands:`,
    TELEGRAM_BOT_COMMANDS.map((c) => `/${c.command}`).join(', ')
  );

  const httpsOrigin = resolveHttpsOrigin(process.env);
  const webhookUrl =
    process.env.TELEGRAM_WEBHOOK_URL?.trim() ||
    (httpsOrigin ? `${httpsOrigin}/api/webhooks/telegram` : undefined);
  const webhookSecret = process.env.TELEGRAM_WEBHOOK_SECRET?.trim() || undefined;

  if (webhookUrl) {
    await client.setWebhook(webhookUrl, webhookSecret);
    console.log(`Configured Telegram webhook: ${webhookUrl}`);
  } else {
    console.log(
      'Skipped setWebhook (no HTTPS origin or TELEGRAM_WEBHOOK_URL configured yet).'
    );
  }

  if (httpsOrigin) {
    await client.setChatMenuButton({
      text: 'Kampot Coffee',
      url: httpsOrigin
    });
    console.log(`Configured Telegram Chat Menu Button -> ${httpsOrigin}`);
  }
}

main().catch((err) => {
  console.error('Telegram bot setup failed:', err);
  process.exit(1);
});
