'use strict';

/** @type {import('sequelize-cli').Migration} */
module.exports = {
  async up(queryInterface) {
    await queryInterface.sequelize.query(`SET lock_timeout = '5s';`);
    await queryInterface.sequelize.query(
      'ALTER TABLE files DROP COLUMN IF EXISTS id;',
    );
  },

  async down(queryInterface) {
    await queryInterface.sequelize.query(`SET lock_timeout = '5s';`);
    await queryInterface.sequelize.query(
      'ALTER TABLE files ADD COLUMN IF NOT EXISTS id INTEGER;',
    );
  },
};
