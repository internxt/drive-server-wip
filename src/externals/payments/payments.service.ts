import { Inject, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

import { type UserAttributes } from '../../modules/user/user.attributes';
import { HttpClient } from '../http/http.service';
import { Sign } from '../../middlewares/passport';

@Injectable()
export class PaymentsService {
  constructor(
    @Inject(ConfigService)
    private readonly configService: ConfigService,
    @Inject(HttpClient)
    private readonly httpClient: HttpClient,
  ) {}

  async getCurrentSubscription(uuid: UserAttributes['uuid']) {
    const jwt = Sign(
      { payload: { uuid } },
      this.configService.get('secrets.jwt'),
    );

    const params = {
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${jwt}`,
      },
    };

    const res = await this.httpClient.get(
      `${this.configService.get('apis.payments.url')}/subscriptions`,
      params,
    );
    return res.data;
  }

  async updateBillingInfo(
    userUuid: UserAttributes['uuid'],
    payload: {
      phoneNumber?: string;
      address?: string;
    },
  ): Promise<void> {
    const jwt = Sign(
      { payload: { uuid: userUuid } },
      this.configService.get('secrets.jwt'),
    );

    const params = {
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${jwt}`,
      },
    };

    await this.httpClient.patch(
      `${this.configService.get('apis.payments.url')}/billing`,
      payload,
      params,
    );
  }
}
