import { Catch, type ExceptionFilter } from '@nestjs/common';

@Catch()
export class RethrowExceptionFilter implements ExceptionFilter {
  catch(exception: unknown): never {
    throw exception;
  }
}
