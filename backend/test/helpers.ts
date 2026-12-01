import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { setupApp } from '../src/setup-app';
import { MailService } from '../src/mail/mail.service';

export async function createApp() {
  const mod = await Test.createTestingModule({ imports: [AppModule] }).compile();
  const app = mod.createNestApplication();
  setupApp(app);
  await app.init();
  return { app, mail: app.get(MailService) };
}
export const PASSWORD = 'Str0ngPass1';
let n = 0;
export async function registerCompany(app: INestApplication, name = 'Acme') {
  const email = `owner${Date.now()}${n++}@example.com`;
  const res = await request(app.getHttpServer()).post('/auth/register')
    .send({ email, password: PASSWORD, fullName: 'Owner User', organizationName: name }).expect(201);
  return { email, ...res.body };
}
export const auth = (token: string) => ({ Authorization: `Bearer ${token}` });
export { request };
