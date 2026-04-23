import { applyDecorators, Type } from '@nestjs/common';
import { ApiExtraModels, ApiOkResponse, getSchemaPath } from '@nestjs/swagger';
import { PaginatedResponse, PaginatedMeta } from './responses';

export function ApiPaginated<T>(model: Type<T>) {
  return applyDecorators(
    ApiExtraModels(PaginatedResponse, PaginatedMeta, model),
    ApiOkResponse({
      schema: {
        allOf: [
          {
            properties: {
              items: {
                type: 'array',
                items: { $ref: getSchemaPath(model) },
              },
              meta: { $ref: getSchemaPath(PaginatedMeta) },
            },
          },
        ],
      },
    }),
  );
}

export function ApiCursorPaginated<T>(model: Type<T>) {
  return applyDecorators(
    ApiExtraModels(model),
    ApiOkResponse({
      schema: {
        properties: {
          items: {
            type: 'array',
            items: { $ref: getSchemaPath(model) },
          },
          cursor: {
            type: 'string',
            nullable: true,
            example: 'eyJpZCI6IjEyMyJ9',
          },
        },
      },
    }),
  );
}
