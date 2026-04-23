import { ApiProperty } from '@nestjs/swagger';

export class PaginatedMeta {
  @ApiProperty({ example: 100 })
  total: number;

  @ApiProperty({ example: 1 })
  page: number;

  @ApiProperty({ example: 20 })
  limit: number;

  @ApiProperty({ example: 5 })
  totalPages: number;
}

export class PaginatedResponse<T> {
  @ApiProperty({ isArray: true })
  items: T[];

  @ApiProperty({ type: PaginatedMeta })
  meta: PaginatedMeta;
}

export class ErrorResponse {
  @ApiProperty({ example: 400 })
  statusCode: number;

  @ApiProperty({ example: 'Bad Request' })
  error: string;

  @ApiProperty({ example: 'Validation failed', type: [String] })
  message: string | string[];
}

export class SuccessResponse {
  @ApiProperty({ example: true })
  success: boolean;

  @ApiProperty({ example: 'Operation completed successfully', required: false })
  message?: string;
}

export class CursorPaginatedResponse<T> {
  @ApiProperty({ isArray: true })
  items: T[];

  @ApiProperty({ example: 'eyJpZCI6IjEyMyJ9', nullable: true })
  cursor: string | null;
}
