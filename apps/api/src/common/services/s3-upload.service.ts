import { Injectable, BadRequestException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { S3Client, PutObjectCommand, DeleteObjectCommand } from '@aws-sdk/client-s3';

const ALLOWED_MIME = new Set(['image/jpeg', 'image/png', 'image/webp']);
const EXT_MAP: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
};

@Injectable()
export class S3UploadService {
  private readonly client: S3Client;
  private readonly bucket: string;
  private readonly endpoint: string;

  constructor(private config: ConfigService) {
    const endpoint = config.get<string>('s3.endpoint')!;
    this.endpoint = endpoint;
    this.bucket = config.get<string>('s3.bucket')!;
    this.client = new S3Client({
      endpoint,
      region: config.get<string>('s3.region') || 'us-east-1',
      credentials: {
        accessKeyId: config.get<string>('s3.accessKey')!,
        secretAccessKey: config.get<string>('s3.secretKey')!,
      },
      forcePathStyle: true, // required for MinIO
    });
  }

  validateMime(mimeType: string) {
    if (!ALLOWED_MIME.has(mimeType)) {
      throw new BadRequestException(
        `Неподдерживаемый формат файла. Разрешены: jpeg, png, webp`,
      );
    }
  }

  validateSize(bytes: number, maxBytes: number) {
    if (bytes > maxBytes) {
      const maxMb = Math.round(maxBytes / 1024 / 1024);
      throw new BadRequestException(`Файл слишком большой. Максимум: ${maxMb} MB`);
    }
  }

  extFromMime(mimeType: string): string {
    return EXT_MAP[mimeType] ?? 'jpg';
  }

  async uploadFile(buffer: Buffer, key: string, mimeType: string): Promise<string> {
    await this.client.send(
      new PutObjectCommand({
        Bucket: this.bucket,
        Key: key,
        Body: buffer,
        ContentType: mimeType,
      }),
    );
    return `${this.endpoint}/${this.bucket}/${key}`;
  }

  async deleteFile(key: string): Promise<void> {
    try {
      await this.client.send(
        new DeleteObjectCommand({ Bucket: this.bucket, Key: key }),
      );
    } catch {
      // Ignore — file may not exist
    }
  }

  keyFromUrl(url: string): string | null {
    const prefix = `${this.endpoint}/${this.bucket}/`;
    if (url.startsWith(prefix)) {
      return url.slice(prefix.length);
    }
    return null;
  }
}
