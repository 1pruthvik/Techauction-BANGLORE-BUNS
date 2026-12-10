import { Test } from '@nestjs/testing';
import { WifiService } from '../src/wifi.service';
import { CacheService } from '../src/cache.service';
import { MetricsService } from '../src/metrics.service';

describe('WifiService recommendations', () => {
  let service: WifiService;
  beforeEach(async () => {
    const module = await Test.createTestingModule({ providers: [WifiService, CacheService, MetricsService] }).compile();
    service = module.get(WifiService);
  });
  it('recommends a valid position inside the home and returns coverage comparison', async () => {
    const result = await service.recommend({
      layoutId: '1bhk', band: '5 GHz', router: { x: 1, z: 1, floor: 0 },
      rooms: [
        { id: 'living', name: 'Living room', x: 0, z: 0, w: 5, d: 4, floor: 0, kind: 'living' },
        { id: 'bed', name: 'Bedroom', x: 5, z: 0, w: 4, d: 4, floor: 0, kind: 'bed' }
      ], activities: [{ name: 'Study desk', x: 7, z: 2, floor: 0 }]
    });
    expect(result.x).toBeGreaterThanOrEqual(0);
    expect(result.x).toBeLessThanOrEqual(9);
    expect(result.z).toBeGreaterThanOrEqual(0);
    expect(result).toHaveProperty('afterCoverage');
    expect(result).toHaveProperty('beforeCoverage');
  });
});
