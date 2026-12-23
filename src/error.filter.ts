import { ArgumentsHost, Catch, ExceptionFilter, HttpException, Logger } from '@nestjs/common';

@Catch()
export class ErrorFilter implements ExceptionFilter {
  private readonly logger = new Logger('Errors');

  catch(error: unknown, host: ArgumentsHost) {
    const http = host.switchToHttp();
    // Body parser errors (malformed JSON, payload too large) carry a 4xx status.
    const parserStatus = (error as { status?: number })?.status;
    let status = 500;
    let message: unknown = 'Internal server error';
    if (error instanceof HttpException) {
      status = error.getStatus();
      const body = error.getResponse();
      message = typeof body === 'string' ? body : (body as { message: unknown }).message;
    } else if (parserStatus && parserStatus >= 400 && parserStatus < 500) {
      status = parserStatus;
      message = 'Invalid request body';
    } else {
      this.logger.error(error instanceof Error ? error.stack : String(error));
    }
    http.getResponse().status(status).json({
      statusCode: status,
      message,
      path: http.getRequest().url,
      timestamp: new Date().toISOString(),
    });
  }
}
