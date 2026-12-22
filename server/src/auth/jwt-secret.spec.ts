import { Logger } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import { JWT_SECRET_PLACEHOLDER, validateJwtSecret } from './jwt-secret.js';

describe('validateJwtSecret（生产密钥 fail-fast）', () => {
  it('缺失 + production → 抛 Error', () => {
    expect(() => validateJwtSecret(undefined, 'production')).toThrowError(/JWT_SECRET/);
  });

  it('占位值 + production → 抛 Error', () => {
    expect(() => validateJwtSecret(JWT_SECRET_PLACEHOLDER, 'production')).toThrowError(/占位/);
  });

  it('空白字符串 + production → 抛 Error', () => {
    expect(() => validateJwtSecret('   ', 'production')).toThrowError(/JWT_SECRET/);
  });

  it('显式强密钥 + production → 不抛', () => {
    expect(() =>
      validateJwtSecret('53c8f0a9d1b2e4f6a7c9d0e1f2a3b4c5d6e7f8a9b0c1d2e3f4a5b6c7d8e9f012', 'production'),
    ).not.toThrow();
  });

  it('缺失 + 非生产 → 不抛，打 WARN 日志', () => {
    const warn = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => {});
    try {
      expect(() => validateJwtSecret(undefined, 'development')).not.toThrow();
      expect(warn).toHaveBeenCalled();
      expect(warn.mock.calls.map((args) => String(args[0])).join('|')).toContain('JWT_SECRET');
    } finally {
      warn.mockRestore();
    }
  });

  it('占位值 + 非生产 → 不抛（保留默认值，WARN 提示）', () => {
    const warn = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => {});
    try {
      expect(() => validateJwtSecret(JWT_SECRET_PLACEHOLDER, 'development')).not.toThrow();
      expect(warn).toHaveBeenCalled();
    } finally {
      warn.mockRestore();
    }
  });
});
