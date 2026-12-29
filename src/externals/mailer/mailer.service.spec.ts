import { Test, type TestingModule } from '@nestjs/testing';
import { createMock } from '@golevelup/ts-jest';
import { ConfigService } from '@nestjs/config';
import sendgrid from '@sendgrid/mail';
import { MailerService } from './mailer.service';

jest.mock('@sendgrid/mail', () => ({
  __esModule: true,
  default: { setApiKey: jest.fn(), send: jest.fn() },
}));

describe('MailerService', () => {
  let mailerService: MailerService;

  const config: Record<string, unknown> = {
    'mailer.apiKey': 'sendgrid-api-key',
    'mailer.from': 'hello@internxt.com',
    'mailer.name': 'Internxt',
    'mailer.sandbox': false,
    'mailer.templates.accountSetup': 'account-setup-template-id',
    'mailer.templates.outdatedClient': 'outdated-client-template-id',
    'mailer.templates.tfaEnabled': 'tfa-enabled-template-id',
    'mailer.templates.tfaDisabled': 'tfa-disabled-template-id',
  };

  beforeEach(async () => {
    jest.clearAllMocks();
    const module: TestingModule = await Test.createTestingModule({
      providers: [MailerService],
    })
      .useMocker((token) => {
        if (token === ConfigService) {
          return createMock<ConfigService>({
            get: jest.fn((key: string) => config[key]),
          });
        }
        return createMock();
      })
      .compile();

    mailerService = module.get(MailerService);
  });

  describe('Two-factor authentication emails', () => {
    it('When 2FA is enabled, then it sends the 2FA enabled template to the user', async () => {
      await mailerService.sendTwoFactorAuthEnabledEmail('user@internxt.com');

      expect(sendgrid.send).toHaveBeenCalledWith(
        expect.objectContaining({
          to: 'user@internxt.com',
          template_id: 'tfa-enabled-template-id',
        }),
      );
    });

    it('When 2FA is disabled, then it sends the 2FA disabled template to the user', async () => {
      await mailerService.sendTwoFactorAuthDisabledEmail('user@internxt.com');

      expect(sendgrid.send).toHaveBeenCalledWith(
        expect.objectContaining({
          to: 'user@internxt.com',
          template_id: 'tfa-disabled-template-id',
        }),
      );
    });
  });

  describe('Account setup email', () => {
    it('When the account setup email is sent, then it uses the account setup template with the plan name and the setup link', async () => {
      await mailerService.sendAccountSetupEmail('buyer@internxt.com', {
        planName: 'Premium 2TB',
        setupUrl: 'https://drive.internxt.com/complete-account/token',
      });

      expect(sendgrid.send).toHaveBeenCalledWith(
        expect.objectContaining({
          to: 'buyer@internxt.com',
          from: { email: 'hello@internxt.com', name: 'Internxt' },
          template_id: 'account-setup-template-id',
          personalizations: [
            {
              to: [{ email: 'buyer@internxt.com' }],
              dynamic_template_data: {
                plan_name: 'Premium 2TB',
                setup_url: 'https://drive.internxt.com/complete-account/token',
              },
            },
          ],
        }),
      );
    });

    it('When the plan name is unknown, then the email is sent without it', async () => {
      await mailerService.sendAccountSetupEmail('buyer@internxt.com', {
        setupUrl: 'https://drive.internxt.com/complete-account/token',
      });

      expect(sendgrid.send).toHaveBeenCalledWith(
        expect.objectContaining({
          personalizations: [
            {
              to: [{ email: 'buyer@internxt.com' }],
              dynamic_template_data: {
                setup_url: 'https://drive.internxt.com/complete-account/token',
              },
            },
          ],
        }),
      );
    });

    it('When the email provider fails, then the error reaches the caller', async () => {
      const providerError = new Error('SendGrid is down');
      jest.mocked(sendgrid.send).mockRejectedValueOnce(providerError);

      await expect(
        mailerService.sendAccountSetupEmail('buyer@internxt.com', {
          planName: 'Premium 2TB',
          setupUrl: 'https://drive.internxt.com/complete-account/token',
        }),
      ).rejects.toThrow(providerError);
    });
  });

  describe('Outdated client email', () => {
    it('When the outdated client email is sent, then it uses the outdated client template with the client details', async () => {
      await mailerService.sendOutdatedClientEmail('user@example.com', {
        client: 'drive-desktop-windows',
        version: '2.3.0',
        sunsetAt: '2026-12-01T00:00:00.000Z',
      });

      expect(sendgrid.send).toHaveBeenCalledWith(
        expect.objectContaining({
          template_id: 'outdated-client-template-id',
          personalizations: [
            {
              to: [{ email: 'user@example.com' }],
              dynamic_template_data: {
                client: 'Internxt Desktop for Windows',
                version: '2.3.0',
                sunset_at: 'December 1, 2026',
              },
            },
          ],
        }),
      );
    });

    it('When the client is unknown, then its identifier is used as the name', async () => {
      await mailerService.sendOutdatedClientEmail('user@example.com', {
        client: 'unknown-client',
        version: '2.3.0',
        sunsetAt: null,
      });

      expect(sendgrid.send).toHaveBeenCalledWith(
        expect.objectContaining({
          personalizations: [
            expect.objectContaining({
              dynamic_template_data: expect.objectContaining({
                client: 'unknown-client',
              }),
            }),
          ],
        }),
      );
    });

    it('When the client has no sunset date, then the email is sent without it', async () => {
      await mailerService.sendOutdatedClientEmail('user@example.com', {
        client: 'drive-desktop-windows',
        version: '2.3.0',
        sunsetAt: null,
      });

      expect(sendgrid.send).toHaveBeenCalledWith(
        expect.objectContaining({
          personalizations: [
            expect.objectContaining({
              dynamic_template_data: expect.objectContaining({
                sunset_at: null,
              }),
            }),
          ],
        }),
      );
    });
  });
});
