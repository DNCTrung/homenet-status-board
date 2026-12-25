import nodemailer from 'nodemailer';
import { AlertSeverity, AppSettings } from '../types.js';

const SEVERITY_EMOJI: Record<AlertSeverity, string> = {
  critical: '🔴',
  warning: '🟡',
  recovery: '🟢',
  info: 'ℹ️',
};

const DISCORD_COLORS: Record<AlertSeverity, number> = {
  critical: 0xef4444,
  warning: 0xf59e0b,
  recovery: 0x10b981,
  info: 0x3b82f6,
};

export async function sendTelegram(
  botToken: string,
  chatId: string,
  title: string,
  message: string,
  severity: AlertSeverity
): Promise<boolean> {
  if (!botToken || !chatId) return false;
  const text = `${SEVERITY_EMOJI[severity]} *${title}*\n${message}`;
  const res = await fetch(`https://api.telegram.org/bot${botToken}/sendMessage`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      chat_id: chatId,
      text,
      parse_mode: 'Markdown',
    }),
    signal: AbortSignal.timeout(8000),
  });
  return res.ok;
}

export async function sendDiscord(
  webhookUrl: string,
  title: string,
  message: string,
  severity: AlertSeverity
): Promise<boolean> {
  if (!webhookUrl) return false;
  const res = await fetch(webhookUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      username: 'HomeNet Pulse',
      embeds: [
        {
          title: `${SEVERITY_EMOJI[severity]} ${title}`,
          description: message,
          color: DISCORD_COLORS[severity],
          timestamp: new Date().toISOString(),
        },
      ],
    }),
    signal: AbortSignal.timeout(8000),
  });
  return res.ok;
}

export async function sendEmail(
  cfg: AppSettings['channels']['email'],
  title: string,
  message: string,
  severity: AlertSeverity
): Promise<boolean> {
  if (!cfg.host || !cfg.to || !cfg.user || !cfg.pass) return false;
  const transporter = nodemailer.createTransport({
    host: cfg.host,
    port: cfg.port,
    secure: cfg.secure,
    auth: { user: cfg.user, pass: cfg.pass },
    connectionTimeout: 8000,
  });

  await transporter.sendMail({
    from: cfg.from || cfg.user,
    to: cfg.to,
    subject: `${SEVERITY_EMOJI[severity]} [HomeNet Pulse] ${title}`,
    text: `${title}\n\n${message}\n\nThời gian: ${new Date().toLocaleString('vi-VN')}`,
  });
  return true;
}

export async function dispatchToChannels(
  settings: AppSettings,
  title: string,
  message: string,
  severity: AlertSeverity
): Promise<string[]> {
  const sent: string[] = [];

  if (settings.channels.telegram.enabled) {
    try {
      const ok = await sendTelegram(
        settings.channels.telegram.botToken,
        settings.channels.telegram.chatId,
        title,
        message,
        severity
      );
      if (ok) sent.push('telegram');
    } catch {
      // ignore delivery failure, keep event logged
    }
  }

  if (settings.channels.discord.enabled) {
    try {
      const ok = await sendDiscord(
        settings.channels.discord.webhookUrl,
        title,
        message,
        severity
      );
      if (ok) sent.push('discord');
    } catch {
      // ignore
    }
  }

  if (settings.channels.email.enabled) {
    try {
      const ok = await sendEmail(settings.channels.email, title, message, severity);
      if (ok) sent.push('email');
    } catch {
      // ignore
    }
  }

  return sent;
}
