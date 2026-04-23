import { Controller, Get, Param, Query, Request } from '@nestjs/common';
import { ApiTags, ApiOperation, ApiParam, ApiQuery, ApiResponse, ApiBearerAuth } from '@nestjs/swagger';
import { SkipEmailVerification } from '../../common/decorators/skip-email-verification.decorator';
import { RecommendationsService } from './recommendations.service';
import { TokenService } from '../auth/token.service';

@ApiTags('Recommendations')
@SkipEmailVerification()
@Controller('recommendations')
export class RecommendationsController {
  constructor(
    private recommendationsService: RecommendationsService,
    private tokenService: TokenService,
  ) {}

  @ApiOperation({ summary: 'Персонализированная лента рекомендаций (авторизация опциональна)' })
  @ApiQuery({ name: 'cursor', required: false, description: 'Курсор пагинации (base64)' })
  @ApiResponse({ status: 200, description: 'Лента рекомендаций' })
  @Get('feed')
  async getFeed(@Request() req: any, @Query('cursor') cursor?: string): Promise<any> {
    // Optional auth — extract userId if Bearer token is valid, anonymous otherwise
    let userId: string | undefined;
    const authHeader = req.headers?.authorization;
    if (authHeader?.startsWith('Bearer ')) {
      try {
        const token = authHeader.slice(7);
        const payload = await this.tokenService.verifyAccessToken(token);
        userId = payload.sub;
      } catch {
        // Invalid or expired token — treat as anonymous
      }
    }

    return this.recommendationsService.getFeed(userId, cursor);
  }

  @ApiOperation({ summary: 'Похожие аниме на основе косинусного сходства' })
  @ApiParam({ name: 'animeId', description: 'UUID аниме' })
  @ApiResponse({ status: 200, description: 'Список похожих аниме' })
  @Get('similar/:animeId')
  getSimilar(@Param('animeId') animeId: string) {
    return this.recommendationsService.getSimilar(animeId);
  }
}
