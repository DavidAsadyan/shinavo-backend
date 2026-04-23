import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import { Job } from 'bullmq';
import { PrismaService } from '../../../common/prisma.service';
import { createHash } from 'crypto';

@Processor('auth-cleanup', { concurrency: 1 })
export class CleanupUnverifiedProcessor extends WorkerHost {
  private readonly logger = new Logger(CleanupUnverifiedProcessor.name);

  constructor(private prisma: PrismaService) {
    super();
  }

  async process(_job: Job): Promise<void> {
    const cutoff = new Date(Date.now() - 24 * 60 * 60 * 1000);

    const users = await this.prisma.user.findMany({
      where: {
        isEmailVerified: false,
        createdAt: { lt: cutoff },
      },
      select: { id: true, email: true, createdAt: true },
    });

    if (users.length === 0) {
      this.logger.log('Cleanup: no unverified accounts to delete');
      return;
    }

    for (const user of users) {
      await this.prisma.user.delete({ where: { id: user.id } });
      const emailHash = createHash('sha256').update(user.email).digest('hex').slice(0, 8);
      this.logger.log(
        JSON.stringify({
          userId: user.id,
          email_masked: user.email[0] + '***@' + user.email.split('@')[1],
          email_hash_prefix: emailHash,
          created_at: user.createdAt.toISOString(),
          reason: 'email_not_verified_24h',
        }),
      );
    }

    this.logger.log(`Cleanup: deleted ${users.length} unverified account(s)`);
  }
}
