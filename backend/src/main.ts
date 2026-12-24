import 'dotenv/config';
import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { ValidationPipe } from '@nestjs/common';
import { NestExpressApplication } from '@nestjs/platform-express';
import helmet from 'helmet';
import { json, urlencoded } from 'express';
import { AppModule } from './app.module';

async function bootstrap() {
  if (!process.env.JWT_SECRET) {
    console.warn('JWT_SECRET is not set. Anyone could forge logins: set it in .env before going live.');
  }

  const app = await NestFactory.create<NestExpressApplication>(AppModule, {
    cors: {
      origin: process.env.CORS_ORIGIN || 'http://localhost:3000',
      credentials: true,
    },
    // We configure body-parser manually below with a larger limit, since
    // saved text/link snippets can be up to ~500KB (see PushClipboardItemDto
    // / SaveSnippetDto) — well past Express's 100KB default.
    bodyParser: false,
  });
  app.set('trust proxy', 1);

  app.use(json({ limit: '2mb' }));
  app.use(urlencoded({ extended: true, limit: '2mb' }));

  app.use(
    helmet({
      // Cross-Origin-Resource-Policy would block cross-origin <img>/file
      // fetches of uploaded content from the frontend origin.
      crossOriginResourcePolicy: { policy: 'cross-origin' },
    }),
  );

  app.useGlobalPipes(
    new ValidationPipe({ whitelist: true, transform: true }),
  );
  app.setGlobalPrefix('api');

  const port = process.env.PORT || 4000;
  await app.listen(port);
  // eslint-disable-next-line no-console
  console.log(`Clipboard Cloud backend running on http://localhost:${port}`);
}
bootstrap();
