import { Injectable, NotFoundException, ForbiddenException } from '@nestjs/common';
import { PrismaService } from '../../common/prisma.service';
import { RedisService } from '../../common/redis.service';
import { S3UploadService } from '../../common/services/s3-upload.service';

const STATS_TTL = 3600; // 1 hour

@Injectable()
export class ProfileService {
  constructor(
    private prisma: PrismaService,
    private redis: RedisService,
    private s3: S3UploadService,
  ) {}

  async getProfile(username: string, viewerId?: string) {
    const user = await this.prisma.user.findUnique({
      where: { username },
      select: {
        id: true,
        username: true,
        role: true,
        createdAt: true,
        profile: {
          select: {
            displayName: true,
            avatarUrl: true,
            bannerUrl: true,
            bio: true,
            isPublic: true,
          },
        },
        contacts: {
          select: { telegram: true },
        },
      },
    });

    if (!user || !user.profile) throw new NotFoundException('Профиль не найден');

    const isOwner = viewerId === user.id;
    const isPublic = user.profile.isPublic;

    let stats: any = undefined;
    if (isOwner || isPublic) {
      stats = await this.computeStats(user.id);
    }

    let friendshipStatus: string | null = null;
    if (viewerId && !isOwner) {
      friendshipStatus = await this.getFriendshipStatus(viewerId, user.id);
    }

    return {
      id: user.id,
      username: user.username,
      display_name: user.profile.displayName,
      avatar_url: user.profile.avatarUrl,
      banner_url: user.profile.bannerUrl,
      bio: user.profile.bio,
      is_public: isPublic,
      created_at: user.createdAt,
      contacts: isPublic || isOwner ? { telegram: user.contacts?.telegram ?? null } : undefined,
      stats: isOwner || isPublic ? stats : undefined,
      friendship_status: viewerId ? friendshipStatus : null,
    };
  }

  async updateProfile(
    userId: string,
    data: { display_name?: string; bio?: string; is_public?: boolean; preferred_genres?: number[] },
  ) {
    const profile = await this.prisma.profile.update({
      where: { userId },
      data: {
        ...(data.display_name !== undefined && { displayName: data.display_name }),
        ...(data.bio !== undefined && { bio: data.bio }),
        ...(data.is_public !== undefined && { isPublic: data.is_public }),
        ...(data.preferred_genres !== undefined && { preferredGenres: data.preferred_genres }),
      },
    });
    return profile;
  }

  async uploadAvatar(userId: string, buffer: Buffer, mimeType: string) {
    const MAX = 5 * 1024 * 1024; // 5 MB
    this.s3.validateMime(mimeType);
    this.s3.validateSize(buffer.length, MAX);

    const ext = this.s3.extFromMime(mimeType);
    const key = `avatars/${userId}.${ext}`;

    // Delete old avatar if exists
    const profile = await this.prisma.profile.findUnique({ where: { userId }, select: { avatarUrl: true } });
    if (profile?.avatarUrl) {
      const oldKey = this.s3.keyFromUrl(profile.avatarUrl);
      if (oldKey) await this.s3.deleteFile(oldKey);
    }

    const url = await this.s3.uploadFile(buffer, key, mimeType);
    await this.prisma.profile.update({ where: { userId }, data: { avatarUrl: url } });
    return { avatar_url: url };
  }

  async deleteAvatar(userId: string) {
    const profile = await this.prisma.profile.findUnique({ where: { userId }, select: { avatarUrl: true } });
    if (profile?.avatarUrl) {
      const key = this.s3.keyFromUrl(profile.avatarUrl);
      if (key) await this.s3.deleteFile(key);
    }
    await this.prisma.profile.update({ where: { userId }, data: { avatarUrl: null } });
    return { success: true };
  }

  async uploadBanner(userId: string, buffer: Buffer, mimeType: string) {
    const MAX = 10 * 1024 * 1024; // 10 MB
    this.s3.validateMime(mimeType);
    this.s3.validateSize(buffer.length, MAX);

    const ext = this.s3.extFromMime(mimeType);
    const key = `banners/${userId}.${ext}`;

    const profile = await this.prisma.profile.findUnique({ where: { userId }, select: { bannerUrl: true } });
    if (profile?.bannerUrl) {
      const oldKey = this.s3.keyFromUrl(profile.bannerUrl);
      if (oldKey) await this.s3.deleteFile(oldKey);
    }

    const url = await this.s3.uploadFile(buffer, key, mimeType);
    await this.prisma.profile.update({ where: { userId }, data: { bannerUrl: url } });
    return { banner_url: url };
  }

  async deleteBanner(userId: string) {
    const profile = await this.prisma.profile.findUnique({ where: { userId }, select: { bannerUrl: true } });
    if (profile?.bannerUrl) {
      const key = this.s3.keyFromUrl(profile.bannerUrl);
      if (key) await this.s3.deleteFile(key);
    }
    await this.prisma.profile.update({ where: { userId }, data: { bannerUrl: null } });
    return { success: true };
  }

  async computeStats(userId: string) {
    const cacheKey = `stats:${userId}`;
    const cached = await this.redis.get(cacheKey);
    if (cached) return JSON.parse(cached);

    const [listRows, watchRow, totalAnimeRow] = await Promise.all([
      this.prisma.$queryRaw<{ status: string; count: bigint }[]>`
        SELECT status::text, COUNT(*) as count
        FROM user_lists
        WHERE user_id = ${userId}::uuid
        GROUP BY status
      `,
      this.prisma.$queryRaw<{ total_sec: bigint | null }[]>`
        SELECT SUM(position_sec)::bigint as total_sec
        FROM watch_progress
        WHERE user_id = ${userId}::uuid AND completed = true
      `,
      this.prisma.$queryRaw<{ total_anime: bigint }[]>`
        SELECT COUNT(DISTINCT anime_id)::bigint as total_anime
        FROM user_lists
        WHERE user_id = ${userId}::uuid
      `,
    ]);

    const lists: Record<string, { count: number }> = {
      watching: { count: 0 },
      planned: { count: 0 },
      completed: { count: 0 },
      on_hold: { count: 0 },
      dropped: { count: 0 },
    };

    for (const row of listRows) {
      if (lists[row.status] !== undefined) {
        lists[row.status].count = Number(row.count);
      }
    }

    const totalSec = Number(watchRow[0]?.total_sec ?? 0);
    const totalAnime = Number(totalAnimeRow[0]?.total_anime ?? 0);

    const result = {
      lists,
      total_anime: totalAnime,
      total_watch_hours: Math.round((totalSec / 3600) * 10) / 10,
    };

    await this.redis.set(cacheKey, JSON.stringify(result), 'EX', STATS_TTL);
    return result;
  }

  async invalidateStatsCache(userId: string) {
    await this.redis.del(`stats:${userId}`);
  }

  async getPublicFriendsList(username: string, cursor?: string, limit = 20) {
    const user = await this.prisma.user.findUnique({
      where: { username },
      select: { id: true, profile: { select: { isPublic: true } } },
    });
    if (!user || !user.profile) throw new NotFoundException('Профиль не найден');
    if (!user.profile.isPublic) throw new ForbiddenException('Профиль приватный');

    return this.getFriendsList(user.id, 'accepted', cursor, limit);
  }

  async getFriendsList(
    userId: string,
    statusFilter: 'accepted' | 'pending_incoming' | 'pending_outgoing',
    cursor?: string,
    limit = 20,
  ) {
    const take = Math.min(limit, 50);

    let where: any;
    if (statusFilter === 'accepted') {
      where = {
        OR: [{ requesterId: userId }, { addresseeId: userId }],
        status: 'accepted',
        ...(cursor ? { updatedAt: { lt: new Date(cursor) } } : {}),
      };
    } else if (statusFilter === 'pending_incoming') {
      where = {
        addresseeId: userId,
        status: 'pending',
        ...(cursor ? { updatedAt: { lt: new Date(cursor) } } : {}),
      };
    } else {
      where = {
        requesterId: userId,
        status: 'pending',
        ...(cursor ? { updatedAt: { lt: new Date(cursor) } } : {}),
      };
    }

    const friendships = await this.prisma.friendship.findMany({
      where,
      take: take + 1,
      orderBy: { updatedAt: 'desc' },
      include: {
        requester: { select: { id: true, username: true, profile: { select: { avatarUrl: true, displayName: true } } } },
        addressee: { select: { id: true, username: true, profile: { select: { avatarUrl: true, displayName: true } } } },
      },
    });

    const hasMore = friendships.length > take;
    const items = hasMore ? friendships.slice(0, take) : friendships;

    const mapped = items.map((f) => {
      const friend = f.requesterId === userId ? f.addressee : f.requester;
      return {
        user: {
          id: friend.id,
          username: friend.username,
          display_name: friend.profile?.displayName ?? null,
          avatar_url: friend.profile?.avatarUrl ?? null,
        },
        friendship: { created_at: f.createdAt, updated_at: f.updatedAt },
      };
    });

    return {
      items: mapped,
      cursor: hasMore ? items[items.length - 1].updatedAt.toISOString() : null,
      hasMore,
    };
  }

  private async getFriendshipStatus(viewerId: string, targetId: string): Promise<string> {
    const f = await this.prisma.friendship.findFirst({
      where: {
        OR: [
          { requesterId: viewerId, addresseeId: targetId },
          { requesterId: targetId, addresseeId: viewerId },
        ],
      },
    });
    if (!f) return 'none';
    if (f.status === 'accepted') return 'accepted';
    if (f.status === 'blocked') return 'blocked';
    if (f.status === 'pending') {
      return f.requesterId === viewerId ? 'pending_outgoing' : 'pending_incoming';
    }
    return 'none';
  }
}
