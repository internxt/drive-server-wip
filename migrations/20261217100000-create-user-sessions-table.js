'use strict';

const tableName = 'user_sessions';
const activeSessionsIndexName = 'user_sessions_user_uuid_active_index';

/** @type {import('sequelize-cli').Migration} */
module.exports = {
  async up(queryInterface, Sequelize) {
    await queryInterface.createTable(tableName, {
      id: {
        comment: 'Sent in the session tokens as the sid claim',
        type: Sequelize.UUID,
        primaryKey: true,
        defaultValue: Sequelize.UUIDV4,
      },
      user_uuid: {
        type: Sequelize.STRING(36),
        allowNull: false,
        references: { model: 'users', key: 'uuid' },
        onDelete: 'CASCADE',
      },
      revoked_at: {
        comment: 'Tokens of a revoked session are rejected',
        type: Sequelize.DATE,
        allowNull: true,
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

    await queryInterface.sequelize.query(`
      CREATE INDEX ${activeSessionsIndexName}
      ON ${tableName} (user_uuid)
      WHERE revoked_at IS NULL
    `);
  },

  async down(queryInterface) {
    await queryInterface.dropTable(tableName);
  },
};
