import 'reflect-metadata';
import 'dotenv/config';
import { NestExpressApplication } from '@nestjs/platform-express';
import { NestFactory } from '@nestjs/core';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { AppModule } from './app.module';
import { setupApp } from './setup-app';

async function bootstrap() {
  if (!process.env.JWT_ACCESS_SECRET || process.env.JWT_ACCESS_SECRET.length < 32) throw new Error('JWT_ACCESS_SECRET must be set (32+ chars)');
  const app = await NestFactory.create<NestExpressApplication>(AppModule);
  app.enableCors({ origin: (process.env.CORS_ORIGIN ?? 'http://localhost:5173').split(','), credentials: true });
  app.set('trust proxy', 1);
  setupApp(app);
  const doc = SwaggerModule.createDocument(app, new DocumentBuilder().setTitle('Nexus ERP API').setVersion('0.2').addBearerAuth().build());
  SwaggerModule.setup('docs', app, doc);
  await app.listen(process.env.PORT ?? 3000);
}
bootstrap();
