import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Application } from './application.entity';
import { Scan } from '../scans/scan.entity';
import { ApplicationsService } from './applications.service';
import { ApplicationsController } from './applications.controller';
import { DomainsModule } from '../domains/domains.module';

@Module({
  imports: [TypeOrmModule.forFeature([Application, Scan]), DomainsModule],
  controllers: [ApplicationsController],
  providers: [ApplicationsService],
  exports: [ApplicationsService],
})
export class ApplicationsModule {}
