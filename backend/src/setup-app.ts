import { INestApplication, ValidationPipe } from '@nestjs/common';
import helmet from 'helmet';
import { PrismaExceptionFilter } from './common/prisma-exception.filter';
import cookieParser from 'cookie-parser';

export function setupApp(app: INestApplication) {
  app.use(helmet());
  app.use(cookieParser());
  app.useGlobalFilters(new PrismaExceptionFilter());
  // whitelist drops unknown fields, forbidNonWhitelisted rejects them: blocks mass-assignment.
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }));
}
