import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import * as nodemailer from 'nodemailer';

@Injectable()
export class MailerService implements OnModuleInit {
  private readonly logger = new Logger(MailerService.name);
  private transporter: nodemailer.Transporter;
  private from: string;
  private frontendUrl: string;

  constructor(private config: ConfigService) {}

  onModuleInit() {
    this.from = this.config.get<string>('SMTP_FROM') || 'noreply@shinavo.app';
    this.frontendUrl = this.config.get<string>('FRONTEND_URL') || 'http://localhost:5173';

    this.transporter = nodemailer.createTransport({
      host: this.config.get<string>('SMTP_HOST') || 'localhost',
      port: parseInt(this.config.get<string>('SMTP_PORT') || '465', 10),
      secure: (this.config.get<string>('SMTP_SECURE') || 'true') === 'true',
      auth: {
        user: this.config.get<string>('SMTP_USER'),
        pass: this.config.get<string>('SMTP_PASS'),
      },
    });

    this.verifyConnection().then((ok) => {
      if (ok) {
        this.logger.log('SMTP connection verified successfully');
      } else {
        this.logger.warn('SMTP connection failed — emails will not be sent. Check SMTP_* env variables.');
      }
    });
  }

  async verifyConnection(): Promise<boolean> {
    try {
      await this.transporter.verify();
      return true;
    } catch {
      return false;
    }
  }

  async sendVerificationEmail(to: string, username: string, token: string): Promise<void> {
    const verifyUrl = `${this.frontendUrl}/auth/verify?token=${token}`;

    const html = `<!DOCTYPE html>
<html lang="ru">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>Подтвердите ваш email — Shinavo</title>
</head>
<body style="margin:0;padding:0;background-color:#1a1a2e;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;">
  <table width="100%" cellpadding="0" cellspacing="0" style="background-color:#1a1a2e;padding:40px 20px;">
    <tr>
      <td align="center">
        <table width="560" cellpadding="0" cellspacing="0" style="background-color:#16213e;border-radius:12px;overflow:hidden;max-width:560px;width:100%;">
          <!-- Header -->
          <tr>
            <td style="background:linear-gradient(135deg,#7c3aed,#4f46e5);padding:32px 40px;text-align:center;">
              <h1 style="margin:0;color:#ffffff;font-size:28px;font-weight:700;letter-spacing:-0.5px;">Shinavo</h1>
            </td>
          </tr>
          <!-- Body -->
          <tr>
            <td style="padding:40px;">
              <p style="margin:0 0 16px;color:#e2e8f0;font-size:18px;font-weight:600;">Привет, ${username}!</p>
              <p style="margin:0 0 32px;color:#94a3b8;font-size:15px;line-height:1.6;">
                Для завершения регистрации подтвердите ваш email-адрес, нажав на кнопку ниже.
              </p>
              <!-- Button -->
              <table cellpadding="0" cellspacing="0" style="margin:0 auto 32px;">
                <tr>
                  <td align="center" style="border-radius:8px;background-color:#7c3aed;">
                    <a href="${verifyUrl}"
                       style="display:inline-block;padding:12px 32px;color:#ffffff;font-size:15px;font-weight:600;text-decoration:none;border-radius:8px;letter-spacing:0.2px;">
                      Подтвердить email
                    </a>
                  </td>
                </tr>
              </table>
              <!-- Note -->
              <p style="margin:0 0 8px;color:#64748b;font-size:13px;line-height:1.5;">
                Ссылка действительна <strong style="color:#94a3b8;">24 часа</strong>.
                Если вы не регистрировались на Shinavo — просто проигнорируйте это письмо.
              </p>
              <p style="margin:0;color:#475569;font-size:12px;">
                Или скопируйте ссылку в браузер:<br>
                <span style="color:#7c3aed;word-break:break-all;">${verifyUrl}</span>
              </p>
            </td>
          </tr>
          <!-- Footer -->
          <tr>
            <td style="padding:20px 40px;border-top:1px solid #1e293b;text-align:center;">
              <p style="margin:0;color:#334155;font-size:12px;">
                © Shinavo. Не отвечайте на это письмо.
              </p>
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;

    try {
      await this.transporter.sendMail({
        from: `"Shinavo" <${this.from}>`,
        to,
        subject: 'Подтвердите ваш email — Shinavo',
        html,
      });
    } catch (err: any) {
      this.logger.error(`Failed to send verification email to ${to.split('@')[0]}@***: ${err?.message}`);
    }
  }
}
