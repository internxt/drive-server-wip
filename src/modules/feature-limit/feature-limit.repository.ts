import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/sequelize';
import { QueryTypes, Sequelize } from 'sequelize';
import { TierModel } from './models/tier.model';
import { Limitmodel } from './models/limit.model';
import { Limit } from './domain/limit.domain';
import { PaidPlansModel } from './models/paid-plans.model';
import { Tier } from './domain/tier.domain';
import { type LimitLabels, PLAN_FREE_TIER_ID } from './limits.enum';
import { TierLimitsModel } from './models/tier-limits.model';
import { UserOverriddenLimitModel } from './models/user-overridden-limit.model';

@Injectable()
export class SequelizeFeatureLimitsRepository {
  constructor(
    @InjectModel(Limitmodel)
    private readonly limitModel: typeof Limitmodel,
    @InjectModel(TierModel)
    private readonly tierModel: typeof TierModel,
    @InjectModel(PaidPlansModel)
    private readonly paidPlansModel: typeof PaidPlansModel,
    @InjectModel(TierLimitsModel)
    private readonly tierLimitsModel: typeof TierLimitsModel,
    @InjectModel(UserOverriddenLimitModel)
    private readonly userOverriddenLimitModel: typeof UserOverriddenLimitModel,
  ) {}

  async findLimitByLabelAndTier(
    tierId: string,
    label: string,
  ): Promise<Limit | null> {
    const limit = await this.limitModel.findOne({
      where: {
        label,
      },
      include: [
        {
          model: TierModel,
          where: {
            id: tierId,
          },
        },
      ],
    });

    return limit ? Limit.build(limit) : null;
  }

  async findAllPlansTiersMap(): Promise<PaidPlansModel[]> {
    return this.paidPlansModel.findAll();
  }

  async getTierByPlanId(planId: string): Promise<Tier | null> {
    const planTier = await this.paidPlansModel.findOne({
      where: { planId },
      include: [TierModel],
    });

    return planTier?.tier ? Tier.build(planTier?.tier) : null;
  }

  async getFreeTier(): Promise<Tier | null> {
    return this.getTierByPlanId(PLAN_FREE_TIER_ID);
  }

  async findTierById(tierId: string): Promise<Tier | null> {
    const tier = await this.tierModel.findByPk(tierId);
    return tier ? Tier.build(tier) : null;
  }

  async findTierByLabel(label: string): Promise<Tier | null> {
    const tier = await this.tierModel.findOne({ where: { label } });
    return tier ? Tier.build(tier) : null;
  }

  async findLimitsByLabelAndTiers(
    tierIds: string[],
    label: string,
  ): Promise<Limit[]> {
    const tierLimits = await this.tierLimitsModel.findAll({
      where: {
        tierId: tierIds,
      },
      include: [
        {
          model: Limitmodel,
          where: {
            label,
          },
          required: true,
        },
      ],
    });

    return tierLimits.length ? tierLimits.map((tl) => new Limit(tl.limit)) : [];
  }

  async findUserOverriddenLimit(
    userId: string,
    limitLabel: string,
  ): Promise<Limit | null> {
    const userOverriddenLimit = await this.userOverriddenLimitModel.findOne({
      where: { userId },
      include: [
        {
          model: Limitmodel,
          where: { label: limitLabel },
          required: true,
        },
      ],
    });

    return userOverriddenLimit?.limit
      ? Limit.build(userOverriddenLimit.limit)
      : null;
  }

  async findAllUserOverriddenLimits(userId: string): Promise<Limit[]> {
    const userOverriddenLimits = await this.userOverriddenLimitModel.findAll({
      where: { userId },
      include: [{ model: Limitmodel, required: true }],
    });

    return userOverriddenLimits.map((uol) => Limit.build(uol.limit));
  }

  async upsertOverriddenLimit(userId: string, limit: Limit): Promise<void> {
    const limitsWithSameLabel = await this.limitModel.findAll({
      attributes: ['id'],
      where: { label: limit.label },
    });
    await this.userOverriddenLimitModel.destroy({
      where: { userId, limitId: limitsWithSameLabel.map(({ id }) => id) },
    });
    await this.userOverriddenLimitModel.create({ userId, limitId: limit.id });
  }

  async findLimitById(limitId: string): Promise<Limit | null> {
    const limit = await this.limitModel.findByPk(limitId);
    return limit ? Limit.build(limit) : null;
  }

  async findMinValueByLabel(label: string): Promise<number | null> {
    const result = await this.limitModel.findOne({
      attributes: [
        [
          Sequelize.fn(
            'MIN',
            Sequelize.cast(Sequelize.col('value'), 'integer'),
          ),
          'minValue',
        ],
      ],
      where: { label },
      raw: true,
    });
    return result ? (result as any).minValue : null;
  }

  async findLimitByLabel(label: string): Promise<Limit | null> {
    const limit = await this.limitModel.findOne({ where: { label } });
    return limit ? Limit.build(limit) : null;
  }

  async findEffectiveLimitValueByUserIds(
    userIds: number[],
    label: LimitLabels,
  ): Promise<Array<{ userId: number; value: string | null }>> {
    if (userIds.length === 0) {
      return [];
    }

    return this.limitModel.sequelize.query<{
      userId: number;
      value: string | null;
    }>(
      `
      SELECT
        u.id AS "userId",
        COALESCE(
          (
            SELECT l.value
            FROM user_overridden_limits uol
            JOIN limits l ON l.id = uol.limit_id AND l.label = :label
            WHERE uol.user_id = u.uuid
            LIMIT 1
          ),
          (
            SELECT l.value
            FROM tiers_limits tl
            JOIN limits l ON l.id = tl.limit_id AND l.label = :label
            WHERE tl.tier_id = u.tier_id
            LIMIT 1
          )
        ) AS value
      FROM users u
      WHERE u.id IN (:userIds)
      `,
      {
        replacements: { userIds, label },
        type: QueryTypes.SELECT,
      },
    );
  }

  async findLimitByLabelAndValue(
    label: string,
    value: string,
  ): Promise<Limit | null> {
    const limit = await this.limitModel.findOne({ where: { label, value } });
    return limit ? Limit.build(limit) : null;
  }

  async findLimitsByLabelsAndTier(
    tierId: string,
    labels: string[],
  ): Promise<Limit[]> {
    const limits = await this.limitModel.findAll({
      where: {
        label: labels,
      },
      include: [
        {
          model: TierModel,
          where: {
            id: tierId,
          },
          required: true,
        },
      ],
    });

    return limits.map((limit) => Limit.build(limit));
  }

  async findUserOverriddenLimitsByLabels(
    userId: string,
    labels: string[],
  ): Promise<Limit[]> {
    const userOverriddenLimits = await this.userOverriddenLimitModel.findAll({
      where: { userId },
      include: [
        {
          model: Limitmodel,
          where: { label: labels },
          required: true,
        },
      ],
    });

    return userOverriddenLimits.map((uol) => Limit.build(uol.limit));
  }
}
