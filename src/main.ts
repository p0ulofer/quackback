import { NestFactory } from '@nestjs/core';
import { ValidationPipe } from '@nestjs/common';
import { SwaggerModule, DocumentBuilder } from '@nestjs/swagger';
import { AppModule } from './app.module';

function normalizeOrigin(origin: string): string {
  try {
    return new URL(origin).origin;
  } catch {
    return origin;
  }
}

function parseOrigins(raw: string | undefined): string[] {
  const origins = (raw || 'http://localhost:3000')
    .split(',')
    .map((origin) => origin.trim())
    .filter((origin) => origin.length > 0)
    .map(normalizeOrigin);
  return origins.length > 0 ? origins : ['http://localhost:3000'];
}

async function bootstrap() {
  const app = await NestFactory.create(AppModule);

  const instance = app.getHttpAdapter().getInstance() as {
    set: (setting: string, value: number) => void;
  };
  instance.set('trust proxy', 1);

  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      transform: true,
    }),
  );

  app.enableCors({
    origin: parseOrigins(process.env.FRONTEND_URL || process.env.CORS_ORIGIN),
    methods: 'GET,HEAD,PUT,PATCH,POST,DELETE',
    credentials: true,
  });

  const config = new DocumentBuilder()
    .setTitle('QuackSec API')
    .setDescription('Motor de análise de segurança QuackSec')
    .setVersion('1.0')
    .build();

  const document = SwaggerModule.createDocument(app, config);
  SwaggerModule.setup('api', app, document);

  const port = parseInt(process.env.PORT || '3001', 10) || 3001;
  await app.listen(port, '0.0.0.0');
  console.log(`🚀 QuackSec API running on http://0.0.0.0:${port}`);
  console.log(`📚 Swagger docs: http://localhost:${port}/api`);
}
void bootstrap();
