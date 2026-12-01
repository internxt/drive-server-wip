'use strict';

/** @type {import('sequelize-cli').Migration} */
module.exports = {
  async up(queryInterface) {
    await queryInterface.sequelize.query(`
      INSERT INTO account_setups (
        user_uuid, email, status, tier_id, setup_email_sent_at,
        setup_email_resend_count, created_at, updated_at
      )
      SELECT
        uuid::uuid, LOWER(email), status::text::enum_account_setups_status, tier_id,
        setup_email_sent_at, setup_email_resend_count, created_at, updated_at
      FROM pre_created_users
      WHERE status IS NOT NULL
      ON CONFLICT DO NOTHING;
    `);
  },

  async down() {},
};
