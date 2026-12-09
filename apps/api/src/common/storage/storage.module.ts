import { Module } from '@nestjs/common';
import { ASSET_STORAGE_PORT_TOKEN } from './asset-storage.port';
import { SignedAssetStorageAdapter } from './signed-asset-storage.adapter';
import { AssetsController } from './assets.controller';

@Module({
  controllers: [AssetsController],
  providers: [
    {
      provide: ASSET_STORAGE_PORT_TOKEN,
      useFactory: () => new SignedAssetStorageAdapter(),
    },
  ],
  exports: [ASSET_STORAGE_PORT_TOKEN],
})
export class StorageModule {}
