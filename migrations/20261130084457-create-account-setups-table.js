'use strict';

const tableName = 'account_setups';
const statusEnumName = 'enum_account_setups_status';

/** @type {import('sequelize-cli').Migration} */
module.exports = {
  async up(queryInterface, Sequelize) {
    await queryInterface.createTable(tableName, {
      user_uuid: {
        comment: 'Uuid the user will have once the account is set up',
        type: Sequelize.UUID,
        primaryKey: true,
      },
      email: {
        type: Sequelize.STRING,
        allowNull: false,
        unique: true,
      },
      status: {
        type: Sequelize.ENUM('awaiting_payment', 'pending_setup', 'cancelled'),
        allowNull: false,
      },
      tier_id: {
        type: Sequelize.UUID,
        allowNull: true,
        references: { model: 'tiers', key: 'id' },
      },
      setup_email_sent_at: {
        type: Sequelize.DATE,
        allowNull: true,
      },
      setup_email_resend_count: {
        type: Sequelize.INTEGER,
        allowNull: false,
        defaultValue: 0,
      },
      created_at: {
        type: Sequelize.DATE,
        allowNull: false,
        defaultValue: Sequelize.literal('NOW()'),
      },
      updated_at: {
        type: Sequelize.DATE,
        allowNull: false,
        defaultValue: Sequelize.literal('NOW()'),
      },
    });
  },

  async down(queryInterface) {
    await queryInterface.sequelize.transaction(async (transaction) => {
      await queryInterface.dropTable(tableName, { transaction });
      await queryInterface.sequelize.query(
        `DROP TYPE IF EXISTS "${statusEnumName}";`,
        { transaction },
      );
    });
  },
};
