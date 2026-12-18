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

  const port = parseInt(process.env.PORT || '3001', 10) || 3001;

  // Swagger: fora de produção fica ligado por conveniência; em produção o
  // padrão é desligado (SWAGGER_ENABLED=true força a ativação).
  const swaggerFlag = process.env.SWAGGER_ENABLED;
  const swaggerEnabled =
    swaggerFlag !== undefined && swaggerFlag !== ''
      ? swaggerFlag === 'true' || swaggerFlag === '1'
      : process.env.NODE_ENV !== 'production';

  if (swaggerEnabled) {
    const config = new DocumentBuilder()
      .setTitle('QuackSec API')
      .setDescription('Motor de análise de segurança QuackSec — delivery teste')
      .setVersion('1.0')
      .build();

    const document = SwaggerModule.createDocument(app, config);
    SwaggerModule.setup('api', app, document);
    console.log(`📚 Swagger docs: http://localhost:${port}/api`);
  } else {
    console.log('📚 Swagger desabilitado (SWAGGER_ENABLED=false)');
  }

  await app.listen(port, '0.0.0.0');
  console.log(
    `🚀 QuackSec API running on http://0.0.0.0:${port} (delivery teste)`,
  );
  console.log(
    '🦆 Pipeline validado ao vivo — auto deploy apos build funcionando',
  );
}
void bootstrap();
