import { Module } from '@nestjs/common';
import { MediaService } from './media.service';
import { MediaController, AdminMediaController, LocalUploadController, LocalDownloadController } from './media.controller';
import { StorageService } from '../../common/storage.service';

@Module({
  controllers: [MediaController, AdminMediaController, LocalUploadController, LocalDownloadController],
  providers: [MediaService, StorageService],
  exports: [MediaService, StorageService],
})
export class MediaModule {}
