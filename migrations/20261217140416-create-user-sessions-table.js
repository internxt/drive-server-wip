'use strict';

const tableName = 'user_sessions';
const userUuidIndexName = 'user_sessions_user_uuid_index';

/** @type {import('sequelize-cli').Migration} */
module.exports = {
  async up(queryInterface, Sequelize) {
    await queryInterface.createTable(tableName, {
      id: {
        comment: 'Sent in the session tokens as the sid claim',
        type: Sequelize.UUID,
        primaryKey: true,
      },
      user_uuid: {
        type: Sequelize.STRING(36),
        allowNull: false,
        references: { model: 'users', key: 'uuid' },
        onDelete: 'CASCADE',
      },
      last_refreshed_at: {
        type: Sequelize.DATE,
        allowNull: false,
        defaultValue: Sequelize.literal('NOW()'),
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

    await queryInterface.addIndex(tableName, ['user_uuid'], {
      name: userUuidIndexName,
    });
  },

  async down(queryInterface) {
    await queryInterface.dropTable(tableName);
  },
};
