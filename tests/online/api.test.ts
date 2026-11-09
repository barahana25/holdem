import type { IncomingMessage } from 'node:http';
import { describe, expect, it } from 'vitest';
import { clientIp } from '../../server/api';

const req = (remoteAddress: string, headers: Record<string, string> = {}) => ({ socket: { remoteAddress }, headers }) as unknown as IncomingMessage;

describe('접속 IP 판별 (D-052)', () => {
  it('터널·프록시(이 PC의 루프백)에서 온 연결만 원래 IP 헤더를 믿는다', () => {
    expect(clientIp(req('127.0.0.1', { 'cf-connecting-ip': '203.0.113.5' }))).toBe('203.0.113.5');
    expect(clientIp(req('::1', { 'x-forwarded-for': '198.51.100.7, 10.0.0.1' }))).toBe('198.51.100.7');
    expect(clientIp(req('::ffff:127.0.0.1', { 'cf-connecting-ip': '203.0.113.9' }))).toBe('203.0.113.9');
    expect(clientIp(req('127.0.0.1'))).toBe('127.0.0.1');
  });

  it('같은 와이파이에서 포트로 바로 들어온 사람은 헤더를 꾸며도 자기 IP로 센다 (속도 제한 우회 방지)', () => {
    expect(clientIp(req('192.168.0.23', { 'cf-connecting-ip': '1.2.3.4' }))).toBe('192.168.0.23');
    expect(clientIp(req('::ffff:192.168.0.23', { 'x-forwarded-for': '1.2.3.4' }))).toBe('::ffff:192.168.0.23');
  });
});
