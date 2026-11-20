import { parseEnv } from '../../config/env.js';
import { DefaultTelegramBotClient, TELEGRAM_BOT_COMMANDS } from './bot.js';

async function main() {
  const env = parseEnv(process.env);
  const logger = {
    warn: (obj: unknown, msg?: string) => console.warn(msg ?? 'Warning', obj)
  };
  const client = new DefaultTelegramBotClient(env.TELEGRAM_BOT_TOKEN, logger);

  await client.setMyCommands(TELEGRAM_BOT_COMMANDS);
  console.log(
    `Registered ${TELEGRAM_BOT_COMMANDS.length} Kampot Coffee Telegram bot commands:`,
    TELEGRAM_BOT_COMMANDS.map((c) => `/${c.command}`).join(', ')
  );

  const httpsOrigin = env.FRONTEND_ORIGINS.find((origin) => origin.startsWith('https://'));
  const webhookUrl =
    env.TELEGRAM_WEBHOOK_URL ??
    (httpsOrigin ? `${httpsOrigin.replace(/\/+$/, '')}/api/webhooks/telegram` : undefined);

  if (webhookUrl) {
    await client.setWebhook(webhookUrl, env.TELEGRAM_WEBHOOK_SECRET);
    console.log(`Configured Telegram webhook: ${webhookUrl}`);
  } else {
    console.log(
      'Skipped setWebhook (no HTTPS origin or TELEGRAM_WEBHOOK_URL configured yet).'
    );
  }

  if (httpsOrigin) {
    await client.setChatMenuButton({
      text: 'Kampot Coffee',
      url: httpsOrigin.replace(/\/+$/, '')
    });
    console.log(`Configured Telegram Chat Menu Button -> ${httpsOrigin}`);
  }
}

main().catch((err) => {
  console.error('Telegram bot setup failed:', err);
  process.exit(1);
});
