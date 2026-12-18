import { generateKeyPairSync } from 'node:crypto';
import { type INestApplication } from '@nestjs/common';
import { sign } from 'jsonwebtoken';
import request from 'supertest';
import { PreCreatedUserStatus } from '../../src/modules/user/pre-created-users.attributes';

export const TWO_TERABYTES = 2199023255552;

const gatewayKeys = generateKeyPairSync('rsa', {
  modulusLength: 2048,
  publicKeyEncoding: { type: 'spki', format: 'pem' },
  privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
});

export function trustGatewayKeys(): void {
  process.env.DRIVE_GATEWAY_PUBLIC_SECRET = Buffer.from(
    gatewayKeys.publicKey,
  ).toString('base64');
}

export function gatewayClient(
  app: INestApplication,
  token: string | null = sign({}, gatewayKeys.privateKey, {
    algorithm: 'RS256',
    expiresIn: '5m',
  }),
) {
  const server = request(app.getHttpServer());
  const authorized = <T extends request.Test>(req: T) =>
    token ? req.set('Authorization', `Bearer ${token}`) : req;

  return {
    reserveAccount: (email: string) =>
      authorized(server.post('/gateway/users/pre-create')).send({ email }),
    getReservation: (email: string) =>
      authorized(server.get('/gateway/users/pre-create')).query({ email }),
    cancelReservation: (uuid: string) =>
      authorized(server.patch('/gateway/users/pre-create')).send({
        uuid,
        status: PreCreatedUserStatus.Cancelled,
      }),
    assignPlan: (uuid: string, tierId: string) =>
      authorized(server.patch(`/gateway/users/${uuid}`)).send({
        maxSpaceBytes: TWO_TERABYTES,
        tierId,
      }),
    sendSetupEmail: (uuid: string) =>
      authorized(server.post(`/gateway/users/${uuid}/setup-email`)).send({
        planName: 'Premium 2TB',
      }),
    overrideLimit: (
      uuid: string,
      feature: string,
      value: string,
      referenceTierId?: string,
    ) =>
      authorized(server.put(`/gateway/users/${uuid}/limits/overrides`)).send({
        feature,
        value,
        referenceTierId,
      }),
    getLimitOverrides: (uuid: string) =>
      authorized(server.get(`/gateway/users/${uuid}/limits/overrides`)),
  };
}
