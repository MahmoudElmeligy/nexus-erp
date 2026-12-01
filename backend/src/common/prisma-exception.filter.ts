import { ArgumentsHost, Catch, ExceptionFilter, HttpStatus } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { Response } from 'express';

/** Rare database conflicts (deadlock / serialization failure, code P2034) become a clear 409 the client can retry. */
@Catch(Prisma.PrismaClientKnownRequestError)
export class PrismaExceptionFilter implements ExceptionFilter {
  catch(e: Prisma.PrismaClientKnownRequestError, host: ArgumentsHost) {
    const res = host.switchToHttp().getResponse<Response>();
    if (e.code === 'P2034') return res.status(HttpStatus.CONFLICT).json({ statusCode: 409, error: 'Conflict', message: 'Concurrent update conflict, please retry' });
    if (e.code === 'P2002') return res.status(HttpStatus.CONFLICT).json({ statusCode: 409, error: 'Conflict', message: 'Duplicate value' });
    return res.status(500).json({ statusCode: 500, error: 'Internal Server Error', message: 'Internal server error' });
  }
}
