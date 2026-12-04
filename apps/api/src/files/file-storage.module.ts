import { Module } from '@nestjs/common';
import { FilesService } from './files.service';

/** Storage only (no HTTP): shared by FilesModule, the challenge importer and the seed context. */
@Module({ providers: [FilesService], exports: [FilesService] })
export class FileStorageModule {}
