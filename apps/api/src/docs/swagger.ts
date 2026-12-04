import type { INestApplication } from '@nestjs/common';
import { DocumentBuilder, SwaggerModule, type OpenAPIObject } from '@nestjs/swagger';
import { AUTH } from '@flaghub/shared';
import type { NextFunction, Request, Response } from 'express';
import { patchNestJsSwagger } from 'nestjs-zod';
import { SessionVersionService } from '../auth/session-version.service';
import { TokenService } from '../auth/token.service';
import { toApiError } from '../common/errors/all-exceptions.filter';
import { AppException } from '../common/errors/app.exception';
import { APP_CONFIG } from '../config/config.module';
import type { AppConfig } from '../config/config.schema';

export const DOCS_PATH = 'api/docs';

/** Builds the OpenAPI document from controllers and the zod DTOs (nestjs-zod). */
export function buildOpenApi(
  app: INestApplication,
  config: Pick<AppConfig, 'CTF_NAME'>,
): OpenAPIObject {
  patchNestJsSwagger();
  const builder = new DocumentBuilder()
    .setTitle(`${config.CTF_NAME} API`)
    .setDescription(
      'FlagHub REST API. Errors use `{ statusCode, error, message, code?, details?, requestId }`. ' +
        `Refresh and logout use the \`${AUTH.refreshCookieName}\` cookie and require \`${AUTH.csrfHeader}: ${AUTH.csrfHeaderValue}\`.`,
    )
    .setVersion('1.0')
    .addBearerAuth({ type: 'http', scheme: 'bearer', bearerFormat: 'JWT' })
    .addCookieAuth(AUTH.refreshCookieName)
    .build();
  return SwaggerModule.createDocument(app, builder);
}

/**
 * Express middleware gating the docs to ADMIN access tokens (§9). Runs outside Nest guards, so it
 * verifies the token and session version itself and writes the standard error envelope.
 */
export function adminDocsGate(tokens: TokenService, sessions: SessionVersionService) {
  return async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    const deny = (err: AppException) => {
      const body = toApiError(err, (req as Request & { id?: string }).id);
      res.status(body.statusCode).json(body);
    };
    const [scheme, token] = (req.headers.authorization ?? '').split(' ');
    if (scheme !== 'Bearer' || !token) return deny(AppException.unauthorized());
    try {
      const claims = await tokens.verifyAccess(token);
      if ((await sessions.get(claims.sub)) !== claims.sv)
        return deny(AppException.unauthorized('Session revoked'));
      if (claims.role !== 'ADMIN') return deny(AppException.forbidden());
    } catch {
      return deny(AppException.unauthorized('Invalid token'));
    }
    next();
  };
}

/**
 * Serves Swagger UI at /api/docs and the JSON at /api/docs-json. Open in development/test,
 * ADMIN-only in production (the admin panel fetches the JSON with its bearer token).
 */
export function setupSwagger(
  app: INestApplication,
  config: AppConfig = app.get<AppConfig>(APP_CONFIG),
): OpenAPIObject {
  const document = buildOpenApi(app, config);
  if (config.NODE_ENV === 'production') {
    const gate = adminDocsGate(app.get(TokenService), app.get(SessionVersionService));
    app.use(`/${DOCS_PATH}`, gate);
    app.use(`/${DOCS_PATH}-json`, gate);
  }
  SwaggerModule.setup(DOCS_PATH, app, document, {
    jsonDocumentUrl: `${DOCS_PATH}-json`,
    customSiteTitle: `${config.CTF_NAME} API`,
    swaggerOptions: { persistAuthorization: false },
  });
  return document;
}
