'use strict';

/** @type {import('sequelize-cli').Migration} */
module.exports = {
  async up(queryInterface) {
    await queryInterface.sequelize.transaction(async (transaction) => {
      await queryInterface.sequelize.query(
        `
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
        `,
        { transaction },
      );

      // Moves the invitations of pre-created users with a checkout to a new uuid, so they stop sharing the network uuid.
      await queryInterface.sequelize.query(
        `
        CREATE TEMP TABLE invited_checkouts ON COMMIT DROP AS
        SELECT p.uuid AS old_uuid, uuid_generate_v4()::varchar AS new_uuid
        FROM pre_created_users p
        WHERE p.status IS NOT NULL
          AND (
            EXISTS (SELECT 1 FROM sharing_invites s WHERE s.shared_with = p.uuid)
            OR EXISTS (SELECT 1 FROM workspaces_invites w WHERE w.invited_user = p.uuid::uuid)
          );

        UPDATE sharing_invites s SET shared_with = i.new_uuid
        FROM invited_checkouts i WHERE s.shared_with = i.old_uuid;

        UPDATE workspaces_invites w SET invited_user = i.new_uuid::uuid
        FROM invited_checkouts i WHERE w.invited_user = i.old_uuid::uuid;

        UPDATE pre_created_users p
        SET uuid = i.new_uuid, status = NULL, tier_id = NULL,
          setup_email_sent_at = NULL, setup_email_resend_count = 0
        FROM invited_checkouts i WHERE p.uuid = i.old_uuid;
        `,
        { transaction },
      );
    });
  },

  async down() {},
};
