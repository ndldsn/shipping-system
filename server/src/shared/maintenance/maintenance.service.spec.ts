import { describe, expect, it } from 'vitest';
import { MaintenanceService } from './maintenance.service.js';

describe('MaintenanceService', () => {
  it('starts inactive and toggles with reason', () => {
    const service = new MaintenanceService();
    expect(service.isActive).toBe(false);
    expect(service.currentReason).toBe('');

    service.begin('数据库恢复中');
    expect(service.isActive).toBe(true);
    expect(service.currentReason).toBe('数据库恢复中');

    service.end();
    expect(service.isActive).toBe(false);
    expect(service.currentReason).toBe('');
  });
});
