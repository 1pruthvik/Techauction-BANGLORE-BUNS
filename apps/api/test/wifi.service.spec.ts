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
    expect(result.afterCoverage).toBeGreaterThanOrEqual(result.beforeCoverage);
  });

  it('applies the selected transmit-power setting to signal estimates', async () => {
    const model = {
      layoutId: 'test', band: '5 GHz', rooms: [{ id: 'room', name: 'Room', x: 0, z: 0, w: 4, d: 4, floor: 0, kind: 'living' }],
      activities: [{ id: 1, name: 'Desk', x: 3, z: 3, floor: 0, priority: 5 }]
    };
    const low = await service.simulate({ ...model, router: { x: 2, z: 2, floor: 0, txPowerDbm: 12 } });
    const high = await service.simulate({ ...model, router: { x: 2, z: 2, floor: 0, txPowerDbm: 24 } });
    expect(high.activities[0].dbm - low.activities[0].dbm).toBe(12);
  });

  it('weights recommendation positions toward higher-priority activities', async () => {
    const model = {
      layoutId: 'priority-test', band: '2.4 GHz', router: { x: 5, z: 2, floor: 0, txPowerDbm: 20 },
      rooms: [{ id: 'home', name: 'Home', x: 0, z: 0, w: 10, d: 4, floor: 0, kind: 'living' }],
      activities: [{ id: 1, name: 'Left', x: 1, z: 2, floor: 0 }, { id: 2, name: 'Right', x: 9, z: 2, floor: 0 }]
    };
    const leftPriority = await service.recommend({ ...model, activities: [{ ...model.activities[0], priority: 5 }, { ...model.activities[1], priority: 1 }] });
    const rightPriority = await service.recommend({ ...model, activities: [{ ...model.activities[0], priority: 1 }, { ...model.activities[1], priority: 5 }] });
    expect(leftPriority.x).toBeLessThan(rightPriority.x);
  });
});
